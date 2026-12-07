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

export type FileSyncStatus = 'synced' | 'stale' | 'untracked' | 'missing';

export type UserRole = 'user' | 'admin';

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
  fileHash: string | null;
  lastSyncedAt: string | null;
  fileSyncStatus: FileSyncStatus;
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
  extractionTokensUsed: number;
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

export type AuditAction =
  | 'SUPERSEDE'
  | 'RESTORE'
  | 'CROSS_SCOPE_READ'
  | 'CROSS_SCOPE_EXPORT'
  | 'HARD_DELETE_IDENTITY'
  | 'RETENTION_PURGE'
  | 'TOKEN_CREATED'
  | 'TOKEN_REVOKED';

export interface AuditEvent {
  id: string;
  projectId: string;
  actorUserId: string;
  actorHash: string;
  action: AuditAction;
  targetNodeId: string | null;
  targetUserId: string | null;
  targetUserHash: string | null;
  oldValue: string;
  newValue: string;
  reason: string;
  prevHash: string;
  eventHash: string;
  createdAt: string;
}

export interface ApiTokenSummary {
  id: string;
  label: string;
  userId: string;
  role: UserRole;
  tokenPrefix: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface AuthSessionState {
  authenticated: boolean;
  setupRequired: boolean;
  userId: string | null;
  role: UserRole | null;
  authSource: 'session' | 'api_token' | 'env_token' | 'none';
  envPasswordConfigured: boolean;
  ephemeralHmacKey: boolean;
  firstRunClaimAllowed: boolean;
}

export interface SavingsSummary {
  totalCalls: number;
  totalFullTokens: number;
  totalAssembledTokens: number;
  totalTokensSaved: number;
  totalExtractionTokensSpent: number;
  netTokensSaved: number;
  avgReductionPercent: number;
  currentHistoryTokens: number;
  tokenizer: string;
  retrievalMethod: string;
}

export interface IndustryTemplateSummary {
  domain: IndustryDomain;
  title: string;
  workspaceName: string;
  slug: string;
  tagline: string;
  isolationExample: string;
  freshnessExample: string;
  availability: 'available' | 'design_only';
  complianceNote?: string;
}

export interface ProjectGraphPayload {
  project: Project;
  nodes: GraphNode[];
  edges: GraphEdge[];
  interactions: InteractionRecord[];
  mcpLogs: McpAuditLog[];
  auditEvents: AuditEvent[];
  auditChainValid?: boolean;
  identities: {
    users: string[];
    agents: string[];
    sessions: string[];
  };
  savingsSummary: SavingsSummary;
  effectiveScope: {
    userId: string;
    role: UserRole;
    crossScopeAuditActive: boolean;
  };
}

export interface AssembledMemoryItem {
  node: GraphNode;
  score: number;
  tokens: number;
  reasons: string[];
}

export interface ExcludedMemoryItem {
  nodeId: string;
  label: string;
  userId: string;
  status: MemoryStatus;
  reason: 'superseded' | 'other_user' | 'over_budget';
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
    retrievalEngine: string;
    tokenizer: string;
    latencyMs: number;
  };
  items: AssembledMemoryItem[];
  excludedItems: ExcludedMemoryItem[];
  edges: GraphEdge[];
  recentInteractions: InteractionRecord[];
  promptPacket: string;
  answer: string | null;
  citedNodeIds?: string[];
  aiError?: string | null;
}

export interface ExtractionPreviewNode {
  tempId: string;
  type: NodeType;
  label: string;
  summary: string;
  details: string;
  filePath: string | null;
  suggestedPinned: boolean;
}

export interface ExtractionPreviewEdge {
  sourceRef: string;
  targetRef: string;
  relation: EdgeRelation;
  rationale: string;
}

export interface ExtractionPreviewSupersede {
  oldNodeId: string;
  oldNodeLabel: string;
  oldNodeSummary: string;
  replacementRef: string;
  reason: string;
}

export interface ExtractionPreviewPayload {
  summary: string;
  matchedExistingNodeIds: string[];
  newNodes: ExtractionPreviewNode[];
  edges: ExtractionPreviewEdge[];
  supersedes: ExtractionPreviewSupersede[];
  extractionTokensUsed: number;
  tokenizer: string;
  providerLabel: string;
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
  tokenizer: string;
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
