/**
 * AnchorGraph Startup Security Guard Integration Test
 *
 * Spawns the real `server.ts` process against isolated temp SQLite databases and verifies:
 *   1. NODE_ENV=production + no secrets -> exits non-zero (fail-closed)
 *   2. NODE_ENV=production + weak/placeholder/short secrets -> exits non-zero
 *   3. NODE_ENV=production + strong HMAC secret + no admin password (fresh DB) -> exits non-zero
 *   4. NODE_ENV=production + strong HMAC secret + admin password -> boots with ZERO warnings, ephemeralHmacKey=false
 *   5. NODE_ENV=production + explicit opt-outs (ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC=true, ALLOW_FIRST_RUN_CLAIM=true) -> boots with loud warnings, ephemeralHmacKey=true
 *   6. NODE_ENV=development + no secrets -> boots with ephemeral warning, ephemeralHmacKey=true
 *
 * Run: npm run test:startup
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TSX_BIN = path.resolve(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
);

const STRONG_SECRET = crypto.randomBytes(32).toString('hex'); // 64 hex chars, high entropy
const STRONG_ADMIN_PASS = 'ProdGuardTest!2026#91';

function buildIsolatedEnv(overrides) {
  return {
    PATH: process.env.PATH || '',
    HOME: process.env.HOME || '',
    NODE_ENV: 'production',
    PORT: '0',
    // Explicitly blank out secret vars so dotenv never injects host .env values
    ANCHORGRAPH_SESSION_SECRET: '',
    ANCHORGRAPH_AUDIT_HMAC_SECRET: '',
    ANCHORGRAPH_ADMIN_PASSWORD: '',
    ANCHORGRAPH_ADMIN_USER: 'admin@ci.local',
    ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC: '',
    ALLOW_FIRST_RUN_CLAIM: '',
    MCP_API_TOKEN: '',
    ...overrides,
  };
}

function makeTempDb(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ag-startup-${label}-`));
  return { dir, dbPath: path.join(dir, 'anchorgraph.db') };
}

function expectExitNonZero(name, envOverrides, expectedErrorSubstrings) {
  return new Promise((resolve, reject) => {
    const { dir, dbPath } = makeTempDb(name);
    const child = spawn(TSX_BIN, ['server.ts'], {
      cwd: process.cwd(),
      env: buildIsolatedEnv({ ...envOverrides, ANCHORGRAPH_DB_PATH: dbPath }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fs.rmSync(dir, { recursive: true, force: true });
      reject(new Error(`[${name}] Expected immediate exit(1), but server stayed running.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 10_000);

    child.on('exit', (code) => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      if (code === 0 || code === null) {
        reject(new Error(`[${name}] Expected non-zero exit code, got ${code}.\nstderr: ${stderr}`));
        return;
      }
      for (const substr of expectedErrorSubstrings) {
        if (!stderr.includes(substr)) {
          reject(new Error(`[${name}] Missing expected stderr message "${substr}".\nActual stderr:\n${stderr}`));
          return;
        }
      }
      console.log(`PASS [${name}] exited with code ${code}`);
      resolve();
    });
  });
}

function expectBootAndInspect(name, envOverrides, checkFn) {
  return new Promise((resolve, reject) => {
    const { dir, dbPath } = makeTempDb(name);
    const child = spawn(TSX_BIN, ['server.ts'], {
      cwd: process.cwd(),
      env: buildIsolatedEnv({ ...envOverrides, ANCHORGRAPH_DB_PATH: dbPath }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const cleanup = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        fs.rmSync(dir, { recursive: true, force: true });
      }, 250);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => {
      fail(new Error(`[${name}] Timed out waiting for server boot.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 15_000);

    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    child.stdout.on('data', async (d) => {
      stdout += d.toString();
      const match = stdout.match(/listening on http:\/\/0\.0\.0\.0:(\d+)/);
      if (match && !settled) {
        const port = Number(match[1]);
        try {
          const resp = await fetch(`http://127.0.0.1:${port}/api/auth/status`);
          if (!resp.ok) {
            throw new Error(`GET /api/auth/status returned HTTP ${resp.status}`);
          }
          const authStatus = await resp.json();
          checkFn({ authStatus, stdout, stderr });
          settled = true;
          clearTimeout(timer);
          cleanup();
          console.log(`PASS [${name}] booted cleanly on port ${port}`);
          resolve();
        } catch (err) {
          fail(err);
        }
      }
    });

    child.on('exit', (code) => {
      if (!settled) {
        fail(new Error(`[${name}] Server exited prematurely with code ${code}.\nstderr: ${stderr}`));
      }
    });
  });
}

async function main() {
  console.log('\nAnchorGraph Fail-Closed Startup Security Guard Tests\n');

  // 1. Production with no secrets -> fail closed
  await expectExitNonZero(
    'prod-no-secrets',
    { NODE_ENV: 'production' },
    ['FATAL', 'ANCHORGRAPH_AUDIT_HMAC_SECRET', 'ANCHORGRAPH_ADMIN_PASSWORD']
  );

  // 2. Production with weak / placeholder / short HMAC secret -> fail closed
  await expectExitNonZero(
    'prod-placeholder-secret',
    {
      NODE_ENV: 'production',
      ANCHORGRAPH_SESSION_SECRET: 'changeme-this-is-a-placeholder-secret-value-1234',
      ANCHORGRAPH_ADMIN_PASSWORD: STRONG_ADMIN_PASS,
    },
    ['FATAL', 'placeholder']
  );

  await expectExitNonZero(
    'prod-short-secret',
    {
      NODE_ENV: 'production',
      ANCHORGRAPH_AUDIT_HMAC_SECRET: 'r9K2mP7xQ4vL8nW1zB5cT', // 21 chars < 32
      ANCHORGRAPH_ADMIN_PASSWORD: STRONG_ADMIN_PASS,
    },
    ['FATAL', 'minimum 32 characters']
  );

  // 3. Production with strong HMAC secret but missing admin password on fresh DB -> fail closed
  await expectExitNonZero(
    'prod-missing-admin-password',
    {
      NODE_ENV: 'production',
      ANCHORGRAPH_SESSION_SECRET: STRONG_SECRET,
    },
    ['FATAL', 'ANCHORGRAPH_ADMIN_PASSWORD', 'ALLOW_FIRST_RUN_CLAIM=true']
  );

  // 4. Production with strong secrets configured -> boots with ZERO warnings, ephemeralHmacKey=false
  await expectBootAndInspect(
    'prod-strong-secrets',
    {
      NODE_ENV: 'production',
      ANCHORGRAPH_SESSION_SECRET: STRONG_SECRET,
      ANCHORGRAPH_ADMIN_PASSWORD: STRONG_ADMIN_PASS,
    },
    ({ authStatus, stderr }) => {
      if (stderr.includes('WARNING') || stderr.includes('FATAL')) {
        throw new Error(`Expected zero warnings in configured prod boot, got stderr:\n${stderr}`);
      }
      if (authStatus.ephemeralHmacKey !== false) {
        throw new Error(`Expected ephemeralHmacKey=false, got ${authStatus.ephemeralHmacKey}`);
      }
      if (authStatus.setupRequired !== false) {
        throw new Error(`Expected setupRequired=false when ANCHORGRAPH_ADMIN_PASSWORD is set`);
      }
    }
  );

  // 5. Production with explicit opt-outs -> boots with loud warnings & ephemeralHmacKey=true
  await expectBootAndInspect(
    'prod-explicit-opt-outs',
    {
      NODE_ENV: 'production',
      ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC: 'true',
      ALLOW_FIRST_RUN_CLAIM: 'true',
    },
    ({ authStatus, stderr }) => {
      if (!stderr.includes('ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC=true')) {
        throw new Error(`Expected loud ephemeral HMAC warning on stderr, got:\n${stderr}`);
      }
      if (!stderr.includes('ALLOW_FIRST_RUN_CLAIM=true')) {
        throw new Error(`Expected loud first-run claim warning on stderr, got:\n${stderr}`);
      }
      if (authStatus.ephemeralHmacKey !== true) {
        throw new Error(`Expected ephemeralHmacKey=true, got ${authStatus.ephemeralHmacKey}`);
      }
      if (authStatus.firstRunClaimAllowed !== true) {
        throw new Error(`Expected firstRunClaimAllowed=true, got ${authStatus.firstRunClaimAllowed}`);
      }
    }
  );

  // 6. Development with no secrets -> boots with dev warning & ephemeralHmacKey=true
  await expectBootAndInspect(
    'dev-no-secrets',
    { NODE_ENV: 'development' },
    ({ authStatus, stderr }) => {
      if (!stderr.includes('DEV WARNING') || !stderr.includes('Ephemeral in-memory HMAC key')) {
        throw new Error(`Expected dev ephemeral HMAC warning on stderr, got:\n${stderr}`);
      }
      if (authStatus.ephemeralHmacKey !== true) {
        throw new Error(`Expected ephemeralHmacKey=true in dev without env secret`);
      }
      if (authStatus.firstRunClaimAllowed !== true) {
        throw new Error(`Expected firstRunClaimAllowed=true in dev`);
      }
    }
  );

  console.log('\nAll 6 startup security guard tests passed.\n');
}

main().catch((err) => {
  console.error('\nSTARTUP GUARD TEST FAILED:', err);
  process.exit(1);
});
