import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckSquare, Loader2, Pin, X } from 'lucide-react';
import { api } from '../lib/api';
import type {
  EdgeRelation,
  ExtractionPreviewPayload,
  GraphNode,
  IndustryDomain,
  InteractionKind,
  NodeType,
} from '../types';
import { ALL_NODE_TYPES, ALL_RELATIONS, NODE_TYPE_META } from '../lib/graphMeta';

export type ModalMode = 'interaction' | 'node' | 'project' | null;

const DOMAIN_OPTIONS: Array<{ value: IndustryDomain; label: string }> = [
  { value: 'engineering', label: 'Software Engineering' },
  { value: 'education', label: 'Education' },
  { value: 'ecommerce', label: 'E-Commerce' },
  { value: 'sales', label: 'Sales & Revenue' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'support', label: 'Customer Support' },
];

const VERIFIED_AGENTS = [
  'Claude Code',
  'Cursor',
  'Windsurf',
  'Cline',
  'Custom Agent / SDK',
];

interface CaptureModalProps {
  mode: ModalMode;
  projectId: string | null;
  nodes: GraphNode[];
  authenticatedUserId: string;
  isAdmin: boolean;
  onClose: () => void;
  onInteractionCommitted: (summaryMsg: string, firstNodeId?: string) => Promise<void>;
  onSubmitNode: (input: {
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
  }) => Promise<void>;
  onSubmitProject: (input: {
    name: string;
    repoSlug: string;
    description: string;
    domain: IndustryDomain;
  }) => Promise<void>;
}

interface ReviewedNode {
  tempId: string;
  type: NodeType;
  label: string;
  summary: string;
  details: string;
  filePath: string | null;
  accepted: boolean;
  pinned: boolean; // Always defaults to false — human must explicitly pin invariants
  suggestedPinned: boolean;
}

interface ReviewedSupersede {
  oldNodeId: string;
  oldNodeLabel: string;
  oldNodeSummary: string;
  replacementRef: string;
  reason: string;
  accepted: boolean;
}

export const CaptureModal: React.FC<CaptureModalProps> = ({
  mode,
  projectId,
  nodes,
  authenticatedUserId,
  isAdmin,
  onClose,
  onInteractionCommitted,
  onSubmitNode,
  onSubmitProject,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Interaction fields
  const [agentName, setAgentName] = useState('Claude Code');
  const [userId, setUserId] = useState(authenticatedUserId);
  const [sessionId, setSessionId] = useState(() => `sess_${Date.now().toString(36).slice(-5)}`);
  const [kind, setKind] = useState<InteractionKind>('agent_result');
  const [commandOrPrompt, setCommandOrPrompt] = useState('');
  const [rawOutput, setRawOutput] = useState('');
  const [skipAi, setSkipAi] = useState(false);

  // Diff-Before-Compile Review State
  const [preview, setPreview] = useState<ExtractionPreviewPayload | null>(null);
  const [reviewedNodes, setReviewedNodes] = useState<ReviewedNode[]>([]);
  const [reviewedSupersedes, setReviewedSupersedes] = useState<ReviewedSupersede[]>([]);

  // Manual node fields
  const [nodeType, setNodeType] = useState<NodeType>('decision');
  const [nodeUserId, setNodeUserId] = useState(authenticatedUserId);
  const [nodeLabel, setNodeLabel] = useState('');
  const [nodeSummary, setNodeSummary] = useState('');
  const [nodeDetails, setNodeDetails] = useState('');
  const [nodeFilePath, setNodeFilePath] = useState('');
  const [nodePinned, setNodePinned] = useState(false);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkRelation, setLinkRelation] = useState<EdgeRelation>('REFERENCES');

  // New project fields
  const [projName, setProjName] = useState('');
  const [projRepo, setProjRepo] = useState('');
  const [projDomain, setProjDomain] = useState<IndustryDomain>('engineering');
  const [projDesc, setProjDesc] = useState('');

  useEffect(() => {
    setUserId(authenticatedUserId);
    setNodeUserId(authenticatedUserId);
    setPreview(null);
    setError(null);
  }, [authenticatedUserId, mode]);

  if (!mode) return null;

  const fillSampleInteraction = () => {
    setAgentName('Claude Code');
    setUserId(authenticatedUserId);
    setKind('agent_result');
    setCommandOrPrompt(
      'Implement partial refund ledger reversals in src/billing/ledger.ts and ensure idempotency locks cover cumulative refund totals.'
    );
    setRawOutput(
      'Added reverseLedgerEntry(originalEventId, refundAmountMinor) in src/billing/ledger.ts. Verified pg_advisory_xact_lock is acquired on originalEventId before checking cumulative refunded amount so concurrent partial refunds cannot over-refund. Confirmed 8/8 tests passing in tests/billing/partialRefund.test.ts.'
    );
  };

  const handleInteractionStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !commandOrPrompt.trim()) return;
    setSubmitting(true);
    setError(null);

    try {
      if (skipAi) {
        await api.recordInteraction(projectId, {
          agentName: agentName.trim() || 'Claude Code',
          userId: userId.trim() || authenticatedUserId,
          sessionId: sessionId.trim() || `sess_${Date.now().toString(36).slice(-5)}`,
          kind,
          commandOrPrompt: commandOrPrompt.trim(),
          rawOutput: rawOutput.trim(),
          skipAi: true,
        });
        setCommandOrPrompt('');
        setRawOutput('');
        await onInteractionCommitted('Interaction archived in raw log mode (0 extraction tokens).');
        onClose();
        return;
      }

      const diff = await api.previewInteraction(projectId, {
        agentName: agentName.trim() || 'Claude Code',
        userId: userId.trim() || authenticatedUserId,
        sessionId: sessionId.trim() || `sess_${Date.now().toString(36).slice(-5)}`,
        kind,
        commandOrPrompt: commandOrPrompt.trim(),
        rawOutput: rawOutput.trim(),
      });

      setPreview(diff);
      setReviewedNodes(
        diff.newNodes.map((n) => ({
          ...n,
          accepted: true,
          pinned: false, // Never auto-pin invariants without explicit human opt-in
        }))
      );
      setReviewedSupersedes(
        diff.supersedes.map((s) => ({
          ...s,
          accepted: true,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to preview extraction.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCommitDiff = async () => {
    if (!projectId || !preview) return;
    setSubmitting(true);
    setError(null);

    try {
      const acceptedTempIds = new Set(
        reviewedNodes.filter((n) => n.accepted).map((n) => n.tempId)
      );
      const approvedNodes = reviewedNodes
        .filter((n) => n.accepted)
        .map((n) => ({
          tempId: n.tempId,
          type: n.type,
          label: n.label,
          summary: n.summary,
          details: n.details,
          filePath: n.filePath,
          pinned: n.pinned,
        }));

      const approvedEdges = preview.edges.filter(
        (e) =>
          (!e.sourceRef.startsWith('tmp_') || acceptedTempIds.has(e.sourceRef)) &&
          (!e.targetRef.startsWith('tmp_') || acceptedTempIds.has(e.targetRef))
      );

      const approvedSupersedes = reviewedSupersedes
        .filter(
          (s) =>
            s.accepted &&
            (!s.replacementRef.startsWith('tmp_') || acceptedTempIds.has(s.replacementRef))
        )
        .map((s) => ({
          oldNodeId: s.oldNodeId,
          replacementRef: s.replacementRef,
          reason: s.reason,
        }));

      const res = await api.commitInteraction(projectId, {
        agentName: agentName.trim() || 'Claude Code',
        userId: userId.trim() || authenticatedUserId,
        sessionId: sessionId.trim() || `sess_${Date.now().toString(36).slice(-5)}`,
        kind,
        commandOrPrompt: commandOrPrompt.trim(),
        rawOutput: rawOutput.trim(),
        summary: preview.summary,
        extractionTokensUsed: preview.extractionTokensUsed,
        matchedExistingNodeIds: preview.matchedExistingNodeIds,
        approvedNodes,
        approvedEdges,
        approvedSupersedes,
      });

      const supNote =
        res.supersededNodeIds.length > 0
          ? `, superseded ${res.supersededNodeIds.length} stale`
          : '';
      await onInteractionCommitted(
        `Committed reviewed diff: +${res.createdNodes.length} nodes, +${res.createdEdges.length} edges${supNote} (${res.extractionTokensUsed} extraction tok).`,
        res.createdNodes[0]?.id
      );

      setPreview(null);
      setCommandOrPrompt('');
      setRawOutput('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to commit approved graph diff.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleNodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeLabel.trim() || !nodeSummary.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitNode({
        type: nodeType,
        label: nodeLabel.trim(),
        summary: nodeSummary.trim(),
        details: nodeDetails.trim(),
        filePath: nodeFilePath.trim() ? nodeFilePath.trim() : null,
        agentSource: 'Manual Entry',
        userId: nodeUserId.trim() || authenticatedUserId,
        pinned: nodePinned,
        linkTargetId: linkTargetId || null,
        linkRelation,
      });
      setNodeLabel('');
      setNodeSummary('');
      setNodeDetails('');
      setNodeFilePath('');
      setLinkTargetId('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add node.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleProjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitProject({
        name: projName.trim(),
        repoSlug: projRepo.trim() || projName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        description: projDesc.trim(),
        domain: projDomain,
      });
      setProjName('');
      setProjRepo('');
      setProjDomain('engineering');
      setProjDesc('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setSubmitting(false);
    }
  };

  const allowedScopeOptions = isAdmin
    ? null
    : [authenticatedUserId, 'org-shared'];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {mode === 'interaction'
              ? preview
                ? 'Review Proposed Graph Diff Before Commit'
                : 'Turn Interaction Into Memory'
              : mode === 'node'
                ? 'Add Identity-Scoped Memory Node'
                : 'Create Memory Workspace'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 max-h-[82vh] overflow-y-auto">
          {error && (
            <div className="mb-4 p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {mode === 'interaction' && !preview && (
            <form onSubmit={handleInteractionStep1} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Step 1: Extract proposed nodes and supersedes into a non-destructive diff preview. Nothing writes to SQLite until you approve in Step 2.
                </p>
                <button
                  type="button"
                  onClick={fillSampleInteraction}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Load Example
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Write Scope
                  </label>
                  {allowedScopeOptions ? (
                    <select
                      value={userId}
                      onChange={(e) => setUserId(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    >
                      {allowedScopeOptions.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={userId}
                      onChange={(e) => setUserId(e.target.value)}
                      placeholder="dev@company.com or org-shared"
                      className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Agent Client
                  </label>
                  <select
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    {VERIFIED_AGENTS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Session ID
                  </label>
                  <input
                    type="text"
                    value={sessionId}
                    onChange={(e) => setSessionId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Event Type
                </label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as InteractionKind)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                >
                  <option value="agent_result">Confirmed Agent Outcome</option>
                  <option value="command">Terminal Command</option>
                  <option value="decision">Architectural Decision</option>
                  <option value="error">Error / Bug Investigation</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Command or Task Prompt
                </label>
                <textarea
                  rows={2}
                  required
                  value={commandOrPrompt}
                  onChange={(e) => setCommandOrPrompt(e.target.value)}
                  placeholder="e.g. Migrate webhook deduplication from Redis to Postgres advisory locks..."
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Confirmed Outcome, Diff Summary, or Stdout
                </label>
                <textarea
                  rows={4}
                  value={rawOutput}
                  onChange={(e) => setRawOutput(e.target.value)}
                  placeholder="Paste the confirmed outcome, files edited, or test results..."
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipAi}
                  onChange={(e) => setSkipAi(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Archive raw log only (skip LLM extraction — 0 extraction tokens spent)
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !commandOrPrompt.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {skipAi
                    ? submitting
                      ? 'Archiving…'
                      : 'Archive Raw Log'
                    : submitting
                      ? 'Extracting Preview…'
                      : 'Preview Extraction Diff'}
                </button>
              </div>
            </form>
          )}

          {mode === 'interaction' && preview && (
            <div className="space-y-5">
              <div className="p-3.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Proposed Summary
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {preview.providerLabel} · ~{preview.extractionTokensUsed} extraction tok
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {preview.summary}
                </p>
              </div>

              {/* Proposed New Nodes */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Proposed Graph Nodes ({reviewedNodes.filter((n) => n.accepted).length}/{reviewedNodes.length} accepted)
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Pinning invariants requires explicit human approval
                  </span>
                </div>

                {reviewedNodes.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No new nodes proposed; committing will archive the interaction summary only.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {reviewedNodes.map((node, idx) => (
                      <div
                        key={node.tempId}
                        className={`p-3 rounded-md border text-xs transition-colors ${
                          node.accepted
                            ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200/60 dark:border-slate-800 opacity-55'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={node.accepted}
                              onChange={(e) =>
                                setReviewedNodes((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, accepted: e.target.checked } : item
                                  )
                                )
                              }
                              className="mt-0.5 rounded border-slate-300 text-blue-600"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 font-mono text-[11px]">
                                <span className={`font-semibold ${NODE_TYPE_META[node.type].textClass}`}>
                                  {NODE_TYPE_META[node.type].short}
                                </span>
                                <span className="text-slate-400">{node.tempId}</span>
                                {node.filePath && (
                                  <span className="text-teal-700 dark:text-teal-400 truncate">
                                    · {node.filePath}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                                {node.label}
                              </div>
                              <div className="mt-0.5 text-slate-600 dark:text-slate-400 leading-relaxed">
                                {node.summary}
                              </div>
                            </div>
                          </label>

                          {node.accepted && (
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap shrink-0">
                              <input
                                type="checkbox"
                                checked={node.pinned}
                                onChange={(e) =>
                                  setReviewedNodes((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, pinned: e.target.checked } : item
                                    )
                                  )
                                }
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <Pin className="w-3 h-3" />
                              Pin{node.suggestedPinned ? ' (suggested)' : ''}
                            </label>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Proposed Supersedes */}
              {reviewedSupersedes.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-2">
                    Proposed Fact Supersedes ({reviewedSupersedes.filter((s) => s.accepted).length}/{reviewedSupersedes.length} accepted)
                  </h3>
                  <div className="space-y-2">
                    {reviewedSupersedes.map((sup, idx) => (
                      <label
                        key={`${sup.oldNodeId}_${idx}`}
                        className="flex items-start gap-2.5 p-3 rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/30 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={sup.accepted}
                          onChange={(e) =>
                            setReviewedSupersedes((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, accepted: e.target.checked } : item
                              )
                            )
                          }
                          className="mt-0.5 rounded border-amber-400 text-amber-600"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
                            SUPERSEDE <span className="line-through">{sup.oldNodeLabel}</span> ({sup.oldNodeId}) → {sup.replacementRef}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400">
                            Old: {sup.oldNodeSummary}
                          </p>
                          <p className="text-[11px] text-amber-700 dark:text-amber-400">
                            Reason: {sup.reason}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Edit
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCommitDiff}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {submitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckSquare className="w-3.5 h-3.5" />
                    )}
                    Commit Approved Changes
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === 'node' && (
            <form onSubmit={handleNodeSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Node Type
                  </label>
                  <select
                    value={nodeType}
                    onChange={(e) => setNodeType(e.target.value as NodeType)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    {ALL_NODE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {NODE_TYPE_META[t].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Write Scope
                  </label>
                  {allowedScopeOptions ? (
                    <select
                      value={nodeUserId}
                      onChange={(e) => setNodeUserId(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    >
                      {allowedScopeOptions.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={nodeUserId}
                      onChange={(e) => setNodeUserId(e.target.value)}
                      placeholder="org-shared or user@co.dev"
                      className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    File Path
                  </label>
                  <input
                    type="text"
                    value={nodeFilePath}
                    onChange={(e) => setNodeFilePath(e.target.value)}
                    placeholder="src/auth/session.ts"
                    className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={nodeLabel}
                  onChange={(e) => setNodeLabel(e.target.value)}
                  placeholder="e.g. Never mutate ledger rows in-place"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Compact Summary
                </label>
                <textarea
                  rows={2}
                  required
                  value={nodeSummary}
                  onChange={(e) => setNodeSummary(e.target.value)}
                  placeholder="Compact memory returned inside token-budgeted packets."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Details &amp; Constraints
                </label>
                <textarea
                  rows={3}
                  value={nodeDetails}
                  onChange={(e) => setNodeDetails(e.target.value)}
                  placeholder="Exact constraints, rationale, or verification commands."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>

              {nodes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Link to Existing Node (optional)
                    </label>
                    <select
                      value={linkTargetId}
                      onChange={(e) => setLinkTargetId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                    >
                      <option value="">No initial edge</option>
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          [{NODE_TYPE_META[n.type].short}] {n.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Edge Relation
                    </label>
                    <select
                      value={linkRelation}
                      onChange={(e) => setLinkRelation(e.target.value as EdgeRelation)}
                      disabled={!linkTargetId}
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 disabled:opacity-50"
                    >
                      {ALL_RELATIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={nodePinned}
                  onChange={(e) => setNodePinned(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Pin as human-approved architectural invariant (prioritized in context assembly)
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !nodeLabel.trim() || !nodeSummary.trim()}
                  className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {submitting ? 'Adding…' : 'Add Node'}
                </button>
              </div>
            </form>
          )}

          {mode === 'project' && (
            <form onSubmit={handleProjectSubmit} className="space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Create an isolated knowledge graph workspace for another repository or product. Each workspace gets its own MCP project ID.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Project Name
                </label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="e.g. Realtime Search Indexer"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Repository / Workspace Slug
                  </label>
                  <input
                    type="text"
                    value={projRepo}
                    onChange={(e) => setProjRepo(e.target.value)}
                    placeholder="org/realtime-search-indexer"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Domain
                  </label>
                  <select
                    value={projDomain}
                    onChange={(e) => setProjDomain(e.target.value as IndustryDomain)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    {DOMAIN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  placeholder="Core purpose and architecture overview..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || projName.trim().length < 2}
                  className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {submitting ? 'Creating…' : 'Create Workspace'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
