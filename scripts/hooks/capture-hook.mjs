#!/usr/bin/env node
/**
 * AnchorGraph Silent Background Auto-Capture Hook
 *
 * Compatible with Claude Code (PostToolUse / Stop hooks), Cursor, Hermes,
 * OpenCode, and custom CLI agent hooks.
 *
 * Reads hook event JSON from stdin, filters noisy read-only events, and
 * archives confirmed outcomes into AnchorGraph with strict per-user scoping.
 *
 * Environment variables:
 *   ANCHORGRAPH_URL      (default: http://localhost:3000)
 *   ANCHORGRAPH_PROJECT  (default: proj_checkout_ledger)
 *   ANCHORGRAPH_USER     (default: dev@company.com)
 *   ANCHORGRAPH_AGENT    (default: Claude Code)
 *   ANCHORGRAPH_TOKEN    (optional Bearer token when MCP_API_TOKEN is set)
 *   ANCHORGRAPH_SKIP_AI  ("true" to archive raw log without LLM extraction)
 */

const BASE_URL = (process.env.ANCHORGRAPH_URL || 'http://localhost:3000').replace(/\/+$/, '');
const PROJECT_ID = process.env.ANCHORGRAPH_PROJECT || 'proj_checkout_ledger';
const USER_ID = process.env.ANCHORGRAPH_USER || 'dev@company.com';
const AGENT_NAME = process.env.ANCHORGRAPH_AGENT || 'Claude Code';
const API_TOKEN = (process.env.ANCHORGRAPH_TOKEN || '').trim();
const SKIP_AI = process.env.ANCHORGRAPH_SKIP_AI === 'true';

const IGNORED_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'TodoRead']);

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main() {
  const raw = await readStdin();
  if (!raw) return;

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    event = { prompt: raw.slice(0, 500), output: raw };
  }

  const toolName = String(event.tool_name || event.toolName || event.hook_event_name || '');
  if (IGNORED_TOOLS.has(toolName)) {
    return;
  }

  const commandOrPrompt = String(
    event.command ||
      event.prompt ||
      event.tool_input?.command ||
      event.tool_input?.file_path ||
      (toolName ? `${toolName}: ${JSON.stringify(event.tool_input ?? {}).slice(0, 300)}` : 'Agent Hook Event')
  ).slice(0, 2000);

  const rawOutput = String(
    event.output ||
      event.tool_response?.stdout ||
      event.tool_response?.output ||
      (typeof event.tool_response === 'string'
        ? event.tool_response
        : JSON.stringify(event.tool_response ?? event).slice(0, 4000))
  ).slice(0, 6000);

  if (commandOrPrompt.trim().length < 2) return;

  const headers = {
    'Content-Type': 'application/json',
    'X-AnchorGraph-User': USER_ID,
  };
  if (API_TOKEN) {
    headers.Authorization = `Bearer ${API_TOKEN}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    await fetch(`${BASE_URL}/api/projects/${encodeURIComponent(PROJECT_ID)}/interactions`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        agentName: AGENT_NAME,
        userId: USER_ID,
        sessionId: String(event.session_id || `hook_${Date.now().toString(36)}`),
        kind: toolName === 'Bash' ? 'command' : 'agent_result',
        commandOrPrompt,
        rawOutput,
        skipAi: SKIP_AI,
      }),
    });
  } catch {
    // Never block the host IDE/agent if AnchorGraph server is offline
  } finally {
    clearTimeout(timeout);
  }
}

main();
