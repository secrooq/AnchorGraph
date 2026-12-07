import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestamp } from '../lib/graphMeta';
import type {
  ApiTokenSummary,
  LlmProviderStatus,
  McpAuditLog,
  Project,
  UserRole,
} from '../types';

interface McpConnectViewProps {
  project: Project;
  authenticatedUserId: string;
  isAdmin: boolean;
  mcpLogs: McpAuditLog[];
  onRefreshGraph: () => Promise<void>;
}

type VerifiedClientId = 'claude' | 'cursor' | 'windsurf' | 'cline' | 'custom';

interface AgentConnectorMeta {
  id: VerifiedClientId;
  name: string;
  transport: string;
  fileHint: string;
  cliHint: string;
  note: string;
  buildConfig: (mcpUrl: string, apiBase: string, projectId: string) => string;
}

const VERIFIED_CONNECTORS: AgentConnectorMeta[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    transport: 'Streamable HTTP MCP + PostToolUse Hook',
    fileHint: '.mcp.json or claude mcp add',
    cliHint: 'node scripts/install-agent.mjs --agent claude-code',
    note: 'Verified end-to-end with Streamable HTTP MCP and optional PostToolUse auto-capture hook. Identity is derived strictly from your Bearer token on the server.',
    buildConfig: (mcpUrl) => `# Option 1: Claude Code CLI (Streamable HTTP)
export ANCHORGRAPH_TOKEN="ag_tok_your_scoped_token"
claude mcp add --transport http anchorgraph "${mcpUrl}" \\
  --header "Authorization: Bearer \${ANCHORGRAPH_TOKEN}" \\
  --header "X-MCP-Client: claude-code"

# Option 2: .mcp.json (local stdio bridge)
${JSON.stringify(
  {
    mcpServers: {
      anchorgraph: {
        command: 'node',
        args: ['./anchorgraph-mcp-bridge.mjs'],
        env: {
          ANCHORGRAPH_URL: mcpUrl,
          ANCHORGRAPH_TOKEN: '${ANCHORGRAPH_TOKEN}',
          ANCHORGRAPH_CLIENT: 'claude-code',
        },
      },
    },
  },
  null,
  2
)}`,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    transport: 'Streamable HTTP MCP + afterFileEdit Hook',
    fileHint: '.cursor/mcp.json',
    cliHint: 'node scripts/install-agent.mjs --agent cursor',
    note: 'Verified with .cursor/mcp.json and optional afterFileEdit hook. Never commit plaintext tokens to git—pass ANCHORGRAPH_TOKEN via environment variables.',
    buildConfig: (mcpUrl) =>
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
  {
    id: 'windsurf',
    name: 'Windsurf',
    transport: 'Streamable HTTP MCP',
    fileHint: '~/.codeium/windsurf/mcp_config.json',
    cliHint: 'node scripts/install-agent.mjs --agent windsurf',
    note: 'Add to Windsurf Cascade MCP configuration using your user-scoped Bearer token.',
    buildConfig: (mcpUrl) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              serverUrl: mcpUrl,
              headers: {
                Authorization: 'Bearer <YOUR_ANCHORGRAPH_TOKEN>',
                'X-MCP-Client': 'windsurf',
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
    transport: 'Streamable HTTP MCP',
    fileHint: 'cline_mcp_settings.json',
    cliHint: 'node scripts/install-agent.mjs --agent cline',
    note: 'Open Cline → MCP Servers → Configure MCP Servers and supply your scoped Bearer token.',
    buildConfig: (mcpUrl) =>
      JSON.stringify(
        {
          mcpServers: {
            anchorgraph: {
              type: 'streamableHttp',
              url: mcpUrl,
              headers: {
                Authorization: 'Bearer <YOUR_ANCHORGRAPH_TOKEN>',
                'X-MCP-Client': 'cline',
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
    id: 'custom',
    name: 'Custom Agent / SDK',
    transport: 'REST + MIT TypeScript & Python SDKs',
    fileHint: 'sdks/typescript & sdks/python (MIT licensed)',
    cliHint: 'node scripts/install-agent.mjs --agent custom',
    note: 'Embed the MIT-licensed TypeScript or Python SDK in any custom agent loop. All requests authenticate with Authorization: Bearer.',
    buildConfig: (mcpUrl, apiBase, projectId) => `// TypeScript / Node (MIT SDK or direct fetch)
const BASE = process.env.ANCHORGRAPH_URL || "${apiBase}";
const TOKEN = process.env.ANCHORGRAPH_TOKEN; // Issued via POST /api/tokens

// 1. Assemble token-budgeted context scoped strictly to TOKEN's bound identity
const res = await fetch(\`\${BASE}/api/projects/${projectId}/assemble\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": \`Bearer \${TOKEN}\`
  },
  body: JSON.stringify({ query: userPrompt, includeShared: true, tokenBudget: 800 })
});
const { promptPacket, metrics, excludedItems } = await res.json();

// 2. Archive confirmed outcome (never auto-pins invariants without human review)
await fetch(\`\${BASE}/api/projects/${projectId}/interactions\`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": \`Bearer \${TOKEN}\`
  },
  body: JSON.stringify({
    agentName: "Custom Agent / SDK",
    kind: "agent_result",
    commandOrPrompt: userPrompt,
    rawOutput: confirmedOutcome
  })
});

// Streamable HTTP MCP endpoint: POST ${mcpUrl}`,
  },
];

const PLANNED_INTEGRATIONS = [
  'OpenAI Codex CLI (TOML stdio bridge)',
  'Zed Editor (context_servers)',
  'OpenCode (remote MCP)',
  'LangGraph (Python StateGraph adapter)',
  'CrewAI (MCPServerAdapter)',
  'ChatGPT Remote MCP / Actions',
];

interface RpcPreset {
  id: string;
  label: string;
  payload: (projectId: string) => Record<string, unknown>;
}

const RPC_PRESETS: RpcPreset[] = [
  {
    id: 'assemble_context',
    label: 'assemble_context',
    payload: (projectId) => ({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'assemble_context',
        arguments: {
          projectId,
          query: 'current architecture decisions and active constraints',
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
    payload: (projectId) => ({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'log_interaction',
        arguments: {
          projectId,
          agentName: 'Claude Code',
          kind: 'agent_result',
          commandOrPrompt: 'Configure database connection pooling and API rate limits',
          rawOutput:
            'Updated src/config/db.ts to cap pool size at 20 connections with 5s idle timeout and added sliding-window rate limiting in src/middleware/rateLimit.ts. Verified integration tests pass.',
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
    payload: (projectId) => ({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'get_onboarding_brief',
        arguments: {
          projectId,
          targetAgent: 'Cursor',
          focusArea: 'Architecture invariants and recent decisions',
        },
      },
    }),
  },
];

function getSafeDisplayOrigin(): string {
  if (typeof window === 'undefined') return 'http://localhost:3000';
  const host = window.location.host || '';
  if (host.includes('ais-dev-') || host.includes('ais-pre-') || host.includes('.run.app')) {
    return 'http://localhost:3000';
  }
  return window.location.origin;
}

export const McpConnectView: React.FC<McpConnectViewProps> = ({
  project,
  authenticatedUserId,
  isAdmin,
  mcpLogs,
  onRefreshGraph,
}) => {
  const [selectedClient, setSelectedClient] = useState<VerifiedClientId>('claude');
  const [showPlanned, setShowPlanned] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [copiedSelfHost, setCopiedSelfHost] = useState(false);

  // Scoped Bearer Token Manager (Admin Only)
  const [tokens, setTokens] = useState<ApiTokenSummary[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [newTokenUser, setNewTokenUser] = useState('');
  const [newTokenLabel, setNewTokenLabel] = useState('');
  const [newTokenRole, setNewTokenRole] = useState<UserRole>('user');
  const [newTokenTtlDays, setNewTokenTtlDays] = useState<number>(90);
  const [creatingToken, setCreatingToken] = useState(false);
  const [freshPlaintextToken, setFreshPlaintextToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  // Live MCP Playground
  const [selectedPreset, setSelectedPreset] = useState<string>('assemble_context');
  const [rpcClientName, setRpcClientName] = useState('claude-code');
  const [rpcPayloadText, setRpcPayloadText] = useState(() =>
    JSON.stringify(RPC_PRESETS[0].payload(project.id), null, 2)
  );
  const [rpcResponseText, setRpcResponseText] = useState<string>('');
  const [rpcRunning, setRpcRunning] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<LlmProviderStatus | null>(null);

  useEffect(() => {
    const preset = RPC_PRESETS.find((p) => p.id === selectedPreset) ?? RPC_PRESETS[0];
    setRpcPayloadText(JSON.stringify(preset.payload(project.id), null, 2));
  }, [project.id, selectedPreset]);

  useEffect(() => {
    let active = true;
    api
      .getProviders()
      .then((res) => {
        if (active) setProviderStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setTokensLoading(true);
    api
      .listTokens()
      .then((res) => {
        if (active) setTokens(res.tokens);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setTokensLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const safeOrigin = getSafeDisplayOrigin();
  const mcpUrl = `${safeOrigin}/mcp?projectId=${project.id}`;
  const bridgeDownloadUrl = `/api/mcp/bridge-script?projectId=${encodeURIComponent(project.id)}`;

  const activeConnector = useMemo(
    () => VERIFIED_CONNECTORS.find((c) => c.id === selectedClient) ?? VERIFIED_CONNECTORS[0],
    [selectedClient]
  );

  const configSnippet = useMemo(
    () => activeConnector.buildConfig(mcpUrl, safeOrigin, project.id),
    [activeConnector, mcpUrl, safeOrigin, project.id]
  );

  const selfHostCommands = `# 1. Self-host on Docker or local Node 22+
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
cp .env.example .env
# Set ANCHORGRAPH_ADMIN_PASSWORD (or claim on first run in browser)
# Optionally set ANY ONE AI provider key — or none for zero-key SQLite hybrid retrieval.
docker compose up -d

# 2. Issue a user-scoped Bearer token in the UI above, then install your verified agent config
export ANCHORGRAPH_TOKEN="ag_tok_..."
${activeConnector.cliHint} --project ${project.id}

# 3. Run the 25-question fixed-seed eval & HTTP latency benchmark
npm run eval
npm run benchmark`;

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTokenUser.trim()) return;
    setCreatingToken(true);
    setTokenError(null);
    setFreshPlaintextToken(null);
    try {
      const res = await api.createToken({
        userId: newTokenUser.trim(),
        label: newTokenLabel.trim() || `${newTokenUser.trim()} (${newTokenRole})`,
        role: newTokenRole,
        projectId: project.id,
        expiresInDays: newTokenTtlDays,
      });
      setFreshPlaintextToken(res.token);
      setTokens((prev) => [res.summary, ...prev]);
      setNewTokenUser('');
      setNewTokenLabel('');
      await onRefreshGraph();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Unable to issue scoped API token.');
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    setTokenError(null);
    try {
      const res = await api.revokeToken(tokenId, project.id);
      setTokens((prev) => prev.map((t) => (t.id === tokenId ? res.token : t)));
      await onRefreshGraph();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : 'Unable to revoke token.');
    }
  };

  const handleSelectPreset = (presetId: string) => {
    setSelectedPreset(presetId);
    const preset = RPC_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      setRpcPayloadText(JSON.stringify(preset.payload(project.id), null, 2));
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
        rpcClientName.trim() || 'claude-code'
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
        {/* How AnchorGraph Works with AI Agents */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="pb-4 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              How AnchorGraph Works with AI Agents
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Connect any MCP-compatible coding agent or custom SDK in two calls per turn—read a budgeted packet before reasoning, save confirmed facts afterward.
            </p>
          </div>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                1. Use with AI Agents (MCP / SDK)
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Mint a user-scoped <code className="font-mono">ag_tok_*</code> token below and paste the config into Claude Code, Cursor, Windsurf, Cline, or your SDK. Before a task, the agent calls <code className="font-mono">assemble_context</code>; after finishing, it calls <code className="font-mono">log_interaction</code>.
              </p>
            </div>
            <div className="p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                2. Permanent, Versioned Memory
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Facts (<code className="font-mono">architecture</code>, <code className="font-mono">decision</code>, <code className="font-mono">file</code>, <code className="font-mono">bug</code>, <code className="font-mono">command</code>) persist in SQLite across restarts and tools. Outdated rules are marked <code className="font-mono">superseded</code> instead of polluting future prompts.
              </p>
            </div>
            <div className="p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                3. Token &amp; Cost Reduction
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Reads run locally in SQLite (zero embedding API cost) and cap context to your <code className="font-mono">tokenBudget</code> (e.g. 600–800 tok) instead of replaying full chat histories. Optional write compilation can use a low-cost Flash/mini model; net savings are tracked live in Cost &amp; ROI.
              </p>
            </div>
          </div>
        </section>

        {/* Scoped Bearer Token Manager */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Server-Enforced Scoped Bearer Tokens
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                Identity is derived strictly on the server from each client&apos;s <code className="font-mono">Authorization: Bearer</code> token (SHA-256 hashed in SQLite). Client headers like <code className="font-mono">X-AnchorGraph-User</code> are ignored so one developer or agent cannot impersonate another.
              </p>
            </div>
            <div className="text-right text-xs font-mono text-slate-500 dark:text-slate-400">
              Signed in: <span className="text-slate-900 dark:text-slate-100">{authenticatedUserId}</span>
            </div>
          </div>

          {!isAdmin ? (
            <p className="mt-4 text-xs text-slate-600 dark:text-slate-400">
              You are signed in with a user-scoped token (<code className="font-mono">{authenticatedUserId}</code>). Only workspace administrators can issue or revoke Bearer tokens.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              {tokenError && (
                <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {tokenError}
                </div>
              )}

              <form onSubmit={handleCreateToken} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Bound User Identity
                  </label>
                  <input
                    type="text"
                    required
                    value={newTokenUser}
                    onChange={(e) => setNewTokenUser(e.target.value)}
                    placeholder="dev@company.com"
                    className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Token Label
                  </label>
                  <input
                    type="text"
                    value={newTokenLabel}
                    onChange={(e) => setNewTokenLabel(e.target.value)}
                    placeholder="Laptop Claude Code"
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Role
                  </label>
                  <select
                    value={newTokenRole}
                    onChange={(e) => setNewTokenRole(e.target.value as UserRole)}
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    <option value="user">user (isolated)</option>
                    <option value="admin">admin</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Expiry TTL
                  </label>
                  <select
                    value={newTokenTtlDays}
                    onChange={(e) => setNewTokenTtlDays(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    <option value={7}>7 days</option>
                    <option value={30}>30 days</option>
                    <option value={90}>90 days</option>
                    <option value={365}>365 days</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={creatingToken || !newTokenUser.trim()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {creatingToken ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    Issue Token
                  </button>
                </div>
              </form>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Every token is shown once, stored only as a SHA-256 hash with an enforced expiry timestamp, and logged as <code className="font-mono">TOKEN_CREATED</code> / <code className="font-mono">TOKEN_REVOKED</code> in the hash-chained Audit Log.
              </p>

              {freshPlaintextToken && (
                <div className="p-3.5 rounded-md bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      Copy this token now — it is hashed in SQLite and will never be shown again:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(freshPlaintextToken);
                        setCopiedToken(true);
                        setTimeout(() => setCopiedToken(false), 1600);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-300 underline"
                    >
                      {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedToken ? 'Copied' : 'Copy Token'}
                    </button>
                  </div>
                  <code className="block p-2 rounded bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-800 font-mono text-xs text-slate-900 dark:text-slate-100 break-all">
                    {freshPlaintextToken}
                  </code>
                </div>
              )}

              {tokensLoading ? (
                <div className="text-xs text-slate-500">Loading tokens…</div>
              ) : tokens.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  No scoped API tokens issued yet. Create one above for each developer or agent harness.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3">Prefix</th>
                        <th className="py-2 px-3">Bound Identity</th>
                        <th className="py-2 px-3">Role</th>
                        <th className="py-2 px-3">Label</th>
                        <th className="py-2 px-3">Expires</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {tokens.map((tok) => {
                        const isExpired = Boolean(
                          tok.expiresAt && Date.parse(tok.expiresAt) <= Date.now()
                        );
                        return (
                          <tr key={tok.id}>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                              {tok.tokenPrefix}…
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-900 dark:text-slate-100">
                              {tok.userId}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                              {tok.role}
                            </td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-400">{tok.label}</td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {tok.expiresAt ? tok.expiresAt.slice(0, 10) : '—'}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px]">
                              {tok.revokedAt ? (
                                <span className="text-red-600 dark:text-red-400">Revoked</span>
                              ) : isExpired ? (
                                <span className="text-amber-700 dark:text-amber-400">Expired</span>
                              ) : (
                                <span className="text-emerald-700 dark:text-emerald-400">Active</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              {!tok.revokedAt && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeToken(tok.id)}
                                  className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 hover:underline"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Revoke
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 5 Verified Agent Connectors */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Verified Agent Connectors (5 Tested Integrations)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                End-to-end verified Streamable HTTP MCP and SDK configurations. Replace <code className="font-mono">http://localhost:3000</code> with your own self-hosted domain when deploying behind TLS.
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

          <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            <div className="md:col-span-10 px-3 py-2 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-800 dark:text-slate-200 truncate">
              {mcpUrl}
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

          <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {VERIFIED_CONNECTORS.map((agent) => {
              const active = agent.id === selectedClient;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => setSelectedClient(agent.id)}
                  className={`px-3 py-2.5 text-left rounded-md border text-xs transition-colors ${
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

          {/* Collapsible Planned / Unverified Community Integrations */}
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowPlanned((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            >
              {showPlanned ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              Planned / Community Integrations (Not Yet Verified End-to-End)
            </button>
            {showPlanned && (
              <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 space-y-1">
                <p>
                  Because AnchorGraph exposes standard Streamable HTTP MCP and REST JSON endpoints, these clients should work with a Bearer token, but we have not run full automated integration suites against them yet:
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-300 pt-1">
                  {PLANNED_INTEGRATIONS.map((name) => (
                    <span key={name}>· {name}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Self-Host on GitHub / Docker */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-slate-500" />
                Self-Host &amp; Reproducible Eval Suite
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Includes <code className="font-mono">Dockerfile</code>, <code className="font-mono">docker-compose.yml</code>, <code className="font-mono">npm run eval</code>, and <code className="font-mono">npm run benchmark</code>.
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

        {/* Bring Your Own AI Provider */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Cpu className="w-4 h-4 text-slate-500" />
                Bring Your Own AI Provider (Server-Side <code className="font-mono">.env</code>)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
                Configure any supported provider key in server-side <code className="font-mono">.env</code> for diff-preview extraction and grounded synthesis—or run with zero keys for pure local SQLite FTS5 + FNV-1a trigram hash retrieval.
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

        {/* Live Authenticated MCP JSON-RPC Playground */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Live Authenticated MCP JSON-RPC Playground
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Invokes <code className="font-mono">POST /mcp</code> using your active in-memory Bearer token (bound to <code className="font-mono">{authenticatedUserId}</code>).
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
                {rpcResponseText || 'Click "Send RPC" to test authenticated MCP JSON-RPC calls.'}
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
                    <th className="py-2.5 px-4">Verified Identity</th>
                    <th className="py-2.5 px-4">Method / Tool</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Duration</th>
                    <th className="py-2.5 px-5 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {mcpLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-5 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {log.agentClient}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {log.userId}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {log.method}
                        {log.toolName ? ` · ${log.toolName}` : ''}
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
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {log.durationMs} ms
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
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
