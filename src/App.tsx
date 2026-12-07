import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FolderPlus,
  GitBranch,
  History,
  Layers,
  LogOut,
  Menu,
  Moon,
  Network,
  Plug,
  Plus,
  ShieldAlert,
  Sun,
  TrendingDown,
  UserCheck,
  X,
} from 'lucide-react';
import { api, setAuthToken } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { CaptureModal, type ModalMode } from './components/CaptureModal';
import { CostOptimizerView } from './components/CostOptimizerView';
import { GraphCanvas } from './components/GraphCanvas';
import { McpConnectView } from './components/McpConnectView';
import { MemoryStreamView } from './components/MemoryStreamView';
import { NodeInspector } from './components/NodeInspector';
import { OnboardingView } from './components/OnboardingView';
import type {
  AuthSessionState,
  EdgeRelation,
  IndustryDomain,
  MemoryStatus,
  NodeType,
  Project,
  ProjectGraphPayload,
} from './types';

type ActiveTab = 'graph' | 'stream' | 'onboarding' | 'cost' | 'mcp';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'graph', label: 'Knowledge Graph', icon: Network },
  { id: 'onboarding', label: 'Context Assembly', icon: Layers },
  { id: 'cost', label: 'Cost & Governance', icon: TrendingDown },
  { id: 'stream', label: 'Memory Stream', icon: History },
  { id: 'mcp', label: 'MCP & Tokens', icon: Plug },
];

export default function App() {
  const [isDark, setIsDark] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('graph');
  const [modalMode, setModalMode] = useState<ModalMode>(null);

  // Server-enforced authentication state (in-memory only)
  const [authChecking, setAuthChecking] = useState(true);
  const [authSession, setAuthSession] = useState<AuthSessionState | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [graphData, setGraphData] = useState<ProjectGraphPayload | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Server-derived scope + optional admin-only audited cross-scope override
  const [activeUserScope, setActiveUserScope] = useState<string>('');
  const [includeShared, setIncludeShared] = useState<boolean>(true);
  const [auditPanelOpen, setAuditPanelOpen] = useState<boolean>(false);
  const [auditDraftScope, setAuditDraftScope] = useState<string>('all');
  const [auditDraftReason, setAuditDraftReason] = useState<string>('');
  const [appliedAuditReason, setAppliedAuditReason] = useState<string>('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((status) => {
        setAuthSession(status);
        if (status.authenticated && status.userId) {
          setActiveUserScope(status.userId);
        }
      })
      .catch(() => {
        setAuthSession({
          authenticated: false,
          setupRequired: false,
          userId: null,
          role: null,
          authSource: 'none',
          envPasswordConfigured: false,
          ephemeralHmacKey: false,
          firstRunClaimAllowed: false,
        });
      })
      .finally(() => setAuthChecking(false));
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const authenticatedUserId = authSession?.userId ?? '';
  const isAdmin = authSession?.role === 'admin';

  const loadGraph = useCallback(
    async (projectId: string, overrideScope?: string, overrideReason?: string, overrideShared?: boolean) => {
      const scopeToUse = overrideScope ?? (activeUserScope || authenticatedUserId);
      const reasonToUse = overrideReason ?? appliedAuditReason;
      const sharedToUse = overrideShared ?? includeShared;
      const isCross = isAdmin && scopeToUse && scopeToUse !== authenticatedUserId;

      const payload = await api.getProjectGraph(projectId, {
        scopeUser: isCross ? scopeToUse : undefined,
        includeShared: sharedToUse,
        auditReason: isCross ? reasonToUse : undefined,
      });
      setGraphData(payload);
      setSelectedNodeId((prev) =>
        prev && payload.nodes.some((n) => n.id === prev) ? prev : null
      );
    },
    [activeUserScope, appliedAuditReason, authenticatedUserId, includeShared, isAdmin]
  );

  const loadWorkspace = useCallback(
    async (preferredProjectId?: string, initialUser?: string) => {
      setLoading(true);
      setError(null);
      try {
        const { projects: list } = await api.listProjects();
        setProjects(list);
        const chosenId =
          preferredProjectId && list.some((p) => p.id === preferredProjectId)
            ? preferredProjectId
            : list[0]?.id ?? null;
        setActiveProjectId(chosenId);
        if (chosenId) {
          await loadGraph(chosenId, initialUser || authenticatedUserId, '', true);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach AnchorGraph server.');
      } finally {
        setLoading(false);
      }
    },
    [authenticatedUserId, loadGraph]
  );

  const handleAuthenticated = async (token: string, session: AuthSessionState) => {
    setAuthToken(token);
    setAuthSession(session);
    const user = session.userId ?? '';
    setActiveUserScope(user);
    setAppliedAuditReason('');
    setAuditPanelOpen(false);
    await loadWorkspace(undefined, user);
  };

  const handleSignOut = async () => {
    try {
      await api.logout();
    } catch {
      // ignore logout error
    }
    setAuthToken(null);
    setGraphData(null);
    setProjects([]);
    setActiveProjectId(null);
    setSelectedNodeId(null);
    setAppliedAuditReason('');
    setAuditPanelOpen(false);
    const status = await api.getAuthStatus().catch(() => ({
      authenticated: false,
      setupRequired: false,
      userId: null,
      role: null,
      authSource: 'none' as const,
      envPasswordConfigured: false,
      ephemeralHmacKey: false,
      firstRunClaimAllowed: false,
    }));
    setAuthSession(status);
  };

  const refreshActiveProject = useCallback(async () => {
    if (!activeProjectId) return;
    const [{ projects: list }, _] = await Promise.all([
      api.listProjects(),
      loadGraph(activeProjectId),
    ]);
    setProjects(list);
    void _;
  }, [activeProjectId, loadGraph]);

  const handleSwitchProject = async (nextId: string) => {
    setActiveProjectId(nextId);
    setActiveUserScope(authenticatedUserId);
    setAppliedAuditReason('');
    setAuditPanelOpen(false);
    setSelectedNodeId(null);
    setSidebarOpen(false);
    setLoading(true);
    try {
      await loadGraph(nextId, authenticatedUserId, '', includeShared);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch project.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleIncludeShared = async (nextVal: boolean) => {
    setIncludeShared(nextVal);
    if (!activeProjectId) return;
    try {
      await loadGraph(activeProjectId, activeUserScope || authenticatedUserId, appliedAuditReason, nextVal);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reload scope.');
    }
  };

  const handleEnableCrossScopeAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !isAdmin) return;
    if (auditDraftReason.trim().length < 5) {
      showNotice('Provide an audit reason (minimum 5 characters) before reading other scopes.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await loadGraph(activeProjectId, auditDraftScope, auditDraftReason.trim(), includeShared);
      setActiveUserScope(auditDraftScope);
      setAppliedAuditReason(auditDraftReason.trim());
      setAuditPanelOpen(false);
      showNotice(`Cross-scope audit active (${auditDraftScope}) — logged to audit_events.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open cross-scope audit.');
    } finally {
      setLoading(false);
    }
  };

  const handleExitCrossScopeAudit = async () => {
    if (!activeProjectId) return;
    setActiveUserScope(authenticatedUserId);
    setAppliedAuditReason('');
    setAuditDraftReason('');
    await loadGraph(activeProjectId, authenticatedUserId, '', includeShared);
    showNotice(`Returned to personal scope (${authenticatedUserId}).`);
  };

  const handleInspectNodeFromOtherTab = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setActiveTab('graph');
  };

  const handleInteractionCommitted = async (summaryMsg: string, firstNodeId?: string) => {
    await refreshActiveProject();
    if (firstNodeId) setSelectedNodeId(firstNodeId);
    showNotice(summaryMsg);
  };

  const handleSubmitNode = async (input: {
    type: NodeType;
    label: string;
    summary: string;
    details: string;
    filePath: string | null;
    agentSource: string;
    userId: string;
    pinned: boolean;
    linkTargetId: string | null;
    linkRelation: EdgeRelation;
  }) => {
    if (!activeProjectId) return;
    const { node } = await api.createNode(activeProjectId, {
      type: input.type,
      label: input.label,
      summary: input.summary,
      details: input.details,
      filePath: input.filePath,
      agentSource: input.agentSource,
      userId: input.userId,
      pinned: input.pinned,
    });
    if (input.linkTargetId) {
      await api.createEdge(activeProjectId, {
        sourceId: node.id,
        targetId: input.linkTargetId,
        relation: input.linkRelation,
        rationale: 'Manually linked on creation',
      });
    }
    await refreshActiveProject();
    setSelectedNodeId(node.id);
    setActiveTab('graph');
    showNotice(`Added "${node.label}" scoped to ${node.userId}.`);
  };

  const handleSubmitProject = async (input: {
    name: string;
    repoSlug: string;
    description: string;
    domain: IndustryDomain;
  }) => {
    const { project } = await api.createProject(input);
    setActiveUserScope(authenticatedUserId);
    setAppliedAuditReason('');
    await loadWorkspace(project.id, authenticatedUserId);
    setActiveTab('graph');
    showNotice(`Created workspace "${project.name}".`);
  };

  const handleLaunchTemplate = async (domain: IndustryDomain) => {
    const { project } = await api.createProjectFromTemplate(domain);
    if (isAdmin) {
      // Sample workspaces contain multiple sample identities; audit-log opening the sample
      const reason = `Inspecting optional sample template (${domain})`;
      setActiveUserScope('all');
      setAppliedAuditReason(reason);
      const { projects: list } = await api.listProjects();
      setProjects(list);
      setActiveProjectId(project.id);
      await loadGraph(project.id, 'all', reason, true);
    } else {
      await loadWorkspace(project.id, authenticatedUserId);
    }
    setActiveTab('graph');
    showNotice(`Launched optional sample workspace "${project.name}".`);
  };

  const handleUpdateNode = async (
    nodeId: string,
    patch: Partial<{
      label: string;
      summary: string;
      details: string;
      filePath: string | null;
      userId: string;
      status: MemoryStatus;
      supersededBy: string | null;
      pinned: boolean;
    }>
  ) => {
    if (!activeProjectId) return;
    await api.updateNode(activeProjectId, nodeId, patch);
    await refreshActiveProject();
  };

  const handleCheckFileSync = async (nodeId: string) => {
    if (!activeProjectId) return;
    const { node } = await api.checkNodeSync(activeProjectId, nodeId);
    await refreshActiveProject();
    showNotice(`File sync check for ${node.filePath ?? node.label}: ${node.fileSyncStatus ?? 'untracked'}.`);
  };

  const handleSupersedeNode = async (oldNodeId: string, newNodeId: string, reason: string) => {
    if (!activeProjectId) return;
    await api.supersedeNode(activeProjectId, oldNodeId, { newNodeId, reason });
    await refreshActiveProject();
    showNotice('Marked outdated fact superseded and logged audit event.');
  };

  const handleDeleteNode = async (nodeId: string) => {
    if (!activeProjectId) return;
    await api.deleteNode(activeProjectId, nodeId);
    setSelectedNodeId(null);
    await refreshActiveProject();
    showNotice('Node removed from graph.');
  };

  const handleCreateEdge = async (input: {
    sourceId: string;
    targetId: string;
    relation: EdgeRelation;
    rationale: string;
  }) => {
    if (!activeProjectId) return;
    await api.createEdge(activeProjectId, input);
    await refreshActiveProject();
  };

  const handleDeleteEdge = async (edgeId: string) => {
    if (!activeProjectId) return;
    await api.deleteEdge(activeProjectId, edgeId);
    await refreshActiveProject();
  };

  const handleHardDeleteIdentity = async (targetUserId: string, reason: string) => {
    if (!activeProjectId) return;
    await api.hardDeleteIdentity(activeProjectId, targetUserId, reason);
    await refreshActiveProject();
  };

  const handleRetentionPurge = async (
    olderThanDays: number,
    includeSupersededOnly: boolean,
    reason: string
  ) => {
    if (!activeProjectId) return;
    await api.purgeRetention(activeProjectId, {
      olderThanDays,
      includeSupersededOnly,
      auditReason: reason,
    });
    await refreshActiveProject();
  };

  const handleExportSnapshot = async () => {
    if (!activeProjectId || !graphData) return;
    const scope = activeUserScope || authenticatedUserId;
    const snapshot = await api.exportSnapshot(activeProjectId, {
      scopeUser: scope,
      includeShared,
      auditReason: scope !== authenticatedUserId ? appliedAuditReason : undefined,
    });
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${graphData.project.repoSlug.replace(/[^a-z0-9-_]+/gi, '_')}-memory.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice(`Exported scoped JSON snapshot (${scope}).`);
    if (scope !== authenticatedUserId) {
      await refreshActiveProject();
    }
  };

  if (authChecking) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-500">
        Verifying server session…
      </div>
    );
  }

  if (!authSession?.authenticated) {
    return (
      <AuthGate
        setupRequired={Boolean(authSession?.setupRequired)}
        firstRunClaimAllowed={authSession?.firstRunClaimAllowed ?? true}
        envPasswordConfigured={Boolean(authSession?.envPasswordConfigured)}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const activeNavLabel = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Knowledge Graph';
  const activeProject = graphData?.project ?? projects.find((p) => p.id === activeProjectId) ?? null;
  const identityUsers = graphData?.identities?.users ?? [authenticatedUserId, 'org-shared'];
  const currentCount = graphData?.nodes.filter((n) => n.status === 'current').length ?? 0;
  const staleCount = graphData?.nodes.filter((n) => n.status !== 'current').length ?? 0;
  const totalVisibleNodes = graphData?.nodes.length ?? 0;
  const isCrossScopeActive = isAdmin && activeUserScope !== authenticatedUserId;

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (260px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[260px] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            AnchorGraph
          </span>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 lg:hidden"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Project Workspace Selector */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="project-selector"
              className="text-[11px] font-semibold text-slate-500 dark:text-slate-400"
            >
              Project Memory
            </label>
            <button
              type="button"
              onClick={() => setModalMode('project')}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <FolderPlus className="w-3 h-3" />
              New
            </button>
          </div>

          <select
            id="project-selector"
            value={activeProjectId ?? ''}
            onChange={(e) => handleSwitchProject(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
          >
            {projects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.name}
              </option>
            ))}
          </select>

          {activeProject && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{activeProject.repoSlug}</span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{activeProject.domain}</span>
            </div>
          )}
        </div>

        {/* Authenticated Server-Derived Identity Scope */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <UserCheck className="w-3 h-3" />
              Verified Identity
            </span>
            <span className="text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400">
              {authSession.role}
            </span>
          </div>

          <div className="px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 truncate">
            {authenticatedUserId}
          </div>

          {!isCrossScopeActive && (
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={includeShared}
                onChange={(e) => handleToggleIncludeShared(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Include org-shared invariants
            </label>
          )}

          {/* Admin-Only Audited Cross-Scope Disclosure */}
          {isAdmin && (
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
              {isCrossScopeActive ? (
                <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 space-y-1.5">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    Audit: {activeUserScope}
                  </div>
                  <p className="text-[10px] text-amber-700 dark:text-amber-400 truncate">
                    {appliedAuditReason}
                  </p>
                  <button
                    type="button"
                    onClick={handleExitCrossScopeAudit}
                    className="text-[11px] font-medium text-amber-900 dark:text-amber-200 underline"
                  >
                    Exit Cross-Scope Audit
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setAuditPanelOpen((v) => !v)}
                      className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap"
                    >
                      {auditPanelOpen ? 'Cancel Audit' : 'Cross-Scope Audit'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('cost');
                        setSidebarOpen(false);
                      }}
                      className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
                    >
                      Audit Log
                    </button>
                  </div>
                  {auditPanelOpen && (
                    <form onSubmit={handleEnableCrossScopeAudit} className="mt-2 space-y-2">
                      <select
                        value={auditDraftScope}
                        onChange={(e) => setAuditDraftScope(e.target.value)}
                        className="w-full px-2 py-1 text-[11px] font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                      >
                        <option value="all">All Identities ({identityUsers.length})</option>
                        {identityUsers
                          .filter((u) => u !== authenticatedUserId)
                          .map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                      </select>
                      <input
                        type="text"
                        required
                        minLength={5}
                        value={auditDraftReason}
                        onChange={(e) => setAuditDraftReason(e.target.value)}
                        placeholder="Required audit reason (logged)"
                        className="w-full px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                      />
                      <button
                        type="submit"
                        className="w-full py-1 text-[11px] font-medium rounded bg-amber-600 text-white hover:bg-amber-700"
                      >
                        Log &amp; Open Audit View
                      </button>
                    </form>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Primary Workspace Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Workspace sections">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            const count =
              id === 'graph'
                ? totalVisibleNodes
                : id === 'stream'
                  ? graphData?.interactions.length
                  : id === 'mcp'
                    ? graphData?.mcpLogs.length
                    : undefined;

            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveTab(id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="w-4 h-4 shrink-0" />
                  {label}
                </span>
                {count !== undefined && (
                  <span className="font-mono text-[11px] tabular-nums opacity-70">{count}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Compact Freshness & Footer Actions */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          {graphData && (
            <div className="grid grid-cols-3 gap-2 text-center pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {currentCount}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Current</div>
              </div>
              <div>
                <div className="text-sm font-mono font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  {staleCount}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Stale</div>
              </div>
              <div>
                <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {totalVisibleNodes}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Total</div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExportSnapshot}
              disabled={!graphData}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {isDark ? 'Light' : 'Dark'}
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-600 dark:hover:text-red-400"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header className="h-14 px-5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="p-1.5 -ml-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0">
              <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                {activeProject?.name ?? 'Workspace'}
              </span>
              <span aria-hidden="true">/</span>
              <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
                {activeNavLabel}
              </h1>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span
                className={`hidden sm:inline font-mono text-xs truncate ${
                  isCrossScopeActive
                    ? 'text-amber-700 dark:text-amber-400 font-semibold'
                    : 'text-blue-600 dark:text-blue-400'
                }`}
              >
                {isCrossScopeActive ? `Audit: ${activeUserScope}` : authenticatedUserId}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {notice && (
              <span className="hidden md:inline text-xs text-blue-700 dark:text-blue-300 truncate max-w-sm">
                {notice}
              </span>
            )}
            <button
              type="button"
              onClick={() => setModalMode('interaction')}
              disabled={!activeProject}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Interaction
            </button>
          </div>
        </header>

        {isAdmin && authSession?.ephemeralHmacKey && (
          <div
            role="alert"
            className="px-5 py-2.5 bg-red-600 text-white text-xs flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-red-700"
          >
            <div className="flex items-center gap-2 font-medium">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                <strong>Ephemeral HMAC key</strong> — audit pseudonyms will not survive restart.
              </span>
            </div>
            <span className="font-mono text-[11px] text-red-100">
              Set a 32+ char ANCHORGRAPH_AUDIT_HMAC_SECRET or ANCHORGRAPH_SESSION_SECRET in server env
            </span>
          </div>
        )}

        <main className="flex-1 min-h-0 overflow-hidden">
          {error ? (
            <div className="p-8 max-w-lg mx-auto text-center">
              <p className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>
              <button
                type="button"
                onClick={() => loadWorkspace(activeProjectId ?? undefined)}
                className="mt-4 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
              >
                Retry Connection
              </button>
            </div>
          ) : loading || !graphData ? (
            <div className="p-8 space-y-4">
              <div className="h-8 w-64 rounded bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
              <div className="h-[460px] w-full rounded-lg bg-slate-200/60 dark:bg-slate-800/50 animate-pulse" />
            </div>
          ) : activeTab === 'graph' ? (
            <div className="flex flex-col lg:flex-row h-full min-h-0">
              <div className="flex-1 min-w-0 min-h-0">
                <GraphCanvas
                  nodes={graphData.nodes}
                  edges={graphData.edges}
                  activeUserScope={activeUserScope || authenticatedUserId}
                  includeShared={includeShared}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={setSelectedNodeId}
                  onOpenAddNode={() => setModalMode('node')}
                  onOpenCapture={() => setModalMode('interaction')}
                  onOpenMcp={() => setActiveTab('mcp')}
                  onOpenTemplates={() => setActiveTab('cost')}
                  isDark={isDark}
                />
              </div>
              <NodeInspector
                nodes={graphData.nodes}
                edges={graphData.edges}
                interactions={graphData.interactions}
                auditEvents={graphData.auditEvents ?? []}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                onUpdateNode={handleUpdateNode}
                onCheckFileSync={handleCheckFileSync}
                onSupersedeNode={handleSupersedeNode}
                onDeleteNode={handleDeleteNode}
                onCreateEdge={handleCreateEdge}
                onDeleteEdge={handleDeleteEdge}
              />
            </div>
          ) : activeTab === 'stream' ? (
            <MemoryStreamView
              interactions={graphData.interactions}
              nodes={graphData.nodes}
              activeUserScope={activeUserScope || authenticatedUserId}
              includeShared={includeShared}
              onInspectNode={handleInspectNodeFromOtherTab}
              onOpenCapture={() => setModalMode('interaction')}
            />
          ) : activeTab === 'onboarding' ? (
            <OnboardingView
              project={graphData.project}
              nodes={graphData.nodes}
              users={identityUsers}
              authenticatedUserId={authenticatedUserId}
              isAdmin={isAdmin}
              activeUserScope={activeUserScope || authenticatedUserId}
              auditReason={appliedAuditReason}
              includeShared={includeShared}
              onInspectNode={handleInspectNodeFromOtherTab}
              onAfterAssemble={refreshActiveProject}
            />
          ) : activeTab === 'cost' ? (
            <CostOptimizerView
              project={graphData.project}
              savingsSummary={graphData.savingsSummary}
              auditEvents={graphData.auditEvents ?? []}
              auditChainValid={graphData.auditChainValid ?? true}
              identities={identityUsers}
              authenticatedUserId={authenticatedUserId}
              isAdmin={isAdmin}
              onLaunchTemplate={handleLaunchTemplate}
              onHardDeleteIdentity={handleHardDeleteIdentity}
              onRetentionPurge={handleRetentionPurge}
              onGoToAssemble={() => setActiveTab('onboarding')}
              onGoToMcp={() => setActiveTab('mcp')}
            />
          ) : (
            <McpConnectView
              project={graphData.project}
              authenticatedUserId={authenticatedUserId}
              isAdmin={isAdmin}
              mcpLogs={graphData.mcpLogs}
              onRefreshGraph={refreshActiveProject}
            />
          )}
        </main>
      </div>

      <CaptureModal
        mode={modalMode}
        projectId={activeProjectId}
        nodes={graphData?.nodes ?? []}
        authenticatedUserId={authenticatedUserId}
        isAdmin={isAdmin}
        onClose={() => setModalMode(null)}
        onInteractionCommitted={handleInteractionCommitted}
        onSubmitNode={handleSubmitNode}
        onSubmitProject={handleSubmitProject}
      />
    </div>
  );
}
