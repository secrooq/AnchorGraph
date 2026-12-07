/**
 * AnchorGraph TypeScript Client SDK (MIT Licensed)
 *
 * Authenticates via server-verified `Authorization: Bearer <token>`.
 * Identity and authorization are derived strictly on the AnchorGraph server
 * from the Bearer token — never from client-spoofable headers.
 */

export interface AnchorGraphClientOptions {
  baseUrl: string;
  projectId: string;
  /** Required scoped Bearer token (`ag_tok_...` or admin token) issued by AnchorGraph. */
  apiToken: string;
  defaultAgentName?: string;
}

export interface AssembleContextInput {
  query: string;
  /** Optional explicit userId (only honored by admin tokens; non-admin tokens always scope to their bound identity). */
  userId?: string;
  /** Required written reason when an admin token requests `userId: "all"`. */
  auditReason?: string;
  includeShared?: boolean;
  includeSuperseded?: boolean;
  tokenBudget?: number;
  synthesize?: boolean;
}

export interface RememberInput {
  commandOrPrompt: string;
  rawOutput: string;
  userId?: string;
  agentName?: string;
  sessionId?: string;
  kind?: 'command' | 'agent_result' | 'decision' | 'error';
  skipAi?: boolean;
}

export interface AddNodeInput {
  type: 'architecture' | 'decision' | 'file' | 'command' | 'bug' | 'agent_run';
  label: string;
  summary: string;
  details?: string;
  filePath?: string | null;
  userId?: string;
  agentSource?: string;
  pinned?: boolean;
}

export class AnchorGraphClient {
  private readonly baseUrl: string;
  private readonly projectId: string;
  private readonly apiToken: string;
  private readonly defaultAgentName: string;

  constructor(options: AnchorGraphClientOptions) {
    if (!options.apiToken || !options.apiToken.trim()) {
      throw new Error('AnchorGraphClient requires a non-empty apiToken (Bearer token).');
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.projectId = options.projectId;
    this.apiToken = options.apiToken.trim();
    this.defaultAgentName = options.defaultAgentName ?? 'TypeScript SDK';
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiToken}`,
      ...(init?.headers as Record<string, string> | undefined),
    };

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        typeof data.error === 'string' ? data.error : `AnchorGraph request failed (${res.status})`
      );
    }
    return data as T;
  }

  /** Assemble a token-budgeted context packet (FTS5 BM25 + 128-dim FNV-1a trigram hash cosine + 1-hop graph). */
  assembleContext(input: AssembleContextInput) {
    return this.request<{
      promptPacket: string;
      answer: string | null;
      citedNodeIds?: string[];
      excludedItems?: Array<{ nodeId: string; label: string; userId: string; status: string; reason: string }>;
      metrics: {
        assembledTokens: number;
        fullHistoryTokens: number;
        tokensSaved: number;
        reductionPercent: number;
        includedNodeCount: number;
        excludedSupersededCount: number;
        excludedOtherUserCount: number;
        retrievalEngine?: string;
        tokenizer?: string;
        latencyMs?: number;
      };
      items: Array<{ node: Record<string, unknown>; score: number; tokens: number; reasons: string[] }>;
    }>(`/api/projects/${encodeURIComponent(this.projectId)}/assemble`, {
      method: 'POST',
      body: JSON.stringify({
        query: input.query,
        userId: input.userId,
        auditReason: input.auditReason,
        includeShared: input.includeShared ?? true,
        includeSuperseded: input.includeSuperseded ?? false,
        tokenBudget: input.tokenBudget ?? 800,
        synthesize: input.synthesize ?? false,
      }),
    });
  }

  /** Step 1 of Diff-Before-Compile: preview proposed graph mutations before writing to SQLite. */
  previewRemember(input: RememberInput) {
    return this.request<{
      summary: string;
      newNodes: Array<Record<string, unknown>>;
      edges: Array<Record<string, unknown>>;
      supersedes: Array<Record<string, unknown>>;
      matchedExistingNodeIds: string[];
      extractionTokensUsed: number;
      providerLabel: string;
    }>(`/api/projects/${encodeURIComponent(this.projectId)}/interactions/preview`, {
      method: 'POST',
      body: JSON.stringify({
        agentName: input.agentName ?? this.defaultAgentName,
        userId: input.userId,
        sessionId: input.sessionId,
        kind: input.kind ?? 'agent_result',
        commandOrPrompt: input.commandOrPrompt,
        rawOutput: input.rawOutput,
        skipAi: input.skipAi ?? false,
      }),
    });
  }

  /** Compile a confirmed interaction into versioned graph nodes/edges (unattended calls never auto-pin invariants). */
  remember(input: RememberInput) {
    return this.request<{
      interaction: Record<string, unknown>;
      createdNodes: Array<Record<string, unknown>>;
      createdEdges: Array<Record<string, unknown>>;
      supersededNodeIds: string[];
      extractionTokensUsed?: number;
    }>(`/api/projects/${encodeURIComponent(this.projectId)}/interactions`, {
      method: 'POST',
      body: JSON.stringify({
        agentName: input.agentName ?? this.defaultAgentName,
        userId: input.userId,
        sessionId: input.sessionId,
        kind: input.kind ?? 'agent_result',
        commandOrPrompt: input.commandOrPrompt,
        rawOutput: input.rawOutput,
        skipAi: input.skipAi ?? false,
      }),
    });
  }

  /** Generate a compact current-facts-only handoff brief for an incoming agent. */
  getOnboardingBrief(input?: { targetAgent?: string; userId?: string; focusArea?: string; includeShared?: boolean }) {
    return this.request<{
      markdown: string;
      referencedNodeIds: string[];
      estimatedTokens: number;
    }>(`/api/projects/${encodeURIComponent(this.projectId)}/brief`, {
      method: 'POST',
      body: JSON.stringify({
        targetAgent: input?.targetAgent ?? this.defaultAgentName,
        userId: input?.userId,
        includeShared: input?.includeShared ?? true,
        focusArea: input?.focusArea ?? '',
      }),
    });
  }

  /** Directly record an identity-scoped node in the knowledge graph. */
  addNode(input: AddNodeInput) {
    return this.request<{ node: Record<string, unknown> }>(
      `/api/projects/${encodeURIComponent(this.projectId)}/nodes`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          agentSource: input.agentSource ?? this.defaultAgentName,
        }),
      }
    );
  }

  /** Mark an outdated memory node superseded by a newer current node (recorded in audit_events). */
  supersedeMemory(oldNodeId: string, newNodeId: string, reason: string) {
    return this.request<{ node: Record<string, unknown> }>(
      `/api/projects/${encodeURIComponent(this.projectId)}/nodes/${encodeURIComponent(oldNodeId)}/supersede`,
      {
        method: 'POST',
        body: JSON.stringify({ newNodeId, reason }),
      }
    );
  }

  /** Hard-delete all memories and interactions belonging to an identity (GDPR erasure). */
  deleteIdentityData(userId: string, reason = 'SDK erasure request') {
    return this.request<{ deletedNodes: number; deletedInteractions: number; deletedTokens: number }>(
      `/api/projects/${encodeURIComponent(this.projectId)}/identities/${encodeURIComponent(userId)}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ reason }),
      }
    );
  }

  /** Export a portable JSON snapshot of the authorized workspace scope. */
  exportSnapshot() {
    return this.request<Record<string, unknown>>(
      `/api/projects/${encodeURIComponent(this.projectId)}/export`
    );
  }

  /** List configured server-side AI provider metadata (non-secret). */
  getProviders() {
    return this.request<Record<string, unknown>>('/api/providers');
  }
}
