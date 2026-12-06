import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Search } from 'lucide-react';
import type { GraphNode, InteractionKind, InteractionRecord } from '../types';
import { formatTimestamp, INTERACTION_KIND_LABEL, NODE_TYPE_META } from '../lib/graphMeta';

interface MemoryStreamViewProps {
  interactions: InteractionRecord[];
  nodes: GraphNode[];
  activeUserScope: string;
  includeShared: boolean;
  onInspectNode: (nodeId: string) => void;
  onOpenCapture: () => void;
}

const KINDS: Array<InteractionKind | 'all'> = ['all', 'agent_result', 'command', 'decision', 'error'];

export const MemoryStreamView: React.FC<MemoryStreamViewProps> = ({
  interactions,
  nodes,
  activeUserScope,
  includeShared,
  onInspectNode,
  onOpenCapture,
}) => {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<InteractionKind | 'all'>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(interactions[0]?.id ?? null);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const agents = useMemo(() => {
    const set = new Set(interactions.map((i) => i.agentName));
    return Array.from(set).sort();
  }, [interactions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return interactions.filter((item) => {
      if (activeUserScope !== 'all') {
        const matchesUser = item.userId === activeUserScope;
        const matchesShared = includeShared && item.userId === 'org-shared';
        if (!matchesUser && !matchesShared) return false;
      }
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (agentFilter !== 'all' && item.agentName !== agentFilter) return false;
      if (q) {
        const hay = `${item.agentName} ${item.userId} ${item.sessionId} ${item.summary} ${item.commandOrPrompt} ${item.rawOutput}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [interactions, activeUserScope, includeShared, kindFilter, agentFilter, search]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-slate-50 dark:bg-slate-950">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, session, command, output..."
              aria-label="Search memory stream"
              className="w-64 pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
            />
          </div>

          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 rounded-md">
            {KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setKindFilter(kind)}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  kindFilter === kind
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {kind === 'all' ? 'All Events' : INTERACTION_KIND_LABEL[kind]}
              </button>
            ))}
          </div>

          {agents.length > 1 && (
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              aria-label="Filter by agent source"
              className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-700 dark:text-slate-300"
            >
              <option value="all">All Agents ({agents.length})</option>
              {agents.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          Showing {filtered.length} of {interactions.length} turns
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {filtered.length === 0 ? (
          <div className="max-w-lg mx-auto my-16 text-center">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {interactions.length === 0
                ? 'No interactions archived yet'
                : 'No matching archived interactions in this scope'}
            </h3>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Every command, conversation, and confirmed outcome is compiled in a single pass into identity-scoped compact memories.
            </p>
            <button
              type="button"
              onClick={onOpenCapture}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Interaction
            </button>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
            {filtered.map((item) => {
              const isExpanded = expandedId === item.id;
              const linkedNodes = item.extractedNodeIds
                .map((id) => nodeMap.get(id))
                .filter((n): n is GraphNode => Boolean(n));
              const supersededNodes = item.supersededNodeIds
                .map((id) => nodeMap.get(id))
                .filter((n): n is GraphNode => Boolean(n));

              return (
                <article key={item.id} className="transition-colors">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    className="w-full px-5 py-4 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="mt-0.5 text-slate-400 shrink-0">
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono text-slate-800 dark:text-slate-200 font-medium">
                              {item.userId}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {item.agentName}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[11px]">{item.sessionId}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                item.kind === 'error'
                                  ? 'text-red-600 dark:text-red-400 font-medium'
                                  : item.kind === 'decision'
                                    ? 'text-violet-600 dark:text-violet-400 font-medium'
                                    : item.kind === 'command'
                                      ? 'text-amber-700 dark:text-amber-400 font-medium'
                                      : 'text-blue-600 dark:text-blue-400 font-medium'
                              }
                            >
                              {INTERACTION_KIND_LABEL[item.kind]}
                            </span>
                            {supersededNodes.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  Superseded {supersededNodes.length} old {supersededNodes.length === 1 ? 'fact' : 'facts'}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                            {item.summary}
                          </p>
                          <p className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            {item.commandOrPrompt}
                          </p>
                        </div>
                      </div>
                      <time className="text-xs font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                        {formatTimestamp(item.createdAt)}
                      </time>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-5 pb-5 pt-1 pl-11 space-y-4">
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div>
                          <h4 className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                            Command or Prompt
                          </h4>
                          <pre className="p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                            {item.commandOrPrompt}
                          </pre>
                        </div>
                        <div>
                          <h4 className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                            Confirmed Outcome / Output
                          </h4>
                          <pre className="p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto">
                            {item.rawOutput || 'No raw output attached.'}
                          </pre>
                        </div>
                      </div>

                      {linkedNodes.length > 0 && (
                        <div>
                          <h4 className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2">
                            Compiled Knowledge Graph Memories
                          </h4>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                            {linkedNodes.map((node) => (
                              <button
                                key={node.id}
                                type="button"
                                onClick={() => onInspectNode(node.id)}
                                className="inline-flex items-center gap-1.5 text-xs hover:underline text-left"
                              >
                                <span
                                  className={`font-mono text-[11px] font-semibold ${NODE_TYPE_META[node.type].textClass}`}
                                >
                                  {NODE_TYPE_META[node.type].short}
                                </span>
                                <span className="text-slate-800 dark:text-slate-200 font-medium">
                                  {node.label}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {supersededNodes.length > 0 && (
                        <div>
                          <h4 className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 mb-1.5">
                            Outdated Facts Marked Superseded
                          </h4>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                            {supersededNodes.map((node) => (
                              <button
                                key={node.id}
                                type="button"
                                onClick={() => onInspectNode(node.id)}
                                className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400 hover:underline line-through"
                              >
                                {node.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
