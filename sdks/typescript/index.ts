export interface AnchorGraphClientOptions {
  baseUrl: string;
  projectId: string;
  apiToken?: string;
  defaultUserId?: string;
  defaultAgentName?: string;
}

export interface AssembleContextInput {
  query: string;
  userId?: string;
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
  private readonly apiToken?: string;
  private readonly defaultUserId: string;
  private readonly defaultAgentName: string;

  constructor(options: AnchorGraphClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.projectId = options.projectId;
    this.apiToken = options.apiToken;
    this.defaultUserId = options.defaultUserId ?? 'org-shared';
    this.defaultAgentName = options.defaultAgentName ?? 'TypeScript SDK';
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init?.headers as Record<string, string> | undefined),
    };
    if (this.apiToken) {
      headers.Authorization = `Bearer ${this.apiToken}`;
    }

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

  /** Assemble a token-budgeted context packet using Hybrid FTS5 BM25 + Vector + 1-Hop Graph retrieval. */
  assembleContext(input: AssembleContextInput) {
    return this.request<{
      promptPacket: string;
      answer: string | null;
      metrics: {
        assembledTokens: number;
        fullHistoryTokens: number;
        tokensSaved: number;
        reductionPercent: number;
        includedNodeCount: number;
        excludedSupersededCount: number;
        excludedOtherUserCount: number;
        retrievalEngine?: string;
        latencyMs?: number;
      };
      items: Array<{ node: Record<string, unknown>; score: number; tokens: number; reasons: string[] }>;
    }>(`/api/projects/${encodeURIComponent(this.projectId)}/assemble`, {
      method: 'POST',
      body: JSON.stringify({
        query: input.query,
        userId: input.userId ?? this.defaultUserId,
        includeShared: input.includeShared ?? true,
        includeSuperseded: input.includeSuperseded ?? false,
        tokenBudget: input.tokenBudget ?? 800,
        synthesize: input.synthesize ?? false,
      }),
    });
  }

  /** Compile a confirmed interaction into permanent graph nodes/edges and auto-supersede stale facts. */
  remember(input: RememberInput) {
    return this.request<{
      interaction: Record<string, unknown>;
      createdNodes: Array<Record<string, unknown>>;
      createdEdges: Array<Record<string, unknown>>;
      supersededNodeIds: string[];
    }>(`/api/projects/${encodeURIComponent(this.projectId)}/interactions`, {
      method: 'POST',
      body: JSON.stringify({
        agentName: input.agentName ?? this.defaultAgentName,
        userId: input.userId ?? this.defaultUserId,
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
        userId: input?.userId ?? this.defaultUserId,
        includeShared: input?.includeShared ?? true,
        focusArea: input?.focusArea ?? '',
      }),
    });
  }

  /** Directly record an identity-scoped node (invariant, decision, file note, or warning). */
  addNode(input: AddNodeInput) {
    return this.request<{ node: Record<string, unknown> }>(
      `/api/projects/${encodeURIComponent(this.projectId)}/nodes`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          userId: input.userId ?? this.defaultUserId,
          agentSource: input.agentSource ?? this.defaultAgentName,
        }),
      }
    );
  }

  /** Mark an outdated memory node superseded by a newer current node. */
  supersedeMemory(oldNodeId: string, newNodeId: string, reason: string) {
    return this.request<{ node: Record<string, unknown> }>(
      `/api/projects/${encodeURIComponent(this.projectId)}/nodes/${encodeURIComponent(oldNodeId)}/supersede`,
      {
        method: 'POST',
        body: JSON.stringify({ newNodeId, reason }),
      }
    );
  }

  /** Export a portable JSON snapshot of the workspace graph. */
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
