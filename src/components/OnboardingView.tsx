import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Check, Copy, Loader2, Search } from 'lucide-react';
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
  activeUserScope: string;
  includeShared: boolean;
  onInspectNode: (nodeId: string) => void;
  onAfterAssemble?: () => void;
}

const TARGET_AGENTS = [
  'Google Antigravity',
  'Hermes',
  'OpenClaw',
  'Claude Code',
  'OpenCode',
  'Muse Code',
  'Grok',
  'Pi',
  'ChatGPT',
  'LangGraph',
  'CrewAI',
  'Custom Harness',
  'Kilo Code',
  'Cursor',
  'OpenAI Codex',
  'Windsurf',
  'Cline',
  'Zed',
  'T3 Code',
  'Replit',
  'Bolt',
  'Lovable',
];

const BUDGET_PRESETS = [400, 800, 1500, 3000];

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  project,
  nodes,
  users,
  activeUserScope,
  includeShared,
  onInspectNode,
  onAfterAssemble,
}) => {
  // Token-Budgeted Context Assembler state
  const [queryText, setQueryText] = useState(
    project.id === 'proj_checkout_ledger'
      ? 'Fix concurrent webhook retry lock and rawBody middleware order'
      : ''
  );
  const [scopeUser, setScopeUser] = useState<string>(activeUserScope);
  const [withShared, setWithShared] = useState<boolean>(includeShared);
  const [tokenBudget, setTokenBudget] = useState<number>(800);
  const [assembleLoading, setAssembleLoading] = useState(false);
  const [assembleError, setAssembleError] = useState<string | null>(null);
  const [assembled, setAssembled] = useState<ContextAssemblyPayload | null>(null);
  const [copiedPacket, setCopiedPacket] = useState(false);

  // Scoped Onboarding Brief state
  const [targetAgent, setTargetAgent] = useState('Google Antigravity');
  const [focusArea, setFocusArea] = useState('');
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [brief, setBrief] = useState<OnboardingBriefPayload | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);

  useEffect(() => {
    setScopeUser(activeUserScope);
  }, [activeUserScope]);

  useEffect(() => {
    setWithShared(includeShared);
  }, [includeShared]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const runAssembly = async (opts?: { synthesize?: boolean; overrideQuery?: string; overrideUser?: string; overrideBudget?: number }) => {
    const q = (opts?.overrideQuery ?? queryText).trim();
    const u = opts?.overrideUser ?? scopeUser;
    const budget = opts?.overrideBudget ?? tokenBudget;
    if (opts?.overrideQuery !== undefined) setQueryText(opts.overrideQuery);
    if (opts?.overrideUser !== undefined) setScopeUser(opts.overrideUser);
    if (opts?.overrideBudget !== undefined) setTokenBudget(opts.overrideBudget);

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
      });
      setAssembled(result);
      onAfterAssemble?.();
    } catch (err) {
      setAssembleError(err instanceof Error ? err.message : 'Context assembly failed.');
    } finally {
      setAssembleLoading(false);
    }
  };

  // Auto-run fast deterministic assembly on mount or project switch so the user immediately sees token savings
  useEffect(() => {
    const defaultQuery =
      project.id === 'proj_checkout_ledger'
        ? 'Fix concurrent webhook retry lock and rawBody middleware order'
        : '';
    setQueryText(defaultQuery);
    runAssembly({ synthesize: false, overrideQuery: defaultQuery });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const handleGenerateBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    setBriefLoading(true);
    setBriefError(null);
    try {
      const generated = await api.generateBrief(project.id, {
        targetAgent,
        userId: scopeUser,
        includeShared: withShared,
        focusArea: focusArea.trim(),
      });
      setBrief(generated);
    } catch (err) {
      setBriefError(err instanceof Error ? err.message : 'Failed to synthesize onboarding brief.');
    } finally {
      setBriefLoading(false);
    }
  };

  const sampleScenarios = useMemo(() => {
    if (project.id === 'proj_checkout_ledger') {
      return [
        {
          label: 'Maya: Ledger advisory lock & webhook retries',
          query: 'How do we prevent duplicate ledger entries on concurrent Stripe webhook retries?',
          user: 'maya@acme.dev',
        },
        {
          label: 'Devon: Seat proration draft (isolated to Devon)',
          query: 'prorationDraft minor units calculation rules',
          user: 'devon@acme.dev',
        },
        {
          label: 'Maya asking about Devon WIP (proves zero leakage)',
          query: 'prorationDraft seat proration rules',
          user: 'maya@acme.dev',
        },
      ];
    }
    return [
      {
        label: 'Active invariants & recent changes',
        query: 'current architecture decisions and modified files',
        user: 'all',
      },
    ];
  }, [project.id]);

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Token-Budgeted Request Context Assembler */}
        <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Assemble Context for Next Request
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Returns only the current, identity-scoped memories needed for this request—filtering out superseded facts and other users&apos; private context to keep token cost flat as history grows.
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
                  User Identity Scope
                </label>
                <select
                  value={scopeUser}
                  onChange={(e) => setScopeUser(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="all">All Identities</option>
                  {users.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Token Budget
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

          {/* Isolation & Freshness Proof Scenarios */}
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Test identity isolation & freshness:
            </span>
            <div className="flex flex-col items-start gap-1">
              {sampleScenarios.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => runAssembly({ overrideQuery: s.query, overrideUser: s.user, synthesize: false })}
                  className="text-left text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {assembleError && (
            <div className="mt-4 p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {assembleError}
            </div>
          )}

          {assembleLoading && (
            <div className="mt-6 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              Running entity, keyword, and 1-hop graph retrieval within {tokenBudget} tokens…
            </div>
          )}

          {assembled && !assembleLoading && (
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-5">
              {/* Token Budget & Filter Breakdown Bar */}
              <div className="grid grid-cols-3 gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Packet Size</div>
                  <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {assembled.metrics.assembledTokens} <span className="text-xs font-normal text-slate-500">/ {assembled.scope.tokenBudget} tok</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Full History Cost</div>
                  <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-400">
                    {assembled.metrics.fullHistoryTokens} <span className="text-xs font-normal">tok</span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Token Reduction</div>
                  <div className="mt-0.5 text-lg font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {assembled.metrics.reductionPercent}% <span className="text-xs font-normal">saved</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                <span>Engine: FTS5 BM25 + Vector + 1-Hop Graph</span>
                {assembled.metrics.latencyMs !== undefined && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{assembled.metrics.latencyMs} ms</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>Included: {assembled.metrics.includedNodeCount} current</span>
                <span aria-hidden="true">·</span>
                <span>Excluded stale: {assembled.metrics.excludedSupersededCount}</span>
                <span aria-hidden="true">·</span>
                <span>Isolated other-user: {assembled.metrics.excludedOtherUserCount}</span>
                <span aria-hidden="true">·</span>
                <span>Budget-trimmed: {assembled.metrics.excludedOverBudgetCount}</span>
              </div>

              {assembled.answer && (
                <div className="p-4 rounded-md bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900">
                  <h3 className="text-xs font-semibold text-blue-900 dark:text-blue-200 mb-1.5">
                    Grounded Answer (Computed Strictly From Packet Below)
                  </h3>
                  <div className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {assembled.answer}
                  </div>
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

              {/* Ranked Selected Memories with Selection Signals */}
              <div>
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                  Selected Memories & Retrieval Signals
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
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{item.node.userId}</span>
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
            </div>
          )}
        </section>

        {/* Right Column: Instant Scoped Agent Onboarding Brief */}
        <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            New Agent Handoff Brief
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Switch between Antigravity, Kilo Code, Cursor, Claude Code, Codex, or Cline with zero memory loss. Generates a fresh, current-facts-only handoff scoped to <code className="font-mono">{scopeUser}</code>.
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
                {TARGET_AGENTS.map((agent) => (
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
