/**
 * AnchorGraph Reproducible Token-Reduction, Isolation & Latency Benchmark
 *
 * Benchmarks AnchorGraph's Hybrid Lexical+Graph Retrieval (SQLite FTS5 BM25 +
 * 128-dim FNV-1a trigram hash cosine [lexical, non-neural] + 1-Hop Graph Traversal)
 * against worst-case naive full-history prompt replay across 25, 100, and 250 memories.
 *
 * Tokenizer: chars-div-4-heuristic (Math.ceil(chars / 4))
 *
 * Run: npm run benchmark
 */

import {
  assembleScopedContext,
  createEdge,
  createNode,
  createProject,
  deleteProject,
  SHARED_USER_SCOPE,
  supersedeNode,
} from '../server/db.ts';

function runScenario(memoryCount) {
  const project = createProject({
    name: `Benchmark_${memoryCount}`,
    repoSlug: `bench/anchorgraph-${memoryCount}`,
    domain: 'engineering',
    description: 'Synthetic reproducible benchmark workspace',
  });

  try {
    const anchorOld = createNode({
      projectId: project.id,
      type: 'decision',
      label: 'Legacy Redis Lock for Webhook Deduplication',
      summary: 'Old 5-second Redis SETNX lock for payment webhook deduplication.',
      details: 'Deprecated because Redis TTL expired during slow database commits.',
      filePath: 'src/billing/ledger.ts',
      userId: SHARED_USER_SCOPE,
      pinned: false,
    });

    const anchorNew = createNode({
      projectId: project.id,
      type: 'decision',
      label: 'Postgres Advisory Lock on Webhook Idempotency Key',
      summary: 'Acquire pg_advisory_xact_lock(hashtext(idempotency_key)) inside ledger transactions.',
      details: 'Guarantees zero duplicate debit/credit rows during concurrent Stripe webhook retries.',
      filePath: 'src/billing/ledger.ts',
      userId: SHARED_USER_SCOPE,
      pinned: true,
    });

    supersedeNode({
      projectId: project.id,
      oldNodeId: anchorOld.id,
      newNodeId: anchorNew.id,
      reason: 'Replaced Redis mutex with transaction-scoped advisory lock',
    });

    const targetPrivate = createNode({
      projectId: project.id,
      type: 'file',
      label: 'src/billing/partialRefund.ts',
      summary: 'Alice private branch implementing cumulative partial refund guards.',
      details: 'Validates SUM(refunds) <= original_capture_minor under pg_advisory_xact_lock.',
      filePath: 'src/billing/partialRefund.ts',
      userId: 'alice@bench.dev',
      pinned: false,
    });

    createEdge({
      projectId: project.id,
      sourceId: targetPrivate.id,
      targetId: anchorNew.id,
      relation: 'DEPENDS_ON',
      rationale: 'Partial refund math reuses advisory lock transaction boundary',
    });

    const otherUserPrivate = createNode({
      projectId: project.id,
      type: 'decision',
      label: 'Bob Secret Enterprise Pricing Formula',
      summary: 'Private draft custom enterprise rebate tiers scoped strictly to bob@bench.dev.',
      details: 'Must never appear inside Alice prompt packets even when querying pricing or billing.',
      filePath: 'src/billing/bobPrivateRebate.ts',
      userId: 'bob@bench.dev',
      pinned: true,
    });

    // Populate realistic multi-user background history up to memoryCount
    const topics = [
      'auth oauth session rotation',
      'kubernetes helm ingress timeout',
      'graphql schema federation cache',
      'postgres vacuum autovacuum tuning',
      'react virtualized table memoization',
      'stripe invoice proration webhook',
      'telemetry otel span sampling',
      's3 presigned upload checksum',
    ];

    const remaining = Math.max(0, memoryCount - 4);
    for (let i = 0; i < remaining; i += 1) {
      const topic = topics[i % topics.length];
      const owner = i % 3 === 0 ? SHARED_USER_SCOPE : i % 3 === 1 ? 'alice@bench.dev' : 'bob@bench.dev';
      createNode({
        projectId: project.id,
        type: i % 2 === 0 ? 'file' : 'decision',
        label: `Subsystem ${i + 1}: ${topic}`,
        summary: `Verified operational constraint #${i + 1} covering ${topic} across microservice worker pool.`,
        details: `Detailed verification record #${i + 1} with rollback steps, retry bounds, and module references for ${topic}.`,
        filePath: `src/modules/mod_${i + 1}.ts`,
        userId: owner,
        pinned: false,
      });
    }

    const queries = [
      'How do we guard concurrent Stripe webhook retries and partial refunds?',
      'Verify advisory lock behavior in src/billing/partialRefund.ts',
      'Check bob secret enterprise pricing rebate formula',
      'Webhook deduplication strategy and ledger locks',
      'Partial refund cumulative check and transaction isolation',
    ];

    const latencies = [];
    let staleLeaks = 0;
    let crossUserLeaks = 0;
    let totalFull = 0;
    let totalAssembled = 0;

    for (const q of queries) {
      const t0 = performance.now();
      const result = assembleScopedContext({
        projectId: project.id,
        query: q,
        userId: 'alice@bench.dev',
        includeShared: true,
        includeSuperseded: false,
        tokenBudget: 800,
        trackSavings: false,
      });
      latencies.push(performance.now() - t0);
      totalFull += result.metrics.fullHistoryTokens;
      totalAssembled += result.metrics.assembledTokens;

      for (const item of result.items) {
        if (item.node.status !== 'current') staleLeaks += 1;
        if (item.node.id === otherUserPrivate.id || item.node.userId === 'bob@bench.dev') {
          crossUserLeaks += 1;
        }
      }
    }

    latencies.sort((a, b) => a - b);
    const medianLatencyMs = Number(latencies[Math.floor(latencies.length / 2)].toFixed(2));
    const avgFull = Math.round(totalFull / queries.length);
    const avgAssembled = Math.round(totalAssembled / queries.length);
    const tokenReductionPct =
      avgFull > 0 ? Number((((avgFull - avgAssembled) / avgFull) * 100).toFixed(1)) : 0;

    return {
      memoryCount,
      fullHistoryTokens: avgFull,
      assembledTokens: avgAssembled,
      tokenReductionPct,
      medianLatencyMs,
      staleLeakagePct: staleLeaks === 0 ? 0 : 100,
      crossUserLeakagePct: crossUserLeaks === 0 ? 0 : 100,
    };
  } finally {
    deleteProject(project.id);
  }
}

const results = [25, 100, 250].map(runScenario);

console.log('\nAnchorGraph Hybrid Retrieval Benchmark (SQLite FTS5 BM25 + 128-dim FNV-1a Trigram Hash Cosine [lexical] + 1-Hop Graph)');
console.log('Tokenizer: chars-div-4-heuristic | Target Budget: 800 tokens | Baseline: worst-case naive full-history replay\n');
console.log('| Stored Memories | Naive Full-History | AnchorGraph Packet | Gross Token Reduction | In-Process Median Latency | Stale Leakage | Cross-User Leakage |');
console.log('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of results) {
  console.log(
    `| ${r.memoryCount} | ${r.fullHistoryTokens.toLocaleString()} tok | ${r.assembledTokens.toLocaleString()} tok | **${r.tokenReductionPct}%** | ${r.medianLatencyMs} ms | ${r.staleLeakagePct}% | ${r.crossUserLeakagePct}% |`
  );
}
console.log('\nNote: Gross reduction excludes optional LLM extraction overhead on write turns. Run `npm run eval` for end-to-end HTTP+Bearer latency and Recall@K/MRR.\n');
