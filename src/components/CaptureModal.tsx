import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { EdgeRelation, GraphNode, IndustryDomain, InteractionKind, NodeType } from '../types';
import { ALL_NODE_TYPES, ALL_RELATIONS, NODE_TYPE_META } from '../lib/graphMeta';

export type ModalMode = 'interaction' | 'node' | 'project' | null;

const DOMAIN_OPTIONS: Array<{ value: IndustryDomain; label: string }> = [
  { value: 'engineering', label: 'Software Engineering' },
  { value: 'healthcare', label: 'Healthcare' },
  { value: 'defense', label: 'Defense & Aerospace' },
  { value: 'education', label: 'Education' },
  { value: 'ecommerce', label: 'E-Commerce' },
  { value: 'sales', label: 'Sales & Revenue' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'support', label: 'Customer Support' },
];

const AGENT_OPTIONS = [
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
  'Terminal CLI',
];

interface CaptureModalProps {
  mode: ModalMode;
  nodes: GraphNode[];
  defaultUserId: string;
  onClose: () => void;
  onSubmitInteraction: (input: {
    agentName: string;
    userId: string;
    sessionId: string;
    kind: InteractionKind;
    commandOrPrompt: string;
    rawOutput: string;
    skipAi: boolean;
  }) => Promise<void>;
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

export const CaptureModal: React.FC<CaptureModalProps> = ({
  mode,
  nodes,
  defaultUserId,
  onClose,
  onSubmitInteraction,
  onSubmitNode,
  onSubmitProject,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialUser = defaultUserId === 'all' ? 'maya@acme.dev' : defaultUserId;

  // Interaction fields
  const [agentName, setAgentName] = useState('Google Antigravity');
  const [userId, setUserId] = useState(initialUser);
  const [sessionId, setSessionId] = useState(() => `sess_${Date.now().toString(36).slice(-5)}`);
  const [kind, setKind] = useState<InteractionKind>('agent_result');
  const [commandOrPrompt, setCommandOrPrompt] = useState('');
  const [rawOutput, setRawOutput] = useState('');
  const [skipAi, setSkipAi] = useState(false);

  // Manual node fields
  const [nodeType, setNodeType] = useState<NodeType>('decision');
  const [nodeUserId, setNodeUserId] = useState(initialUser);
  const [nodeLabel, setNodeLabel] = useState('');
  const [nodeSummary, setNodeSummary] = useState('');
  const [nodeDetails, setNodeDetails] = useState('');
  const [nodeFilePath, setNodeFilePath] = useState('');
  const [nodePinned, setNodePinned] = useState(true);
  const [linkTargetId, setLinkTargetId] = useState('');
  const [linkRelation, setLinkRelation] = useState<EdgeRelation>('REFERENCES');

  // New project fields
  const [projName, setProjName] = useState('');
  const [projRepo, setProjRepo] = useState('');
  const [projDomain, setProjDomain] = useState<IndustryDomain>('engineering');
  const [projDesc, setProjDesc] = useState('');

  useEffect(() => {
    const resolved = defaultUserId === 'all' ? 'maya@acme.dev' : defaultUserId;
    setUserId(resolved);
    setNodeUserId(resolved);
  }, [defaultUserId, mode]);

  if (!mode) return null;

  const fillSampleInteraction = () => {
    setAgentName('Google Antigravity');
    setUserId('maya@acme.dev');
    setKind('agent_result');
    setCommandOrPrompt(
      'Implement partial refund ledger reversals in src/billing/ledger.ts and ensure idempotency locks cover cumulative refund totals.'
    );
    setRawOutput(
      'Added reverseLedgerEntry(originalEventId, refundAmountMinor) in src/billing/ledger.ts. Verified pg_advisory_xact_lock is acquired on originalEventId before checking cumulative refunded amount so concurrent partial refunds cannot over-refund. Confirmed 8/8 tests passing in tests/billing/partialRefund.test.ts.'
    );
  };

  const handleInteractionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandOrPrompt.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitInteraction({
        agentName: agentName.trim() || 'Google Antigravity',
        userId: userId.trim() || 'org-shared',
        sessionId: sessionId.trim() || `sess_${Date.now().toString(36).slice(-5)}`,
        kind,
        commandOrPrompt: commandOrPrompt.trim(),
        rawOutput: rawOutput.trim(),
        skipAi,
      });
      setCommandOrPrompt('');
      setRawOutput('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to index interaction.');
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
        userId: nodeUserId.trim() || 'org-shared',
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {mode === 'interaction'
              ? 'Turn Interaction Into Memory'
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

          {mode === 'interaction' && (
            <form onSubmit={handleInteractionSubmit} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  A single pass creates compact memories tagged with user, agent, and session IDs—and automatically supersedes contradicted old facts.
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
                    User Identity
                  </label>
                  <input
                    type="text"
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder="maya@acme.dev or org-shared"
                    className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Coding Agent
                  </label>
                  <select
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  >
                    {AGENT_OPTIONS.map((a) => (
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
                Archive raw log only (skip single-pass AI entity extraction &amp; superseding)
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
                  {submitting ? 'Compiling Memory…' : 'Compile Into Graph'}
                </button>
              </div>
            </form>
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
                    User Identity
                  </label>
                  <input
                    type="text"
                    value={nodeUserId}
                    onChange={(e) => setNodeUserId(e.target.value)}
                    placeholder="org-shared or user@co.dev"
                    className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                  />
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
                Pin as architectural invariant (prioritized in context assembly)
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
                Create an isolated knowledge graph workspace for another repository or product. Each workspace gets its own MCP endpoint URL.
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
                    Industry Domain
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
