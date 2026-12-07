#!/usr/bin/env node
/**
 * AnchorGraph Background Auto-Capture Hook
 *
 * Verified for Claude Code (PostToolUse / Stop hooks) and Cursor (afterFileEdit).
 * Reads hook event JSON from stdin, filters noisy read-only events, and archives
 * confirmed outcomes into AnchorGraph using a server-verified Bearer token.
 *
 * Security:
 *   - Requires ANCHORGRAPH_TOKEN (user-scoped Bearer token issued by AnchorGraph).
 *   - Identity is derived strictly from the Bearer token on the server; never
 *     sends spoofable identity headers.
 *   - Unattended hook captures never auto-pin invariants.
 *
 * Environment variables:
 *   ANCHORGRAPH_TOKEN    (REQUIRED: user-scoped ag_tok_... Bearer token)
 *   ANCHORGRAPH_URL      (default: http://localhost:3000)
 *   ANCHORGRAPH_PROJECT  (default: proj_default)
 *   ANCHORGRAPH_AGENT    (default: Claude Code)
 *   ANCHORGRAPH_SKIP_AI  ("true" to archive raw log without LLM extraction)
 */

const BASE_URL = (process.env.ANCHORGRAPH_URL || 'http://localhost:3000').replace(/\/+$/, '');
const PROJECT_ID = process.env.ANCHORGRAPH_PROJECT || 'proj_default';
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
  if (!API_TOKEN) {
    // Fail silently so host IDE is never blocked when token is not yet configured
    return;
  }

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

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    await fetch(`${BASE_URL}/api/projects/${encodeURIComponent(PROJECT_ID)}/interactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${API_TOKEN}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        agentName: AGENT_NAME,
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
