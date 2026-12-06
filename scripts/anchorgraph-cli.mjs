#!/usr/bin/env node
/**
 * AnchorGraph Unified CLI (`npx anchorgraph`)
 *
 * Commands:
 *   anchorgraph start                                   Start the local AnchorGraph server
 *   anchorgraph connect <agent> [--user ...] [--project ...]  Print ready-to-paste agent config
 *   anchorgraph install-hooks --agent <claude-code|cursor|hermes|opencode> [--user ...] [--project ...]
 *   anchorgraph benchmark                               Run reproducible token-reduction & isolation benchmark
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
  console.log('Starting AnchorGraph permanent memory server on http://localhost:3000 ...');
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
  const project = getFlag('project', 'proj_checkout_ledger');
  const user = getFlag('user', 'dev@company.com');
  const hookPath = path.join(rootDir, 'scripts', 'hooks', 'capture-hook.mjs');

  if (agent === 'claude-code') {
    console.log('# Add to .claude/settings.json (auto-captures Bash/Edit/Write outcomes in background):\n');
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
                    command: `ANCHORGRAPH_URL=${JSON.stringify(url)} ANCHORGRAPH_PROJECT=${JSON.stringify(project)} ANCHORGRAPH_USER=${JSON.stringify(user)} ANCHORGRAPH_AGENT="Claude Code" node ${JSON.stringify(hookPath)}`,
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
    console.log('# Add to .cursor/hooks.json (auto-captures confirmed edits & shell outcomes):\n');
    console.log(
      JSON.stringify(
        {
          version: 1,
          hooks: {
            afterFileEdit: [
              {
                command: `ANCHORGRAPH_URL=${JSON.stringify(url)} ANCHORGRAPH_PROJECT=${JSON.stringify(project)} ANCHORGRAPH_USER=${JSON.stringify(user)} ANCHORGRAPH_AGENT="Cursor" node ${JSON.stringify(hookPath)}`,
              },
            ],
          },
        },
        null,
        2
      )
    );
  } else if (agent === 'hermes' || agent === 'opencode') {
    console.log(`# Pipe post-action JSON events from ${agent} into AnchorGraph capture hook:\n`);
    console.log(
      `ANCHORGRAPH_URL=${JSON.stringify(url)} ANCHORGRAPH_PROJECT=${JSON.stringify(project)} ANCHORGRAPH_USER=${JSON.stringify(user)} ANCHORGRAPH_AGENT=${JSON.stringify(agent)} node ${JSON.stringify(hookPath)}`
    );
  } else {
    console.error(`Unsupported hook target "${agent}". Use: claude-code, cursor, hermes, or opencode.`);
    process.exit(1);
  }
} else if (command === 'benchmark') {
  runScript('npx', ['tsx', path.join(__dirname, 'benchmark.mjs')]);
} else {
  console.log(`AnchorGraph CLI — Permanent Graph Memory, Token & AI Cost Optimizer

Usage:
  anchorgraph start
  anchorgraph connect <agent> [--url http://localhost:3000] [--project proj_checkout_ledger] [--user dev@company.com]
  anchorgraph install-hooks --agent <claude-code|cursor|hermes|opencode> [--user dev@company.com]
  anchorgraph benchmark

Run "anchorgraph connect --list" to see all 22 supported coding agents and frameworks.`);
}
