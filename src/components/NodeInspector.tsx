import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  FileCheck2,
  History,
  Link2,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuditEvent,
  EdgeRelation,
  GraphEdge,
  GraphNode,
  InteractionRecord,
  MemoryStatus,
} from '../types';
import { ALL_RELATIONS, formatRelativeTime, formatTimestamp, NODE_TYPE_META } from '../lib/graphMeta';

interface NodeInspectorProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  interactions: InteractionRecord[];
  auditEvents: AuditEvent[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onUpdateNode: (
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
  ) => Promise<void>;
  onCheckFileSync: (nodeId: string) => Promise<void>;
  onSupersedeNode: (oldNodeId: string, newNodeId: string, reason: string) => Promise<void>;
  onDeleteNode: (nodeId: string) => Promise<void>;
  onCreateEdge: (input: {
    sourceId: string;
    targetId: string;
    relation: EdgeRelation;
    rationale: string;
  }) => Promise<void>;
  onDeleteEdge: (edgeId: string) => Promise<void>;
}

export const NodeInspector: React.FC<NodeInspectorProps> = ({
  nodes,
  edges,
  interactions,
  auditEvents,
  selectedNodeId,
  onSelectNode,
  onUpdateNode,
  onCheckFileSync,
  onSupersedeNode,
  onDeleteNode,
  onCreateEdge,
  onDeleteEdge,
}) => {
  const [copiedId, setCopiedId] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editLabel, setEditLabel] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editDetails, setEditDetails] = useState('');
  const [editFilePath, setEditFilePath] = useState('');
  const [editUserId, setEditUserId] = useState('');
  const [saving, setSaving] = useState(false);
  const [checkingSync, setCheckingSync] = useState(false);

  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkRelation, setLinkRelation] = useState<EdgeRelation>('DEPENDS_ON');
  const [linkRationale, setLinkRationale] = useState('');

  const [showSupersedeForm, setShowSupersedeForm] = useState(false);
  const [replacementNodeId, setReplacementNodeId] = useState('');
  const [supersedeReason, setSupersedeReason] = useState('');

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;

  const pinnedNodes = useMemo(
    () => nodes.filter((n) => n.pinned && n.status === 'current'),
    [nodes]
  );

  const supersededNodes = useMemo(
    () => nodes.filter((n) => n.status !== 'current'),
    [nodes]
  );

  const relatedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return edges.filter((e) => e.sourceId === selectedNode.id || e.targetId === selectedNode.id);
  }, [edges, selectedNode]);

  const provenanceInteractions = useMemo(() => {
    if (!selectedNode) return [];
    return interactions.filter(
      (i) =>
        i.extractedNodeIds.includes(selectedNode.id) ||
        i.supersededNodeIds.includes(selectedNode.id)
    );
  }, [interactions, selectedNode]);

  const nodeAuditEvents = useMemo(() => {
    if (!selectedNode) return [];
    return auditEvents.filter((ev) => ev.targetNodeId === selectedNode.id);
  }, [auditEvents, selectedNode]);

  const startEditing = () => {
    if (!selectedNode) return;
    setEditLabel(selectedNode.label);
    setEditSummary(selectedNode.summary);
    setEditDetails(selectedNode.details);
    setEditFilePath(selectedNode.filePath ?? '');
    setEditUserId(selectedNode.userId);
    setEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNode || !editLabel.trim()) return;
    setSaving(true);
    try {
      await onUpdateNode(selectedNode.id, {
        label: editLabel.trim(),
        summary: editSummary.trim(),
        details: editDetails.trim(),
        filePath: editFilePath.trim() ? editFilePath.trim() : null,
        userId: editUserId.trim() || 'org-shared',
      });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const handleAddEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNode || !linkTargetId) return;
    setSaving(true);
    try {
      await onCreateEdge({
        sourceId: selectedNode.id,
        targetId: linkTargetId,
        relation: linkRelation,
        rationale: linkRationale.trim(),
      });
      setLinkTargetId('');
      setLinkRationale('');
      setShowLinkForm(false);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSupersede = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNode || !replacementNodeId) return;
    setSaving(true);
    try {
      await onSupersedeNode(
        selectedNode.id,
        replacementNodeId,
        supersedeReason.trim() || 'Replaced by newer verified fact'
      );
      setReplacementNodeId('');
      setSupersedeReason('');
      setShowSupersedeForm(false);
    } finally {
      setSaving(false);
    }
  };

  const handleCheckSync = async () => {
    if (!selectedNode) return;
    setCheckingSync(true);
    try {
      await onCheckFileSync(selectedNode.id);
    } finally {
      setCheckingSync(false);
    }
  };

  const copyNodeId = () => {
    if (!selectedNode) return;
    navigator.clipboard?.writeText(selectedNode.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1500);
  };

  if (!selectedNode) {
    return (
      <aside className="w-full lg:w-[360px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-y-auto">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Memory Inspector
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Click any node to inspect its identity scope, file SHA-256 sync state, supersede audit trail, and graph links.
          </p>
        </div>

        <div className="p-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Current Pinned Invariants
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {pinnedNodes.length} active
            </span>
          </div>

          {pinnedNodes.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pin human-verified architectural constraints so incoming agents always prioritize them. Automated hooks never auto-pin invariants.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {pinnedNodes.map((node) => {
                const meta = NODE_TYPE_META[node.type];
                return (
                  <li key={node.id} className="py-2.5 first:pt-0">
                    <button
                      type="button"
                      onClick={() => onSelectNode(node.id)}
                      className="w-full text-left group"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className={`font-medium ${meta.textClass}`}>{meta.label}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{node.userId}</span>
                      </div>
                      <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        {node.label}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {node.summary}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Fact Freshness Ledger */}
        <div className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Superseded Facts (Auto-Excluded)
            </h3>
            <span className="text-xs font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {supersededNodes.length}
            </span>
          </div>
          {supersededNodes.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No outdated facts superseded yet. When new decisions contradict older ones, superseded nodes are excluded from default context assembly and logged in the audit trail.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {supersededNodes.map((node) => {
                const replacement = node.supersededBy ? nodeMap.get(node.supersededBy) : null;
                return (
                  <li key={node.id} className="py-2.5 first:pt-0">
                    <button
                      type="button"
                      onClick={() => onSelectNode(node.id)}
                      className="w-full text-left group"
                    >
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 line-through group-hover:text-amber-600 dark:group-hover:text-amber-400">
                        {node.label}
                      </p>
                      {replacement && (
                        <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                          Replaced by: {replacement.label}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    );
  }

  const meta = NODE_TYPE_META[selectedNode.type];
  const otherNodes = nodes.filter((n) => n.id !== selectedNode.id);
  const currentReplacementCandidates = otherNodes.filter((n) => n.status === 'current');
  const supersededByNode = selectedNode.supersededBy ? nodeMap.get(selectedNode.supersededBy) : null;

  const syncStatusColor =
    selectedNode.fileSyncStatus === 'synced'
      ? 'text-emerald-700 dark:text-emerald-400'
      : selectedNode.fileSyncStatus === 'stale'
        ? 'text-amber-700 dark:text-amber-400'
        : selectedNode.fileSyncStatus === 'missing'
          ? 'text-red-600 dark:text-red-400'
          : 'text-slate-500 dark:text-slate-400';

  return (
    <aside className="w-full lg:w-[360px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full overflow-y-auto">
      {/* Node Header */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 min-w-0">
            <span className={`font-semibold ${meta.textClass}`}>{meta.label}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                selectedNode.status === 'current'
                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                  : 'text-amber-700 dark:text-amber-400 font-medium'
              }
            >
              {selectedNode.status === 'current' ? 'Current Fact' : 'Superseded'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditing(false);
              setShowSupersedeForm(false);
              onSelectNode(null);
            }}
            aria-label="Close inspector"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!editing ? (
          <>
            <h2
              className={`mt-2 text-base font-semibold leading-snug ${
                selectedNode.status !== 'current'
                  ? 'text-slate-500 dark:text-slate-400 line-through'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {selectedNode.label}
            </h2>

            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <span>{selectedNode.id}</span>
              <button
                type="button"
                onClick={copyNodeId}
                className="inline-flex items-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
                title="Copy node ID"
              >
                {copiedId ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              </button>
              <span aria-hidden="true">·</span>
              <span className="text-slate-700 dark:text-slate-300">{selectedNode.userId}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedNode.agentSource}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedNode.sessionId}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatRelativeTime(selectedNode.updatedAt)}</span>
            </div>

            {selectedNode.status !== 'current' && (
              <div className="mt-3 p-3 rounded-md bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 space-y-1.5">
                <p className="font-medium">
                  Excluded from default agent context assembly so stale facts do not pollute responses.
                </p>
                {supersededByNode && (
                  <button
                    type="button"
                    onClick={() => onSelectNode(supersededByNode.id)}
                    className="inline-flex items-center gap-1 font-semibold underline"
                  >
                    Jump to replacement: {supersededByNode.label}
                  </button>
                )}
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateNode(selectedNode.id, { status: 'current', supersededBy: null })
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restore as Current Fact (logged to audit trail)
                  </button>
                </div>
              </div>
            )}

            {/* File Sync Status & SHA-256 Check */}
            {selectedNode.filePath && (
              <div className="mt-3 p-3 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-teal-700 dark:text-teal-400 break-all">
                    {selectedNode.filePath}
                  </span>
                  <button
                    type="button"
                    onClick={handleCheckSync}
                    disabled={checkingSync}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {checkingSync ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <FileCheck2 className="w-3 h-3" />
                    )}
                    Check Sync
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono">
                  <span className={`font-semibold uppercase ${syncStatusColor}`}>
                    {selectedNode.fileSyncStatus ?? 'untracked'}
                  </span>
                  {selectedNode.fileHash && (
                    <>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        sha256:{selectedNode.fileHash.slice(0, 12)}
                      </span>
                    </>
                  )}
                  {selectedNode.lastSyncedAt && (
                    <>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        checked {formatRelativeTime(selectedNode.lastSyncedAt)}
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            <p className="mt-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {selectedNode.summary}
            </p>

            {selectedNode.details && (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-wrap">
                {selectedNode.details}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {selectedNode.status === 'current' && (
                <button
                  type="button"
                  onClick={() => onUpdateNode(selectedNode.id, { pinned: !selectedNode.pinned })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    selectedNode.pinned
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-500'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {selectedNode.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                  {selectedNode.pinned ? 'Unpin' : 'Pin'}
                </button>
              )}

              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit
              </button>

              {selectedNode.status === 'current' && currentReplacementCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSupersedeForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors whitespace-nowrap shrink-0"
                >
                  <History className="w-3.5 h-3.5" />
                  Supersede
                </button>
              )}

              <button
                type="button"
                onClick={() => onDeleteNode(selectedNode.id)}
                className="ml-auto p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                title="Delete node"
                aria-label="Delete node"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {showSupersedeForm && (
              <form
                onSubmit={handleConfirmSupersede}
                className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
              >
                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                  Mark this fact superseded by a newer current node:
                </p>
                <select
                  value={replacementNodeId}
                  onChange={(e) => setReplacementNodeId(e.target.value)}
                  required
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select replacement node…</option>
                  {currentReplacementCandidates.map((n) => (
                    <option key={n.id} value={n.id}>
                      [{NODE_TYPE_META[n.type].short}] {n.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={supersedeReason}
                  onChange={(e) => setSupersedeReason(e.target.value)}
                  placeholder="Reason (logged in immutable audit trail)"
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={saving || !replacementNodeId}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    Confirm Supersede
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSupersedeForm(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </>
        ) : (
          <form onSubmit={handleSaveEdit} className="mt-3 space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Label
              </label>
              <input
                type="text"
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
                required
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  User Identity Scope
                </label>
                <input
                  type="text"
                  value={editUserId}
                  onChange={(e) => setEditUserId(e.target.value)}
                  placeholder="org-shared or user@co.dev"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  File Path
                </label>
                <input
                  type="text"
                  value={editFilePath}
                  onChange={(e) => setEditFilePath(e.target.value)}
                  placeholder="src/billing/ledger.ts"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Summary
              </label>
              <textarea
                rows={2}
                value={editSummary}
                onChange={(e) => setEditSummary(e.target.value)}
                required
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Technical Details &amp; Constraints
              </label>
              <textarea
                rows={3}
                value={editDetails}
                onChange={(e) => setEditDetails(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Relationships Section */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Graph Relationships <span className="font-mono tabular-nums text-slate-400">({relatedEdges.length})</span>
          </h3>
          {otherNodes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowLinkForm((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Link2 className="w-3.5 h-3.5" />
              {showLinkForm ? 'Cancel' : 'Link Node'}
            </button>
          )}
        </div>

        {showLinkForm && (
          <form onSubmit={handleAddEdge} className="mb-4 pb-4 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
            <select
              value={linkRelation}
              onChange={(e) => setLinkRelation(e.target.value as EdgeRelation)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            >
              {ALL_RELATIONS.map((rel) => (
                <option key={rel} value={rel}>
                  {rel}
                </option>
              ))}
            </select>
            <select
              value={linkTargetId}
              onChange={(e) => setLinkTargetId(e.target.value)}
              required
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            >
              <option value="">Select target node…</option>
              {otherNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  [{NODE_TYPE_META[n.type].short}] {n.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={linkRationale}
              onChange={(e) => setLinkRationale(e.target.value)}
              placeholder="Why are these linked?"
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={saving || !linkTargetId}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Add Edge
            </button>
          </form>
        )}

        {relatedEdges.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No edges connected yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {relatedEdges.map((edge) => {
              const isOutgoing = edge.sourceId === selectedNode.id;
              const other = nodeMap.get(isOutgoing ? edge.targetId : edge.sourceId);
              if (!other) return null;
              return (
                <li key={edge.id} className="py-2.5 first:pt-0 group flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectNode(other.id)}
                    className="text-left min-w-0 flex-1"
                  >
                    <div
                      className={`flex items-center gap-1.5 text-[11px] font-mono ${
                        edge.relation === 'SUPERSEDES'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-blue-600 dark:text-blue-400'
                      }`}
                    >
                      <span>{isOutgoing ? edge.relation : `← ${edge.relation}`}</span>
                      <ArrowRight className="w-3 h-3 shrink-0 opacity-60" />
                    </div>
                    <p className="mt-0.5 text-xs font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                      {other.label}
                    </p>
                    {edge.rationale && (
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {edge.rationale}
                      </p>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteEdge(edge.id)}
                    title="Remove edge"
                    aria-label="Remove edge"
                    className="p-1 text-slate-300 hover:text-red-600 dark:text-slate-600 dark:hover:text-red-400 transition-colors shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Node Supersede / Restore Audit Trail */}
      {nodeAuditEvents.length > 0 && (
        <div className="p-5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
            Version Audit Log <span className="font-mono tabular-nums text-slate-400">({nodeAuditEvents.length})</span>
          </h3>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {nodeAuditEvents.map((ev) => (
              <li key={ev.id} className="py-2 first:pt-0 text-[11px] space-y-0.5">
                <div className="flex items-center justify-between gap-2 font-mono">
                  <span className="font-semibold text-amber-700 dark:text-amber-400">{ev.action}</span>
                  <span className="text-slate-400">{formatTimestamp(ev.createdAt)}</span>
                </div>
                <div className="text-slate-600 dark:text-slate-400">
                  By <span className="font-mono text-slate-800 dark:text-slate-200">{ev.actorUserId}</span>
                  {ev.reason ? ` — ${ev.reason}` : ''}
                </div>
                {ev.oldValue && ev.newValue && (
                  <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {ev.oldValue} → {ev.newValue}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Provenance Interactions */}
      <div className="p-5">
        <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-3">
          Provenance Trail <span className="font-mono tabular-nums text-slate-400">({provenanceInteractions.length})</span>
        </h3>
        {provenanceInteractions.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Added directly without an archived interaction.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {provenanceInteractions.map((item) => (
              <li key={item.id} className="py-2.5 first:pt-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-slate-700 dark:text-slate-300">{item.agentName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{item.userId}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatRelativeTime(item.createdAt)}</span>
                </div>
                <p className="mt-1 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {item.summary}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
};
