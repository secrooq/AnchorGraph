import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Code2,
  GraduationCap,
  Headphones,
  HeartPulse,
  Loader2,
  Megaphone,
  Shield,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatTimestamp } from '../lib/graphMeta';
import type {
  AuditEvent,
  IndustryDomain,
  IndustryTemplateSummary,
  Project,
  SavingsSummary,
} from '../types';

interface CostOptimizerViewProps {
  project: Project;
  savingsSummary: SavingsSummary;
  auditEvents: AuditEvent[];
  auditChainValid: boolean;
  identities: string[];
  authenticatedUserId: string;
  isAdmin: boolean;
  onLaunchTemplate: (domain: IndustryDomain) => Promise<void>;
  onHardDeleteIdentity: (targetUserId: string, reason: string) => Promise<void>;
  onRetentionPurge: (olderThanDays: number, includeSupersededOnly: boolean, reason: string) => Promise<void>;
  onGoToAssemble: () => void;
  onGoToMcp: () => void;
}

interface ModelPricingTier {
  id: string;
  name: string;
  provider: string;
  inputPerMillionUsd: number;
}

const MODEL_PRICING: ModelPricingTier[] = [
  { id: 'gemini-flash', name: 'Gemini 2.5 Flash', provider: 'Google', inputPerMillionUsd: 0.3 },
  { id: 'gemini-pro', name: 'Gemini 2.5 Pro', provider: 'Google', inputPerMillionUsd: 1.25 },
  { id: 'gpt-4o', name: 'GPT-4o', provider: 'OpenAI', inputPerMillionUsd: 2.5 },
  { id: 'claude-sonnet', name: 'Claude Sonnet', provider: 'Anthropic', inputPerMillionUsd: 3.0 },
  { id: 'frontier-reasoning', name: 'Reasoning / Pro Tier', provider: 'Multi-provider', inputPerMillionUsd: 10.0 },
];

const REQUEST_PRESETS = [
  { label: '10k / mo', value: 10_000 },
  { label: '50k / mo', value: 50_000 },
  { label: '250k / mo', value: 250_000 },
  { label: '1M / mo', value: 1_000_000 },
];

const BUDGET_PRESETS = [400, 600, 800, 1200];

const DOMAIN_ICONS: Record<IndustryDomain, React.ComponentType<{ className?: string }>> = {
  healthcare: HeartPulse,
  defense: Shield,
  education: GraduationCap,
  ecommerce: ShoppingCart,
  sales: Briefcase,
  marketing: Megaphone,
  support: Headphones,
  engineering: Code2,
};

function formatUsd(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs >= 1000) {
    return `${sign}$${abs.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  }
  return `${sign}$${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const CostOptimizerView: React.FC<CostOptimizerViewProps> = ({
  project,
  savingsSummary,
  auditEvents,
  auditChainValid,
  identities,
  authenticatedUserId,
  isAdmin,
  onLaunchTemplate,
  onHardDeleteIdentity,
  onRetentionPurge,
  onGoToAssemble,
  onGoToMcp,
}) => {
  // Projected / Hypothetical calculator inputs (explicitly parameterized)
  const [monthlyRequests, setMonthlyRequests] = useState<number>(50_000);
  const [replayPct, setReplayPct] = useState<number>(35);
  const [avgHistoryTokens, setAvgHistoryTokens] = useState<number>(8_000);
  const [assembledBudget, setAssembledBudget] = useState<number>(800);
  const [monthlyExtractionWrites, setMonthlyExtractionWrites] = useState<number>(5_000);
  const [avgExtractionTokens, setAvgExtractionTokens] = useState<number>(1_400);

  const [templates, setTemplates] = useState<IndustryTemplateSummary[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [launchingDomain, setLaunchingDomain] = useState<IndustryDomain | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Governance: Hard Delete & Retention Purge
  const [eraseUser, setEraseUser] = useState<string>(authenticatedUserId);
  const [eraseReason, setEraseReason] = useState<string>('');
  const [erasing, setErasing] = useState(false);
  const [govMessage, setGovMessage] = useState<string | null>(null);
  const [govError, setGovError] = useState<string | null>(null);

  const [purgeDays, setPurgeDays] = useState<number>(90);
  const [purgeSupersededOnly, setPurgeSupersededOnly] = useState<boolean>(true);
  const [purgeReason, setPurgeReason] = useState<string>('');
  const [purging, setPurging] = useState(false);

  useEffect(() => {
    setEraseUser(authenticatedUserId);
  }, [authenticatedUserId]);

  useEffect(() => {
    let active = true;
    setTemplatesLoading(true);
    api
      .listTemplates()
      .then((res) => {
        if (active) setTemplates(res.templates);
      })
      .finally(() => {
        if (active) setTemplatesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const launchableTemplates = useMemo(
    () => templates.filter((t) => t.availability === 'available'),
    [templates]
  );
  const designOnlyTemplates = useMemo(
    () => templates.filter((t) => t.availability !== 'available'),
    [templates]
  );

  const calculator = useMemo(() => {
    const safeRequests = Math.max(1, monthlyRequests);
    const affectedFraction = Math.min(100, Math.max(1, replayPct)) / 100;
    const impactedRequests = Math.round(safeRequests * affectedFraction);
    const safeHistory = Math.max(200, avgHistoryTokens);
    const effectiveAssembled = Math.min(safeHistory, Math.max(100, assembledBudget));

    const baselineMonthlyTokens = impactedRequests * safeHistory;
    const packetMonthlyTokens = impactedRequests * effectiveAssembled;
    const extractionMonthlyTokens = Math.max(0, monthlyExtractionWrites) * Math.max(0, avgExtractionTokens);
    const totalWithAnchorGraph = packetMonthlyTokens + extractionMonthlyTokens;
    const netSavedMonthlyTokens = baselineMonthlyTokens - totalWithAnchorGraph;
    const netReductionPct =
      baselineMonthlyTokens > 0
        ? Math.round((netSavedMonthlyTokens / baselineMonthlyTokens) * 1000) / 10
        : 0;

    const rows = MODEL_PRICING.map((model) => {
      const baselineCost = (baselineMonthlyTokens / 1_000_000) * model.inputPerMillionUsd;
      const packetCost = (packetMonthlyTokens / 1_000_000) * model.inputPerMillionUsd;
      const extractionCost = (extractionMonthlyTokens / 1_000_000) * 0.3; // assumes Flash-tier extractor ($0.30/1M)
      const totalCost = packetCost + extractionCost;
      const netSavedCost = baselineCost - totalCost;
      return {
        ...model,
        baselineCost,
        totalCost,
        extractionCost,
        netSavedCost,
      };
    });

    return {
      impactedRequests,
      baselineMonthlyTokens,
      packetMonthlyTokens,
      extractionMonthlyTokens,
      netSavedMonthlyTokens,
      netReductionPct,
      rows,
    };
  }, [
    monthlyRequests,
    replayPct,
    avgHistoryTokens,
    assembledBudget,
    monthlyExtractionWrites,
    avgExtractionTokens,
  ]);

  const handleLaunch = async (domain: IndustryDomain) => {
    setLaunchingDomain(domain);
    setLaunchError(null);
    try {
      await onLaunchTemplate(domain);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : 'Failed to launch workspace template.');
    } finally {
      setLaunchingDomain(null);
    }
  };

  const handleEraseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eraseUser.trim()) return;
    setErasing(true);
    setGovError(null);
    setGovMessage(null);
    try {
      await onHardDeleteIdentity(
        eraseUser.trim(),
        eraseReason.trim() || 'GDPR / user-requested identity erasure'
      );
      setGovMessage(`Hard-deleted all memory records for "${eraseUser.trim()}" and logged audit event.`);
      setEraseReason('');
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Hard delete failed.');
    } finally {
      setErasing(false);
    }
  };

  const handlePurgeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurging(true);
    setGovError(null);
    setGovMessage(null);
    try {
      await onRetentionPurge(
        purgeDays,
        purgeSupersededOnly,
        purgeReason.trim() || `Retention purge (> ${purgeDays} days)`
      );
      setGovMessage(`Executed retention purge for records older than ${purgeDays} days.`);
      setPurgeReason('');
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Retention purge failed.');
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Section 1: MEASURED Live SQLite Telemetry */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
                Measured · Live SQLite Telemetry (n = {savingsSummary.totalCalls})
              </div>
              <h2 className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                Net Measured Token Accounting — {project.name}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Tokenizer: <code className="font-mono">{savingsSummary.tokenizer}</code> · Retrieval:{' '}
                <code className="font-mono">{savingsSummary.retrievalMethod}</code>
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToAssemble}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              Run Context Assembly
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Full Workspace Text
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {savingsSummary.currentHistoryTokens.toLocaleString()}{' '}
                <span className="text-xs font-normal text-slate-500">tok</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Total nodes + interactions in DB
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Gross Tokens Avoided
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {savingsSummary.totalTokensSaved.toLocaleString()}{' '}
                <span className="text-xs font-normal text-slate-500">tok</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Across {savingsSummary.totalCalls} logged calls
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Extraction LLM Overhead
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {savingsSummary.totalExtractionTokensSpent > 0
                  ? `-${savingsSummary.totalExtractionTokensSpent.toLocaleString()}`
                  : '0'}{' '}
                <span className="text-xs font-normal">tok</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Tokens spent compiling interactions
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Net Measured Savings
              </div>
              <div
                className={`mt-1 text-xl font-mono font-semibold tabular-nums ${
                  savingsSummary.netTokensSaved >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {savingsSummary.netTokensSaved.toLocaleString()}{' '}
                <span className="text-xs font-normal">tok</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {savingsSummary.totalCalls > 0
                  ? `Gross avg packet reduction: ${savingsSummary.avgReductionPercent}%`
                  : 'Run assemble_context to record first sample'}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: PROJECTED Hypothetical Sensitivity Calculator */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-[11px] font-mono font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
                Projected · Hypothetical Sensitivity Model (Not Measured Billing)
              </div>
              <h2 className="mt-0.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                Net Input-Token Sensitivity Calculator
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed max-w-3xl">
                Real savings depend on what fraction of turns would otherwise replay long history and how much you spend on write-time extraction. Adjust every assumption below; extraction writes are priced at Flash-tier ($0.30/1M input).
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span>Net {calculator.netReductionPct}% vs. baseline</span>
              <span aria-hidden="true"> · </span>
              <span>
                {(calculator.netSavedMonthlyTokens / 1_000_000).toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
                M net tok / mo
              </span>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Total Monthly Agent Turns
              </label>
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 rounded-md">
                {REQUEST_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setMonthlyRequests(preset.value)}
                    className={`flex-1 py-1.5 text-[11px] font-mono tabular-nums rounded transition-colors ${
                      monthlyRequests === preset.value
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="replay-pct"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5"
              >
                % of Turns That Replay Long History ({replayPct}% = {calculator.impactedRequests.toLocaleString()} turns)
              </label>
              <input
                id="replay-pct"
                type="range"
                min={5}
                max={100}
                step={5}
                value={replayPct}
                onChange={(e) => setReplayPct(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                AnchorGraph Packet Budget (tokens)
              </label>
              <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 rounded-md">
                {BUDGET_PRESETS.map((budget) => (
                  <button
                    key={budget}
                    type="button"
                    onClick={() => setAssembledBudget(budget)}
                    className={`flex-1 py-1.5 text-[11px] font-mono tabular-nums rounded transition-colors ${
                      assembledBudget === budget
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-semibold'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {budget}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="avg-history-tokens"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Avg Replayed History / Turn (tokens)
              </label>
              <input
                id="avg-history-tokens"
                type="number"
                min={200}
                max={200000}
                step={500}
                value={avgHistoryTokens}
                onChange={(e) => setAvgHistoryTokens(Number(e.target.value) || 200)}
                className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="extraction-writes"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                LLM Extraction Writes / mo
              </label>
              <input
                id="extraction-writes"
                type="number"
                min={0}
                max={1000000}
                step={500}
                value={monthlyExtractionWrites}
                onChange={(e) => setMonthlyExtractionWrites(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="extraction-tokens"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Avg Extraction Tokens / Write
              </label>
              <input
                id="extraction-tokens"
                type="number"
                min={0}
                max={20000}
                step={100}
                value={avgExtractionTokens}
                onChange={(e) => setAvgExtractionTokens(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4">Model Tier (Input Only)</th>
                  <th className="py-2.5 px-4 text-right">Input $/1M</th>
                  <th className="py-2.5 px-4 text-right">Baseline / mo</th>
                  <th className="py-2.5 px-4 text-right">Packet + Extraction / mo</th>
                  <th className="py-2.5 pl-4 text-right">Projected Net Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {calculator.rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 pr-4">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {row.name}
                      </span>
                      <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {row.provider}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      ${row.inputPerMillionUsd.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {formatUsd(row.baselineCost)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 font-medium">
                      {formatUsd(row.totalCost)}
                    </td>
                    <td
                      className={`py-3 pl-4 text-right font-mono tabular-nums font-semibold ${
                        row.netSavedCost >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatUsd(row.netSavedCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 3: Governance — Audit Trail, GDPR Identity Hard-Delete & Retention Purge */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Versioned Memory Governance: Audit Trail, Hard Delete &amp; Retention
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Memories are versioned with supersede audit trails and support permanent hard-deletion per identity (GDPR right-to-erasure) and age-based retention purges.
            </p>
          </div>

          {govMessage && (
            <div className="p-3 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
              {govMessage}
            </div>
          )}
          {govError && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {govError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Hard Delete Identity (GDPR Erasure) */}
            <form
              onSubmit={handleEraseSubmit}
              className="p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Trash2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                Hard Delete Identity Scope (Permanent Erasure)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Permanently deletes all nodes, FTS5/vector indexes, interactions, MCP logs, and savings records belonging to an identity in this workspace.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {isAdmin ? (
                  <select
                    value={eraseUser}
                    onChange={(e) => setEraseUser(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                  >
                    {Array.from(new Set([authenticatedUserId, ...identities])).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="px-2.5 py-1.5 text-xs font-mono bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-slate-700 dark:text-slate-300 truncate">
                    {authenticatedUserId}
                  </div>
                )}
                <input
                  type="text"
                  value={eraseReason}
                  onChange={(e) => setEraseReason(e.target.value)}
                  placeholder="Erasure ticket / reason"
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={erasing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-50"
              >
                {erasing && <Loader2 className="w-3 h-3 animate-spin" />}
                Hard Delete Identity Data
              </button>
            </form>

            {/* Retention Policy Purge (Admin Only) */}
            <form
              onSubmit={handlePurgeSubmit}
              className="p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Retention Policy Purge {isAdmin ? '' : '(Admin Only)'}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Purge expired memories older than N days from SQLite and search indexes.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={purgeDays}
                  onChange={(e) => setPurgeDays(Number(e.target.value) || 90)}
                  disabled={!isAdmin}
                  className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 disabled:opacity-50"
                />
                <input
                  type="text"
                  value={purgeReason}
                  onChange={(e) => setPurgeReason(e.target.value)}
                  disabled={!isAdmin}
                  placeholder="Retention policy note"
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 disabled:opacity-50"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={purgeSupersededOnly}
                    onChange={(e) => setPurgeSupersededOnly(e.target.checked)}
                    disabled={!isAdmin}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Superseded nodes only
                </label>
                <button
                  type="submit"
                  disabled={!isAdmin || purging}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {purging && <Loader2 className="w-3 h-3 animate-spin" />}
                  Run Purge
                </button>
              </div>
            </form>
          </div>

          {/* Immutable Hash-Chained Audit Events Table */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tamper-Evident Audit Log (HMAC-SHA256 Pseudonymous Identities · No Raw Memory Content)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Actor/target emails use keyed HMAC-SHA256 (per-deployment secret); events are linked by a SHA-256 hash chain.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                <span
                  className={
                    auditChainValid
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-red-600 dark:text-red-400 font-semibold'
                  }
                >
                  {auditChainValid ? 'SHA-256 Chain Verified' : 'Hash Chain Mismatch'}
                </span>
                <span className="text-slate-400">{auditEvents.length} events</span>
              </div>
            </div>
            {auditEvents.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No governance events recorded yet. Issue a scoped token, supersede a fact, or open a cross-scope audit to record the first hash-chained entry.
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-500 dark:text-slate-400">
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Actor HMAC</th>
                      <th className="py-2 px-3">Target HMAC / ID</th>
                      <th className="py-2 px-3">Reason / Metadata</th>
                      <th className="py-2 px-3">Hash Chain</th>
                      <th className="py-2 px-3 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {auditEvents.slice(0, 25).map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 px-3 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {ev.action}
                        </td>
                        <td
                          title={`Keyed HMAC-SHA256 pseudonymous actor hash (${ev.actorHash})`}
                          className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap"
                        >
                          hmac:{ev.actorHash.slice(0, 12)}
                        </td>
                        <td
                          title={
                            ev.targetUserHash
                              ? `Keyed HMAC-SHA256 pseudonymous target hash (${ev.targetUserHash})`
                              : undefined
                          }
                          className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap"
                        >
                          {ev.targetUserHash
                            ? `hmac:${ev.targetUserHash.slice(0, 12)}`
                            : ev.targetNodeId || '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-400 max-w-sm truncate">
                          {ev.reason || ev.newValue || '—'}
                        </td>
                        <td
                          title={`prev=${ev.prevHash} -> hash=${ev.eventHash}`}
                          className="py-2 px-3 font-mono text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
                        >
                          {ev.prevHash.slice(0, 6)}→{ev.eventHash.slice(0, 10)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {formatTimestamp(ev.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Section 4: Optional Sample Workspaces vs. Regulated Design Concepts */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Optional Sample Workspaces
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Optional sample graphs to inspect versioned memory and token-budgeted assembly. Your default workspace always starts empty.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {launchableTemplates.length} launchable samples
            </span>
          </div>

          {launchError && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {launchError}
            </div>
          )}

          {templatesLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-40 rounded-lg bg-slate-200/60 dark:bg-slate-800/50 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {launchableTemplates.map((tpl) => {
                const Icon = DOMAIN_ICONS[tpl.domain] ?? Code2;
                const isLaunching = launchingDomain === tpl.domain;
                return (
                  <article
                    key={tpl.domain}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {tpl.title}
                            </h3>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              {tpl.slug}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={launchingDomain !== null}
                          onClick={() => handleLaunch(tpl.domain)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          {isLaunching && <Loader2 className="w-3 h-3 animate-spin" />}
                          {isLaunching ? 'Creating…' : 'Launch Sample'}
                        </button>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {tpl.tagline}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1 text-[11px]">
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium text-slate-500 dark:text-slate-400 shrink-0">
                          Identity scope
                        </span>
                        <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                          {tpl.isolationExample}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium text-slate-500 dark:text-slate-400 shrink-0">
                          Fact freshness
                        </span>
                        <span className="text-slate-600 dark:text-slate-400 truncate">
                          {tpl.freshnessExample}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Regulated Verticals: Explicitly Design Concepts Only */}
          {designOnlyTemplates.length > 0 && (
            <div className="bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/80 rounded-lg p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Design Concepts Only — Needs Compliance Review (Not Certified for Regulated Production)
              </div>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                Healthcare (HIPAA) and Defense (FedRAMP / IL4–IL6) are intentionally disabled from one-click launch. AnchorGraph currently runs on local SQLite without KMS envelope encryption, signed BAAs, FIPS 140-3 crypto modules, or mandatory access control (MAC) clearance enforcement.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {designOnlyTemplates.map((tpl) => {
                  const Icon = DOMAIN_ICONS[tpl.domain] ?? Shield;
                  return (
                    <div
                      key={tpl.domain}
                      className="p-3.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-amber-200/80 dark:border-amber-900/60 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <Icon className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                          {tpl.title}
                        </span>
                        <span className="text-[10px] font-mono text-amber-700 dark:text-amber-400">
                          Design concept
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {tpl.complianceNote || tpl.tagline}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Section 5: Licensing & Deployment Model */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                Self-Hosted · MIT License (Server, UI &amp; SDKs)
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Permissive Open-Source License (MIT)
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                AnchorGraph server, web UI, and the TypeScript &amp; Python client SDKs under <code className="font-mono">sdks/</code> are licensed under the MIT License (<code className="font-mono">LICENSE</code> and <code className="font-mono">sdks/LICENSE-MIT</code>) for unrestricted self-hosting and commercial embedding.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={onGoToMcp}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Open Scoped Tokens &amp; MCP Configuration
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Roadmap · Commercial Managed Tier
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AnchorGraph Cloud (Planned)
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Planned commercial managed offering for teams needing multi-region Postgres/pgvector storage, OIDC/SAML SSO, KMS encryption, and commercial licensing.
              </p>
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Portable JSON export schema compatible with self-hosted SQLite
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
