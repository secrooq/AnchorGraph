#!/usr/bin/env node
/**
 * AnchorGraph Verified Agent Config Generator
 *
 * Generates Bearer-authenticated MCP / REST configs for the 5 verified connectors:
 *   claude-code, cursor, windsurf, cline, custom
 *
 * Security: Identity is derived strictly on the server from each client's
 * Authorization: Bearer token (SHA-256 hashed in SQLite). Never pass client
 * identity headers like X-AnchorGraph-User.
 *
 * Usage:
 *   node scripts/install-agent.mjs --agent claude-code --url http://localhost:3000 --project proj_default
 *   node scripts/install-agent.mjs --list
 */

const args = process.argv.slice(2);

function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return String(args[idx + 1]).trim();
}

const rawUrl = getFlag('url', 'http://localhost:3000').replace(/\/+$/, '');
const rawProject = getFlag('project', 'proj_default');
const rawAgent = getFlag('agent', '').toLowerCase();

if (!/^https?:\/\/[a-zA-Z0-9._:-]+$/.test(rawUrl)) {
  console.error('Error: --url must be a valid http(s) origin (e.g. http://localhost:3000).');
  process.exit(1);
}
if (!/^[a-zA-Z0-9._-]{2,80}$/.test(rawProject)) {
  console.error('Error: --project contains unsupported characters.');
  process.exit(1);
}

const mcpUrl = `${rawUrl}/mcp?projectId=${encodeURIComponent(rawProject)}`;

const GENERATORS = {
  'claude-code': {
    target: 'Claude Code CLI or .mcp.json',
    render: () => `# Issue a user-scoped Bearer token from MCP & Self-Host -> Scoped API Tokens first:
export ANCHORGRAPH_TOKEN="ag_tok_replace_with_issued_token"

claude mcp add --transport http anchorgraph ${JSON.stringify(mcpUrl)} \\
  --header "Authorization: Bearer \${ANCHORGRAPH_TOKEN}" \\
  --header "X-MCP-Client: claude-code"`,
  },
  cursor: {
    target: '.cursor/mcp.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              url: mcpUrl,
              headers: {
                Authorization: 'Bearer ${env:ANCHORGRAPH_TOKEN}',
                'X-MCP-Client': 'cursor',
              },
            },
          },
        },
        null,
        2
      ),
  },
  windsurf: {
    target: '~/.codeium/windsurf/mcp_config.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              serverUrl: mcpUrl,
              headers: {
                Authorization: 'Bearer ${env:ANCHORGRAPH_TOKEN}',
                'X-MCP-Client': 'windsurf',
              },
            },
          },
        },
        null,
        2
      ),
  },
  cline: {
    target: 'cline_mcp_settings.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              type: 'streamableHttp',
              url: mcpUrl,
              headers: {
                Authorization: 'Bearer ${env:ANCHORGRAPH_TOKEN}',
                'X-MCP-Client': 'cline',
              },
            },
          },
        },
        null,
        2
      ),
  },
  custom: {
    target: 'Custom Agent / REST + MIT TypeScript & Python SDKs',
    render: () => `# 0. Export a user-scoped Bearer token minted by your AnchorGraph admin:
export ANCHORGRAPH_TOKEN="ag_tok_replace_with_issued_token"

# 1. Assemble token-budgeted context before an LLM call (identity derived from Bearer token):
curl -sS -X POST ${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/assemble`)} \\
  -H "Authorization: Bearer \${ANCHORGRAPH_TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d '{"query":"current invariants and active task","includeShared":true,"tokenBudget":800}'

# 2. Preview graph diff before compiling a confirmed outcome:
curl -sS -X POST ${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/interactions/preview`)} \\
  -H "Authorization: Bearer \${ANCHORGRAPH_TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d '{"agentName":"Custom Agent","kind":"agent_result","commandOrPrompt":"task prompt","rawOutput":"confirmed outcome"}'

# 3. Or connect via Streamable HTTP MCP JSON-RPC 2.0 (Authorization: Bearer required):
#    ${mcpUrl}`,
  },
};

if (args.includes('--list') || !rawAgent || !GENERATORS[rawAgent]) {
  console.log('AnchorGraph Verified Agent Config Generator');
  console.log('Usage: node scripts/install-agent.mjs --agent <name> [--url http://localhost:3000] [--project proj_default]');
  console.log('\nVerified connectors:');
  for (const key of Object.keys(GENERATORS)) {
    console.log(`  - ${key.padEnd(14)} (${GENERATORS[key].target})`);
  }
  console.log('\nNote: Identity is derived strictly from the server-verified Authorization: Bearer token.');
  process.exit(rawAgent && !GENERATORS[rawAgent] ? 1 : 0);
}

const gen = GENERATORS[rawAgent];
console.log(`# Target: ${gen.target}\n`);
console.log(gen.render());
