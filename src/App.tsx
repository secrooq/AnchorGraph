import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FolderPlus,
  GitBranch,
  History,
  Layers,
  Menu,
  Moon,
  Network,
  Plug,
  Plus,
  Sun,
  TrendingDown,
  Users,
  X,
} from 'lucide-react';
import { api } from './lib/api';
import { CaptureModal, type ModalMode } from './components/CaptureModal';
import { CostOptimizerView } from './components/CostOptimizerView';
import { GraphCanvas } from './components/GraphCanvas';
import { McpConnectView } from './components/McpConnectView';
import { MemoryStreamView } from './components/MemoryStreamView';
import { NodeInspector } from './components/NodeInspector';
import { OnboardingView } from './components/OnboardingView';
import type {
  EdgeRelation,
  IndustryDomain,
  InteractionKind,
  MemoryStatus,
  NodeType,
  Project,
  ProjectGraphPayload,
} from './types';

type ActiveTab = 'graph' | 'stream' | 'onboarding' | 'cost' | 'mcp';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'graph', label: 'Knowledge Graph', icon: Network },
  { id: 'onboarding', label: 'Context Assembly', icon: Layers },
  { id: 'cost', label: 'Cost & Token ROI', icon: TrendingDown },
  { id: 'stream', label: 'Memory Stream', icon: History },
  { id: 'mcp', label: 'MCP & Self-Host', icon: Plug },
];

export default function App() {
  const [isDark, setIsDark] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('graph');
  const [modalMode, setModalMode] = useState<ModalMode>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [graphData, setGraphData] = useState<ProjectGraphPayload | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Global enterprise identity scope controls
  const [activeUserScope, setActiveUserScope] = useState<string>('all');
  const [includeShared, setIncludeShared] = useState<boolean>(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 3800);
  }, []);

  const loadGraph = useCallback(async (projectId: string) => {
    const payload = await api.getProjectGraph(projectId);
    setGraphData(payload);
    setSelectedNodeId((prev) =>
      prev && payload.nodes.some((n) => n.id === prev) ? prev : null
    );
  }, []);

  const loadWorkspace = useCallback(
    async (preferredProjectId?: string) => {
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
          await loadGraph(chosenId);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reach AnchorGraph server.');
      } finally {
        setLoading(false);
      }
    },
    [loadGraph]
  );

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const refreshActiveProject = useCallback(async () => {
    if (!activeProjectId) return;
    const [{ projects: list }, payload] = await Promise.all([
      api.listProjects(),
      api.getProjectGraph(activeProjectId),
    ]);
    setProjects(list);
    setGraphData(payload);
  }, [activeProjectId]);

  const handleSwitchProject = async (nextId: string) => {
    setActiveProjectId(nextId);
    setActiveUserScope('all');
    setSelectedNodeId(null);
    setSidebarOpen(false);
    setLoading(true);
    try {
      await loadGraph(nextId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch project.');
    } finally {
      setLoading(false);
    }
  };

  const handleInspectNodeFromOtherTab = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setActiveTab('graph');
  };

  const handleSubmitInteraction = async (input: {
    agentName: string;
    userId: string;
    sessionId: string;
    kind: InteractionKind;
    commandOrPrompt: string;
    rawOutput: string;
    skipAi: boolean;
  }) => {
    if (!activeProjectId) return;
    const result = await api.recordInteraction(activeProjectId, input);
    await refreshActiveProject();
    if (result.createdNodes.length > 0) {
      setSelectedNodeId(result.createdNodes[0].id);
    }
    const supNote =
      result.supersededNodeIds.length > 0
        ? `, superseded ${result.supersededNodeIds.length} stale`
        : '';
    showNotice(
      result.createdNodes.length > 0
        ? `Compiled memory (${input.userId}): +${result.createdNodes.length} nodes, +${result.createdEdges.length} edges${supNote}.`
        : 'Interaction archived to memory stream.'
    );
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
    await loadWorkspace(project.id);
    setActiveTab('graph');
    showNotice(`Created workspace "${project.name}".`);
  };

  const handleLaunchTemplate = async (domain: IndustryDomain) => {
    const { project } = await api.createProjectFromTemplate(domain);
    setActiveUserScope('all');
    await loadWorkspace(project.id);
    setActiveTab('graph');
    showNotice(`Launched "${project.name}" permanent-memory workspace.`);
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

  const handleSupersedeNode = async (oldNodeId: string, newNodeId: string, reason: string) => {
    if (!activeProjectId) return;
    await api.supersedeNode(activeProjectId, oldNodeId, { newNodeId, reason });
    await refreshActiveProject();
    showNotice('Marked outdated fact superseded and linked replacement.');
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

  const handleExportSnapshot = async () => {
    if (!activeProjectId || !graphData) return;
    const snapshot = await api.exportSnapshot(activeProjectId);
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${graphData.project.repoSlug.replace(/[^a-z0-9-_]+/gi, '_')}-memory.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Exported portable JSON graph snapshot.');
  };

  const activeNavLabel = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Knowledge Graph';
  const activeProject = graphData?.project ?? projects.find((p) => p.id === activeProjectId) ?? null;
  const identityUsers = graphData?.identities?.users ?? ['org-shared'];
  const currentCount = graphData?.nodes.filter((n) => n.status === 'current').length ?? 0;
  const staleCount = graphData?.nodes.filter((n) => n.status !== 'current').length ?? 0;

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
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
        {/* Brand Header */}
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

        {/* Identity Scope Selector (Multi-User Enterprise Isolation) */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <label
            htmlFor="identity-scope-selector"
            className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400"
          >
            <Users className="w-3 h-3" />
            Identity Scope
          </label>
          <select
            id="identity-scope-selector"
            value={activeUserScope}
            onChange={(e) => setActiveUserScope(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
          >
            <option value="all">All Identities ({identityUsers.length})</option>
            {identityUsers.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>

          {activeUserScope !== 'all' && activeUserScope !== 'org-shared' && (
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={includeShared}
                onChange={(e) => setIncludeShared(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Include org-shared invariants
            </label>
          )}
        </div>

        {/* Primary Workspace Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Workspace sections">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            const count =
              id === 'graph'
                ? currentCount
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
                  {identityUsers.length}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Scopes</div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExportSnapshot}
              disabled={!graphData}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {isDark ? 'Light' : 'Dark'}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Contextual Top Bar */}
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
              {activeUserScope !== 'all' && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline font-mono text-xs text-blue-600 dark:text-blue-400 truncate">
                    {activeUserScope}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {notice && (
              <span className="hidden md:inline text-xs text-blue-700 dark:text-blue-300 truncate max-w-xs">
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

        {/* Viewport Body */}
        <main className="flex-1 min-h-0 overflow-hidden">
          {error ? (
            <div className="p-8 max-w-lg mx-auto text-center">
              <p className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>
              <button
                type="button"
                onClick={() => loadWorkspace()}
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
                  activeUserScope={activeUserScope}
                  includeShared={includeShared}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={setSelectedNodeId}
                  onOpenAddNode={() => setModalMode('node')}
                  isDark={isDark}
                />
              </div>
              <NodeInspector
                nodes={graphData.nodes}
                edges={graphData.edges}
                interactions={graphData.interactions}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                onUpdateNode={handleUpdateNode}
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
              activeUserScope={activeUserScope}
              includeShared={includeShared}
              onInspectNode={handleInspectNodeFromOtherTab}
              onOpenCapture={() => setModalMode('interaction')}
            />
          ) : activeTab === 'onboarding' ? (
            <OnboardingView
              project={graphData.project}
              nodes={graphData.nodes}
              users={identityUsers}
              activeUserScope={activeUserScope}
              includeShared={includeShared}
              onInspectNode={handleInspectNodeFromOtherTab}
              onAfterAssemble={refreshActiveProject}
            />
          ) : activeTab === 'cost' ? (
            <CostOptimizerView
              project={graphData.project}
              savingsSummary={graphData.savingsSummary}
              onLaunchTemplate={handleLaunchTemplate}
              onGoToAssemble={() => setActiveTab('onboarding')}
              onGoToMcp={() => setActiveTab('mcp')}
            />
          ) : (
            <McpConnectView
              project={graphData.project}
              users={identityUsers}
              activeUserScope={activeUserScope}
              mcpLogs={graphData.mcpLogs}
              onRefreshGraph={refreshActiveProject}
            />
          )}
        </main>
      </div>

      {/* Capture / Add Node / New Project Modal */}
      <CaptureModal
        mode={modalMode}
        nodes={graphData?.nodes ?? []}
        defaultUserId={activeUserScope}
        onClose={() => setModalMode(null)}
        onSubmitInteraction={handleSubmitInteraction}
        onSubmitNode={handleSubmitNode}
        onSubmitProject={handleSubmitProject}
      />
    </div>
  );
}
