import type {
  ContextAssemblyPayload,
  EdgeRelation,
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
} from '../types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getProviders: () => requestJson<LlmProviderStatus>('/api/providers'),

  listProjects: () => requestJson<{ projects: Project[] }>('/api/projects'),

  listTemplates: () => requestJson<{ templates: IndustryTemplateSummary[] }>('/api/templates'),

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

  getProjectGraph: (projectId: string) =>
    requestJson<ProjectGraphPayload>(`/api/projects/${encodeURIComponent(projectId)}/graph`),

  exportSnapshot: (projectId: string) =>
    requestJson<Record<string, unknown>>(`/api/projects/${encodeURIComponent(projectId)}/export`),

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
      aiWarning: string | null;
    }>(`/api/projects/${encodeURIComponent(projectId)}/interactions`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  assembleContext: (
    projectId: string,
    body: {
      query: string;
      userId: string;
      includeShared: boolean;
      includeSuperseded?: boolean;
      tokenBudget: number;
      synthesize?: boolean;
    }
  ) =>
    requestJson<ContextAssemblyPayload>(`/api/projects/${encodeURIComponent(projectId)}/assemble`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  generateBrief: (
    projectId: string,
    body: { targetAgent: string; userId: string; includeShared: boolean; focusArea: string }
  ) =>
    requestJson<OnboardingBriefPayload>(`/api/projects/${encodeURIComponent(projectId)}/brief`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  callMcpRpc: async (
    projectId: string,
    payload: Record<string, unknown>,
    clientName: string,
    userId: string
  ) => {
    const res = await fetch(`/mcp?projectId=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MCP-Client': clientName,
        'X-AnchorGraph-User': userId,
      },
      body: JSON.stringify(payload),
    });
    return res.json();
  },
};
