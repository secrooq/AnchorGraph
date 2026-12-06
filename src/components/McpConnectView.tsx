import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Cpu, Download, Play, Terminal } from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestamp } from '../lib/graphMeta';
import type { LlmProviderStatus, McpAuditLog, Project } from '../types';

interface McpConnectViewProps {
  project: Project;
  users: string[];
  activeUserScope: string;
  mcpLogs: McpAuditLog[];
  onRefreshGraph: () => Promise<void>;
}

type ClientId =
  | 'antigravity'
  | 'hermes'
  | 'openclaw'
  | 'claude'
  | 'opencode'
  | 'muse'
  | 'grok'
  | 'pi'
  | 'chatgpt'
  | 'langgraph'
  | 'crewai'
  | 'custom'
  | 'kilocode'
  | 'cursor'
  | 'codex'
  | 'windsurf'
  | 'cline'
  | 'zed'
  | 't3code'
  | 'replit'
  | 'bolt'
  | 'lovable';

interface AgentConnectorMeta {
  id: ClientId;
  name: string;
  transport:
    | 'MCP HTTP'
    | 'MCP YAML'
    | 'MCP Stdio/HTTP'
    | 'MCP TOML'
    | 'xAI Remote MCP'
    | 'Pi Extension'
    | 'ChatGPT MCP / Action'
    | 'Python StateGraph'
    | 'CrewAI Tool / MCP'
    | 'REST + MCP SDK'
    | 'REST + Prompt API';
  fileHint: string;
  cliHint: string;
  note: string;
  buildConfig: (mcpUrl: string, apiBase: string, projectId: string, userId: string) => string;
}

const AGENT_CONNECTORS: AgentConnectorMeta[] = [
  {
    id: 'antigravity',
    name: 'Google Antigravity',
    transport: 'MCP HTTP',
    fileHint: '~/.gemini/antigravity/mcp_config.json',
    cliHint: 'node scripts/install-agent.mjs --agent antigravity',
    note: 'Add to Antigravity MCP Servers settings. Antigravity calls assemble_context before edits and log_interaction after confirmed outcomes.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              serverUrl: mcpUrl,
              headers: {
                'X-MCP-Client': 'google-antigravity',
                'X-AnchorGraph-User': userId,
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'hermes',
    name: 'Hermes',
    transport: 'MCP YAML',
    fileHint: '~/.hermes/config.yaml',
    cliHint: 'node scripts/install-agent.mjs --agent hermes',
    note: 'Add under mcp_servers in ~/.hermes/config.yaml for Nous Hermes Agent. Supports native Streamable HTTP or the local stdio bridge.',
    buildConfig: (mcpUrl, _api, _pid, userId) => `# ~/.hermes/config.yaml (Streamable HTTP MCP)
mcp_servers:
  anchorgraph:
    url: "${mcpUrl}"
    headers:
      X-MCP-Client: "hermes-agent"
      X-AnchorGraph-User: "${userId}"

# Optional stdio fallback (after downloading anchorgraph-mcp-bridge.mjs):
# mcp_servers:
#   anchorgraph:
#     command: "node"
#     args: ["./anchorgraph-mcp-bridge.mjs"]
#     env:
#       ANCHORGRAPH_URL: "${mcpUrl}"
#       ANCHORGRAPH_CLIENT: "hermes-agent"
#       ANCHORGRAPH_USER: "${userId}"`,
  },
  {
    id: 'openclaw',
    name: 'OpenClaw',
    transport: 'MCP Stdio/HTTP',
    fileHint: '~/.openclaw/openclaw.json · mcporter',
    cliHint: 'node scripts/install-agent.mjs --agent openclaw',
    note: 'Register AnchorGraph as an OpenClaw MCP server via mcporter or ~/.openclaw/openclaw.json so every OpenClaw channel shares isolated permanent memory.',
    buildConfig: (mcpUrl, _api, _pid, userId) => `# Option 1: Register via OpenClaw / mcporter CLI
mcporter config add anchorgraph \\
  --url "${mcpUrl}" \\
  --header "X-MCP-Client: openclaw" \\
  --header "X-AnchorGraph-User: ${userId}"

# Option 2: ~/.openclaw/openclaw.json (mcpServers block)
${JSON.stringify(
  {
    mcpServers: {
      anchorgraph: {
        transport: 'streamable-http',
        url: mcpUrl,
        headers: {
          'X-MCP-Client': 'openclaw',
          'X-AnchorGraph-User': userId,
        },
      },
    },
  },
  null,
  2
)}`,
  },
  {
    id: 'claude',
    name: 'Claude Code',
    transport: 'MCP Stdio/HTTP',
    fileHint: '.mcp.json or claude mcp add',
    cliHint: 'node scripts/install-agent.mjs --agent claude-code',
    note: 'Run the CLI command in your project root, or commit .mcp.json so every developer scopes memory via their own user ID.',
    buildConfig: (mcpUrl, _api, _pid, userId) => `# Option 1: Claude Code CLI (HTTP transport)
claude mcp add --transport http anchorgraph "${mcpUrl}" \\
  --header "X-MCP-Client: claude-code" \\
  --header "X-AnchorGraph-User: ${userId}"

# Option 2: .mcp.json (stdio bridge)
${JSON.stringify(
  {
    mcpServers: {
      anchorgraph: {
        command: 'node',
        args: ['./anchorgraph-mcp-bridge.mjs'],
        env: {
          ANCHORGRAPH_URL: mcpUrl,
          ANCHORGRAPH_CLIENT: 'claude-code',
          ANCHORGRAPH_USER: userId,
        },
      },
    },
  },
  null,
  2
)}`,
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    transport: 'MCP HTTP',
    fileHint: 'opencode.json (project root or ~/.config/opencode/)',
    cliHint: 'node scripts/install-agent.mjs --agent opencode',
    note: 'Drop into opencode.json at your repository root or ~/.config/opencode/opencode.json to connect OpenCode via remote MCP.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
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
                'X-AnchorGraph-User': userId,
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'muse',
    name: 'Muse AI / Muse Code',
    transport: 'MCP Stdio/HTTP',
    fileHint: '.muse/mcp.json or Muse MCP Settings',
    cliHint: 'node scripts/install-agent.mjs --agent muse',
    note: 'Connect Muse AI Agent / Muse Code using Streamable HTTP MCP (or the downloaded Node stdio bridge if running local-only).',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              transport: 'http',
              url: mcpUrl,
              headers: {
                'X-MCP-Client': 'muse-code',
                'X-AnchorGraph-User': userId,
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'grok',
    name: 'Grok',
    transport: 'xAI Remote MCP',
    fileHint: 'xAI Responses API / Grok CLI MCP tool',
    cliHint: 'node scripts/install-agent.mjs --agent grok',
    note: 'Attach AnchorGraph to xAI Grok via Remote MCP tools (requires publicly reachable URL or tunnel + MCP_API_TOKEN) or call /assemble before Grok requests.',
    buildConfig: (mcpUrl, apiBase, projectId, userId) => `// xAI Grok API — Native Remote MCP Tool
const response = await fetch("https://api.x.ai/v1/responses", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": \`Bearer \${process.env.XAI_API_KEY}\`
  },
  body: JSON.stringify({
    model: "grok-3",
    input: userPrompt,
    tools: [
      {
        type: "mcp",
        server_label: "anchorgraph",
        server_url: "${mcpUrl}",
        extra_headers: {
          "X-MCP-Client": "grok",
          "X-AnchorGraph-User": "${userId}",
          "Authorization": \`Bearer \${process.env.MCP_API_TOKEN ?? ""}\`
        }
      }
    ]
  })
});

// Localhost alternative: fetch "${apiBase}/api/projects/${projectId}/assemble" and prepend promptPacket to Grok system prompt.`,
  },
  {
    id: 'pi',
    name: 'Pi',
    transport: 'Pi Extension',
    fileHint: '~/.pi/agent/extensions/anchorgraph.ts',
    cliHint: 'node scripts/install-agent.mjs --agent pi',
    note: 'Drop into ~/.pi/agent/extensions/anchorgraph.ts (or .pi/extensions/) so Pi Coding Agent gains native assemble_context and log_interaction tools.',
    buildConfig: (_mcpUrl, apiBase, projectId, userId) => `// ~/.pi/agent/extensions/anchorgraph.ts — Pi Coding Agent Extension
export default function (pi: any) {
  const BASE = process.env.ANCHORGRAPH_URL || "${apiBase}";
  const PROJECT_ID = process.env.ANCHORGRAPH_PROJECT || "${projectId}";
  const USER_ID = process.env.ANCHORGRAPH_USER || "${userId}";

  pi.registerTool({
    name: "anchorgraph_assemble",
    label: "Assemble Memory",
    description: "Fetch a token-budgeted context packet of current facts before coding.",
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
    description: "Archive a confirmed outcome and supersede stale facts in the graph.",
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
      return { content: [{ type: "text", text: \`Saved \${data.createdNodes?.length ?? 0} nodes.\` }] };
    }
  });
}`,
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    transport: 'ChatGPT MCP / Action',
    fileHint: 'ChatGPT Developer Mode MCP / OpenAI Responses API',
    cliHint: 'node scripts/install-agent.mjs --agent chatgpt',
    note: 'Connect ChatGPT (Developer Mode Remote MCP connector or Custom GPT Action) or the OpenAI Responses API to read and update per-user permanent memory.',
    buildConfig: (mcpUrl, apiBase, projectId, userId) => `// Option 1: ChatGPT Developer Mode / Connectors → Add Remote MCP Server
// Server URL: ${mcpUrl}
// Headers: X-MCP-Client: chatgpt, X-AnchorGraph-User: ${userId}

// Option 2: OpenAI Responses API with Remote MCP tool
import OpenAI from "openai";
const client = new OpenAI();

const response = await client.responses.create({
  model: "gpt-4.1",
  input: userPrompt,
  tools: [
    {
      type: "mcp",
      server_label: "anchorgraph",
      server_url: "${mcpUrl}",
      headers: {
        "X-MCP-Client": "chatgpt",
        "X-AnchorGraph-User": "${userId}",
        "Authorization": \`Bearer \${process.env.MCP_API_TOKEN ?? ""}\`
      },
      require_approval: "never"
    }
  ]
});

// Option 3: Custom GPT Action OpenAPI endpoint -> POST ${apiBase}/api/projects/${projectId}/assemble`,
  },
  {
    id: 'langgraph',
    name: 'LangGraph',
    transport: 'Python StateGraph',
    fileHint: 'langgraph_memory_node.py',
    cliHint: 'node scripts/install-agent.mjs --agent langgraph',
    note: 'Add a lightweight pre-call retrieve node and post-call commit node to any LangGraph StateGraph to keep state compact across long multi-agent runs.',
    buildConfig: (_mcpUrl, apiBase, projectId, userId) => `# LangGraph StateGraph Permanent Memory Nodes
import requests

ANCHORGRAPH = "${apiBase}/api/projects/${projectId}"

def load_memory_node(state: dict) -> dict:
    res = requests.post(f"{ANCHORGRAPH}/assemble", json={
        "query": state["task"],
        "userId": state.get("user_id", "${userId}"),
        "includeShared": True,
        "tokenBudget": 800,
    }, timeout=15).json()
    return {"memory_packet": res["promptPacket"], "token_metrics": res["metrics"]}

def save_memory_node(state: dict) -> dict:
    requests.post(f"{ANCHORGRAPH}/interactions", json={
        "agentName": "LangGraph",
        "userId": state.get("user_id", "${userId}"),
        "kind": "agent_result",
        "commandOrPrompt": state["task"],
        "rawOutput": state["final_output"],
    }, timeout=30)
    return state

# Wire into StateGraph:
# graph.add_node("load_memory", load_memory_node)
# graph.add_node("save_memory", save_memory_node)`,
  },
  {
    id: 'crewai',
    name: 'CrewAI',
    transport: 'CrewAI Tool / MCP',
    fileHint: 'crewai_anchorgraph_tools.py',
    cliHint: 'node scripts/install-agent.mjs --agent crewai',
    note: 'Attach AnchorGraph directly to CrewAI agents via native MCPServerAdapter or custom BaseTool wrappers so every crew member shares fresh, scoped facts.',
    buildConfig: (mcpUrl, apiBase, projectId, userId) => `# Option 1: CrewAI Native Streamable HTTP MCP Adapter
from crewai import Agent
from crewai_tools import MCPServerAdapter

server_params = {
    "url": "${mcpUrl}",
    "transport": "streamable-http",
    "headers": {
        "X-MCP-Client": "crewai",
        "X-AnchorGraph-User": "${userId}",
    },
}

with MCPServerAdapter(server_params) as mcp_tools:
    engineer = Agent(
        role="Systems Architect",
        goal="Execute tasks using compact, up-to-date project memory",
        backstory="Always calls assemble_context before acting and log_interaction after.",
        tools=mcp_tools,
    )

# Option 2: Direct REST endpoint for CrewAI custom tools:
# POST ${apiBase}/api/projects/${projectId}/assemble`,
  },
  {
    id: 'custom',
    name: 'Custom Harness',
    transport: 'REST + MCP SDK',
    fileHint: 'Any TypeScript, Python, Go, or Rust Agent Loop',
    cliHint: 'node scripts/install-agent.mjs --agent custom-harness',
    note: 'Wrap any custom agent harness, LangGraph, CrewAI, or internal AI workflow in 2 HTTP calls: /assemble before the model call, /interactions after confirmed actions.',
    buildConfig: (mcpUrl, apiBase, projectId, userId) => `// Drop-in Memory Wrapper for Any Custom Agent Harness (TS / JS)
const ANCHORGRAPH = "${apiBase}";
const PROJECT_ID = "${projectId}";

// 1. Before every LLM call: assemble ONLY current, user-scoped memories within budget
export async function getMemoryPacket(query: string, userId = "${userId}", tokenBudget = 800) {
  const res = await fetch(\`\${ANCHORGRAPH}/api/projects/\${PROJECT_ID}/assemble\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, userId, includeShared: true, tokenBudget })
  });
  const { promptPacket, metrics } = await res.json();
  return { promptPacket, metrics };
}

// 2. After every confirmed agent action: compile into permanent graph & supersede stale facts
export async function saveAgentOutcome(prompt: string, outcome: string, userId = "${userId}", agentName = "Custom Harness") {
  await fetch(\`\${ANCHORGRAPH}/api/projects/\${PROJECT_ID}/interactions\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agentName, userId, kind: "agent_result", commandOrPrompt: prompt, rawOutput: outcome })
  });
}

// Or connect any custom MCP client directly to Streamable HTTP JSON-RPC 2.0:
// POST ${mcpUrl}  (Headers: X-MCP-Client, X-AnchorGraph-User)`,
  },
  {
    id: 'kilocode',
    name: 'Kilo Code',
    transport: 'MCP Stdio/HTTP',
    fileHint: '.kilocode/mcp.json',
    cliHint: 'node scripts/install-agent.mjs --agent kilocode',
    note: 'Place in .kilocode/mcp.json in your workspace root so Kilo Code reads and updates the same identity-scoped graph.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              type: 'streamable-http',
              url: mcpUrl,
              headers: {
                'X-MCP-Client': 'kilocode',
                'X-AnchorGraph-User': userId,
              },
              alwaysAllow: ['assemble_context', 'get_onboarding_brief'],
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'cursor',
    name: 'Cursor',
    transport: 'MCP HTTP',
    fileHint: '.cursor/mcp.json',
    cliHint: 'node scripts/install-agent.mjs --agent cursor',
    note: 'Add to .cursor/mcp.json (project-scoped) or ~/.cursor/mcp.json (global) so Cursor Composer stays grounded in current facts.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              url: mcpUrl,
              headers: {
                'X-MCP-Client': 'cursor',
                'X-AnchorGraph-User': userId,
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    transport: 'MCP TOML',
    fileHint: '~/.codex/config.toml',
    cliHint: 'node scripts/install-agent.mjs --agent codex',
    note: 'Register AnchorGraph in OpenAI Codex CLI config.toml using the downloaded stdio bridge (or native HTTP transport).',
    buildConfig: (mcpUrl, _api, _pid, userId) => `[mcp_servers.anchorgraph]
command = "node"
args = ["./anchorgraph-mcp-bridge.mjs"]

[mcp_servers.anchorgraph.env]
ANCHORGRAPH_URL = "${mcpUrl}"
ANCHORGRAPH_CLIENT = "openai-codex"
ANCHORGRAPH_USER = "${userId}"`,
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    transport: 'MCP HTTP',
    fileHint: '~/.codeium/windsurf/mcp_config.json',
    cliHint: 'node scripts/install-agent.mjs --agent windsurf',
    note: 'Add to Windsurf Cascade MCP configuration to share current invariants and prevent stale facts across sessions.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              serverUrl: mcpUrl,
              headers: {
                'X-MCP-Client': 'windsurf',
                'X-AnchorGraph-User': userId,
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'cline',
    name: 'Cline',
    transport: 'MCP Stdio/HTTP',
    fileHint: 'cline_mcp_settings.json',
    cliHint: 'node scripts/install-agent.mjs --agent cline',
    note: 'Open Cline → MCP Servers → Configure MCP Servers and add this entry to auto-approve read-only context assembly.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              type: 'streamableHttp',
              url: mcpUrl,
              headers: {
                'X-MCP-Client': 'cline',
                'X-AnchorGraph-User': userId,
              },
              autoApprove: ['assemble_context', 'get_onboarding_brief'],
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'zed',
    name: 'Zed',
    transport: 'MCP Stdio/HTTP',
    fileHint: '~/.config/zed/settings.json',
    cliHint: 'node scripts/install-agent.mjs --agent zed',
    note: 'Add under "context_servers" in Zed settings.json using the lightweight local bridge script.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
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
                  ANCHORGRAPH_USER: userId,
                },
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 't3code',
    name: 'T3 Code',
    transport: 'MCP Stdio/HTTP',
    fileHint: 't3-code MCP settings / .mcp.json',
    cliHint: 'node scripts/install-agent.mjs --agent t3-code',
    note: 'Connect T3 Code via standard Streamable HTTP MCP or the local Node stdio bridge with user-scoped headers.',
    buildConfig: (mcpUrl, _api, _pid, userId) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              transport: 'http',
              url: mcpUrl,
              headers: {
                'X-MCP-Client': 't3-code',
                'X-AnchorGraph-User': userId,
              },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: 'replit',
    name: 'Replit',
    transport: 'REST + Prompt API',
    fileHint: 'Replit Secrets + Agent MCP / Shell Hook',
    cliHint: 'node scripts/install-agent.mjs --agent replit',
    note: 'Store ANCHORGRAPH_URL in Replit Secrets. Call /assemble before Replit Agent tasks or attach via Replit MCP HTTP connector.',
    buildConfig: (mcpUrl, apiBase, projectId, userId) => `# Replit Shell / Agent Context Assembly Hook
curl -sS -X POST "${apiBase}/api/projects/${projectId}/assemble" \\
  -H "Content-Type: application/json" \\
  -d '{"query":"current auth & database invariants","userId":"${userId}","tokenBudget":800}'

# Or connect Replit MCP Client directly to:
# ${mcpUrl}`,
  },
  {
    id: 'bolt',
    name: 'Bolt',
    transport: 'REST + Prompt API',
    fileHint: 'Bolt Knowledge / REST Context API',
    cliHint: 'node scripts/install-agent.mjs --agent bolt',
    note: 'Use the REST /assemble endpoint in Bolt projects or paste a token-budgeted Context Packet directly into Bolt system instructions.',
    buildConfig: (_mcpUrl, apiBase, projectId, userId) => `// Fetch compact current memories for any user inside your Bolt app or build hook
const res = await fetch("${apiBase}/api/projects/${projectId}/assemble", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    query: userPrompt,
    userId: "${userId}",
    includeShared: true,
    tokenBudget: 800
  })
});
const { promptPacket, metrics } = await res.json();`,
  },
  {
    id: 'lovable',
    name: 'Lovable',
    transport: 'REST + Prompt API',
    fileHint: 'Lovable Knowledge / Edge Function Client',
    cliHint: 'node scripts/install-agent.mjs --agent lovable',
    note: 'Integrate AnchorGraph into Lovable apps (or Lovable project knowledge) by storing each user interaction and assembling per-user context.',
    buildConfig: (_mcpUrl, apiBase, projectId, userId) => `// Store confirmed user/agent turn scoped by userId in Lovable
await fetch("${apiBase}/api/projects/${projectId}/interactions", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    agentName: "Lovable",
    userId: "${userId}",
    kind: "agent_result",
    commandOrPrompt: prompt,
    rawOutput: confirmedOutcome
  })
});`,
  },
];

interface RpcPreset {
  id: string;
  label: string;
  payload: (projectId: string, userId: string) => Record<string, unknown>;
}

const RPC_PRESETS: RpcPreset[] = [
  {
    id: 'assemble_context',
    label: 'assemble_context',
    payload: (projectId, userId) => ({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'assemble_context',
        arguments: {
          projectId,
          userId,
          query: 'idempotency advisory lock webhook retry',
          includeShared: true,
          tokenBudget: 600,
          synthesize: false,
        },
      },
    }),
  },
  {
    id: 'log_interaction',
    label: 'log_interaction',
    payload: (projectId, userId) => ({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'log_interaction',
        arguments: {
          projectId,
          userId,
          agentName: 'Hermes',
          kind: 'agent_result',
          commandOrPrompt: 'Add dead-letter queue retry backoff to Stripe webhook worker',
          rawOutput:
            'Modified src/routes/stripeWebhook.ts to enqueue failed ledger events into src/workers/dlqRetry.ts with exponential backoff (1s, 4s, 16s, max 5 attempts) while keeping pg_advisory_xact_lock idempotency.',
        },
      },
    }),
  },
  {
    id: 'tools_list',
    label: 'tools/list',
    payload: () => ({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
  },
  {
    id: 'onboarding',
    label: 'get_onboarding_brief',
    payload: (projectId, userId) => ({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'get_onboarding_brief',
        arguments: {
          projectId,
          userId,
          targetAgent: 'OpenCode',
          focusArea: 'Webhook processing & ledger invariants',
        },
      },
    }),
  },
];

export const McpConnectView: React.FC<McpConnectViewProps> = ({
  project,
  users,
  activeUserScope,
  mcpLogs,
  onRefreshGraph,
}) => {
  const effectiveUser =
    activeUserScope === 'all'
      ? (users.find((u) => u !== 'org-shared') ?? 'org-shared')
      : activeUserScope;

  const [selectedClient, setSelectedClient] = useState<ClientId>('antigravity');
  const [configUser, setConfigUser] = useState<string>(effectiveUser);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [copiedSelfHost, setCopiedSelfHost] = useState(false);

  const [selectedPreset, setSelectedPreset] = useState<string>('assemble_context');
  const [rpcClientName, setRpcClientName] = useState('google-antigravity');
  const [rpcPayloadText, setRpcPayloadText] = useState(() =>
    JSON.stringify(RPC_PRESETS[0].payload(project.id, effectiveUser), null, 2)
  );
  const [rpcResponseText, setRpcResponseText] = useState<string>('');
  const [rpcRunning, setRpcRunning] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<LlmProviderStatus | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getProviders()
      .then((res) => {
        if (active) setProviderStatus(res);
      })
      .catch(() => {
        // Ignore non-critical status fetch errors
      });
    return () => {
      active = false;
    };
  }, []);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const mcpUrl = `${origin}/mcp?projectId=${project.id}`;
  const bridgeDownloadUrl = `/api/mcp/bridge-script?projectId=${encodeURIComponent(project.id)}&userId=${encodeURIComponent(configUser)}`;

  const activeConnector = useMemo(
    () => AGENT_CONNECTORS.find((c) => c.id === selectedClient) ?? AGENT_CONNECTORS[0],
    [selectedClient]
  );

  const configSnippet = useMemo(
    () => activeConnector.buildConfig(mcpUrl, origin, project.id, configUser),
    [activeConnector, mcpUrl, origin, project.id, configUser]
  );

  const selfHostCommands = `# 1. Self-host on Docker, VPS, Fly.io, Railway, or local Node 22+
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
cp .env.example .env
# Set ANY ONE AI provider key (OpenAI, Gemini, Vertex, Bedrock, Groq, OpenRouter,
# DeepSeek, Cloudflare Workers AI, Ollama) — or none for zero-key SQLite hybrid retrieval.
docker compose up -d

# 2. Deploy on Cloudflare (Workers Edge Auth Gateway + Cloudflare Tunnel / Containers)
npx wrangler secret put ANCHORGRAPH_ORIGIN
npx wrangler secret put MCP_API_TOKEN
npx wrangler deploy

# 3. Connect your agent or install silent background auto-capture hooks
${activeConnector.cliHint} --project ${project.id} --user "${configUser}"
node scripts/anchorgraph-cli.mjs install-hooks --agent claude-code --project ${project.id} --user "${configUser}"

# 4. Run reproducible FTS5 BM25 + Vector + Graph token-reduction benchmark
npm run benchmark`;

  const handleSelectPreset = (presetId: string) => {
    setSelectedPreset(presetId);
    const preset = RPC_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      setRpcPayloadText(JSON.stringify(preset.payload(project.id, configUser), null, 2));
    }
  };

  const handleSendRpc = async () => {
    setRpcError(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rpcPayloadText);
    } catch {
      setRpcError('Invalid JSON payload. Fix syntax before sending.');
      return;
    }

    setRpcRunning(true);
    try {
      const response = await api.callMcpRpc(
        project.id,
        parsed,
        rpcClientName.trim() || 'mcp-playground',
        configUser
      );
      setRpcResponseText(JSON.stringify(response, null, 2));
      await onRefreshGraph();
    } catch (err) {
      setRpcError(err instanceof Error ? err.message : 'MCP RPC request failed.');
    } finally {
      setRpcRunning(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Universal 19-Agent + Custom Harness Connector Hub */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Universal Agent Connectors ({AGENT_CONNECTORS.length} Supported Agents &amp; Custom Harnesses)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                Point Hermes, OpenClaw, Claude Code, OpenCode, Muse Code, Grok, Pi, ChatGPT, LangGraph, CrewAI, Antigravity, Cursor, or any custom harness to this self-hostable MCP &amp; REST memory layer. Every call scopes memories via <code className="font-mono text-slate-800 dark:text-slate-200">X-AnchorGraph-User</code>.
              </p>
            </div>
            <a
              href={bridgeDownloadUrl}
              download="anchorgraph-mcp-bridge.mjs"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download Stdio Bridge
            </a>
          </div>

          {/* Endpoint + Identity Scope Selector */}
          <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            <div className="md:col-span-7 px-3 py-2 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-800 dark:text-slate-200 truncate">
              {mcpUrl}
            </div>
            <div className="md:col-span-3">
              <input
                type="text"
                value={configUser}
                onChange={(e) => setConfigUser(e.target.value)}
                aria-label="User identity header for generated config"
                placeholder="user@company.dev"
                className="w-full px-3 py-2 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(mcpUrl);
                  setCopiedUrl(true);
                  setTimeout(() => setCopiedUrl(false), 1600);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Copied' : 'Copy URL'}
              </button>
            </div>
          </div>

          {/* All Supported Coding Agents & Custom Harness Grid */}
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1.5">
            {AGENT_CONNECTORS.map((agent) => {
              const active = agent.id === selectedClient;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => setSelectedClient(agent.id)}
                  className={`px-3 py-2 text-left rounded-md border text-xs transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200 dark:border-blue-500 font-semibold'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="truncate">{agent.name}</div>
                  <div className="text-[10px] font-mono opacity-65 truncate mt-0.5">{agent.transport}</div>
                </button>
              );
            })}
          </div>

          {/* Generated Config Snippet */}
          <div className="mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {activeConnector.name}
                </span>
                <span aria-hidden="true"> · </span>
                <span className="font-mono">{activeConnector.fileHint}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(configSnippet);
                  setCopiedConfig(true);
                  setTimeout(() => setCopiedConfig(false), 1600);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                {copiedConfig ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedConfig ? 'Copied Snippet' : 'Copy Config'}
              </button>
            </div>
            <pre className="p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
              {configSnippet}
            </pre>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              {activeConnector.note}
            </p>
          </div>
        </section>

        {/* Self-Host on GitHub / Docker Section */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-slate-500" />
                Self-Host From GitHub &amp; Install Into Any Agent
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Includes <code className="font-mono">Dockerfile</code>, <code className="font-mono">docker-compose.yml</code>, and <code className="font-mono">scripts/install-agent.mjs</code> so teams cloning <code className="font-mono">secrooq/AnchorGraph</code> can attach any coding or AI agent in under 60 seconds.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(selfHostCommands);
                setCopiedSelfHost(true);
                setTimeout(() => setCopiedSelfHost(false), 1600);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              {copiedSelfHost ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedSelfHost ? 'Copied Commands' : 'Copy Commands'}
            </button>
          </div>
          <pre className="mt-3 p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
            {selfHostCommands}
          </pre>
        </section>

        {/* Bring Your Own AI Provider (Server-Side .env Matrix) */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Cpu className="w-4 h-4 text-slate-500" />
                Bring Your Own AI Provider (Server-Side <code className="font-mono">.env</code>)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                AnchorGraph is model-agnostic. Configure any supported provider key in server-side <code className="font-mono">.env</code> for single-pass memory compilation and synthesis—or run with zero keys for pure deterministic SQLite graph assembly.
              </p>
            </div>
            {providerStatus && (
              <div className="text-right text-xs">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Server Engine</div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {providerStatus.activeLabel}
                  {providerStatus.activeModel ? ` · ${providerStatus.activeModel}` : ''}
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Provider</th>
                  <th className="py-2 px-4">Server Environment Variables (.env)</th>
                  <th className="py-2 pl-4 text-right">Default Model</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {(providerStatus?.supportedProviders ?? []).map((p) => {
                  const isActive = providerStatus?.activeProvider === p.id;
                  return (
                    <tr
                      key={p.id}
                      className={
                        isActive
                          ? 'bg-blue-50/50 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }
                    >
                      <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {p.label}
                        {isActive && (
                          <span className="ml-2 text-[11px] font-mono text-blue-600 dark:text-blue-400">
                            active
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {p.envVars.join(' · ')}
                      </td>
                      <td className="py-2.5 pl-4 text-right font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {p.defaultModel}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Live Interactive MCP JSON-RPC Playground */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Live MCP JSON-RPC Playground
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Invoke <code className="font-mono">POST /mcp</code> directly to inspect token-budgeted context packets or test single-pass indexing.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Client
              </label>
              <input
                type="text"
                value={rpcClientName}
                onChange={(e) => setRpcClientName(e.target.value)}
                className="w-40 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            {RPC_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 ${
                  selectedPreset === preset.id
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="flex flex-col">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  JSON-RPC Request
                </span>
                <button
                  type="button"
                  onClick={handleSendRpc}
                  disabled={rpcRunning}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
                >
                  <Play className="w-3 h-3" />
                  {rpcRunning ? 'Executing…' : 'Send RPC'}
                </button>
              </div>
              <textarea
                rows={11}
                value={rpcPayloadText}
                onChange={(e) => setRpcPayloadText(e.target.value)}
                spellCheck={false}
                className="w-full p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
              {rpcError && (
                <p className="mt-2 text-xs text-red-600 dark:text-red-400">{rpcError}</p>
              )}
            </div>

            <div className="flex flex-col">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Server Response
                </span>
                <span className="text-[11px] font-mono text-slate-400">application/json</span>
              </div>
              <pre className="flex-1 min-h-[224px] max-h-[268px] p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-auto whitespace-pre-wrap break-words">
                {rpcResponseText || 'Click "Send RPC" to test assemble_context or log_interaction live.'}
              </pre>
            </div>
          </div>
        </section>

        {/* MCP Call Audit Log Table */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              MCP Call Audit Log
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {mcpLogs.length} calls
            </span>
          </div>

          {mcpLogs.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
              No MCP requests logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/60">
                    <th className="py-2.5 px-5">Client</th>
                    <th className="py-2.5 px-4">User Scope</th>
                    <th className="py-2.5 px-4">Method / Tool</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Duration</th>
                    <th className="py-2.5 px-5 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {mcpLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-2.5 px-5 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {log.agentClient}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {log.userId}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                        {log.toolName ? `${log.method} · ${log.toolName}` : log.method}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={
                            log.status === 'ok'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-red-600 dark:text-red-400 font-medium'
                          }
                        >
                          {log.status === 'ok' ? 'Success' : 'Error'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {log.durationMs} ms
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatTimestamp(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
