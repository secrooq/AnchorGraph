import React, { useEffect, useMemo, useState } from 'react';
import {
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
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  IndustryDomain,
  IndustryTemplateSummary,
  Project,
  SavingsSummary,
} from '../types';

interface CostOptimizerViewProps {
  project: Project;
  savingsSummary: SavingsSummary;
  onLaunchTemplate: (domain: IndustryDomain) => Promise<void>;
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
  if (amount >= 1000) {
    return `$${amount.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  }
  if (amount >= 10) {
    return `$${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `$${amount.toFixed(2)}`;
}

export const CostOptimizerView: React.FC<CostOptimizerViewProps> = ({
  project,
  savingsSummary,
  onLaunchTemplate,
  onGoToAssemble,
  onGoToMcp,
}) => {
  const [monthlyRequests, setMonthlyRequests] = useState<number>(50_000);
  const [avgHistoryTokens, setAvgHistoryTokens] = useState<number>(12_000);
  const [assembledBudget, setAssembledBudget] = useState<number>(800);

  const [templates, setTemplates] = useState<IndustryTemplateSummary[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [launchingDomain, setLaunchingDomain] = useState<IndustryDomain | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setTemplatesLoading(true);
    setTemplatesError(null);
    api
      .listTemplates()
      .then((res) => {
        if (active) setTemplates(res.templates);
      })
      .catch((err) => {
        if (active) {
          setTemplatesError(err instanceof Error ? err.message : 'Unable to load industry templates.');
        }
      })
      .finally(() => {
        if (active) setTemplatesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const calculator = useMemo(() => {
    const safeRequests = Math.max(1, monthlyRequests);
    const safeHistory = Math.max(200, avgHistoryTokens);
    const effectiveAssembled = Math.min(safeHistory, Math.max(100, assembledBudget));

    const fullMonthlyTokens = safeRequests * safeHistory;
    const assembledMonthlyTokens = safeRequests * effectiveAssembled;
    const savedMonthlyTokens = Math.max(0, fullMonthlyTokens - assembledMonthlyTokens);
    const reductionPct =
      fullMonthlyTokens > 0 ? Math.round((savedMonthlyTokens / fullMonthlyTokens) * 1000) / 10 : 0;

    const rows = MODEL_PRICING.map((model) => {
      const fullCost = (fullMonthlyTokens / 1_000_000) * model.inputPerMillionUsd;
      const assembledCost = (assembledMonthlyTokens / 1_000_000) * model.inputPerMillionUsd;
      const savedCost = Math.max(0, fullCost - assembledCost);
      return {
        ...model,
        fullCost,
        assembledCost,
        savedCost,
      };
    });

    return {
      fullMonthlyTokens,
      assembledMonthlyTokens,
      savedMonthlyTokens,
      reductionPct,
      rows,
    };
  }, [monthlyRequests, avgHistoryTokens, assembledBudget]);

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

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Section 1: Real Measured Workspace Savings Ledger */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Measured Token Savings — {project.name}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Recorded directly from every live <code className="font-mono">assemble_context</code> REST and MCP request in this workspace.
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
                Full-History Footprint
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {savingsSummary.currentHistoryTokens.toLocaleString()}{' '}
                <span className="text-xs font-normal text-slate-500">tok</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Replayed per call without graph memory
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Logged Assemblies
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {savingsSummary.totalCalls.toLocaleString()}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                MCP &amp; REST requests metered in SQLite
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Cumulative Tokens Saved
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {savingsSummary.totalTokensSaved.toLocaleString()}{' '}
                <span className="text-xs font-normal">tok</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {savingsSummary.totalAssembledTokens.toLocaleString()} sent vs.{' '}
                {savingsSummary.totalFullTokens.toLocaleString()} full
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Average Reduction
              </div>
              <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                {savingsSummary.totalCalls > 0 ? `${savingsSummary.avgReductionPercent}%` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {savingsSummary.totalCalls > 0
                  ? 'Measured input token compression'
                  : 'Assemble a packet to log first event'}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: AI Model Cost Optimization Calculator */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                AI Model Cost Optimization Model
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Estimate monthly input-token spend when sending full session history versus strict AnchorGraph context packets.
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span>{calculator.reductionPct}% token reduction</span>
              <span aria-hidden="true"> · </span>
              <span>
                {(calculator.savedMonthlyTokens / 1_000_000).toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
                M tokens avoided / mo
              </span>
            </div>
          </div>

          {/* Interactive Controls */}
          <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Monthly Agent Requests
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
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="avg-history-tokens"
                  className="text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Avg Full History / Request (tokens)
                </label>
                {savingsSummary.currentHistoryTokens >= 200 && (
                  <button
                    type="button"
                    onClick={() => setAvgHistoryTokens(savingsSummary.currentHistoryTokens)}
                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Use workspace ({savingsSummary.currentHistoryTokens.toLocaleString()})
                  </button>
                )}
              </div>
              <input
                id="avg-history-tokens"
                type="number"
                min={200}
                max={200000}
                step={500}
                value={avgHistoryTokens}
                onChange={(e) => setAvgHistoryTokens(Number(e.target.value) || 200)}
                className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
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
          </div>

          {/* Model Pricing Comparison Table */}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-4">AI Model Tier</th>
                  <th className="py-2.5 px-4 text-right">Input $/1M</th>
                  <th className="py-2.5 px-4 text-right">Full History / mo</th>
                  <th className="py-2.5 px-4 text-right">AnchorGraph / mo</th>
                  <th className="py-2.5 pl-4 text-right">Monthly Savings</th>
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
                      {formatUsd(row.fullCost)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 font-medium">
                      {formatUsd(row.assembledCost)}
                    </td>
                    <td className="py-3 pl-4 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatUsd(row.savedCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 3: Permanent Memory Across 8 Industries */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Permanent Memory Across Industries
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Launch a pre-seeded knowledge graph with strict identity isolation and fact superseding for any regulated or commercial AI agent vertical.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {templates.length || 8} vertical blueprints
            </span>
          </div>

          {launchError && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {launchError}
            </div>
          )}

          {templatesError && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {templatesError}
            </div>
          )}

          {templatesLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-44 rounded-lg bg-slate-200/60 dark:bg-slate-800/50 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {templates.map((tpl) => {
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
                          {isLaunching ? 'Creating…' : 'Launch Workspace'}
                        </button>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {tpl.tagline}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-[11px]">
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
        </section>

        {/* Section 4: Key Features & Multi-Agent Use Cases */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
          <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Key Features &amp; Production Use Cases
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Model-agnostic permanent memory engineered for coding IDEs, ChatGPT, LangGraph, CrewAI, and enterprise autonomous agents.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
            <div className="space-y-1">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Flat-Budget Token Assembly
              </h3>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Packs only current, high-signal graph nodes within a strict token ceiling instead of re-sending unbounded session histories on every turn.
              </p>
            </div>

            <div className="space-y-1">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Bring Your Own AI Provider
              </h3>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Runs on OpenAI, Gemini, Google Vertex AI, AWS Bedrock, Groq, OpenRouter, DeepSeek, Cloudflare Workers AI, Ollama/vLLM, or zero-key local SQLite mode.
              </p>
            </div>

            <div className="space-y-1">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Strict Identity Isolation &amp; Freshness
              </h3>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Scopes every record by user, patient, account, or tenant ID while automatically superseding contradicted facts with directed <code className="font-mono">SUPERSEDES</code> edges.
              </p>
            </div>

            <div className="space-y-1">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                LangGraph &amp; CrewAI Pipelines
              </h3>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Drop a 2-call memory wrapper (<code className="font-mono">/assemble</code> + <code className="font-mono">/interactions</code>) or native MCP adapter into multi-agent Python graphs to cut token bills by 70–95%.
              </p>
            </div>

            <div className="space-y-1">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Cross-Agent Coding Continuity
              </h3>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Move seamlessly between Antigravity, Hermes, OpenClaw, Claude Code, OpenCode, Cursor, Pi, Muse Code, ChatGPT, and Grok with zero forgotten invariants.
              </p>
            </div>

            <div className="space-y-1">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Regulated Vertical Memory
              </h3>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Ready for Healthcare longitudinal charts, Defense clearance compartments, Education IEP tracking, E-Commerce profiles, Sales deal rooms, Marketing guidelines, and Support SLAs.
              </p>
            </div>
          </div>
        </section>

        {/* Section 5: Deployment — Self-Hosted Open Source vs. Planned Cloud */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                Available Now · AGPL-3.0 Open Source
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Self-Hosted AnchorGraph (GitHub &amp; Docker)
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Run locally or inside your own VPC with Docker Compose, SQLite WAL persistence, and any AI provider key (OpenAI, Gemini, Vertex, Bedrock, Groq, OpenRouter, DeepSeek, Cloudflare, or Ollama). Connects 22+ agents including ChatGPT, LangGraph, CrewAI, Hermes, OpenClaw, Claude Code, OpenCode, Pi, and custom harnesses.
              </p>
            </div>
            <div>
              <button
                type="button"
                onClick={onGoToMcp}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Open Self-Host &amp; MCP Configuration
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Roadmap · Managed Monthly Subscription
              </div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AnchorGraph Cloud (Upcoming)
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Planned hosted tier for teams that want zero-ops permanent memory: managed multi-region graph storage, SSO/SAML identity enforcement, org-wide token savings analytics, and point-in-time graph snapshots.
              </p>
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              100% schema-compatible with self-hosted JSON snapshots
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
