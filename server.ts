import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  assembleScopedContext,
  checkFileNodeSync,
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
  getProjectAuditEvents,
  getProjectEdges,
  getProjectIdentities,
  getProjectInteractions,
  getProjectMcpLogs,
  getProjectNodes,
  getProjectSavingsSummary,
  hardDeleteIdentityData,
  listProjects,
  normalizeDomain,
  normalizeInteractionKind,
  normalizeNodeType,
  normalizeRelation,
  normalizeStatus,
  purgeExpiredMemories,
  recordAuditEvent,
  recordMcpLog,
  RETRIEVAL_ENGINE_NAME,
  SHARED_USER_SCOPE,
  supersedeNode,
  TOKENIZER_NAME,
  updateNode,
  verifyAuditHashChain,
} from './server/db.ts';
import {
  authenticateRequest,
  claimInitialAdmin,
  createScopedApiToken,
  getAuthSessionState,
  issueSessionToken,
  listApiTokens,
  revokeApiToken,
  verifyAdminPassword,
  verifyApiToken,
  type VerifiedIdentity,
} from './server/auth.ts';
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
  UserRole,
} from './src/types.ts';

interface AuthedRequest extends Request {
  auth?: VerifiedIdentity;
}

const app = express();
app.use(express.json({ limit: '2mb' }));

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const identity = authenticateRequest(req);
  if (!identity) {
    res.status(401).json({
      error: 'Authentication required. Sign in or provide an Authorization: Bearer token.',
    });
    return;
  }
  req.auth = identity;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required for this action.' });
    return;
  }
  next();
}

function getAuditReason(req: Request): string {
  const headerVal = typeof req.headers['x-audit-reason'] === 'string' ? req.headers['x-audit-reason'] : '';
  const bodyVal = typeof req.body?.auditReason === 'string' ? req.body.auditReason : '';
  const queryVal = typeof req.query.auditReason === 'string' ? req.query.auditReason : '';
  return (bodyVal || headerVal || queryVal).trim().slice(0, 240);
}

function resolveAuthorizedReadScope(params: {
  auth: VerifiedIdentity;
  requestedUser?: string;
  projectId: string;
  auditReason: string;
  contextDescription: string;
}):
  | { ok: true; effectiveUserId: string; crossScope: boolean }
  | { ok: false; status: number; error: string } {
  const reqUser = (params.requestedUser || '').trim();

  // Normal users are ALWAYS restricted to their token's bound identity (+ optional org-shared)
  if (params.auth.role !== 'admin') {
    if (reqUser && reqUser !== params.auth.userId) {
      return {
        ok: false,
        status: 403,
        error: `Forbidden: Bearer token is scoped to ${params.auth.userId} and cannot read scope "${reqUser}".`,
      };
    }
    return { ok: true, effectiveUserId: params.auth.userId, crossScope: false };
  }

  // Admins default to their own scope unless they explicitly request cross-scope with an audit reason
  if (!reqUser || reqUser === params.auth.userId) {
    return { ok: true, effectiveUserId: params.auth.userId, crossScope: false };
  }

  if (params.auditReason.length < 5) {
    return {
      ok: false,
      status: 400,
      error:
        'Admin cross-scope reads require an explicit auditReason (minimum 5 characters) to be logged in audit_events.',
    };
  }

  recordAuditEvent({
    projectId: params.projectId,
    actorUserId: params.auth.userId,
    action: 'CROSS_SCOPE_READ',
    targetUserId: reqUser,
    newValue: params.contextDescription,
    reason: params.auditReason,
  });

  return { ok: true, effectiveUserId: reqUser, crossScope: true };
}

function resolveAuthorizedWriteUser(auth: VerifiedIdentity, requestedUser?: string): {
  ok: true;
  userId: string;
} | {
  ok: false;
  status: number;
  error: string;
} {
  const reqUser = (requestedUser || '').trim();
  if (!reqUser) return { ok: true, userId: auth.userId };
  if (auth.role === 'admin') return { ok: true, userId: reqUser.slice(0, 80) };
  if (reqUser === auth.userId || reqUser === SHARED_USER_SCOPE) {
    return { ok: true, userId: reqUser };
  }
  return {
    ok: false,
    status: 403,
    error: `Forbidden: Bearer token is scoped to ${auth.userId} and cannot write as "${reqUser}".`,
  };
}

function canAccessNode(auth: VerifiedIdentity, node: GraphNode): boolean {
  if (auth.role === 'admin') return true;
  return node.userId === auth.userId || node.userId === SHARED_USER_SCOPE;
}

function getSafePublicBaseUrl(req: Request): string {
  const configured = (process.env.APP_URL || '').trim();
  if (
    configured &&
    configured !== 'MY_APP_URL' &&
    !configured.includes('ais-dev-') &&
    !configured.includes('ais-pre-')
  ) {
    return configured.replace(/\/$/, '');
  }
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  if (
    rawHost.includes('ais-dev-') ||
    rawHost.includes('ais-pre-') ||
    rawHost.includes('.run.app')
  ) {
    return 'http://localhost:3000';
  }
  const safeHost = /^[a-zA-Z0-9._:-]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  const proto = safeHost.startsWith('localhost') || safeHost.startsWith('127.0.0.1') ? 'http' : 'https';
  return `${proto}://${safeHost}`;
}

async function ingestInteractionWithGraph(params: {
  projectId: string;
  agentName: string;
  userId: string;
  actorUserId: string;
  appId: string;
  sessionId: string;
  kind: InteractionKind;
  commandOrPrompt: string;
  rawOutput: string;
  skipAi?: boolean;
}) {
  const allNodes = getProjectNodes(params.projectId);
  const visibleNodes = allNodes.filter(
    (n) => n.userId === params.userId || n.userId === SHARED_USER_SCOPE
  );
  const existingIdSet = new Set(visibleNodes.map((n) => n.id));

  let summary = '';
  const createdNodes: GraphNode[] = [];
  const createdEdges: GraphEdge[] = [];
  const supersededNodeIds: string[] = [];
  const touchedNodeIds = new Set<string>();
  let aiWarning: string | null = null;
  let extractionTokensUsed = 0;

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
      visibleNodes
    );

    summary = extracted.summary;
    extractionTokensUsed = extracted.extractionTokensUsed;

    for (const existingId of extracted.matchedExistingNodeIds) {
      if (existingIdSet.has(existingId)) {
        touchedNodeIds.add(existingId);
      }
    }

    const tempIdToRealId = new Map<string, string>();
    for (const candidate of extracted.newNodes) {
      // Never allow automated unattended extraction to auto-pin invariants without human approval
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
        pinned: false,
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

    for (const sup of extracted.supersedes) {
      const newId = resolveRef(sup.replacementRef);
      if (existingIdSet.has(sup.oldNodeId) && newId && sup.oldNodeId !== newId) {
        const updated = supersedeNode({
          projectId: params.projectId,
          oldNodeId: sup.oldNodeId,
          newNodeId: newId,
          reason: sup.reason,
          actorUserId: params.actorUserId,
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
    extractionTokensUsed,
  });

  return {
    interaction,
    createdNodes,
    createdEdges,
    supersededNodeIds,
    extractionTokensUsed,
    aiWarning,
  };
}

// ============================================================================
// Public Health, Discovery & Authentication Endpoints
// ============================================================================

app.get('/api/health', (_req: Request, res: Response) => {
  const llm = getActiveProviderStatus();
  res.json({
    ok: true,
    authEnforced: true,
    tokenizer: TOKENIZER_NAME,
    retrievalEngine: RETRIEVAL_ENGINE_NAME,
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

app.get('/api/auth/status', (req: Request, res: Response) => {
  res.json(getAuthSessionState(req));
});

app.post('/api/auth/setup', (req: Request, res: Response) => {
  const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const claimed = claimInitialAdmin({ userId, password });
  if (!claimed.ok) {
    res.status(claimed.status).json({ error: claimed.error });
    return;
  }
  const token = issueSessionToken(claimed.userId, 'admin');
  res.status(201).json({
    token,
    session: {
      authenticated: true,
      setupRequired: false,
      userId: claimed.userId,
      role: 'admin',
      authSource: 'session',
      envPasswordConfigured: false,
    },
  });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const apiToken = typeof req.body?.apiToken === 'string' ? req.body.apiToken.trim() : '';

  if (apiToken) {
    const verified = verifyApiToken(apiToken);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or revoked API token.' });
      return;
    }
    res.json({
      token: apiToken,
      session: {
        authenticated: true,
        setupRequired: false,
        userId: verified.userId,
        role: verified.role,
        authSource: verified.authSource,
        envPasswordConfigured: Boolean((process.env.ANCHORGRAPH_ADMIN_PASSWORD || '').trim()),
      },
    });
    return;
  }

  if (!password) {
    res.status(400).json({ error: 'Provide either admin password or a personal API token.' });
    return;
  }

  const verified = verifyAdminPassword(password);
  if (!verified.valid) {
    res.status(401).json({ error: 'Invalid admin password.' });
    return;
  }

  const token = issueSessionToken(verified.userId, 'admin');
  res.json({
    token,
    session: {
      authenticated: true,
      setupRequired: false,
      userId: verified.userId,
      role: 'admin',
      authSource: 'session',
      envPasswordConfigured: Boolean((process.env.ANCHORGRAPH_ADMIN_PASSWORD || '').trim()),
    },
  });
});

app.post('/api/auth/logout', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// ============================================================================
// Scoped API Token Management (Admin Only)
// ============================================================================

app.get('/api/tokens', requireAuth, requireAdmin, (_req: AuthedRequest, res: Response) => {
  res.json({ tokens: listApiTokens() });
});

app.post('/api/tokens', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
  const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
  const userId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
  const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'user';
  const projectId =
    typeof req.body?.projectId === 'string' && req.body.projectId.trim()
      ? req.body.projectId.trim()
      : getDefaultProject().id;

  if (!userId || userId.length < 2 || !/^[a-zA-Z0-9._:@+-]+$/.test(userId)) {
    res.status(400).json({ error: 'Provide a valid userId to bind this token to (e.g. dev@company.com).' });
    return;
  }

  const expiresInDays =
    typeof req.body?.expiresInDays === 'number' && Number.isFinite(req.body.expiresInDays)
      ? Math.max(1, Math.min(365, Math.round(req.body.expiresInDays)))
      : 90;

  const created = createScopedApiToken({
    label: label || `${userId} (${role})`,
    userId,
    role,
    createdBy: req.auth!.userId,
    expiresInDays,
  });

  recordAuditEvent({
    projectId,
    actorUserId: req.auth!.userId,
    action: 'TOKEN_CREATED',
    targetUserId: userId,
    newValue: `${created.summary.tokenPrefix}... (role=${role}, ttl=${expiresInDays}d, expires=${created.summary.expiresAt?.slice(0, 10) ?? 'none'})`,
    reason: 'Issued scoped Bearer API token (show-once, SHA-256 hashed)',
  });

  res.status(201).json(created);
});

app.delete('/api/tokens/:tokenId', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
  const tokenId = String(req.params.tokenId);
  const projectId =
    typeof req.query.projectId === 'string' && req.query.projectId.trim()
      ? req.query.projectId.trim()
      : getDefaultProject().id;

  const revoked = revokeApiToken(tokenId);
  if (!revoked) {
    res.status(404).json({ error: 'Token not found.' });
    return;
  }

  recordAuditEvent({
    projectId,
    actorUserId: req.auth!.userId,
    action: 'TOKEN_REVOKED',
    targetUserId: revoked.userId,
    oldValue: `${revoked.tokenPrefix}... (${revoked.label})`,
    newValue: 'revoked',
    reason: 'Admin revoked Bearer API token',
  });

  res.json({ token: revoked });
});

// ============================================================================
// Authenticated Project & Graph REST API
// ============================================================================

app.get('/api/projects', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ projects: listProjects() });
});

app.post('/api/projects', requireAuth, (req: AuthedRequest, res: Response) => {
  const { name, repoSlug, domain, description } = req.body ?? {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    res.status(400).json({ error: 'Project name must be at least 2 characters.' });
    return;
  }
  const normalizedDomain = normalizeDomain(typeof domain === 'string' ? domain : 'engineering');
  const project = createProject({
    name: name.trim().slice(0, 100),
    repoSlug:
      typeof repoSlug === 'string' && repoSlug.trim().length > 0
        ? repoSlug.trim().slice(0, 120)
        : name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    domain: normalizedDomain,
    description: typeof description === 'string' ? description.trim().slice(0, 400) : '',
  });
  res.status(201).json({ project });
});

app.post('/api/projects/from-template', requireAuth, (req: AuthedRequest, res: Response) => {
  const domain = typeof req.body?.domain === 'string' ? req.body.domain.trim() : '';
  if (domain === 'healthcare' || domain === 'defense') {
    res.status(400).json({
      error:
        'Healthcare and Defense templates are architectural design concepts only. They are disabled from production launch until independent compliance controls (HIPAA BAA / FedRAMP / IL4-IL6) are implemented.',
    });
    return;
  }
  const project = createProjectFromTemplate(domain);
  if (!project) {
    res.status(400).json({ error: 'Unknown or non-launchable template domain.' });
    return;
  }
  res.status(201).json({ project });
});

app.delete('/api/projects/:projectId', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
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

app.get('/api/projects/:projectId/graph', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const auth = req.auth!;
  const requestedScope = typeof req.query.scopeUser === 'string' ? req.query.scopeUser.trim() : '';
  const includeShared = req.query.includeShared !== 'false';
  const shouldLogAudit = req.query.logAudit === '1';

  let effectiveScope = auth.userId;
  if (requestedScope && requestedScope !== auth.userId) {
    const scopeCheck = resolveAuthorizedReadScope({
      auth,
      requestedUser: requestedScope,
      projectId,
      auditReason: getAuditReason(req),
      contextDescription: `Graph workspace read (${requestedScope})`,
    });
    if (!scopeCheck.ok) {
      res.status(scopeCheck.status).json({ error: scopeCheck.error });
      return;
    }
    effectiveScope = scopeCheck.effectiveUserId;
    // Note: resolveAuthorizedReadScope already logged CROSS_SCOPE_READ.
    void shouldLogAudit;
  }

  const allNodes = getProjectNodes(projectId);
  const visibleNodes = allNodes.filter((n) => {
    if (effectiveScope === 'all' && auth.role === 'admin') return true;
    return n.userId === effectiveScope || (includeShared && n.userId === SHARED_USER_SCOPE);
  });
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));

  const visibleEdges = getProjectEdges(projectId).filter(
    (e) => visibleNodeIds.has(e.sourceId) && visibleNodeIds.has(e.targetId)
  );

  const visibleInteractions = getProjectInteractions(projectId, 100).filter((i) => {
    if (effectiveScope === 'all' && auth.role === 'admin') return true;
    return i.userId === effectiveScope || (includeShared && i.userId === SHARED_USER_SCOPE);
  });

  const visibleMcpLogs = getProjectMcpLogs(projectId, 60).filter((l) => {
    if (effectiveScope === 'all' && auth.role === 'admin') return true;
    return l.userId === effectiveScope || l.userId === SHARED_USER_SCOPE;
  });

  const identities =
    auth.role === 'admin'
      ? getProjectIdentities(projectId)
      : Array.from(new Set([auth.userId, SHARED_USER_SCOPE]));

  const auditEvents =
    auth.role === 'admin'
      ? getProjectAuditEvents(projectId, 100)
      : getProjectAuditEvents(projectId, 100).filter(
          (e) => e.actorUserId === auth.userId || e.targetUserId === auth.userId
        );

  const chainCheck = verifyAuditHashChain(projectId);

  res.json({
    project,
    activeScope: effectiveScope,
    nodes: visibleNodes,
    edges: visibleEdges,
    interactions: visibleInteractions,
    mcpLogs: visibleMcpLogs,
    identities,
    savingsSummary: getProjectSavingsSummary(projectId),
    auditEvents,
    auditChainValid: chainCheck.valid,
  });
});

app.get('/api/projects/:projectId/export', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const snapshot = exportProjectSnapshot(projectId);
  if (!snapshot) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const auth = req.auth!;
  const requestedScope =
    typeof req.query.scopeUser === 'string' ? req.query.scopeUser.trim().slice(0, 80) : '';
  const includeShared = req.query.includeShared !== 'false';
  const auditReason = getAuditReason(req);

  let effectiveUser = auth.userId;

  if (requestedScope && requestedScope !== auth.userId && requestedScope !== SHARED_USER_SCOPE) {
    if (auth.role !== 'admin') {
      res.status(403).json({
        error: `Forbidden: Token is bound to "${auth.userId}" and cannot export scope "${requestedScope}".`,
      });
      return;
    }
    if (auditReason.length < 5) {
      res.status(400).json({
        error:
          'Admin cross-scope export requires an explicit auditReason (minimum 5 characters) logged in audit_events.',
      });
      return;
    }
    effectiveUser = requestedScope;
  }

  const allowedNodes =
    effectiveUser === 'all'
      ? snapshot.nodes
      : snapshot.nodes.filter(
          (n) => n.userId === effectiveUser || (includeShared && n.userId === SHARED_USER_SCOPE)
        );
  const allowedIds = new Set(allowedNodes.map((n) => n.id));
  const allowedEdges = snapshot.edges.filter(
    (e) => allowedIds.has(e.sourceId) && allowedIds.has(e.targetId)
  );
  const allowedInteractions =
    effectiveUser === 'all'
      ? snapshot.interactions
      : snapshot.interactions.filter(
          (i) => i.userId === effectiveUser || (includeShared && i.userId === SHARED_USER_SCOPE)
        );

  if (effectiveUser !== auth.userId) {
    recordAuditEvent({
      projectId,
      actorUserId: auth.userId,
      action: 'CROSS_SCOPE_EXPORT',
      targetUserId: effectiveUser,
      newValue: `Exported ${allowedNodes.length} nodes, ${allowedInteractions.length} interactions (scope=${effectiveUser})`,
      reason: auditReason,
    });
  }

  res.json({
    ...snapshot,
    scopedTo: effectiveUser,
    includeShared,
    nodes: allowedNodes,
    edges: allowedEdges,
    interactions: allowedInteractions,
  });
});

app.post('/api/projects/:projectId/nodes', requireAuth, (req: AuthedRequest, res: Response) => {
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

  const writeCheck = resolveAuthorizedWriteUser(
    req.auth!,
    typeof userId === 'string' ? userId : undefined
  );
  if (!writeCheck.ok) {
    res.status(writeCheck.status).json({ error: writeCheck.error });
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
    userId: writeCheck.userId,
    appId: typeof appId === 'string' && appId.trim() ? appId.trim() : project.repoSlug,
    sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'sess_manual',
    pinned: Boolean(pinned),
  });
  res.status(201).json({ node });
});

app.patch('/api/projects/:projectId/nodes/:nodeId', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const nodeId = String(req.params.nodeId);
  const existing = getProjectNodes(projectId).find((n) => n.id === nodeId);
  if (!existing) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  if (!canAccessNode(req.auth!, existing)) {
    res.status(403).json({ error: 'Forbidden: You cannot modify another user’s private memory node.' });
    return;
  }

  const { label, summary, details, filePath, userId, status, supersededBy, pinned, type } =
    req.body ?? {};

  let nextUserId: string | undefined;
  if (typeof userId === 'string') {
    const writeCheck = resolveAuthorizedWriteUser(req.auth!, userId);
    if (!writeCheck.ok) {
      res.status(writeCheck.status).json({ error: writeCheck.error });
      return;
    }
    nextUserId = writeCheck.userId;
  }

  const updated = updateNode(projectId, nodeId, {
    label: typeof label === 'string' ? label : undefined,
    summary: typeof summary === 'string' ? summary : undefined,
    details: typeof details === 'string' ? details : undefined,
    filePath: filePath === null || typeof filePath === 'string' ? filePath : undefined,
    userId: nextUserId,
    status: typeof status === 'string' ? (normalizeStatus(status) as MemoryStatus) : undefined,
    supersededBy:
      supersededBy === null || typeof supersededBy === 'string' ? supersededBy : undefined,
    pinned: typeof pinned === 'boolean' ? pinned : undefined,
    type: typeof type === 'string' ? normalizeNodeType(type) : undefined,
  }, req.auth!.userId);
  if (!updated) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  res.json({ node: updated });
});

app.post('/api/projects/:projectId/nodes/:nodeId/check-sync', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const nodeId = String(req.params.nodeId);
  const existing = getProjectNodes(projectId).find((n) => n.id === nodeId);
  if (!existing) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  if (!canAccessNode(req.auth!, existing)) {
    res.status(403).json({ error: 'Forbidden: Cannot inspect sync state of another user’s private node.' });
    return;
  }
  const updated = checkFileNodeSync(projectId, nodeId);
  res.json({ node: updated });
});

app.post('/api/projects/:projectId/nodes/:nodeId/supersede', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const oldNodeId = String(req.params.nodeId);
  const { newNodeId, reason } = req.body ?? {};
  if (typeof newNodeId !== 'string' || !newNodeId.trim()) {
    res.status(400).json({ error: 'newNodeId is required to supersede an existing memory.' });
    return;
  }
  const allNodes = getProjectNodes(projectId);
  const oldNode = allNodes.find((n) => n.id === oldNodeId);
  const newNode = allNodes.find((n) => n.id === newNodeId.trim());
  if (!oldNode || !newNode) {
    res.status(404).json({ error: 'Unable to supersede node. Verify both nodes exist.' });
    return;
  }
  if (!canAccessNode(req.auth!, oldNode) || !canAccessNode(req.auth!, newNode)) {
    res.status(403).json({ error: 'Forbidden: Cannot supersede nodes outside your authorized scope.' });
    return;
  }
  const updated = supersedeNode({
    projectId,
    oldNodeId,
    newNodeId: newNodeId.trim(),
    reason: typeof reason === 'string' && reason.trim() ? reason.trim() : 'Marked superseded by user',
    actorUserId: req.auth!.userId,
  });
  if (!updated) {
    res.status(400).json({ error: 'Unable to supersede node. Verify both nodes differ.' });
    return;
  }
  res.json({ node: updated });
});

app.delete('/api/projects/:projectId/nodes/:nodeId', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const nodeId = String(req.params.nodeId);
  const existing = getProjectNodes(projectId).find((n) => n.id === nodeId);
  if (!existing) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  if (!canAccessNode(req.auth!, existing)) {
    res.status(403).json({ error: 'Forbidden: Cannot delete another user’s private memory node.' });
    return;
  }
  const deleted = deleteNode(projectId, nodeId);
  if (!deleted) {
    res.status(404).json({ error: 'Node not found.' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/projects/:projectId/edges', requireAuth, (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const { sourceId, targetId, relation, rationale } = req.body ?? {};
  if (typeof sourceId !== 'string' || typeof targetId !== 'string') {
    res.status(400).json({ error: 'sourceId and targetId are required.' });
    return;
  }
  const allNodes = getProjectNodes(projectId);
  const src = allNodes.find((n) => n.id === sourceId);
  const tgt = allNodes.find((n) => n.id === targetId);
  if (!src || !tgt || !canAccessNode(req.auth!, src) || !canAccessNode(req.auth!, tgt)) {
    res.status(403).json({ error: 'Forbidden or missing nodes for edge creation.' });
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

app.delete('/api/projects/:projectId/edges/:edgeId', requireAuth, (req: AuthedRequest, res: Response) => {
  const deleted = deleteEdge(String(req.params.projectId), String(req.params.edgeId));
  if (!deleted) {
    res.status(404).json({ error: 'Edge not found.' });
    return;
  }
  res.json({ deleted: true });
});

// ============================================================================
// Governance: Hard Delete Identity (GDPR Erasure) & Retention Purge
// ============================================================================

app.delete(
  '/api/projects/:projectId/identities/:userId',
  requireAuth,
  (req: AuthedRequest, res: Response) => {
    const projectId = String(req.params.projectId);
    const targetUserId = decodeURIComponent(String(req.params.userId)).trim();
    const project = getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const auth = req.auth!;
    if (auth.role !== 'admin' && auth.userId !== targetUserId) {
      res.status(403).json({ error: 'Forbidden: Only admins or the identity owner may hard-delete an identity scope.' });
      return;
    }
    if (targetUserId === SHARED_USER_SCOPE && auth.role !== 'admin') {
      res.status(403).json({ error: 'Only an administrator can purge org-shared memories.' });
      return;
    }

    const reason = getAuditReason(req) || 'User-requested identity erasure';
    const result = hardDeleteIdentityData({
      projectId,
      targetUserId,
      actorUserId: auth.userId,
      reason,
    });
    res.json({ erased: true, targetUserId, ...result });
  }
);

app.post(
  '/api/projects/:projectId/retention/purge',
  requireAuth,
  requireAdmin,
  (req: AuthedRequest, res: Response) => {
    const projectId = String(req.params.projectId);
    const project = getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const olderThanDays = Number(req.body?.olderThanDays);
    if (!Number.isFinite(olderThanDays) || olderThanDays < 1 || olderThanDays > 3650) {
      res.status(400).json({ error: 'olderThanDays must be a number between 1 and 3650.' });
      return;
    }
    const includeSupersededOnly = req.body?.includeSupersededOnly !== false;
    const reason = getAuditReason(req) || `Scheduled retention purge (${olderThanDays} days)`;

    const result = purgeExpiredMemories({
      projectId,
      olderThanDays,
      includeSupersededOnly,
      actorUserId: req.auth!.userId,
      reason,
    });
    res.json({ purged: true, olderThanDays, includeSupersededOnly, ...result });
  }
);

// ============================================================================
// Diff-Before-Compile Interaction Review + Direct Ingest
// ============================================================================

app.post(
  '/api/projects/:projectId/interactions/preview',
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    const projectId = String(req.params.projectId);
    const project = getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { agentName, userId, sessionId, kind, commandOrPrompt, rawOutput, skipAi } = req.body ?? {};
    if (typeof commandOrPrompt !== 'string' || commandOrPrompt.trim().length < 2) {
      res.status(400).json({ error: 'commandOrPrompt is required.' });
      return;
    }

    const writeCheck = resolveAuthorizedWriteUser(
      req.auth!,
      typeof userId === 'string' ? userId : undefined
    );
    if (!writeCheck.ok) {
      res.status(writeCheck.status).json({ error: writeCheck.error });
      return;
    }

    const cleanAgent =
      typeof agentName === 'string' && agentName.trim() ? agentName.trim() : 'Claude Code';
    const cleanKind = normalizeInteractionKind(String(kind || 'agent_result'));
    const cleanPrompt = commandOrPrompt.trim();
    const cleanOutput = typeof rawOutput === 'string' ? rawOutput.trim() : '';

    if (skipAi) {
      const nodeType: NodeType =
        cleanKind === 'command'
          ? 'command'
          : cleanKind === 'error'
            ? 'bug'
            : cleanKind === 'decision'
              ? 'decision'
              : 'agent_run';
      res.json({
        summary: cleanPrompt.slice(0, 220),
        extractionTokensUsed: 0,
        providerLabel: 'Deterministic (skipAi)',
        matchedExistingNodeIds: [],
        newNodes: [
          {
            tempId: 'tmp_1',
            type: nodeType,
            label: `${cleanAgent}: ${cleanPrompt.slice(0, 70)}`,
            summary: (cleanOutput || cleanPrompt).slice(0, 320),
            details: cleanOutput.slice(0, 2000),
            filePath: null,
            suggestedPinned: false,
          },
        ],
        edges: [],
        supersedes: [],
      });
      return;
    }

    const allNodes = getProjectNodes(projectId);
    const visibleNodes = allNodes.filter(
      (n) =>
        req.auth!.role === 'admin' ||
        n.userId === writeCheck.userId ||
        n.userId === SHARED_USER_SCOPE
    );
    const nodeById = new Map(visibleNodes.map((n) => [n.id, n]));

    try {
      const extracted = await extractInteractionGraph(
        {
          agentName: cleanAgent,
          userId: writeCheck.userId,
          sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'sess_preview',
          kind: cleanKind,
          commandOrPrompt: cleanPrompt,
          rawOutput: cleanOutput,
        },
        visibleNodes
      );

      res.json({
        summary: extracted.summary,
        extractionTokensUsed: extracted.extractionTokensUsed,
        providerLabel: extracted.providerLabel,
        matchedExistingNodeIds: extracted.matchedExistingNodeIds.filter((id) => nodeById.has(id)),
        newNodes: extracted.newNodes.map((n) => ({
          tempId: n.tempId,
          type: normalizeNodeType(n.type),
          label: n.label,
          summary: n.summary,
          details: n.details,
          filePath: n.filePath,
          suggestedPinned: Boolean(n.pinned),
        })),
        edges: extracted.edges.map((e) => ({
          sourceRef: e.sourceRef,
          targetRef: e.targetRef,
          relation: normalizeRelation(e.relation),
          rationale: e.rationale,
        })),
        supersedes: extracted.supersedes
          .filter((s) => nodeById.has(s.oldNodeId))
          .map((s) => {
            const old = nodeById.get(s.oldNodeId)!;
            return {
              oldNodeId: s.oldNodeId,
              oldNodeLabel: old.label,
              oldNodeSummary: old.summary,
              replacementRef: s.replacementRef,
              reason: s.reason,
            };
          }),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to preview extraction with configured AI provider.';
      res.status(502).json({ error: message });
    }
  }
);

app.post(
  '/api/projects/:projectId/interactions/commit',
  requireAuth,
  (req: AuthedRequest, res: Response) => {
    const projectId = String(req.params.projectId);
    const project = getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const {
      agentName,
      userId,
      appId,
      sessionId,
      kind,
      commandOrPrompt,
      rawOutput,
      summary,
      extractionTokensUsed = 0,
      approvedNodes = [],
      approvedEdges = [],
      approvedSupersedes = [],
      matchedExistingNodeIds = [],
    } = req.body ?? {};

    if (typeof commandOrPrompt !== 'string' || commandOrPrompt.trim().length < 2) {
      res.status(400).json({ error: 'commandOrPrompt is required.' });
      return;
    }

    const writeCheck = resolveAuthorizedWriteUser(
      req.auth!,
      typeof userId === 'string' ? userId : undefined
    );
    if (!writeCheck.ok) {
      res.status(writeCheck.status).json({ error: writeCheck.error });
      return;
    }

    const existingVisibleIds = new Set(
      getProjectNodes(projectId)
        .filter((n) => canAccessNode(req.auth!, n))
        .map((n) => n.id)
    );

    const tempIdToRealId = new Map<string, string>();
    const createdNodes: GraphNode[] = [];
    const createdEdges: GraphEdge[] = [];
    const supersededNodeIds: string[] = [];
    const touchedNodeIds = new Set<string>();

    if (Array.isArray(matchedExistingNodeIds)) {
      for (const id of matchedExistingNodeIds) {
        if (typeof id === 'string' && existingVisibleIds.has(id)) touchedNodeIds.add(id);
      }
    }

    const cleanAgent =
      typeof agentName === 'string' && agentName.trim() ? agentName.trim() : 'Claude Code';
    const cleanApp = typeof appId === 'string' && appId.trim() ? appId.trim() : project.repoSlug;
    const cleanSession =
      typeof sessionId === 'string' && sessionId.trim()
        ? sessionId.trim()
        : `sess_${crypto.randomBytes(3).toString('hex')}`;

    if (Array.isArray(approvedNodes)) {
      for (const item of approvedNodes.slice(0, 12)) {
        if (!item || typeof item.label !== 'string' || !item.label.trim()) continue;
        const created = createNode({
          projectId,
          type: normalizeNodeType(String(item.type || 'decision')),
          label: item.label.trim(),
          summary: typeof item.summary === 'string' && item.summary.trim() ? item.summary.trim() : item.label.trim(),
          details: typeof item.details === 'string' ? item.details : '',
          filePath: typeof item.filePath === 'string' && item.filePath.trim() ? item.filePath.trim() : null,
          agentSource: cleanAgent,
          userId: writeCheck.userId,
          appId: cleanApp,
          sessionId: cleanSession,
          pinned: Boolean(item.pinned),
        });
        if (typeof item.tempId === 'string' && item.tempId.trim()) {
          tempIdToRealId.set(item.tempId.trim(), created.id);
        }
        createdNodes.push(created);
        touchedNodeIds.add(created.id);
      }
    }

    const resolveRef = (ref: string): string | null => {
      if (tempIdToRealId.has(ref)) return tempIdToRealId.get(ref) ?? null;
      if (existingVisibleIds.has(ref)) return ref;
      return null;
    };

    if (Array.isArray(approvedEdges)) {
      for (const e of approvedEdges.slice(0, 24)) {
        if (!e || typeof e.sourceRef !== 'string' || typeof e.targetRef !== 'string') continue;
        const sourceId = resolveRef(e.sourceRef);
        const targetId = resolveRef(e.targetRef);
        if (sourceId && targetId && sourceId !== targetId) {
          const created = createEdge({
            projectId,
            sourceId,
            targetId,
            relation: normalizeRelation(String(e.relation || 'REFERENCES')),
            rationale: typeof e.rationale === 'string' ? e.rationale : '',
          });
          if (created) createdEdges.push(created);
        }
      }
    }

    if (Array.isArray(approvedSupersedes)) {
      for (const s of approvedSupersedes.slice(0, 10)) {
        if (!s || typeof s.oldNodeId !== 'string' || typeof s.replacementRef !== 'string') continue;
        const newId = resolveRef(s.replacementRef);
        if (existingVisibleIds.has(s.oldNodeId) && newId && s.oldNodeId !== newId) {
          const updated = supersedeNode({
            projectId,
            oldNodeId: s.oldNodeId,
            newNodeId: newId,
            reason: typeof s.reason === 'string' && s.reason.trim() ? s.reason.trim() : 'Approved during diff review',
            actorUserId: req.auth!.userId,
          });
          if (updated) supersededNodeIds.push(updated.id);
        }
      }
    }

    const interaction = createInteraction({
      projectId,
      agentName: cleanAgent,
      userId: writeCheck.userId,
      appId: cleanApp,
      sessionId: cleanSession,
      kind: normalizeInteractionKind(String(kind || 'agent_result')),
      commandOrPrompt: commandOrPrompt.trim(),
      rawOutput: typeof rawOutput === 'string' ? rawOutput.trim() : '',
      summary:
        typeof summary === 'string' && summary.trim()
          ? summary.trim()
          : commandOrPrompt.trim().slice(0, 180),
      extractedNodeIds: Array.from(touchedNodeIds),
      supersededNodeIds,
      extractionTokensUsed: Math.max(0, Math.round(Number(extractionTokensUsed) || 0)),
    });

    res.status(201).json({
      interaction,
      createdNodes,
      createdEdges,
      supersededNodeIds,
      extractionTokensUsed: interaction.extractionTokensUsed,
    });
  }
);

app.post('/api/projects/:projectId/interactions', requireAuth, async (req: AuthedRequest, res: Response) => {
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
  const writeCheck = resolveAuthorizedWriteUser(
    req.auth!,
    typeof userId === 'string' ? userId : undefined
  );
  if (!writeCheck.ok) {
    res.status(writeCheck.status).json({ error: writeCheck.error });
    return;
  }
  try {
    const result = await ingestInteractionWithGraph({
      projectId,
      agentName:
        typeof agentName === 'string' && agentName.trim() ? agentName.trim() : 'Claude Code',
      userId: writeCheck.userId,
      actorUserId: req.auth!.userId,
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

// ============================================================================
// Token-Budgeted, Server-Enforced Identity-Scoped Context Packet Assembly
// ============================================================================

app.post('/api/projects/:projectId/assemble', requireAuth, async (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const {
    query = '',
    userId = '',
    includeShared = true,
    includeSuperseded = false,
    tokenBudget = 900,
    synthesize = false,
  } = req.body ?? {};

  const scopeCheck = resolveAuthorizedReadScope({
    auth: req.auth!,
    requestedUser: typeof userId === 'string' ? userId : '',
    projectId,
    auditReason: getAuditReason(req),
    contextDescription: `Context assembly query: "${String(query || '').slice(0, 80)}"`,
  });
  if (!scopeCheck.ok) {
    res.status(scopeCheck.status).json({ error: scopeCheck.error });
    return;
  }

  const assembled = assembleScopedContext({
    projectId,
    query: typeof query === 'string' ? query.trim() : '',
    userId: scopeCheck.effectiveUserId,
    includeShared: Boolean(includeShared),
    includeSuperseded: Boolean(includeSuperseded),
    tokenBudget: Number(tokenBudget) || 900,
  });

  let answer: string | null = null;
  let citedNodeIds: string[] = [];
  let aiError: string | null = null;

  if (synthesize && typeof query === 'string' && query.trim().length >= 2) {
    try {
      const grounded = await answerFromAssembledContext({
        project,
        query: query.trim(),
        promptPacket: assembled.promptPacket,
        allowedNodeIds: assembled.items.map((item) => item.node.id),
      });
      answer = grounded.answer;
      citedNodeIds = grounded.citedNodeIds;
    } catch (err) {
      aiError = err instanceof Error ? err.message : 'AI synthesis unavailable.';
    }
  }

  res.json({
    query: typeof query === 'string' ? query.trim() : '',
    ...assembled,
    answer,
    citedNodeIds,
    aiError,
  });
});

app.post('/api/projects/:projectId/brief', requireAuth, async (req: AuthedRequest, res: Response) => {
  const projectId = String(req.params.projectId);
  const project = getProject(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const targetAgent =
    typeof req.body?.targetAgent === 'string' && req.body.targetAgent.trim()
      ? req.body.targetAgent.trim().slice(0, 60)
      : 'Claude Code';
  const requestedUser =
    typeof req.body?.userId === 'string' ? req.body.userId.trim().slice(0, 80) : '';
  const includeShared = req.body?.includeShared !== false;
  const focusArea =
    typeof req.body?.focusArea === 'string' ? req.body.focusArea.trim().slice(0, 240) : '';

  const scopeCheck = resolveAuthorizedReadScope({
    auth: req.auth!,
    requestedUser,
    projectId,
    auditReason: getAuditReason(req),
    contextDescription: `Handoff brief generation (${targetAgent})`,
  });
  if (!scopeCheck.ok) {
    res.status(scopeCheck.status).json({ error: scopeCheck.error });
    return;
  }

  const effectiveUser = scopeCheck.effectiveUserId;
  const allNodes = getProjectNodes(projectId);
  const scopedNodes = allNodes.filter((n) => {
    if (n.status !== 'current') return false;
    if (effectiveUser === 'all') return true;
    return n.userId === effectiveUser || (includeShared && n.userId === SHARED_USER_SCOPE);
  });
  const scopedNodeIds = new Set(scopedNodes.map((n) => n.id));
  const edges = getProjectEdges(projectId).filter(
    (e) => scopedNodeIds.has(e.sourceId) && scopedNodeIds.has(e.targetId)
  );
  const interactions = getProjectInteractions(projectId, 20).filter((i) => {
    if (effectiveUser === 'all') return true;
    return i.userId === effectiveUser || (includeShared && i.userId === SHARED_USER_SCOPE);
  });

  try {
    const { markdown, referencedNodeIds } = await synthesizeOnboardingBrief({
      project,
      nodes: scopedNodes,
      edges,
      interactions,
      targetAgent,
      userId: effectiveUser === 'all' ? 'Admin Cross-Scope Audit (All Identities)' : effectiveUser,
      focusArea,
    });
    res.json({
      projectId,
      targetAgent,
      userId: effectiveUser,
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
// Identity is ALWAYS derived server-side from the verified Bearer token.
// ============================================================================

const MCP_TOOLS = [
  {
    name: 'assemble_context',
    description:
      'Assemble a token-budgeted context packet containing ONLY the current memories accessible to the authenticated Bearer token identity (plus org-shared invariants). Uses SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine + 1-hop graph expansion.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID.' },
        query: { type: 'string', description: 'The current task, file path, symbol, or user request.' },
        includeShared: {
          type: 'boolean',
          description: 'Include org-shared architectural invariants alongside token user memories (default true).',
        },
        tokenBudget: {
          type: 'number',
          description: 'Max token budget using chars-div-4 heuristic (default 900).',
        },
        synthesize: {
          type: 'boolean',
          description: 'When true, also synthesizes a concise answer citing exact returned [node_id]s.',
        },
        userId: {
          type: 'string',
          description: 'Admin-only cross-scope override (requires auditReason). Ignored/rejected for user-scoped tokens.',
        },
        auditReason: {
          type: 'string',
          description: 'Required when an admin token queries a different userId scope.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'log_interaction',
    description:
      'Archive a conversation, command, or confirmed agent outcome under the authenticated Bearer token identity, extract compact graph nodes (never auto-pinned), and supersede contradicted old facts.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        agentName: { type: 'string', description: 'Agent client name (e.g. Claude Code, Cursor, Windsurf, Cline, Custom).' },
        sessionId: { type: 'string', description: 'Optional session identifier.' },
        shared: { type: 'boolean', description: 'When true, writes to org-shared scope instead of private token userId.' },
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
      'Generate a current-facts-only architectural handoff brief scoped to the authenticated Bearer token identity.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        targetAgent: { type: 'string', description: 'Incoming agent name.' },
        focusArea: { type: 'string', description: 'Optional subsystem or branch focus.' },
      },
    },
  },
  {
    name: 'supersede_memory',
    description:
      'Mark an outdated memory node as superseded by a newer current node and record an immutable audit event.',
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
      'Record an architectural invariant, decision, bug warning, or file note bound to the authenticated Bearer token identity.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        sessionId: { type: 'string' },
        shared: { type: 'boolean', description: 'Store in org-shared scope (default false = private to token identity).' },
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
    version: '2.1.0',
    protocolVersion: '2025-03-26',
    transport: 'streamable-http-jsonrpc',
    authentication: 'Authorization: Bearer <scoped-api-token>',
    retrievalEngine: RETRIEVAL_ENGINE_NAME,
    tokenizer: TOKENIZER_NAME,
    capabilities: ['server-side-bearer-identity', 'fact-freshness-audit', 'token-budget-assembly'],
    tools: MCP_TOOLS.map((t) => t.name),
  });
});

app.post('/mcp', async (req: Request, res: Response) => {
  const auth = authenticateRequest(req);
  if (!auth) {
    res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: {
        code: -32001,
        message: 'Unauthorized: Missing or invalid Authorization: Bearer token.',
      },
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
      ? req.headers['x-mcp-client'].slice(0, 60)
      : typeof (params.clientInfo as { name?: string } | undefined)?.name === 'string'
        ? String((params.clientInfo as { name?: string }).name).slice(0, 60)
        : 'mcp-http-client';

  const args = (params.arguments && typeof params.arguments === 'object'
    ? params.arguments
    : {}) as Record<string, unknown>;

  // Identity is ALWAYS derived from the verified server-side Bearer token.
  // X-AnchorGraph-User headers are intentionally ignored.
  const tokenUserId = auth.userId;

  const sessionId =
    typeof args.sessionId === 'string' && args.sessionId.trim()
      ? args.sessionId.trim().slice(0, 80)
      : typeof req.headers['x-anchorgraph-session'] === 'string'
        ? req.headers['x-anchorgraph-session'].slice(0, 80)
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
        userId: tokenUserId,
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
          version: '2.1.0',
          authenticatedUser: auth.userId,
          role: auth.role,
        },
      };
      finishLog('ok', null, { authenticatedUser: auth.userId });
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
        name: `${p.name} Knowledge Graph (Scoped to ${auth.userId})`,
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

      const scopedNodes = snapshot.nodes.filter(
        (n) => n.userId === auth.userId || n.userId === SHARED_USER_SCOPE
      );
      const scopedIds = new Set(scopedNodes.map((n) => n.id));
      const scopedSnapshot = {
        ...snapshot,
        scopedTo: auth.userId,
        nodes: scopedNodes,
        edges: snapshot.edges.filter((e) => scopedIds.has(e.sourceId) && scopedIds.has(e.targetId)),
        interactions: snapshot.interactions.filter(
          (i) => i.userId === auth.userId || i.userId === SHARED_USER_SCOPE
        ),
      };

      finishLog('ok', null, { uri, scopedTo: auth.userId });
      res.json({
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(scopedSnapshot, null, 2),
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

        const requestedScope = typeof args.userId === 'string' ? args.userId.trim() : '';
        const auditReason =
          typeof args.auditReason === 'string' ? args.auditReason.trim() : getAuditReason(req);

        const scopeCheck = resolveAuthorizedReadScope({
          auth,
          requestedUser: requestedScope,
          projectId: project.id,
          auditReason,
          contextDescription: `MCP ${toolName} query: "${query.slice(0, 80)}"`,
        });
        if (!scopeCheck.ok) {
          finishLog('error', toolName, { error: scopeCheck.error });
          res.json({
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32003, message: scopeCheck.error },
          });
          return;
        }

        const assembled = assembleScopedContext({
          projectId: project.id,
          query,
          userId: scopeCheck.effectiveUserId,
          includeShared,
          includeSuperseded: false,
          tokenBudget,
        });

        let answer: string | null = null;
        let citedNodeIds: string[] = [];
        if (synthesize) {
          try {
            const grounded = await answerFromAssembledContext({
              project,
              query,
              promptPacket: assembled.promptPacket,
              allowedNodeIds: assembled.items.map((item) => item.node.id),
            });
            answer = grounded.answer;
            citedNodeIds = grounded.citedNodeIds;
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
                    citedNodeIds,
                    answer,
                    excludedItems: assembled.excludedItems,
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
        const writeUser = args.shared === true ? SHARED_USER_SCOPE : tokenUserId;
        const agentName = String(args.agentName ?? agentClient ?? 'Claude Code');
        const kind = normalizeInteractionKind(String(args.kind ?? 'agent_result'));
        const result = await ingestInteractionWithGraph({
          projectId: project.id,
          agentName,
          userId: writeUser,
          actorUserId: tokenUserId,
          appId: project.repoSlug,
          sessionId,
          kind,
          commandOrPrompt,
          rawOutput,
        });
        finishLog('ok', toolName, {
          userId: writeUser,
          nodesAdded: result.createdNodes.length,
          superseded: result.supersededNodeIds.length,
          extractionTokensUsed: result.extractionTokensUsed,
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
                    userId: writeUser,
                    sessionId,
                    interactionId: result.interaction.id,
                    summary: result.interaction.summary,
                    extractionTokensUsed: result.extractionTokensUsed,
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
        const allNodes = getProjectNodes(project.id);
        const oldNode = allNodes.find((n) => n.id === oldNodeId);
        const newNode = allNodes.find((n) => n.id === newNodeId);
        if (!oldNode || !newNode || !canAccessNode(auth, oldNode) || !canAccessNode(auth, newNode)) {
          throw new Error('Forbidden or missing nodes for supersede.');
        }
        const updated = supersedeNode({
          projectId: project.id,
          oldNodeId,
          newNodeId,
          reason: String(args.reason ?? `Marked superseded by ${agentClient}`),
          actorUserId: tokenUserId,
        });
        if (!updated) throw new Error('Unable to supersede node. Verify both IDs exist and differ.');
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
        const targetAgent = String(args.targetAgent ?? agentClient ?? 'Claude Code');
        const focusArea = String(args.focusArea ?? '');
        const nodes = getProjectNodes(project.id).filter(
          (n) =>
            n.status === 'current' &&
            (n.userId === tokenUserId || n.userId === SHARED_USER_SCOPE)
        );
        const nodeIds = new Set(nodes.map((n) => n.id));
        const edges = getProjectEdges(project.id).filter(
          (e) => nodeIds.has(e.sourceId) && nodeIds.has(e.targetId)
        );
        const interactions = getProjectInteractions(project.id, 15).filter(
          (i) => i.userId === tokenUserId || i.userId === SHARED_USER_SCOPE
        );
        const { markdown, referencedNodeIds } = await synthesizeOnboardingBrief({
          project,
          nodes,
          edges,
          interactions,
          targetAgent,
          userId: tokenUserId,
          focusArea,
        });
        finishLog('ok', toolName, { targetAgent, scopeUser: tokenUserId, cited: referencedNodeIds.length });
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
        const writeUser = args.shared === true ? SHARED_USER_SCOPE : tokenUserId;
        const node = createNode({
          projectId: project.id,
          type: normalizeNodeType(String(args.type ?? 'decision')),
          label,
          summary,
          details: typeof args.details === 'string' ? args.details : '',
          filePath: typeof args.filePath === 'string' && args.filePath.trim() ? args.filePath : null,
          agentSource: agentClient,
          userId: writeUser,
          appId: project.repoSlug,
          sessionId,
          pinned: Boolean(args.pinned),
        });
        let linkedEdge: GraphEdge | null = null;
        if (typeof args.linkToNodeId === 'string' && args.linkToNodeId.trim()) {
          const targetNode = getProjectNodes(project.id).find(
            (n) => n.id === String(args.linkToNodeId).trim()
          );
          if (targetNode && canAccessNode(auth, targetNode)) {
            linkedEdge = createEdge({
              projectId: project.id,
              sourceId: node.id,
              targetId: targetNode.id,
              relation: normalizeRelation(String(args.relation ?? 'REFERENCES')),
              rationale: `Linked by ${agentClient}`,
            });
          }
        }
        finishLog('ok', toolName, { nodeId: node.id, userId: writeUser });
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

// Downloadable local stdio-to-HTTP MCP bridge script (derives identity strictly from ANCHORGRAPH_TOKEN)
app.get('/api/mcp/bridge-script', (req: Request, res: Response) => {
  const baseUrl = getSafePublicBaseUrl(req);
  const rawProjectId =
    typeof req.query.projectId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(req.query.projectId.trim())
      ? req.query.projectId.trim()
      : getDefaultProject().id;
  const endpointUrl = `${baseUrl}/mcp?projectId=${encodeURIComponent(rawProjectId)}`;

  const script = `#!/usr/bin/env node
/**
 * AnchorGraph Stdio-to-HTTP MCP Bridge
 * Verified with Claude Code, Cursor, Windsurf, Cline, and any stdio MCP client.
 * Identity is derived strictly server-side from ANCHORGRAPH_TOKEN (Bearer auth).
 */
import readline from 'node:readline';

const endpoint = process.env.ANCHORGRAPH_URL || ${JSON.stringify(endpointUrl)};
const apiToken = (process.env.ANCHORGRAPH_TOKEN || '').trim();
const clientName = process.env.ANCHORGRAPH_CLIENT || 'claude-code';
const sessionId = process.env.ANCHORGRAPH_SESSION || \`sess_\${Date.now().toString(36)}\`;

if (!apiToken) {
  process.stderr.write('[AnchorGraph] Warning: ANCHORGRAPH_TOKEN is not set. Requests will be rejected with 401.\\n');
}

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
      'Authorization': \`Bearer \${apiToken}\`,
      'X-MCP-Client': clientName,
      'X-AnchorGraph-Session': sessionId,
    };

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

  if (isProd) {
    const hasAuditOrSessionSecret = Boolean(
      (process.env.ANCHORGRAPH_AUDIT_HMAC_SECRET || '').trim() ||
        (process.env.ANCHORGRAPH_SESSION_SECRET || '').trim()
    );
    if (!hasAuditOrSessionSecret) {
      const msg =
        '[AnchorGraph] WARNING: Running in NODE_ENV=production without ANCHORGRAPH_AUDIT_HMAC_SECRET or ANCHORGRAPH_SESSION_SECRET. ' +
        'Ephemeral in-memory HMAC keys will rotate on every restart and break cross-restart audit pseudonym linkage.';
      console.error(msg);
      if (process.env.ANCHORGRAPH_REQUIRE_ENV_SECRETS === 'true') {
        process.exit(1);
      }
    }
  }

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
