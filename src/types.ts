export type NodeType =
  | 'architecture'
  | 'decision'
  | 'file'
  | 'command'
  | 'bug'
  | 'agent_run';

export type EdgeRelation =
  | 'MODIFIES'
  | 'DECIDES'
  | 'DEPENDS_ON'
  | 'FIXES'
  | 'CAUSES'
  | 'EXECUTES'
  | 'SUPERSEDES'
  | 'REFERENCES';

export type InteractionKind = 'command' | 'agent_result' | 'decision' | 'error';

export type MemoryStatus = 'current' | 'superseded' | 'deprecated';

export type IndustryDomain =
  | 'engineering'
  | 'healthcare'
  | 'defense'
  | 'education'
  | 'ecommerce'
  | 'sales'
  | 'marketing'
  | 'support';

export interface Project {
  id: string;
  name: string;
  repoSlug: string;
  domain: IndustryDomain;
  description: string;
  createdAt: string;
  nodeCount?: number;
  edgeCount?: number;
  interactionCount?: number;
}

export interface GraphNode {
  id: string;
  projectId: string;
  type: NodeType;
  label: string;
  summary: string;
  details: string;
  filePath: string | null;
  agentSource: string;
  userId: string;
  appId: string;
  sessionId: string;
  status: MemoryStatus;
  supersededBy: string | null;
  validUntil: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GraphEdge {
  id: string;
  projectId: string;
  sourceId: string;
  targetId: string;
  relation: EdgeRelation;
  rationale: string;
  createdAt: string;
}

export interface InteractionRecord {
  id: string;
  projectId: string;
  agentName: string;
  userId: string;
  appId: string;
  sessionId: string;
  kind: InteractionKind;
  commandOrPrompt: string;
  rawOutput: string;
  summary: string;
  extractedNodeIds: string[];
  supersededNodeIds: string[];
  createdAt: string;
}

export interface McpAuditLog {
  id: string;
  projectId: string;
  method: string;
  toolName: string | null;
  agentClient: string;
  userId: string;
  sessionId: string;
  status: 'ok' | 'error';
  durationMs: number;
  payloadPreview: string;
  createdAt: string;
}

export interface SavingsSummary {
  totalCalls: number;
  totalFullTokens: number;
  totalAssembledTokens: number;
  totalTokensSaved: number;
  avgReductionPercent: number;
  currentHistoryTokens: number;
}

export interface IndustryTemplateSummary {
  domain: IndustryDomain;
  title: string;
  workspaceName: string;
  slug: string;
  tagline: string;
  isolationExample: string;
  freshnessExample: string;
}

export interface ProjectGraphPayload {
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
  interactions: InteractionRecord[];
  mcpLogs: McpAuditLog[];
  identities: {
    users: string[];
    agents: string[];
    sessions: string[];
  };
  savingsSummary: SavingsSummary;
}

export interface AssembledMemoryItem {
  node: GraphNode;
  score: number;
  tokens: number;
  reasons: string[];
}

export interface ContextAssemblyPayload {
  query: string;
  scope: {
    userId: string;
    includeShared: boolean;
    includeSuperseded: boolean;
    tokenBudget: number;
  };
  metrics: {
    assembledTokens: number;
    fullHistoryTokens: number;
    tokensSaved: number;
    reductionPercent: number;
    includedNodeCount: number;
    totalNodeCount: number;
    excludedSupersededCount: number;
    excludedOtherUserCount: number;
    excludedOverBudgetCount: number;
    retrievalEngine?: string;
    latencyMs?: number;
  };
  items: AssembledMemoryItem[];
  edges: GraphEdge[];
  recentInteractions: InteractionRecord[];
  promptPacket: string;
  answer: string | null;
  aiError?: string | null;
}

export interface OnboardingBriefPayload {
  projectId: string;
  targetAgent: string;
  userId: string;
  focusArea: string;
  markdown: string;
  referencedNodeIds: string[];
  generatedAt: string;
  nodeCount: number;
  pinnedCount: number;
  estimatedTokens: number;
}

export type LlmProviderId =
  | 'gemini'
  | 'vertex'
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'cloudflare'
  | 'bedrock'
  | 'custom'
  | 'none';

export interface LlmProviderStatus {
  activeProvider: LlmProviderId;
  activeLabel: string;
  activeModel: string | null;
  configured: boolean;
  supportedProviders: Array<{
    id: LlmProviderId;
    label: string;
    envVars: string[];
    defaultModel: string;
  }>;
}

