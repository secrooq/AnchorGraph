#!/usr/bin/env node
/**
 * AnchorGraph Agent Config Generator
 *
 * Generates ready-to-paste MCP / Extension / REST integration configs for:
 *   hermes, openclaw, claude-code, opencode, muse, grok, pi, custom-harness,
 *   antigravity, kilocode, cursor, codex, windsurf, cline, zed, t3-code,
 *   replit, bolt, lovable
 *
 * Usage:
 *   node scripts/install-agent.mjs --agent hermes --url http://localhost:3000 --project proj_checkout_ledger --user dev@company.com
 *   node scripts/install-agent.mjs --list
 */

const args = process.argv.slice(2);

function getFlag(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return String(args[idx + 1]).trim();
}

const rawUrl = getFlag('url', 'http://localhost:3000').replace(/\/+$/, '');
const rawProject = getFlag('project', 'proj_checkout_ledger');
const rawUser = getFlag('user', 'dev@company.com');
const rawAgent = getFlag('agent', '').toLowerCase();

if (!/^https?:\/\/[a-zA-Z0-9._:-]+$/.test(rawUrl)) {
  console.error('Error: --url must be a valid http(s) origin (e.g. http://localhost:3000).');
  process.exit(1);
}
if (!/^[a-zA-Z0-9._-]{2,80}$/.test(rawProject)) {
  console.error('Error: --project contains unsupported characters.');
  process.exit(1);
}
if (!/^[a-zA-Z0-9._:@+-]{1,120}$/.test(rawUser)) {
  console.error('Error: --user contains unsupported characters.');
  process.exit(1);
}

const mcpUrl = `${rawUrl}/mcp?projectId=${encodeURIComponent(rawProject)}`;

const GENERATORS = {
  hermes: {
    target: '~/.hermes/config.yaml',
    render: () => `# Add under mcp_servers in ~/.hermes/config.yaml
mcp_servers:
  anchorgraph:
    url: ${JSON.stringify(mcpUrl)}
    headers:
      X-MCP-Client: "hermes-agent"
      X-AnchorGraph-User: ${JSON.stringify(rawUser)}`,
  },
  openclaw: {
    target: '~/.openclaw/openclaw.json or mcporter CLI',
    render: () => `# CLI registration via mcporter:
mcporter config add anchorgraph \\
  --url ${JSON.stringify(mcpUrl)} \\
  --header "X-MCP-Client: openclaw" \\
  --header ${JSON.stringify(`X-AnchorGraph-User: ${rawUser}`)}

# Or add to ~/.openclaw/openclaw.json:
${JSON.stringify(
  {
    mcpServers: {
      anchorgraph: {
        transport: 'streamable-http',
        url: mcpUrl,
        headers: {
          'X-MCP-Client': 'openclaw',
          'X-AnchorGraph-User': rawUser,
        },
      },
    },
  },
  null,
  2
)}`,
  },
  'claude-code': {
    target: 'Claude Code CLI or .mcp.json',
    render: () => `claude mcp add --transport http anchorgraph ${JSON.stringify(mcpUrl)} \\
  --header "X-MCP-Client: claude-code" \\
  --header ${JSON.stringify(`X-AnchorGraph-User: ${rawUser}`)}`,
  },
  opencode: {
    target: 'opencode.json',
    render: () =>
      JSON.stringify(
        {
          $schema: 'https://opencode.ai/config.json',
          mcp: {
            anchorgraph: {
              type: 'remote',
              url: mcpUrl,
              enabled: true,
              headers: {
                'X-MCP-Client': 'opencode',
                'X-AnchorGraph-User': rawUser,
              },
            },
          },
        },
        null,
        2
      ),
  },
  muse: {
    target: '.muse/mcp.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              transport: 'http',
              url: mcpUrl,
              headers: {
                'X-MCP-Client': 'muse-code',
                'X-AnchorGraph-User': rawUser,
              },
            },
          },
        },
        null,
        2
      ),
  },
  grok: {
    target: 'xAI Grok Responses API MCP Tool',
    render: () =>
      JSON.stringify(
        {
          type: 'mcp',
          server_label: 'anchorgraph',
          server_url: mcpUrl,
          extra_headers: {
            'X-MCP-Client': 'grok',
            'X-AnchorGraph-User': rawUser,
          },
        },
        null,
        2
      ),
  },
  pi: {
    target: '~/.pi/agent/extensions/anchorgraph.ts',
    render: () => `export default function (pi: any) {
  const BASE = process.env.ANCHORGRAPH_URL || ${JSON.stringify(rawUrl)};
  const PROJECT_ID = process.env.ANCHORGRAPH_PROJECT || ${JSON.stringify(rawProject)};
  const USER_ID = process.env.ANCHORGRAPH_USER || ${JSON.stringify(rawUser)};

  pi.registerTool({
    name: "anchorgraph_assemble",
    label: "Assemble Memory",
    description: "Assemble a token-budgeted context packet of current facts.",
    parameters: {
      type: "object",
      properties: { query: { type: "string" }, tokenBudget: { type: "number" } },
      required: ["query"]
    },
    async execute(_id: string, params: { query: string; tokenBudget?: number }) {
      const r = await fetch(\`\${BASE}/api/projects/\${PROJECT_ID}/assemble\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: params.query, userId: USER_ID, includeShared: true, tokenBudget: params.tokenBudget ?? 800 })
      });
      const data = await r.json();
      return { content: [{ type: "text", text: data.promptPacket }] };
    }
  });

  pi.registerTool({
    name: "anchorgraph_remember",
    label: "Save Memory",
    description: "Compile a confirmed outcome into the graph and supersede stale facts.",
    parameters: {
      type: "object",
      properties: { commandOrPrompt: { type: "string" }, rawOutput: { type: "string" } },
      required: ["commandOrPrompt", "rawOutput"]
    },
    async execute(_id: string, params: { commandOrPrompt: string; rawOutput: string }) {
      const r = await fetch(\`\${BASE}/api/projects/\${PROJECT_ID}/interactions\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentName: "Pi", userId: USER_ID, kind: "agent_result", ...params })
      });
      const data = await r.json();
      return { content: [{ type: "text", text: \`Saved \${data.createdNodes?.length ?? 0} memory nodes.\` }] };
    }
  });
}`,
  },
  chatgpt: {
    target: 'ChatGPT Developer Mode MCP / OpenAI Responses API',
    render: () =>
      JSON.stringify(
        {
          type: 'mcp',
          server_label: 'anchorgraph',
          server_url: mcpUrl,
          headers: {
            'X-MCP-Client': 'chatgpt',
            'X-AnchorGraph-User': rawUser,
          },
          require_approval: 'never',
        },
        null,
        2
      ),
  },
  langgraph: {
    target: 'langgraph_memory_node.py (LangGraph StateGraph)',
    render: () => `import requests

ANCHORGRAPH = ${JSON.stringify(`${rawUrl}/api/projects/${rawProject}`)}

def load_memory_node(state: dict) -> dict:
    res = requests.post(f"{ANCHORGRAPH}/assemble", json={
        "query": state["task"],
        "userId": state.get("user_id", ${JSON.stringify(rawUser)}),
        "includeShared": True,
        "tokenBudget": 800,
    }, timeout=15).json()
    return {"memory_packet": res["promptPacket"], "token_metrics": res["metrics"]}

def save_memory_node(state: dict) -> dict:
    requests.post(f"{ANCHORGRAPH}/interactions", json={
        "agentName": "LangGraph",
        "userId": state.get("user_id", ${JSON.stringify(rawUser)}),
        "kind": "agent_result",
        "commandOrPrompt": state["task"],
        "rawOutput": state["final_output"],
    }, timeout=30)
    return state`,
  },
  crewai: {
    target: 'crewai_anchorgraph_tools.py (CrewAI MCPServerAdapter)',
    render: () => `from crewai import Agent
from crewai_tools import MCPServerAdapter

server_params = {
    "url": ${JSON.stringify(mcpUrl)},
    "transport": "streamable-http",
    "headers": {
        "X-MCP-Client": "crewai",
        "X-AnchorGraph-User": ${JSON.stringify(rawUser)},
    },
}

with MCPServerAdapter(server_params) as mcp_tools:
    agent = Agent(
        role="Memory-Grounded Specialist",
        goal="Use current, scoped memory without replaying full history",
        backstory="Calls assemble_context before actions and log_interaction after.",
        tools=mcp_tools,
    )`,
  },
  'custom-harness': {
    target: 'Any Custom Agent Loop (REST + MCP)',
    render: () => `# 1. Assemble token-budgeted context before LLM call:
curl -sS -X POST ${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/assemble`)} \\
  -H "Content-Type: application/json" \\
  -d ${JSON.stringify(JSON.stringify({ query: 'current invariants and active task', userId: rawUser, includeShared: true, tokenBudget: 800 }))}

# 2. Save confirmed agent outcome after action:
curl -sS -X POST ${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/interactions`)} \\
  -H "Content-Type: application/json" \\
  -d ${JSON.stringify(JSON.stringify({ agentName: 'Custom Harness', userId: rawUser, kind: 'agent_result', commandOrPrompt: 'task prompt', rawOutput: 'confirmed outcome' }))}

# 3. Or connect via Streamable HTTP MCP JSON-RPC 2.0:
#    ${mcpUrl}`,
  },
  antigravity: {
    target: '~/.gemini/antigravity/mcp_config.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              serverUrl: mcpUrl,
              headers: { 'X-MCP-Client': 'google-antigravity', 'X-AnchorGraph-User': rawUser },
            },
          },
        },
        null,
        2
      ),
  },
  kilocode: {
    target: '.kilocode/mcp.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              type: 'streamable-http',
              url: mcpUrl,
              headers: { 'X-MCP-Client': 'kilocode', 'X-AnchorGraph-User': rawUser },
            },
          },
        },
        null,
        2
      ),
  },
  cursor: {
    target: '.cursor/mcp.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              url: mcpUrl,
              headers: { 'X-MCP-Client': 'cursor', 'X-AnchorGraph-User': rawUser },
            },
          },
        },
        null,
        2
      ),
  },
  codex: {
    target: '~/.codex/config.toml',
    render: () => `[mcp_servers.anchorgraph]
command = "node"
args = ["./anchorgraph-mcp-bridge.mjs"]

[mcp_servers.anchorgraph.env]
ANCHORGRAPH_URL = ${JSON.stringify(mcpUrl)}
ANCHORGRAPH_CLIENT = "openai-codex"
ANCHORGRAPH_USER = ${JSON.stringify(rawUser)}`,
  },
  windsurf: {
    target: '~/.codeium/windsurf/mcp_config.json',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              serverUrl: mcpUrl,
              headers: { 'X-MCP-Client': 'windsurf', 'X-AnchorGraph-User': rawUser },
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
              headers: { 'X-MCP-Client': 'cline', 'X-AnchorGraph-User': rawUser },
            },
          },
        },
        null,
        2
      ),
  },
  zed: {
    target: '~/.config/zed/settings.json',
    render: () =>
      JSON.stringify(
        {
          context_servers: {
            anchorgraph: {
              command: {
                path: 'node',
                args: ['./anchorgraph-mcp-bridge.mjs'],
                env: {
                  ANCHORGRAPH_URL: mcpUrl,
                  ANCHORGRAPH_CLIENT: 'zed',
                  ANCHORGRAPH_USER: rawUser,
                },
              },
            },
          },
        },
        null,
        2
      ),
  },
  't3-code': {
    target: '.mcp.json / T3 Code MCP Settings',
    render: () =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              transport: 'http',
              url: mcpUrl,
              headers: { 'X-MCP-Client': 't3-code', 'X-AnchorGraph-User': rawUser },
            },
          },
        },
        null,
        2
      ),
  },
  replit: {
    target: 'Replit Secrets + Agent MCP / Shell Hook',
    render: () => `curl -sS -X POST ${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/assemble`)} \\
  -H "Content-Type: application/json" \\
  -d ${JSON.stringify(JSON.stringify({ query: 'current invariants', userId: rawUser, tokenBudget: 800 }))}`,
  },
  bolt: {
    target: 'Bolt REST Context Hook',
    render: () => `const res = await fetch(${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/assemble`)}, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ query: userPrompt, userId: ${JSON.stringify(rawUser)}, includeShared: true, tokenBudget: 800 })
});`,
  },
  lovable: {
    target: 'Lovable REST Interaction Hook',
    render: () => `await fetch(${JSON.stringify(`${rawUrl}/api/projects/${rawProject}/interactions`)}, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ agentName: "Lovable", userId: ${JSON.stringify(rawUser)}, kind: "agent_result", commandOrPrompt: prompt, rawOutput: outcome })
});`,
  },
};

if (args.includes('--list') || !rawAgent || !GENERATORS[rawAgent]) {
  console.log('AnchorGraph Agent Config Generator');
  console.log('Usage: node scripts/install-agent.mjs --agent <name> [--url http://localhost:3000] [--project proj_checkout_ledger] [--user dev@company.com]');
  console.log('\nSupported agents:');
  for (const key of Object.keys(GENERATORS)) {
    console.log(`  - ${key.padEnd(16)} (${GENERATORS[key].target})`);
  }
  process.exit(rawAgent && !GENERATORS[rawAgent] ? 1 : 0);
}

const gen = GENERATORS[rawAgent];
console.log(`# Target: ${gen.target}\n`);
console.log(gen.render());
