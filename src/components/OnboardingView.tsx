import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Copy, Loader2, Search, ShieldAlert } from 'lucide-react';
import { api } from '../lib/api';
import { NODE_TYPE_META } from '../lib/graphMeta';
import type {
  ContextAssemblyPayload,
  GraphNode,
  OnboardingBriefPayload,
  Project,
} from '../types';

interface OnboardingViewProps {
  project: Project;
  nodes: GraphNode[];
  users: string[];
  authenticatedUserId: string;
  isAdmin: boolean;
  activeUserScope: string;
  auditReason: string;
  includeShared: boolean;
  onInspectNode: (nodeId: string) => void;
  onAfterAssemble?: () => void;
}

const VERIFIED_TARGET_AGENTS = [
  'Claude Code',
  'Cursor',
  'Windsurf',
  'Cline',
  'Custom Agent / SDK',
];

const BUDGET_PRESETS = [400, 800, 1500, 3000];

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  project,
  nodes,
  users,
  authenticatedUserId,
  isAdmin,
  activeUserScope,
  auditReason,
  includeShared,
  onInspectNode,
  onAfterAssemble,
}) => {
  const [queryText, setQueryText] = useState('');
  const [scopeUser, setScopeUser] = useState<string>(activeUserScope);
  const [localAuditReason, setLocalAuditReason] = useState<string>(auditReason);
  const [withShared, setWithShared] = useState<boolean>(includeShared);
  const [tokenBudget, setTokenBudget] = useState<number>(800);
  const [assembleLoading, setAssembleLoading] = useState(false);
  const [assembleError, setAssembleError] = useState<string | null>(null);
  const [assembled, setAssembled] = useState<ContextAssemblyPayload | null>(null);
  const [copiedPacket, setCopiedPacket] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);

  const [targetAgent, setTargetAgent] = useState('Claude Code');
  const [focusArea, setFocusArea] = useState('');
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [brief, setBrief] = useState<OnboardingBriefPayload | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);

  useEffect(() => {
    setScopeUser(activeUserScope);
  }, [activeUserScope]);

  useEffect(() => {
    setLocalAuditReason(auditReason);
  }, [auditReason]);

  useEffect(() => {
    setWithShared(includeShared);
  }, [includeShared]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const isCrossScope = isAdmin && scopeUser !== authenticatedUserId;

  const runAssembly = async (opts?: {
    synthesize?: boolean;
    overrideQuery?: string;
    overrideUser?: string;
    overrideBudget?: number;
  }) => {
    const q = (opts?.overrideQuery ?? queryText).trim();
    const u = isAdmin ? (opts?.overrideUser ?? scopeUser) : authenticatedUserId;
    const budget = opts?.overrideBudget ?? tokenBudget;
    if (opts?.overrideQuery !== undefined) setQueryText(opts.overrideQuery);
    if (opts?.overrideUser !== undefined && isAdmin) setScopeUser(opts.overrideUser);
    if (opts?.overrideBudget !== undefined) setTokenBudget(opts.overrideBudget);

    if (isAdmin && u !== authenticatedUserId && localAuditReason.trim().length < 5) {
      setAssembleError(
        'Admin cross-scope reads require an audit reason (min 5 characters) to be logged in audit_events.'
      );
      return;
    }

    setAssembleLoading(true);
    setAssembleError(null);
    try {
      const result = await api.assembleContext(project.id, {
        query: q,
        userId: u,
        includeShared: withShared,
        includeSuperseded: false,
        tokenBudget: budget,
        synthesize: Boolean(opts?.synthesize),
        auditReason: isAdmin && u !== authenticatedUserId ? localAuditReason.trim() : undefined,
      });
      setAssembled(result);
      onAfterAssemble?.();
    } catch (err) {
      setAssembleError(err instanceof Error ? err.message : 'Context assembly failed.');
    } finally {
      setAssembleLoading(false);
    }
  };

  useEffect(() => {
    if (nodes.length === 0) {
      setAssembled(null);
      setQueryText('');
      return;
    }
    if (!isCrossScope || localAuditReason.trim().length >= 5) {
      runAssembly({ synthesize: false, overrideQuery: '' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, nodes.length > 0]);

  const handleGenerateBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = isAdmin ? scopeUser : authenticatedUserId;
    if (isAdmin && u !== authenticatedUserId && localAuditReason.trim().length < 5) {
      setBriefError('Admin cross-scope brief generation requires an audit reason (min 5 chars).');
      return;
    }
    setBriefLoading(true);
    setBriefError(null);
    try {
      const generated = await api.generateBrief(project.id, {
        targetAgent,
        userId: u,
        includeShared: withShared,
        focusArea: focusArea.trim(),
        auditReason: isAdmin && u !== authenticatedUserId ? localAuditReason.trim() : undefined,
      });
      setBrief(generated);
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Failed to synthesize handoff brief.');
    } finally {
      setBriefLoading(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Token-Budgeted Request Context Assembler */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Assemble Context for Next Request
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Server-enforced scoped retrieval using SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine (lexical, non-neural) + 1-hop graph expansion. Superseded facts and unauthorized user scopes are excluded before prompt packing.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runAssembly({ synthesize: false });
            }}
            className="mt-4 space-y-3"
          >
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Describe the next coding task, file path, or question..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
              />
            </div>

            {/* Scope + Token Budget Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Server-Enforced Scope
                </label>
                {isAdmin ? (
                  <select
                    value={scopeUser}
                    onChange={(e) => setScopeUser(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    <option value={authenticatedUserId}>{authenticatedUserId} (self)</option>
                    {users
                      .filter((u) => u !== authenticatedUserId)
                      .map((u) => (
                        <option key={u} value={u}>
                          Audit: {u}
                        </option>
                      ))}
                    <option value="all">Audit: All Identities (Admin)</option>
                  </select>
                ) : (
                  <div className="px-2.5 py-1.5 text-xs font-mono bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-300 truncate">
                    {authenticatedUserId}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Token Budget (<code className="font-mono">chars/4</code>)
                </label>
                <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 rounded-md">
                  {BUDGET_PRESETS.map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setTokenBudget(b)}
                      className={`flex-1 py-1 text-[11px] font-mono tabular-nums rounded transition-colors ${
                        tokenBudget === b
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-end">
                <label className="flex items-center gap-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={withShared}
                    onChange={(e) => setWithShared(e.target.checked)}
                    disabled={scopeUser === 'all' || scopeUser === 'org-shared'}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  Include org-shared
                </label>
              </div>
            </div>

            {isCrossScope && (
              <div className="p-3 rounded-md bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-1.5">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Admin Cross-Scope Audit Reason (Required &amp; Logged)
                </label>
                <input
                  type="text"
                  value={localAuditReason}
                  onChange={(e) => setLocalAuditReason(e.target.value)}
                  placeholder="e.g. Incident review INC-418: checking shared lock invariant"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-amber-300 dark:border-amber-800 rounded text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={assembleLoading}
                className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {assembleLoading ? 'Assembling…' : 'Assemble Context Packet'}
              </button>
              <button
                type="button"
                disabled={assembleLoading || queryText.trim().length < 2}
                onClick={() => runAssembly({ synthesize: true })}
                className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                Assemble + Grounded Answer
              </button>
            </div>
          </form>

          {assembleError && (
            <div className="mt-4 p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {assembleError}
            </div>
          )}

          {assembleLoading && (
            <div className="mt-6 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Running FTS5 BM25 + FNV-1a trigram hash + 1-hop graph retrieval within {tokenBudget} tokens…
            </div>
          )}

          {nodes.length === 0 && !assembleLoading && (
            <div className="mt-6 p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              This workspace has no indexed memories yet. Click <strong className="font-semibold text-slate-800 dark:text-slate-200">Record Interaction</strong> in the top bar or connect an agent via <strong className="font-semibold text-slate-800 dark:text-slate-200">MCP &amp; Self-Host</strong> to start assembling context packets.
            </div>
          )}

          {assembled && !assembleLoading && (
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-5">
              {/* Token Budget & Filter Breakdown Bar */}
              <div className="grid grid-cols-3 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Packet Size</div>
                  <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {assembled.metrics.assembledTokens}{' '}
                    <span className="text-xs font-normal text-slate-500">/ {assembled.scope.tokenBudget} tok</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Full Workspace Text</div>
                  <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-400">
                    {assembled.metrics.fullHistoryTokens} <span className="text-xs font-normal">tok</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Packet vs. Full History</div>
                  <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {assembled.metrics.reductionPercent}% <span className="text-xs font-normal">smaller</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                <div>
                  Engine: {assembled.metrics.retrievalEngine} · Tokenizer: {assembled.metrics.tokenizer}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {assembled.metrics.latencyMs !== undefined && <span>{assembled.metrics.latencyMs} ms</span>}
                  <span>Included: {assembled.metrics.includedNodeCount} current</span>
                  <span>Excluded stale: {assembled.metrics.excludedSupersededCount}</span>
                  <span>Isolated other-user: {assembled.metrics.excludedOtherUserCount}</span>
                  <span>Budget-trimmed: {assembled.metrics.excludedOverBudgetCount}</span>
                </div>
              </div>

              {/* Grounded Answer with Verified Citations */}
              {assembled.answer && (
                <div className="p-4 rounded-md bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900 space-y-2.5">
                  <h3 className="text-xs font-semibold text-blue-900 dark:text-blue-200">
                    Grounded Answer (Strictly From Packet Below)
                  </h3>
                  <div className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {assembled.answer}
                  </div>
                  {assembled.citedNodeIds && assembled.citedNodeIds.length > 0 && (
                    <div className="pt-2 border-t border-blue-200/60 dark:border-blue-900/80 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                        Verified citations:
                      </span>
                      {assembled.citedNodeIds.map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onInspectNode(id)}
                          className="text-[11px] font-mono text-blue-700 dark:text-blue-300 underline hover:opacity-80"
                        >
                          [{id}]
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {assembled.aiError && (
                <div className="p-3 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                  Packet assembled cleanly; AI synthesis note: {assembled.aiError}
                </div>
              )}

              {/* Compact Prompt Packet Ready for Injection */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Assembled Prompt Packet
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(assembled.promptPacket);
                      setCopiedPacket(true);
                      setTimeout(() => setCopiedPacket(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {copiedPacket ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedPacket ? 'Copied Packet' : 'Copy Packet'}
                  </button>
                </div>
                <pre className="p-3.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed max-h-60 overflow-y-auto">
                  {assembled.promptPacket}
                </pre>
              </div>

              {/* Ranked Selected Memories with Node ID, Score & Signals */}
              <div>
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Selected Memories &amp; Retrieval Signals ({assembled.items.length})
                </h3>
                {assembled.items.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No memories matched within this identity scope.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {assembled.items.map((item) => (
                      <li key={item.node.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className={`font-mono font-semibold ${NODE_TYPE_META[item.node.type].textClass}`}>
                              {NODE_TYPE_META[item.node.type].short}
                            </span>
                            <span className="font-mono text-slate-700 dark:text-slate-300">[{item.node.id}]</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{item.node.userId}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">score {item.score}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{item.tokens} tok</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.reasons.join(' / ')}</span>
                          </div>
                          <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {item.node.label}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {item.node.summary}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectNode(item.node.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 mt-1"
                        >
                          Inspect
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Expandable Excluded Nodes Proof Log */}
              {assembled.excludedItems && assembled.excludedItems.length > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowExcluded((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    {showExcluded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Excluded Nodes Log ({assembled.excludedItems.length})
                  </button>
                  {showExcluded && (
                    <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800 text-[11px] font-mono">
                      {assembled.excludedItems.map((ex, i) => (
                        <li key={`${ex.nodeId}_${i}`} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="text-slate-600 dark:text-slate-400 truncate">
                            {ex.nodeId} · {ex.label} ({ex.userId})
                          </span>
                          <span
                            className={`shrink-0 font-semibold ${
                              ex.reason === 'other_user'
                                ? 'text-blue-600 dark:text-blue-400'
                                : ex.reason === 'superseded'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {ex.reason}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Column: Instant Scoped Agent Handoff Brief */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            New Agent Handoff Brief
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Transfer current-facts context between Claude Code, Cursor, Windsurf, Cline, or a custom agent scoped strictly to <code className="font-mono">{isAdmin ? scopeUser : authenticatedUserId}</code>.
          </p>

          <form onSubmit={handleGenerateBrief} className="mt-4 space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Incoming Coding Agent
              </label>
              <select
                value={targetAgent}
                onChange={(e) => setTargetAgent(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              >
                {VERIFIED_TARGET_AGENTS.map((agent) => (
                  <option key={agent} value={agent}>
                    {agent}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Branch or Subsystem Focus (optional)
              </label>
              <input
                type="text"
                value={focusArea}
                onChange={(e) => setFocusArea(e.target.value)}
                placeholder="e.g. Refund webhooks, DB migrations..."
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {nodes.filter((n) => n.status === 'current' && n.pinned).length} active invariants
              </span>
              <button
                type="submit"
                disabled={briefLoading || nodes.length === 0}
                className="px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
              >
                {briefLoading ? 'Synthesizing…' : 'Generate Handoff Brief'}
              </button>
            </div>
          </form>

          {briefError && (
            <div className="mt-4 p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {briefError}
            </div>
          )}

          {briefLoading && (
            <div className="mt-6 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Compiling current-facts handoff brief for {targetAgent}…
            </div>
          )}

          {brief && !briefLoading && (
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {brief.targetAgent}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">~{brief.estimatedTokens} tok</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(brief.markdown);
                    setCopiedBrief(true);
                    setTimeout(() => setCopiedBrief(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  {copiedBrief ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Brief
                    </>
                  )}
                </button>
              </div>

              <pre className="p-4 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed max-h-[460px] overflow-y-auto">
                {brief.markdown}
              </pre>

              {brief.referencedNodeIds.length > 0 && (
                <div>
                  <h4 className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    Cited Current Nodes
                  </h4>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {brief.referencedNodeIds.map((id) => {
                      const n = nodeMap.get(id);
                      if (!n) return null;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onInspectNode(id)}
                          className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <span className="font-mono text-[11px]">{n.id}</span>
                          <span className="text-slate-700 dark:text-slate-300">{n.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
