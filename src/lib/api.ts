import type {
  ApiTokenSummary,
  AuthSessionState,
  ContextAssemblyPayload,
  EdgeRelation,
  ExtractionPreviewPayload,
  GraphEdge,
  GraphNode,
  IndustryDomain,
  IndustryTemplateSummary,
  InteractionKind,
  InteractionRecord,
  LlmProviderStatus,
  MemoryStatus,
  NodeType,
  OnboardingBriefPayload,
  Project,
  ProjectGraphPayload,
  UserRole,
} from '../types';

// Strictly in-memory session/API Bearer token (never persisted to localStorage or sessionStorage)
let inMemoryBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryBearerToken = token && token.trim() ? token.trim() : null;
}

export function getAuthToken(): string | null {
  return inMemoryBearerToken;
}

async function requestJson<T>(
  url: string,
  init?: RequestInit & { auditReason?: string }
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  if (inMemoryBearerToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${inMemoryBearerToken}`;
  }
  if (init?.auditReason && init.auditReason.trim()) {
    headers['X-Audit-Reason'] = init.auditReason.trim();
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  // Auth & Session
  getAuthStatus: () => requestJson<AuthSessionState>('/api/auth/status'),

  setupAdmin: (body: { userId: string; password: string }) =>
    requestJson<{ token: string; session: AuthSessionState }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { password?: string; apiToken?: string }) =>
    requestJson<{ token: string; session: AuthSessionState }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  // Scoped API Tokens (Admin only)
  listTokens: () => requestJson<{ tokens: ApiTokenSummary[] }>('/api/tokens'),

  createToken: (body: {
    label: string;
    userId: string;
    role: UserRole;
    projectId?: string;
    expiresInDays?: number;
  }) =>
    requestJson<{ token: string; summary: ApiTokenSummary }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  revokeToken: (tokenId: string, projectId?: string) =>
    requestJson<{ token: ApiTokenSummary }>(
      `/api/tokens/${encodeURIComponent(tokenId)}${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
      { method: 'DELETE' }
    ),

  // Discovery
  getProviders: () => requestJson<LlmProviderStatus>('/api/providers'),
  listTemplates: () => requestJson<{ templates: IndustryTemplateSummary[] }>('/api/templates'),

  // Projects
  listProjects: () => requestJson<{ projects: Project[] }>('/api/projects'),

  createProject: (body: {
    name: string;
    repoSlug: string;
    description: string;
    domain?: IndustryDomain;
  }) =>
    requestJson<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createProjectFromTemplate: (domain: IndustryDomain) =>
    requestJson<{ project: Project }>('/api/projects/from-template', {
      method: 'POST',
      body: JSON.stringify({ domain }),
    }),

  deleteProject: (projectId: string) =>
    requestJson<{ deleted: boolean }>(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    }),

  getProjectGraph: (
    projectId: string,
    opts?: { scopeUser?: string; includeShared?: boolean; auditReason?: string }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.scopeUser) qs.set('scopeUser', opts.scopeUser);
    if (opts?.includeShared === false) qs.set('includeShared', 'false');
    const queryStr = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<ProjectGraphPayload>(
      `/api/projects/${encodeURIComponent(projectId)}/graph${queryStr}`,
      { auditReason: opts?.auditReason }
    );
  },

  exportSnapshot: (
    projectId: string,
    opts?: { scopeUser?: string; includeShared?: boolean; auditReason?: string }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.scopeUser) qs.set('scopeUser', opts.scopeUser);
    if (opts?.includeShared === false) qs.set('includeShared', 'false');
    const queryStr = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<Record<string, unknown>>(
      `/api/projects/${encodeURIComponent(projectId)}/export${queryStr}`,
      { auditReason: opts?.auditReason }
    );
  },

  // Nodes & Edges
  createNode: (
    projectId: string,
    body: {
      type: NodeType;
      label: string;
      summary: string;
      details?: string;
      filePath?: string | null;
      agentSource?: string;
      userId?: string;
      sessionId?: string;
      pinned?: boolean;
    }
  ) =>
    requestJson<{ node: GraphNode }>(`/api/projects/${encodeURIComponent(projectId)}/nodes`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateNode: (
    projectId: string,
    nodeId: string,
    patch: Partial<{
      type: NodeType;
      label: string;
      summary: string;
      details: string;
      filePath: string | null;
      userId: string;
      status: MemoryStatus;
      supersededBy: string | null;
      pinned: boolean;
    }>
  ) =>
    requestJson<{ node: GraphNode }>(
      `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  checkNodeSync: (projectId: string, nodeId: string) =>
    requestJson<{ node: GraphNode }>(
      `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}/check-sync`,
      { method: 'POST' }
    ),

  supersedeNode: (
    projectId: string,
    oldNodeId: string,
    body: { newNodeId: string; reason: string }
  ) =>
    requestJson<{ node: GraphNode }>(
      `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(oldNodeId)}/supersede`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  deleteNode: (projectId: string, nodeId: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}`,
      { method: 'DELETE' }
    ),

  createEdge: (
    projectId: string,
    body: { sourceId: string; targetId: string; relation: EdgeRelation; rationale?: string }
  ) =>
    requestJson<{ edge: GraphEdge }>(`/api/projects/${encodeURIComponent(projectId)}/edges`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteEdge: (projectId: string, edgeId: string) =>
    requestJson<{ deleted: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/edges/${encodeURIComponent(edgeId)}`,
      { method: 'DELETE' }
    ),

  // Governance: Hard Delete & Retention Purge
  hardDeleteIdentity: (projectId: string, userId: string, reason: string) =>
    requestJson<{
      erased: boolean;
      targetUserId: string;
      deletedNodes: number;
      deletedInteractions: number;
      deletedMcpLogs: number;
      deletedSavingsEvents: number;
    }>(`/api/projects/${encodeURIComponent(projectId)}/identities/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      auditReason: reason,
    }),

  purgeRetention: (
    projectId: string,
    body: { olderThanDays: number; includeSupersededOnly: boolean; auditReason: string }
  ) =>
    requestJson<{
      purged: boolean;
      deletedNodes: number;
      deletedInteractions: number;
      cutoffIso: string;
    }>(`/api/projects/${encodeURIComponent(projectId)}/retention/purge`, {
      method: 'POST',
      body: JSON.stringify(body),
      auditReason: body.auditReason,
    }),

  // Diff-Before-Compile Interactions + Direct Raw Archive
  previewInteraction: (
    projectId: string,
    body: {
      agentName: string;
      userId: string;
      sessionId?: string;
      kind: InteractionKind;
      commandOrPrompt: string;
      rawOutput: string;
    }
  ) =>
    requestJson<ExtractionPreviewPayload>(
      `/api/projects/${encodeURIComponent(projectId)}/interactions/preview`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),

  commitInteraction: (
    projectId: string,
    body: {
      agentName: string;
      userId: string;
      sessionId?: string;
      kind: InteractionKind;
      commandOrPrompt: string;
      rawOutput: string;
      summary: string;
      extractionTokensUsed: number;
      matchedExistingNodeIds: string[];
      approvedNodes: Array<{
        tempId: string;
        type: NodeType;
        label: string;
        summary: string;
        details: string;
        filePath: string | null;
        pinned: boolean;
      }>;
      approvedEdges: Array<{
        sourceRef: string;
        targetRef: string;
        relation: EdgeRelation;
        rationale: string;
      }>;
      approvedSupersedes: Array<{
        oldNodeId: string;
        replacementRef: string;
        reason: string;
      }>;
    }
  ) =>
    requestJson<{
      interaction: InteractionRecord;
      createdNodes: GraphNode[];
      createdEdges: GraphEdge[];
      supersededNodeIds: string[];
      extractionTokensUsed: number;
    }>(`/api/projects/${encodeURIComponent(projectId)}/interactions/commit`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  recordInteraction: (
    projectId: string,
    body: {
      agentName: string;
      userId: string;
      sessionId?: string;
      kind: InteractionKind;
      commandOrPrompt: string;
      rawOutput: string;
      skipAi?: boolean;
    }
  ) =>
    requestJson<{
      interaction: InteractionRecord;
      createdNodes: GraphNode[];
      createdEdges: GraphEdge[];
      supersededNodeIds: string[];
      extractionTokensUsed?: number;
      aiWarning: string | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/interactions`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Context Assembly & Brief
  assembleContext: (
    projectId: string,
    body: {
      query: string;
      userId: string;
      includeShared: boolean;
      includeSuperseded?: boolean;
      tokenBudget: number;
      synthesize?: boolean;
      auditReason?: string;
    }
  ) =>
    requestJson<ContextAssemblyPayload>(`/api/projects/${encodeURIComponent(projectId)}/assemble`, {
      method: 'POST',
      body: JSON.stringify(body),
      auditReason: body.auditReason,
    }),

  generateBrief: (
    projectId: string,
    body: {
      targetAgent: string;
      userId: string;
      includeShared: boolean;
      focusArea: string;
      auditReason?: string;
    }
  ) =>
    requestJson<OnboardingBriefPayload>(`/api/projects/${encodeURIComponent(projectId)}/brief`, {
      method: 'POST',
      body: JSON.stringify(body),
      auditReason: body.auditReason,
    }),

  // MCP JSON-RPC Playground (authenticates via in-memory Bearer token — never X-AnchorGraph-User)
  callMcpRpc: async (
    projectId: string,
    payload: Record<string, unknown>,
    clientName: string,
    auditReason?: string
  ) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-MCP-Client': clientName,
    };
    if (inMemoryBearerToken) {
      headers.Authorization = `Bearer ${inMemoryBearerToken}`;
    }
    if (auditReason && auditReason.trim()) {
      headers['X-Audit-Reason'] = auditReason.trim();
    }
    const res = await fetch(`/mcp?projectId=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return res.json();
  },
};
