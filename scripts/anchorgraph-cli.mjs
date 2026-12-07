#!/usr/bin/env node
/**
 * AnchorGraph Unified CLI (`npx anchorgraph`)
 *
 * Commands:
 *   anchorgraph start                                   Start the local AnchorGraph server
 *   anchorgraph connect <agent> [--url ...] [--project ...]  Print Bearer-authenticated config
 *   anchorgraph install-hooks --agent <claude-code|cursor>   Print Bearer-authenticated auto-capture hook
 *   anchorgraph eval                                    Run 25-question Recall@K / MRR / isolation eval suite
 *   anchorgraph benchmark                               Run token-reduction & latency benchmark
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const command = args[0] || 'help';

function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return String(args[idx + 1]).trim();
}

function runScript(cmd, cmdArgs) {
  const child = spawn(cmd, cmdArgs, {
    cwd: rootDir,
    stdio: 'inherit',
    env: process.env,
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

if (command === 'start') {
  console.log('Starting AnchorGraph versioned memory server on http://localhost:3000 ...');
  runScript(process.execPath, [path.join(rootDir, 'server.ts')]);
} else if (command === 'connect') {
  const agent = args[1] && !args[1].startsWith('--') ? args[1] : getFlag('agent', '');
  const passThrough = args.slice(1);
  if (agent && !args.includes('--agent')) {
    passThrough.unshift('--agent', agent);
  }
  runScript(process.execPath, [path.join(__dirname, 'install-agent.mjs'), ...passThrough]);
} else if (command === 'install-hooks') {
  const agent = (getFlag('agent', 'claude-code') || 'claude-code').toLowerCase();
  const url = getFlag('url', 'http://localhost:3000');
  const project = getFlag('project', 'proj_default');
  const hookPath = path.join(rootDir, 'scripts', 'hooks', 'capture-hook.mjs');

  if (agent === 'claude-code') {
    console.log('# Set ANCHORGRAPH_TOKEN in your shell environment, then add to .claude/settings.json:\n');
    console.log(
      JSON.stringify(
        {
          hooks: {
            PostToolUse: [
              {
                matcher: 'Write|Edit|MultiEdit|Bash',
                hooks: [
                  {
                    type: 'command',
                    command: `ANCHORGRAPH_URL=${JSON.stringify(url)} ANCHORGRAPH_PROJECT=${JSON.stringify(project)} ANCHORGRAPH_AGENT="Claude Code" node ${JSON.stringify(hookPath)}`,
                  },
                ],
              },
            ],
          },
        },
        null,
        2
      )
    );
  } else if (agent === 'cursor') {
    console.log('# Set ANCHORGRAPH_TOKEN in your shell environment, then add to .cursor/hooks.json:\n');
    console.log(
      JSON.stringify(
        {
          version: 1,
          hooks: {
            afterFileEdit: [
              {
                command: `ANCHORGRAPH_URL=${JSON.stringify(url)} ANCHORGRAPH_PROJECT=${JSON.stringify(project)} ANCHORGRAPH_AGENT="Cursor" node ${JSON.stringify(hookPath)}`,
              },
            ],
          },
        },
        null,
        2
      )
    );
  } else {
    console.error(`Unsupported hook target "${agent}". Verified hook targets: claude-code, cursor.`);
    process.exit(1);
  }
} else if (command === 'eval') {
  runScript('npx', ['tsx', path.join(__dirname, 'eval.mjs')]);
} else if (command === 'benchmark') {
  runScript('npx', ['tsx', path.join(__dirname, 'benchmark.mjs')]);
} else {
  console.log(`AnchorGraph CLI — Versioned Graph Memory & MCP Server

Usage:
  anchorgraph start
  anchorgraph connect <claude-code|cursor|windsurf|cline|custom> [--url http://localhost:3000] [--project proj_default]
  anchorgraph install-hooks --agent <claude-code|cursor> [--url http://localhost:3000] [--project proj_default]
  anchorgraph eval
  anchorgraph benchmark

Run "anchorgraph connect --list" to see all 5 verified connectors.`);
}
