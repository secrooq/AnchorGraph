import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  assembleScopedContext,
  createEdge,
  createInteraction,
  createNode,
  createProject,
  createProjectFromTemplate,
  deleteEdge,
  deleteNode,
  deleteProject,
  estimateTokens,
  exportProjectSnapshot,
  getDefaultProject,
  getProject,
  getProjectEdges,
  getProjectIdentities,
  getProjectInteractions,
  getProjectMcpLogs,
  getProjectNodes,
  getProjectSavingsSummary,
  listProjects,
  normalizeDomain,
  normalizeInteractionKind,
  normalizeNodeType,
  normalizeRelation,
  normalizeStatus,
  recordMcpLog,
  SHARED_USER_SCOPE,
  supersedeNode,
  updateNode,
} from './server/db.ts';
import { listIndustryTemplateSummaries } from './server/industryTemplates.ts';
import {
  answerFromAssembledContext,
  extractInteractionGraph,
  getActiveProviderStatus,
  synthesizeOnboardingBrief,
} from './server/gemini.ts';
import type {
  EdgeRelation,
  GraphEdge,
  GraphNode,
  InteractionKind,
  MemoryStatus,
  NodeType,
} from './src/types.ts';

const app = express();
app.use(express.json({ limit: '2mb' }));

function isAuthorizedMcp(req: Request): boolean {
  const configuredToken = (process.env.MCP_API_TOKEN || '').trim();
  if (!configuredToken) return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === String(host)) return true;
    } catch {
      // fall through to bearer check
    }
  }
  const auth = req.headers.authorization || '';
  const expected = `Bearer ${configuredToken}`;
  const aBuf = Buffer.from(auth);
  const bBuf = Buffer.from(expected);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

async function ingestInteractionWithGraph(params: {
  projectId: string;
  agentName: string;
  userId: string;
  appId: string;
  sessionId: string;
  kind: InteractionKind;
  commandOrPrompt: string;
  rawOutput: string;
  skipAi?: boolean;
}) {
  const existingNodes = getProjectNodes(params.projectId);
  const existingIdSet = new Set(existingNodes.map((n) => n.id));

  let summary = '';
  const createdNodes: GraphNode[] = [];
  const createdEdges: GraphEdge[] = [];
  const supersededNodeIds: string[] = [];
  const touchedNodeIds = new Set<string>();
  let aiWarning: string | null = null;

  if (!params.skipAi) {
    const extracted = await extractInteractionGraph(
      {
        agentName: params.agentName,
        userId: params.userId,
        sessionId: params.sessionId,
        kind: params.kind,
        commandOrPrompt: params.commandOrPrompt,
        rawOutput: params.rawOutput,
      },
      existingNodes
    );

    summary = extracted.summary;
    for (const existingId of extracted.matchedExistingNodeIds) {
      if (existingIdSet.has(existingId)) {
        touchedNodeIds.add(existingId);
      }
    }

    const tempIdToRealId = new Map<string, string>();
    for (const candidate of extracted.newNodes) {
      const created = createNode({
        projectId: params.projectId,
        type: normalizeNodeType(candidate.type),
        label: candidate.label,
        summary: candidate.summary,
        details: candidate.details,
        filePath: candidate.filePath,
        agentSource: params.agentName,
        userId: params.userId,
        appId: params.appId,
        sessionId: params.sessionId,
        pinned: candidate.pinned,
      });
      tempIdToRealId.set(candidate.tempId, created.id);
      createdNodes.push(created);
      touchedNodeIds.add(created.id);
    }

    const resolveRef = (ref: string): string | null => {
      if (tempIdToRealId.has(ref)) return tempIdToRealId.get(ref) ?? null;
      if (existingIdSet.has(ref)) return ref;
      return null;
    };

    for (const edgeSpec of extracted.edges) {
      const sourceId = resolveRef(edgeSpec.sourceRef);
      const targetId = resolveRef(edgeSpec.targetRef);
      if (sourceId && targetId && sourceId !== targetId) {
        const created = createEdge({
          projectId: params.projectId,
          sourceId,
          targetId,
          relation: normalizeRelation(edgeSpec.relation),
          rationale: edgeSpec.rationale,
        });
        if (created) createdEdges.push(created);
      }
    }

    // Automatically mark contradicted / outdated facts as superseded
    for (const sup of extracted.supersedes) {
      const newId = resolveRef(sup.replacementRef);
      if (existingIdSet.has(sup.oldNodeId) && newId && sup.oldNodeId !== newId) {
        const updated = supersedeNode({
          projectId: params.projectId,
          oldNodeId: sup.oldNodeId,
          newNodeId: newId,
          reason: sup.reason,
        });
        if (updated) {
          supersededNodeIds.push(updated.id);
        }
      }
    }
  } else {
    summary = params.commandOrPrompt.slice(0, 180);
    aiWarning = 'Logged in raw mode without AI entity extraction.';
  }

  const interaction = createInteraction({
    projectId: params.projectId,
    agentName: params.agentName,
    userId: params.userId,
    appId: params.appId,
    sessionId: params.sessionId,
    kind: params.kind,
    commandOrPrompt: params.commandOrPrompt,
    rawOutput: params.rawOutput,
    summary,
    extractedNodeIds: Array.from(touchedNodeIds),
    supersededNodeIds,
  });

  return {
    interaction,
    createdNodes,
    createdEdges,
    supersededNodeIds,
    aiWarning,
  };
}

// ============================================================================
// REST API Routes
// ============================================================================

app.get('/api/health', (_req: Request, res: Response) => {
  const llm = getActiveProviderStatus();
  res.json({
    ok: true,
    mcpTokenRequired: Boolean((process.env.MCP_API_TOKEN || '').trim()),
    llmConfigured: llm.configured,
    llmProvider: llm.activeProvider,
    llmModel: llm.activeModel,
  });
});

app.get('/api/providers', (_req: Request, res: Response) => {
  res.json(getActiveProviderStatus());
});

app.get('/api/templates', (_req: Request, res: Response) => {
  res.json({ templates: listIndustryTemplateSummaries() });
});

app.get('/api/projects', (_req: Request, res: Response) => {
  res.json({ projects: listProjects() });
});

app.post('/api/projects', (req: Request, res: Response) => {
  const { name, repoSlug, domain, description } = req.body ?? {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    res.status(400).json({ error: 'Project name must be at least 2 characters.' });
    return;
  }
  const project = createProject({
    name: name.trim().slice(0, 100),
    repoSlug:
      typeof repoSlug === 'string' && repoSlug.trim().length > 0
        ? repoSlug.trim().slice(0, 120)
        : name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    domain: normalizeDomain(typeof domain === 'string' ? domain : 'engineering'),
    description: typeof description === 'string' ? description.trim().slice(0, 400) : '',
  });
  res.status(201).json({ project });
});

app.post('/api/projects/from-template', (req: Request, res: Response) => {
  const domain = typeof req.body?.domain === 'string' ? req.body.domain.trim() : '';
  const project = createProjectFromTemplate(domain);
  if (!project) {
    res.status(400).json({ error: 'Unknown industry template domain.' });
    return;
  }
  res.status(201).json({ project });
});

app.delete('/api/projects/:projectId', (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const all = listProjects();
  if (all.length <= 1) {
    res.status(400).json({ error: 'Cannot delete the last remaining workspace project.' });
    return;
  }
  const deleted = deleteProject(projectId);
  if (!deleted) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ deleted: true });
});

app.get('/api/projects/:projectId/graph', (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({
    project,
    nodes: getProjectNodes(projectId),
    edges: getProjectEdges(projectId),
    interactions: getProjectInteractions(projectId, 100),
    mcpLogs: getProjectMcpLogs(projectId, 60),
    identities: getProjectIdentities(projectId),
    savingsSummary: getProjectSavingsSummary(projectId),
  });
});

app.get('/api/projects/:projectId/export', (req: Request, res: Response) => {
  const snapshot = exportProjectSnapshot(String(req.params.projectId));
  if (!snapshot) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json(snapshot);
});

app.post('/api/projects/:projectId/nodes', (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { type, label, summary, details, filePath, agentSource, userId, appId, sessionId, pinned } =
    req.body ?? {};
  if (typeof label !== 'string' || label.trim().length < 2) {
    res.status(400).json({ error: 'Node label is required.' });
    return;
  }
  const node = createNode({
    projectId,
    type: normalizeNodeType(String(type || 'architecture')) as NodeType,
    label,
    summary: typeof summary === 'string' && summary.trim() ? summary : label,
    details: typeof details === 'string' ? details : '',
    filePath: typeof filePath === 'string' && filePath.trim() ? filePath : null,
    agentSource: typeof agentSource === 'string' && agentSource.trim() ? agentSource : 'Manual Entry',
    userId: typeof userId === 'string' && userId.trim() ? userId.trim() : SHARED_USER_SCOPE,
    appId: typeof appId === 'string' && appId.trim() ? appId.trim() : project.repoSlug,
    sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'sess_manual',
    pinned: Boolean(pinned),
  });
  res.status(201).json({ node });
});

app.patch('/api/projects/:projectId/nodes/:nodeId', (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const nodeId = String(req.params.nodeId);
  const { label, summary, details, filePath, userId, status, supersededBy, pinned, type } =
    req.body ?? {};
  const updated = updateNode(projectId, nodeId, {
    label: typeof label === 'string' ? label : undefined,
    summary: typeof summary === 'string' ? summary : undefined,
    details: typeof details === 'string' ? details : undefined,
    filePath: filePath === null || typeof filePath === 'string' ? filePath : undefined,
    userId: typeof userId === 'string' ? userId : undefined,
    status: typeof status === 'string' ? (normalizeStatus(status) as MemoryStatus) : undefined,
    supersededBy:
      supersededBy === null || typeof supersededBy === 'string' ? supersededBy : undefined,
    pinned: typeof pinned === 'boolean' ? pinned : undefined,
    type: typeof type === 'string' ? normalizeNodeType(type) : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  res.json({ node: updated });
});

app.post('/api/projects/:projectId/nodes/:nodeId/supersede', (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const oldNodeId = String(req.params.nodeId);
  const { newNodeId, reason } = req.body ?? {};
  if (typeof newNodeId !== 'string' || !newNodeId.trim()) {
    res.status(400).json({ error: 'newNodeId is required to supersede an existing memory.' });
    return;
  }
  const updated = supersedeNode({
    projectId,
    oldNodeId,
    newNodeId: newNodeId.trim(),
    reason: typeof reason === 'string' ? reason.trim() : 'Marked superseded by user',
  });
  if (!updated) {
    res.status(400).json({ error: 'Unable to supersede node. Verify both nodes exist and differ.' });
    return;
  }
  res.json({ node: updated });
});

app.delete('/api/projects/:projectId/nodes/:nodeId', (req: Request, res: Response) => {
  const deleted = deleteNode(String(req.params.projectId), String(req.params.nodeId));
  if (!deleted) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/projects/:projectId/edges', (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const { sourceId, targetId, relation, rationale } = req.body ?? {};
  if (typeof sourceId !== 'string' || typeof targetId !== 'string') {
    res.status(400).json({ error: 'sourceId and targetId are required.' });
    return;
  }
  const edge = createEdge({
    projectId,
    sourceId,
    targetId,
    relation: normalizeRelation(String(relation || 'REFERENCES')) as EdgeRelation,
    rationale: typeof rationale === 'string' ? rationale : '',
  });
  if (!edge) {
    res.status(400).json({ error: 'Unable to link nodes. Ensure both nodes exist and differ.' });
    return;
  }
  res.status(201).json({ edge });
});

app.delete('/api/projects/:projectId/edges/:edgeId', (req: Request, res: Response) => {
  const deleted = deleteEdge(String(req.params.projectId), String(req.params.edgeId));
  if (!deleted) {
    res.status(404).json({ error: 'Edge not found.' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/projects/:projectId/interactions', async (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { agentName, userId, appId, sessionId, kind, commandOrPrompt, rawOutput, skipAi } =
    req.body ?? {};
  if (typeof commandOrPrompt !== 'string' || commandOrPrompt.trim().length < 2) {
    res.status(400).json({ error: 'commandOrPrompt is required.' });
    return;
  }
  try {
    const result = await ingestInteractionWithGraph({
      projectId,
      agentName:
        typeof agentName === 'string' && agentName.trim() ? agentName.trim() : 'Google Antigravity',
      userId:
        typeof userId === 'string' && userId.trim() ? userId.trim() : SHARED_USER_SCOPE,
      appId: typeof appId === 'string' && appId.trim() ? appId.trim() : project.repoSlug,
      sessionId:
        typeof sessionId === 'string' && sessionId.trim()
          ? sessionId.trim()
          : `sess_${crypto.randomBytes(3).toString('hex')}`,
      kind: normalizeInteractionKind(String(kind || 'agent_result')),
      commandOrPrompt: commandOrPrompt.trim(),
      rawOutput: typeof rawOutput === 'string' ? rawOutput.trim() : '',
      skipAi: Boolean(skipAi),
    });
    res.status(201).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to index interaction with configured AI provider.';
    res.status(502).json({ error: message });
  }
});

// Token-Budgeted, Identity-Scoped Context Packet Assembly
app.post('/api/projects/:projectId/assemble', async (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const {
    query = '',
    userId = 'all',
    includeShared = true,
    includeSuperseded = false,
    tokenBudget = 900,
    synthesize = false,
  } = req.body ?? {};

  const assembled = assembleScopedContext({
    projectId,
    query: typeof query === 'string' ? query.trim() : '',
    userId: typeof userId === 'string' ? userId.trim() : 'all',
    includeShared: Boolean(includeShared),
    includeSuperseded: Boolean(includeSuperseded),
    tokenBudget: Number(tokenBudget) || 900,
  });

  let answer: string | null = null;
  let aiError: string | null = null;

  if (synthesize && typeof query === 'string' && query.trim().length >= 2) {
    try {
      answer = await answerFromAssembledContext({
        project,
        query: query.trim(),
        promptPacket: assembled.promptPacket,
      });
    } catch (err) {
      aiError = err instanceof Error ? err.message : 'AI synthesis unavailable.';
    }
  }

  res.json({
    query: typeof query === 'string' ? query.trim() : '',
    ...assembled,
    answer,
    aiError,
  });
});

app.post('/api/projects/:projectId/brief', async (req: Request, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const targetAgent =
    typeof req.body?.targetAgent === 'string' && req.body.targetAgent.trim()
      ? req.body.targetAgent.trim().slice(0, 60)
      : 'Google Antigravity';
  const userId =
    typeof req.body?.userId === 'string' && req.body.userId.trim()
      ? req.body.userId.trim().slice(0, 80)
      : 'all';
  const includeShared = req.body?.includeShared !== false;
  const focusArea =
    typeof req.body?.focusArea === 'string' ? req.body.focusArea.trim().slice(0, 240) : '';

  const allNodes = getProjectNodes(projectId);
  const scopedNodes = allNodes.filter((n) => {
    if (n.status !== 'current') return false;
    if (userId === 'all') return true;
    return n.userId === userId || (includeShared && n.userId === SHARED_USER_SCOPE);
  });
  const scopedNodeIds = new Set(scopedNodes.map((n) => n.id));
  const edges = getProjectEdges(projectId).filter(
    (e) => scopedNodeIds.has(e.sourceId) && scopedNodeIds.has(e.targetId)
  );
  const interactions = getProjectInteractions(projectId, 20).filter((i) => {
    if (userId === 'all') return true;
    return i.userId === userId || (includeShared && i.userId === SHARED_USER_SCOPE);
  });

  try {
    const { markdown, referencedNodeIds } = await synthesizeOnboardingBrief({
      project,
      nodes: scopedNodes,
      edges,
      interactions,
      targetAgent,
      userId: userId === 'all' ? 'All Identities' : userId,
      focusArea,
    });
    res.json({
      projectId,
      targetAgent,
      userId,
      focusArea,
      markdown,
      referencedNodeIds,
      generatedAt: new Date().toISOString(),
      nodeCount: scopedNodes.length,
      pinnedCount: scopedNodes.filter((n) => n.pinned).length,
      estimatedTokens: estimateTokens(markdown),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate onboarding brief.';
    res.status(502).json({ error: message });
  }
});

// ============================================================================
// Standards-Compliant MCP JSON-RPC 2.0 Streamable HTTP Endpoint (/mcp)
// ============================================================================

const MCP_TOOLS = [
  {
    name: 'assemble_context',
    description:
      'Assemble a token-budgeted context packet containing ONLY the current, identity-scoped memories needed for the next response. Automatically filters out superseded facts and other users private scopes to cut token cost.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID.' },
        query: { type: 'string', description: 'The current task, file path, symbol, or user request.' },
        userId: {
          type: 'string',
          description: 'Identity scope (e.g. maya@acme.dev). Keeps enterprise user context isolated.',
        },
        includeShared: {
          type: 'boolean',
          description: 'Include org-shared architectural invariants alongside userId memories (default true).',
        },
        tokenBudget: {
          type: 'number',
          description: 'Max token budget for the returned context packet (default 900).',
        },
        synthesize: {
          type: 'boolean',
          description: 'When true, also synthesizes a concise direct answer grounded in the packet.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'log_interaction',
    description:
      'Single-pass memory compiler: archives a conversation, command, or confirmed agent outcome, tags it with user/agent/session identity, extracts compact graph nodes, and automatically supersedes contradicted old facts.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        userId: { type: 'string', description: 'User identity (e.g. maya@acme.dev or org-shared).' },
        agentName: { type: 'string', description: 'Coding agent name (e.g. Google Antigravity, Kilo Code, Cursor, Claude Code, Codex, Windsurf, Cline, Zed).' },
        sessionId: { type: 'string', description: 'Optional session identifier.' },
        kind: {
          type: 'string',
          enum: ['command', 'agent_result', 'decision', 'error'],
        },
        commandOrPrompt: { type: 'string' },
        rawOutput: { type: 'string', description: 'Confirmed outcome, diff summary, or stdout.' },
      },
      required: ['commandOrPrompt', 'rawOutput'],
    },
  },
  {
    name: 'get_onboarding_brief',
    description:
      'Generate a compact, current-facts-only architectural handoff brief scoped to a specific user and target agent so new agents start with zero forgotten invariants.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        userId: { type: 'string', description: 'User identity scope (default all).' },
        targetAgent: { type: 'string', description: 'Incoming agent name.' },
        focusArea: { type: 'string', description: 'Optional subsystem or branch focus.' },
      },
    },
  },
  {
    name: 'supersede_memory',
    description:
      'Explicitly mark an outdated memory node as superseded by a newer current node so old facts never pollute future context windows.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        oldNodeId: { type: 'string', description: 'Node ID that is now outdated.' },
        newNodeId: { type: 'string', description: 'Current node ID that replaces it.' },
        reason: { type: 'string', description: 'Why the old fact is no longer current.' },
      },
      required: ['oldNodeId', 'newNodeId'],
    },
  },
  {
    name: 'add_graph_node',
    description:
      'Record an identity-scoped architectural invariant, decision, bug warning, or file note directly in the project knowledge graph.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        userId: { type: 'string' },
        sessionId: { type: 'string' },
        type: {
          type: 'string',
          enum: ['architecture', 'decision', 'file', 'command', 'bug', 'agent_run'],
        },
        label: { type: 'string' },
        summary: { type: 'string' },
        details: { type: 'string' },
        filePath: { type: 'string' },
        pinned: { type: 'boolean' },
        linkToNodeId: { type: 'string' },
        relation: {
          type: 'string',
          enum: ['MODIFIES', 'DECIDES', 'DEPENDS_ON', 'FIXES', 'CAUSES', 'EXECUTES', 'SUPERSEDES', 'REFERENCES'],
        },
      },
      required: ['type', 'label', 'summary'],
    },
  },
];

app.get('/mcp', (_req: Request, res: Response) => {
  res.json({
    name: 'anchorgraph-memory-mcp',
    version: '2.0.0',
    protocolVersion: '2025-03-26',
    transport: 'streamable-http-jsonrpc',
    capabilities: ['identity-scoping', 'fact-freshness', 'token-budget-assembly'],
    tools: MCP_TOOLS.map((t) => t.name),
  });
});

app.post('/mcp', async (req: Request, res: Response) => {
  if (!isAuthorizedMcp(req)) {
    res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32001, message: 'Unauthorized: Missing or invalid MCP Bearer token.' },
    });
    return;
  }

  const startedAt = Date.now();
  const body = req.body ?? {};
  const rpcId = body.id ?? null;
  const method = typeof body.method === 'string' ? body.method : '';
  const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<
    string,
    unknown
  >;

  const agentClient =
    typeof req.headers['x-mcp-client'] === 'string'
      ? req.headers['x-mcp-client']
      : typeof (params.clientInfo as { name?: string } | undefined)?.name === 'string'
        ? String((params.clientInfo as { name?: string }).name)
        : 'mcp-http-client';

  const headerUserId =
    typeof req.headers['x-anchorgraph-user'] === 'string' && req.headers['x-anchorgraph-user'].trim()
      ? req.headers['x-anchorgraph-user'].trim()
      : null;

  const args = (params.arguments && typeof params.arguments === 'object'
    ? params.arguments
    : {}) as Record<string, unknown>;

  const userId =
    typeof args.userId === 'string' && args.userId.trim()
      ? args.userId.trim()
      : headerUserId ??
        (typeof req.query.userId === 'string' && req.query.userId.trim()
          ? req.query.userId.trim()
          : SHARED_USER_SCOPE);

  const sessionId =
    typeof args.sessionId === 'string' && args.sessionId.trim()
      ? args.sessionId.trim()
      : typeof req.headers['x-anchorgraph-session'] === 'string'
        ? req.headers['x-anchorgraph-session']
        : 'sess_mcp';

  const requestedProjectId =
    typeof args.projectId === 'string' && args.projectId.trim()
      ? args.projectId.trim()
      : typeof req.query.projectId === 'string' && req.query.projectId.trim()
        ? req.query.projectId.trim()
        : null;

  const project = (requestedProjectId ? getProject(requestedProjectId) : null) ?? getDefaultProject();

  const finishLog = (status: 'ok' | 'error', toolName: string | null, previewObj: unknown) => {
    try {
      recordMcpLog({
        projectId: project.id,
        method: method || 'unknown',
        toolName,
        agentClient,
        userId,
        sessionId,
        status,
        durationMs: Date.now() - startedAt,
        payloadPreview: JSON.stringify(previewObj ?? {}).slice(0, 300),
      });
    } catch {
      // ignore audit write errors
    }
  };

  try {
    if (method === 'initialize') {
      const result = {
        protocolVersion: '2025-03-26',
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: {
          name: 'anchorgraph-memory',
          version: '2.0.0',
        },
      };
      finishLog('ok', null, params);
      res.json({ jsonrpc: '2.0', id: rpcId, result });
      return;
    }

    if (method === 'notifications/initialized' || method === 'ping') {
      res.json({ jsonrpc: '2.0', id: rpcId, result: {} });
      return;
    }

    if (method === 'tools/list') {
      finishLog('ok', null, { toolCount: MCP_TOOLS.length });
      res.json({ jsonrpc: '2.0', id: rpcId, result: { tools: MCP_TOOLS } });
      return;
    }

    if (method === 'resources/list') {
      const projects = listProjects();
      const resources = projects.map((p) => ({
        uri: `anchorgraph://projects/${p.id}/graph`,
        name: `${p.name} Knowledge Graph`,
        description: p.description || `Graph memory for ${p.repoSlug}`,
        mimeType: 'application/json',
      }));
      finishLog('ok', null, { resourceCount: resources.length });
      res.json({ jsonrpc: '2.0', id: rpcId, result: { resources } });
      return;
    }

    if (method === 'resources/read') {
      const uri = typeof params.uri === 'string' ? params.uri : '';
      const match = uri.match(/^anchorgraph:\/\/projects\/([^/]+)\/graph$/);
      const targetProjectId = match ? match[1] : project.id;
      const snapshot = exportProjectSnapshot(targetProjectId);
      if (!snapshot) {
        finishLog('error', null, { uri });
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32602, message: `Resource not found: ${uri}` },
        });
        return;
      }
      finishLog('ok', null, { uri });
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(snapshot, null, 2),
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';

      if (toolName === 'assemble_context' || toolName === 'query_memory') {
        const query = String(args.query ?? '').trim();
        if (!query) throw new Error('query is required.');
        const includeShared = args.includeShared !== false;
        const tokenBudget = Number(args.tokenBudget || 900);
        const synthesize = Boolean(args.synthesize);

        const assembled = assembleScopedContext({
          projectId: project.id,
          query,
          userId: typeof args.userId === 'string' && args.userId.trim() ? args.userId.trim() : userId,
          includeShared,
          includeSuperseded: false,
          tokenBudget,
        });

        let answer: string | null = null;
        if (synthesize) {
          try {
            answer = await answerFromAssembledContext({
              project,
              query,
              promptPacket: assembled.promptPacket,
            });
          } catch {
            answer = null;
          }
        }

        finishLog('ok', toolName, {
          userId: assembled.scope.userId,
          assembledTokens: assembled.metrics.assembledTokens,
          reductionPercent: assembled.metrics.reductionPercent,
        });

        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    scope: assembled.scope,
                    metrics: assembled.metrics,
                    answer,
                    promptPacket: assembled.promptPacket,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        });
        return;
      }

      if (toolName === 'log_interaction') {
        const commandOrPrompt = String(args.commandOrPrompt ?? '').trim();
        const rawOutput = String(args.rawOutput ?? '').trim();
        if (!commandOrPrompt) {
          throw new Error('commandOrPrompt is required.');
        }
        const agentName = String(args.agentName ?? agentClient ?? 'Google Antigravity');
        const kind = normalizeInteractionKind(String(args.kind ?? 'agent_result'));
        const result = await ingestInteractionWithGraph({
          projectId: project.id,
          agentName,
          userId,
          appId: project.repoSlug,
          sessionId,
          kind,
          commandOrPrompt,
          rawOutput,
        });
        finishLog('ok', toolName, {
          userId,
          nodesAdded: result.createdNodes.length,
          superseded: result.supersededNodeIds.length,
        });
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    status: 'indexed',
                    projectId: project.id,
                    userId,
                    sessionId,
                    interactionId: result.interaction.id,
                    summary: result.interaction.summary,
                    createdNodes: result.createdNodes.map((n) => ({
                      id: n.id,
                      type: n.type,
                      label: n.label,
                      pinned: n.pinned,
                    })),
                    createdEdges: result.createdEdges.length,
                    supersededNodeIds: result.supersededNodeIds,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        });
        return;
      }

      if (toolName === 'supersede_memory') {
        const oldNodeId = String(args.oldNodeId ?? '').trim();
        const newNodeId = String(args.newNodeId ?? '').trim();
        if (!oldNodeId || !newNodeId) {
          throw new Error('oldNodeId and newNodeId are required.');
        }
        const updated = supersedeNode({
          projectId: project.id,
          oldNodeId,
          newNodeId,
          reason: String(args.reason ?? `Marked superseded by ${agentClient}`),
        });
        if (!updated) throw new Error('Unable to supersede node. Verify both IDs exist.');
        finishLog('ok', toolName, { oldNodeId, newNodeId });
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ superseded: updated }, null, 2) }],
          },
        });
        return;
      }

      if (toolName === 'get_onboarding_brief') {
        const targetAgent = String(args.targetAgent ?? agentClient ?? 'Google Antigravity');
        const focusArea = String(args.focusArea ?? '');
        const scopeUser = typeof args.userId === 'string' && args.userId.trim() ? args.userId.trim() : userId;
        const nodes = getProjectNodes(project.id).filter(
          (n) =>
            n.status === 'current' &&
            (scopeUser === 'all' || n.userId === scopeUser || n.userId === SHARED_USER_SCOPE)
        );
        const nodeIds = new Set(nodes.map((n) => n.id));
        const edges = getProjectEdges(project.id).filter(
          (e) => nodeIds.has(e.sourceId) && nodeIds.has(e.targetId)
        );
        const interactions = getProjectInteractions(project.id, 15).filter(
          (i) => scopeUser === 'all' || i.userId === scopeUser || i.userId === SHARED_USER_SCOPE
        );
        const { markdown, referencedNodeIds } = await synthesizeOnboardingBrief({
          project,
          nodes,
          edges,
          interactions,
          targetAgent,
          userId: scopeUser,
          focusArea,
        });
        finishLog('ok', toolName, { targetAgent, scopeUser, cited: referencedNodeIds.length });
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [{ type: 'text', text: markdown }],
          },
        });
        return;
      }

      if (toolName === 'add_graph_node') {
        const label = String(args.label ?? '').trim();
        const summary = String(args.summary ?? '').trim();
        if (!label || !summary) throw new Error('label and summary are required.');
        const node = createNode({
          projectId: project.id,
          type: normalizeNodeType(String(args.type ?? 'decision')),
          label,
          summary,
          details: typeof args.details === 'string' ? args.details : '',
          filePath: typeof args.filePath === 'string' && args.filePath.trim() ? args.filePath : null,
          agentSource: agentClient,
          userId,
          appId: project.repoSlug,
          sessionId,
          pinned: Boolean(args.pinned),
        });
        let linkedEdge: GraphEdge | null = null;
        if (typeof args.linkToNodeId === 'string' && args.linkToNodeId.trim()) {
          linkedEdge = createEdge({
            projectId: project.id,
            sourceId: node.id,
            targetId: args.linkToNodeId.trim(),
            relation: normalizeRelation(String(args.relation ?? 'REFERENCES')),
            rationale: `Linked by ${agentClient}`,
          });
        }
        finishLog('ok', toolName, { nodeId: node.id, userId });
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ node, linkedEdge }, null, 2) }],
          },
        });
        return;
      }

      finishLog('error', toolName, { error: 'Unknown tool' });
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      });
      return;
    }

    finishLog('error', null, { method });
    res.json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32601, message: `Unsupported MCP method: ${method}` },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal MCP error';
    finishLog('error', typeof params.name === 'string' ? params.name : null, { error: message });
    res.json({
      jsonrpc: '2.0',
      id: rpcId,
      error: { code: -32000, message },
    });
  }
});

// Downloadable local stdio-to-HTTP MCP bridge script for Antigravity, Kilo Code, Cursor, Codex, Claude Code, Windsurf, Cline, Zed, T3 Code
app.get('/api/mcp/bridge-script', (req: Request, res: Response) => {
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = rawProto === 'http' ? 'http' : 'https';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  const safeHost = /^[a-zA-Z0-9._:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  const baseUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL.replace(/\/$/, '')
      : `${proto}://${safeHost}`;
  const rawProjectId =
    typeof req.query.projectId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(req.query.projectId.trim())
      ? req.query.projectId.trim()
      : getDefaultProject().id;
  const rawUserId =
    typeof req.query.userId === 'string' && /^[a-zA-Z0-9_.@+-]{1,80}$/.test(req.query.userId.trim())
      ? req.query.userId.trim()
      : SHARED_USER_SCOPE;
  const endpointUrl = `${baseUrl}/mcp?projectId=${encodeURIComponent(rawProjectId)}`;

  const script = `#!/usr/bin/env node
/**
 * AnchorGraph Universal Stdio-to-HTTP MCP Bridge
 * Works with Google Antigravity, Kilo Code, Cursor, OpenAI Codex, Claude Code,
 * Windsurf, Cline, Zed, T3 Code, and any stdio MCP client.
 */
import readline from 'node:readline';

const endpoint = process.env.ANCHORGRAPH_URL || ${JSON.stringify(endpointUrl)};
const apiToken = process.env.ANCHORGRAPH_TOKEN || '';
const clientName = process.env.ANCHORGRAPH_CLIENT || 'google-antigravity';
const userId = process.env.ANCHORGRAPH_USER || ${JSON.stringify(rawUserId)};
const sessionId = process.env.ANCHORGRAPH_SESSION || \`sess_\${Date.now().toString(36)}\`;

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }

  try {
    const headers = {
      'Content-Type': 'application/json',
      'X-MCP-Client': clientName,
      'X-AnchorGraph-User': userId,
      'X-AnchorGraph-Session': sessionId,
    };
    if (apiToken) headers['Authorization'] = \`Bearer \${apiToken}\`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed),
    });
    const payload = await response.json();
    if (parsed.id !== undefined && parsed.id !== null) {
      process.stdout.write(JSON.stringify(payload) + '\\n');
    }
  } catch (err) {
    if (parsed.id !== undefined && parsed.id !== null) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id,
          error: { code: -32000, message: err instanceof Error ? err.message : 'Bridge network error' },
        }) + '\\n'
      );
    }
  }
});
`;

  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="anchorgraph-mcp-bridge.mjs"');
  res.send(script);
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  res.status(500).json({ error: message });
});

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`AnchorGraph server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
