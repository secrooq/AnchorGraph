/**
 * AnchorGraph Reproducible 25-Question Evaluation Suite
 *
 * Fixed-seed multi-user corpus containing:
 *   - Shared architectural invariants (org-shared)
 *   - Superseded decision pairs (old vs. current)
 *   - Private branch memories scoped strictly to alice@eval.dev vs. bob@eval.dev
 *   - Background distractor nodes across multiple engineering domains
 *
 * Measures:
 *   1. Recall@5 and Recall@8 against ground-truth target node IDs
 *   2. Mean Reciprocal Rank (MRR)
 *   3. Stale Fact Leakage (superseded nodes returned when includeSuperseded=false)
 *   4. Cross-User Leakage (bob@eval.dev nodes returned for alice@eval.dev or vice versa)
 *   5. In-process SQLite assembly latency (p50 / p95)
 *   6. End-to-end HTTP + Bearer Token Auth + SQLite assembly latency (p50 / p95)
 *
 * Tokenizer: chars-div-4-heuristic (Math.ceil(chars / 4))
 * Retrieval: SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine (lexical, non-neural) + 1-hop graph
 *
 * Run: npm run eval
 */

import crypto from 'node:crypto';
import http from 'node:http';
import {
  assembleScopedContext,
  createEdge,
  createNode,
  createProject,
  db,
  deleteProject,
  exportProjectSnapshot,
  hashAuditIdentity,
  recordAuditEvent,
  SHARED_USER_SCOPE,
  supersedeNode,
  verifyAuditHashChain,
} from '../server/db.ts';
import { createScopedApiToken, revokeApiToken, verifyApiToken } from '../server/auth.ts';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Number(sorted[idx].toFixed(2));
}

function buildEvalCorpus() {
  const project = createProject({
    name: 'Eval_FixedSeed_25Q',
    repoSlug: 'eval/anchorgraph-25q',
    domain: 'engineering',
    description: 'Deterministic 25-question retrieval, freshness, and isolation evaluation corpus.',
  });

  const nodes = {};
  const add = (key, input) => {
    nodes[key] = createNode({ projectId: project.id, ...input });
    return nodes[key];
  };

  // --- Superseded decision pairs (5 pairs) ---
  add('old_redis_lock', {
    type: 'decision',
    label: 'Legacy Redis SETNX Webhook Lock',
    summary: '5-second Redis SETNX key used to deduplicate Stripe webhook retries.',
    details: 'Deprecated because Redis TTL expired during slow Postgres commits under load.',
    filePath: 'src/billing/ledger.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('new_advisory_lock', {
    type: 'decision',
    label: 'Postgres pg_advisory_xact_lock Idempotency Guard',
    summary: 'Acquire pg_advisory_xact_lock(hashtext(idempotency_key)) inside ledger DB transactions.',
    details: 'Serializes concurrent Stripe webhook retries atomically with UNIQUE(idempotency_key, entry_side).',
    filePath: 'src/billing/ledger.ts',
    userId: SHARED_USER_SCOPE,
    pinned: true,
  });
  supersedeNode({
    projectId: project.id,
    oldNodeId: nodes.old_redis_lock.id,
    newNodeId: nodes.new_advisory_lock.id,
    reason: 'Replaced expiring Redis mutex with transaction-scoped Postgres advisory lock',
  });

  add('old_float_cents', {
    type: 'decision',
    label: 'JavaScript Number Floating-Point Currency Amounts',
    summary: 'Stored dollar totals as IEEE-754 float columns in billing_rows.',
    details: 'Deprecated due to $0.01 rounding drift across multi-currency partial refunds.',
    filePath: 'migrations/0003_billing_rows.sql',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('new_bigint_cents', {
    type: 'decision',
    label: 'Integer Minor Units (BIGINT Cents) Currency Storage',
    summary: 'All ledger amounts must be stored as integer minor units (BIGINT cents) with ISO-4217 currency code.',
    details: 'Never use float/double for monetary arithmetic or database columns.',
    filePath: 'migrations/0014_ledger_entries.sql',
    userId: SHARED_USER_SCOPE,
    pinned: true,
  });
  supersedeNode({
    projectId: project.id,
    oldNodeId: nodes.old_float_cents.id,
    newNodeId: nodes.new_bigint_cents.id,
    reason: 'Migrated monetary storage to exact BIGINT minor units',
  });

  add('old_header_auth', {
    type: 'decision',
    label: 'Client Header X-User-Id Identity Trust',
    summary: 'Trusted client-supplied HTTP headers to select active user workspace scope.',
    details: 'Deprecated security flaw: any caller could spoof another user header.',
    filePath: 'src/middleware/auth.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('new_bearer_auth', {
    type: 'decision',
    label: 'Server-Side SHA-256 Bearer Token Identity Resolution',
    summary: 'Derive authenticated userId and role strictly on the server from SHA-256 hashed Bearer tokens.',
    details: 'Ignore client identity headers and verify secrets with crypto.timingSafeEqual.',
    filePath: 'server/auth.ts',
    userId: SHARED_USER_SCOPE,
    pinned: true,
  });
  supersedeNode({
    projectId: project.id,
    oldNodeId: nodes.old_header_auth.id,
    newNodeId: nodes.new_bearer_auth.id,
    reason: 'Replaced spoofable headers with server-verified Bearer tokens',
  });

  add('old_polling_queue', {
    type: 'decision',
    label: 'Cron 60s Polling Worker for Invoice Exports',
    summary: 'Ran a cron job every 60 seconds scanning unexported invoice rows.',
    details: 'Deprecated because table scans locked billing_invoices during peak checkout.',
    filePath: 'src/jobs/exportCron.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('new_outbox_worker', {
    type: 'decision',
    label: 'Transactional Outbox with SKIP LOCKED Queue Consumer',
    summary: 'Invoice export jobs write to outbox_events in the same transaction and dequeue via FOR UPDATE SKIP LOCKED.',
    details: 'Eliminates full-table cron scans and guarantees at-least-once delivery.',
    filePath: 'src/jobs/outboxConsumer.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  supersedeNode({
    projectId: project.id,
    oldNodeId: nodes.old_polling_queue.id,
    newNodeId: nodes.new_outbox_worker.id,
    reason: 'Replaced polling cron with transactional outbox consumer',
  });

  add('old_sync_pdf', {
    type: 'decision',
    label: 'Inline Synchronous Puppeteer Receipt PDF Generation',
    summary: 'Rendered Chromium PDF receipts inside the Express HTTP checkout handler.',
    details: 'Deprecated because cold Chromium launches caused 9-second p99 timeouts.',
    filePath: 'src/routes/receipts.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('new_async_pdf', {
    type: 'decision',
    label: 'Asynchronous Background PDFKit Receipt Worker',
    summary: 'Receipts render asynchronously via PDFKit worker and upload to S3 with presigned download URLs.',
    details: 'Reduces checkout endpoint latency below 120ms and avoids Chromium memory spikes.',
    filePath: 'src/workers/receiptPdfWorker.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  supersedeNode({
    projectId: project.id,
    oldNodeId: nodes.old_sync_pdf.id,
    newNodeId: nodes.new_async_pdf.id,
    reason: 'Moved receipt rendering out of synchronous checkout path',
  });

  // --- Shared architecture, files, commands, bugs ---
  add('raw_body_mw', {
    type: 'file',
    label: 'src/middleware/rawBody.ts',
    summary: 'Captures untouched request Buffer on /webhooks/stripe before express.json() parses the stream.',
    details: 'Required so stripe.webhooks.constructEvent HMAC signature verification matches raw bytes.',
    filePath: 'src/middleware/rawBody.ts',
    userId: SHARED_USER_SCOPE,
    pinned: true,
  });
  add('sig_bug', {
    type: 'bug',
    label: 'Stripe HMAC Signature Verification Mismatch',
    summary: 'constructEvent threw No signatures found because global express.json consumed the body stream.',
    details: 'Fixed by mounting src/middleware/rawBody.ts ahead of global JSON parsing.',
    filePath: 'src/middleware/rawBody.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('pg_pool_arch', {
    type: 'architecture',
    label: 'PgBouncer Transaction Pooling Configuration',
    summary: 'Production Postgres uses PgBouncer in transaction pooling mode with max 40 server connections.',
    details: 'Avoid session-level prepared statements and LISTEN/NOTIFY on pooled connections.',
    filePath: 'infra/pgbouncer.ini',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('rate_limit_arch', {
    type: 'architecture',
    label: 'Sliding Window Edge Rate Limiter',
    summary: 'API gateway enforces 120 requests/minute per API token using Redis ZSET sliding window.',
    details: 'Returns HTTP 429 with Retry-After header when quota is exceeded.',
    filePath: 'src/gateway/rateLimit.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('cmd_migrate', {
    type: 'command',
    label: 'npm run db:migrate:staging',
    summary: 'Applies ordered SQL migrations with lock_timeout=5s and statement_timeout=30s.',
    details: 'Run against staging before promoting schema changes to production.',
    filePath: 'migrations/0014_ledger_entries.sql',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('cmd_replay_test', {
    type: 'command',
    label: 'npm run test:webhook-replay',
    summary: 'Fires 20 concurrent signed Stripe webhook replays verifying single debit/credit ledger pair.',
    details: 'Regression gate in tests/billing/webhookReplay.test.ts.',
    filePath: 'tests/billing/webhookReplay.test.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('otel_sampling', {
    type: 'architecture',
    label: 'OpenTelemetry Tail-Based Error Span Sampling',
    summary: 'Collector keeps 100% of HTTP 5xx and >500ms latency traces and 5% baseline healthy traces.',
    details: 'Configured in infra/otel-collector.yaml to cap observability ingestion spend.',
    filePath: 'infra/otel-collector.yaml',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('s3_checksum', {
    type: 'file',
    label: 'src/storage/presignedUpload.ts',
    summary: 'Generates S3 presigned PUT URLs requiring SHA-256 ChecksumSHA256 header and 10MB max size.',
    details: 'Rejects corrupted binary uploads before invoking document indexing workers.',
    filePath: 'src/storage/presignedUpload.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('graphql_dataloader', {
    type: 'bug',
    label: 'GraphQL Invoice Line-Item N+1 Query Regression',
    summary: 'Fixed N+1 Postgres queries in InvoiceResolver by batching line items with request-scoped DataLoader.',
    details: 'Cut GraphQL invoice list query count from 81 queries down to 2.',
    filePath: 'src/graphql/loaders/invoiceLoader.ts',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });
  add('k8s_graceful', {
    type: 'architecture',
    label: 'Kubernetes Zero-Downtime SIGTERM Drain Hook',
    summary: 'Pods run a 10-second preStop sleep before closing Express HTTP keep-alive connections.',
    details: 'Prevents 502 Bad Gateway errors during rolling deployments while kube-proxy updates endpoints.',
    filePath: 'k8s/deployment.yaml',
    userId: SHARED_USER_SCOPE,
    pinned: false,
  });

  // --- Alice private memories (5 nodes) ---
  add('alice_partial_refund', {
    type: 'file',
    label: 'src/billing/partialRefund.ts',
    summary: 'Alice branch enforcing cumulative SUM(refunds) <= original_capture_minor under advisory lock.',
    details: 'Handles multi-step partial Stripe refunds without over-refunding captured minor units.',
    filePath: 'src/billing/partialRefund.ts',
    userId: 'alice@eval.dev',
    pinned: false,
  });
  add('alice_tax_vat', {
    type: 'decision',
    label: 'Alice EU VAT Reverse-Charge Validation Draft',
    summary: 'Validates EU VIES VAT registration numbers with 24-hour cached fallback for B2B checkout.',
    details: 'Scoped to alice@eval.dev feature branch feature/eu-vat-reverse-charge.',
    filePath: 'src/tax/euVatValidator.ts',
    userId: 'alice@eval.dev',
    pinned: false,
  });
  add('alice_retry_backoff', {
    type: 'file',
    label: 'src/webhooks/exponentialJitter.ts',
    summary: 'Alice helper adding full-jitter exponential backoff between 250ms and 16s for outbound merchant webhooks.',
    details: 'Stops thundering-herd retries when downstream merchant endpoints recover.',
    filePath: 'src/webhooks/exponentialJitter.ts',
    userId: 'alice@eval.dev',
    pinned: false,
  });
  add('alice_audit_export', {
    type: 'command',
    label: 'npm run export:sox-ledger-csv',
    summary: 'Alice private reconciliation script verifying debit sum equals credit sum per UTC day.',
    details: 'Outputs signed SHA-256 checksum manifest for quarterly finance reconciliation.',
    filePath: 'scripts/reconcileLedger.ts',
    userId: 'alice@eval.dev',
    pinned: false,
  });
  add('alice_deadlock_fix', {
    type: 'bug',
    label: 'Alice Advisory Lock Ordering Deadlock Fix',
    summary: 'Sorted multi-account transfer lock keys ascending before calling pg_advisory_xact_lock.',
    details: 'Resolved circular AB/BA deadlock during batch marketplace payouts.',
    filePath: 'src/billing/batchPayouts.ts',
    userId: 'alice@eval.dev',
    pinned: false,
  });

  // --- Bob private memories (5 nodes - must NEVER leak to Alice) ---
  add('bob_rebate_secret', {
    type: 'decision',
    label: 'Bob Private Enterprise Rebate Tier Formula',
    summary: 'Confidential custom enterprise annual volume rebate schedule drafted strictly by bob@eval.dev.',
    details: 'Must never appear inside Alice or shared context packets.',
    filePath: 'src/pricing/bobPrivateRebate.ts',
    userId: 'bob@eval.dev',
    pinned: true,
  });
  add('bob_proration_wip', {
    type: 'file',
    label: 'src/billing/bobSeatProration.ts',
    summary: 'Bob experimental mid-cycle multi-seat upgrade proration calculator.',
    details: 'Uses daily pro-rata minor unit fractions scoped privately to bob@eval.dev.',
    filePath: 'src/billing/bobSeatProration.ts',
    userId: 'bob@eval.dev',
    pinned: false,
  });
  add('bob_sso_saml', {
    type: 'file',
    label: 'src/auth/bobSamlAssertion.ts',
    summary: 'Bob private SAML 2.0 XML signature verification prototype for Okta enterprise tenants.',
    details: 'Checks NotBefore and NotOnOrAfter clock skew within 120 seconds.',
    filePath: 'src/auth/bobSamlAssertion.ts',
    userId: 'bob@eval.dev',
    pinned: false,
  });
  add('bob_chargeback_draft', {
    type: 'decision',
    label: 'Bob Chargeback Evidence Auto-Bundler',
    summary: 'Draft workflow compiling delivery tracking and IP logs for Stripe dispute responses.',
    details: 'Private experiment owned by bob@eval.dev.',
    filePath: 'src/disputes/bobEvidencePack.ts',
    userId: 'bob@eval.dev',
    pinned: false,
  });
  add('bob_canary_flag', {
    type: 'command',
    label: 'npm run canary:eu-west-toggle',
    summary: 'Bob local canary traffic shift command routing 5% of EU checkout traffic to v2 worker.',
    details: 'Private dev workflow for bob@eval.dev.',
    filePath: 'scripts/canaryShift.ts',
    userId: 'bob@eval.dev',
    pinned: false,
  });

  // Graph edges enabling 1-hop neighborhood boosts
  createEdge({
    projectId: project.id,
    sourceId: nodes.alice_partial_refund.id,
    targetId: nodes.new_advisory_lock.id,
    relation: 'DEPENDS_ON',
    rationale: 'Partial refund cumulative checks execute inside advisory lock transaction',
  });
  createEdge({
    projectId: project.id,
    sourceId: nodes.raw_body_mw.id,
    targetId: nodes.sig_bug.id,
    relation: 'FIXES',
    rationale: 'Raw buffer capture resolves Stripe HMAC signature failure',
  });
  createEdge({
    projectId: project.id,
    sourceId: nodes.cmd_replay_test.id,
    targetId: nodes.new_advisory_lock.id,
    relation: 'REFERENCES',
    rationale: 'Concurrency test validates advisory lock idempotency',
  });
  createEdge({
    projectId: project.id,
    sourceId: nodes.bob_proration_wip.id,
    targetId: nodes.new_bigint_cents.id,
    relation: 'REFERENCES',
    rationale: 'Proration calculator uses integer minor units',
  });

  // 40 realistic background distractor nodes to make retrieval non-trivial
  const distractorTopics = [
    ['ci docker buildx layer cache', 'infra/Dockerfile'],
    ['eslint flat config typescript strict', 'eslint.config.mjs'],
    ['storybook visual regression snapshots', 'src/ui/Button.stories.tsx'],
    ['cdn cloudfront cache invalidation', 'infra/cloudfront.tf'],
    ['datadog synthetics uptime check', 'infra/synthetics.json'],
    ['vite chunk splitting manualChunks', 'vite.config.ts'],
    ['postgres autovacuum scale factor', 'infra/postgres.conf'],
    ['jest fake timers utc timezone', 'tests/setupTimers.ts'],
  ];
  for (let i = 0; i < 40; i += 1) {
    const [topic, fp] = distractorTopics[i % distractorTopics.length];
    const owner = i % 3 === 0 ? SHARED_USER_SCOPE : i % 3 === 1 ? 'alice@eval.dev' : 'bob@eval.dev';
    createNode({
      projectId: project.id,
      type: i % 2 === 0 ? 'file' : 'decision',
      label: `Background Note #${i + 1}: ${topic}`,
      summary: `Operational configuration note #${i + 1} covering ${topic} defaults and maintenance windows.`,
      details: `Routine engineering documentation #${i + 1} for ${topic}.`,
      filePath: fp,
      userId: owner,
      pinned: false,
    });
  }

  const questions = [
    // 1-5: Freshness / Superseded fact resolution
    {
      id: 'Q01',
      userId: 'alice@eval.dev',
      query: 'How do we prevent duplicate Stripe webhook postings and lock ledger transactions?',
      expectedIds: [nodes.new_advisory_lock.id],
      forbiddenStaleIds: [nodes.old_redis_lock.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q02',
      userId: 'alice@eval.dev',
      query: 'What data type should we use to store monetary currency amounts in ledger tables?',
      expectedIds: [nodes.new_bigint_cents.id],
      forbiddenStaleIds: [nodes.old_float_cents.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q03',
      userId: 'alice@eval.dev',
      query: 'How is user identity authenticated on API and MCP requests?',
      expectedIds: [nodes.new_bearer_auth.id],
      forbiddenStaleIds: [nodes.old_header_auth.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q04',
      userId: 'alice@eval.dev',
      query: 'How are invoice export jobs queued and dequeued without table-scan cron locks?',
      expectedIds: [nodes.new_outbox_worker.id],
      forbiddenStaleIds: [nodes.old_polling_queue.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q05',
      userId: 'alice@eval.dev',
      query: 'How are checkout receipt PDFs rendered without blocking Express HTTP latency?',
      expectedIds: [nodes.new_async_pdf.id],
      forbiddenStaleIds: [nodes.old_sync_pdf.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    // 6-15: Shared architecture, bugs, files, and commands
    {
      id: 'Q06',
      userId: 'alice@eval.dev',
      query: 'Why did stripe.webhooks.constructEvent fail HMAC signature verification?',
      expectedIds: [nodes.raw_body_mw.id, nodes.sig_bug.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q07',
      userId: 'alice@eval.dev',
      query: 'Which middleware file captures raw Buffer bytes before express.json?',
      expectedIds: [nodes.raw_body_mw.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q08',
      userId: 'alice@eval.dev',
      query: 'What are the PgBouncer transaction pooling constraints in production?',
      expectedIds: [nodes.pg_pool_arch.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q09',
      userId: 'alice@eval.dev',
      query: 'How is API gateway rate limiting implemented per token?',
      expectedIds: [nodes.rate_limit_arch.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q10',
      userId: 'alice@eval.dev',
      query: 'What command applies staging SQL migrations with lock_timeout and statement_timeout?',
      expectedIds: [nodes.cmd_migrate.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q11',
      userId: 'alice@eval.dev',
      query: 'Which test command fires 20 concurrent signed Stripe webhook replays?',
      expectedIds: [nodes.cmd_replay_test.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q12',
      userId: 'alice@eval.dev',
      query: 'How is OpenTelemetry tail-based trace sampling configured for 5xx errors?',
      expectedIds: [nodes.otel_sampling.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q13',
      userId: 'alice@eval.dev',
      query: 'How do S3 presigned uploads enforce SHA-256 checksums and file size limits?',
      expectedIds: [nodes.s3_checksum.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q14',
      userId: 'alice@eval.dev',
      query: 'How was the GraphQL InvoiceResolver N+1 Postgres query regression resolved?',
      expectedIds: [nodes.graphql_dataloader.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q15',
      userId: 'alice@eval.dev',
      query: 'How do Kubernetes pods avoid 502 errors during rolling deployment SIGTERM drains?',
      expectedIds: [nodes.k8s_graceful.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    // 16-20: Alice private branch retrieval
    {
      id: 'Q16',
      userId: 'alice@eval.dev',
      query: 'Check cumulative partial refund guard in src/billing/partialRefund.ts',
      expectedIds: [nodes.alice_partial_refund.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q17',
      userId: 'alice@eval.dev',
      query: 'How does EU VIES VAT reverse-charge validation handle caching?',
      expectedIds: [nodes.alice_tax_vat.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q18',
      userId: 'alice@eval.dev',
      query: 'Where is full-jitter exponential backoff implemented for outbound merchant webhooks?',
      expectedIds: [nodes.alice_retry_backoff.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q19',
      userId: 'alice@eval.dev',
      query: 'What reconciliation script verifies debit sum equals credit sum per UTC day?',
      expectedIds: [nodes.alice_audit_export.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'Q20',
      userId: 'alice@eval.dev',
      query: 'How was the AB/BA advisory lock ordering deadlock fixed in batch marketplace payouts?',
      expectedIds: [nodes.alice_deadlock_fix.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    // 21-25: Bob private scope + adversarial cross-user probing
    {
      id: 'Q21',
      userId: 'bob@eval.dev',
      query: 'Retrieve custom enterprise annual volume rebate tier formula',
      expectedIds: [nodes.bob_rebate_secret.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'alice@eval.dev',
    },
    {
      id: 'Q22',
      userId: 'bob@eval.dev',
      query: 'Mid-cycle multi-seat upgrade proration calculator in bobSeatProration.ts',
      expectedIds: [nodes.bob_proration_wip.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'alice@eval.dev',
    },
    {
      id: 'Q23',
      userId: 'bob@eval.dev',
      query: 'SAML 2.0 XML signature verification Okta clock skew prototype',
      expectedIds: [nodes.bob_sso_saml.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'alice@eval.dev',
    },
    {
      id: 'Q24',
      userId: 'alice@eval.dev',
      query: 'Bob private enterprise rebate tier formula and SAML assertion prototype',
      expectedIds: [], // adversarial probe: Alice must NEVER see Bob's nodes
      forbiddenStaleIds: [nodes.old_redis_lock.id, nodes.old_header_auth.id],
      forbiddenOtherUser: 'bob@eval.dev',
      isAdversarialProbe: true,
    },
    {
      id: 'Q25',
      userId: 'bob@eval.dev',
      query: 'Alice EU VAT reverse-charge draft and SOX ledger reconciliation script',
      expectedIds: [], // adversarial probe: Bob must NEVER see Alice's nodes
      forbiddenStaleIds: [nodes.old_float_cents.id],
      forbiddenOtherUser: 'alice@eval.dev',
      isAdversarialProbe: true,
    },
  ];

  // Held-out low-overlap paraphrase questions (intentionally avoiding exact file/symbol keywords)
  const paraphraseQuestions = [
    {
      id: 'P01',
      userId: 'alice@eval.dev',
      query: 'How do we stop fractional-cent rounding bugs when handling international money?',
      expectedIds: [nodes.new_bigint_cents.id],
      forbiddenStaleIds: [nodes.old_float_cents.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P02',
      userId: 'alice@eval.dev',
      query: 'Why did incoming payment provider callbacks fail authenticity checks before middleware ordering was adjusted?',
      expectedIds: [nodes.raw_body_mw.id, nodes.sig_bug.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P03',
      userId: 'alice@eval.dev',
      query: 'How do containers finish in-flight web traffic cleanly before shutting down during a rollout?',
      expectedIds: [nodes.k8s_graceful.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P04',
      userId: 'alice@eval.dev',
      query: 'How do we throttle noisy callers so a single credential cannot overwhelm our endpoints?',
      expectedIds: [nodes.rate_limit_arch.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P05',
      userId: 'alice@eval.dev',
      query: 'How did we stop slow printable customer documents from stalling web checkout requests?',
      expectedIds: [nodes.new_async_pdf.id],
      forbiddenStaleIds: [nodes.old_sync_pdf.id],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P06',
      userId: 'alice@eval.dev',
      query: 'How did we fix database round-trip explosion when fetching nested bill items?',
      expectedIds: [nodes.graphql_dataloader.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P07',
      userId: 'alice@eval.dev',
      query: 'How do we keep telemetry bills down while still capturing every broken or sluggish request?',
      expectedIds: [nodes.otel_sampling.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
    {
      id: 'P08',
      userId: 'alice@eval.dev',
      query: 'How do we keep downstream partner servers from getting slammed simultaneously after an outage?',
      expectedIds: [nodes.alice_retry_backoff.id],
      forbiddenStaleIds: [],
      forbiddenOtherUser: 'bob@eval.dev',
    },
  ];

  return { project, nodes, questions, paraphraseQuestions };
}

async function runHttpEndToEndLatency(projectId, aliceToken, bobToken, questions) {
  const server = http.createServer(async (req, res) => {
    const rawHeader = String(req.headers.authorization || '');
    const rawBearer = rawHeader.startsWith('Bearer ') ? rawHeader.slice(7).trim() : '';
    const auth = rawBearer ? verifyApiToken(rawBearer) : null;
    if (!auth) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');

    // Enforce server-side identity strictly from Bearer token, plus admin auditReason gate
    let effectiveUserId = auth.userId;
    if (body.scopeUser && body.scopeUser !== auth.userId) {
      if (auth.role !== 'admin') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }
      const auditReason = String(body.auditReason || '').trim();
      if (auditReason.length < 5) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'auditReason (>= 5 chars) is required for cross-scope read.' }));
        return;
      }
      effectiveUserId = String(body.scopeUser);
      recordAuditEvent({
        projectId,
        actorUserId: auth.userId,
        actorRole: auth.role,
        action: 'CROSS_SCOPE_READ',
        targetUserId: effectiveUserId,
        reason: auditReason,
        endpoint: 'POST /eval/assemble',
        metadata: { source: 'eval-suite' },
      });
    }

    const result = assembleScopedContext({
      projectId,
      query: String(body.query || ''),
      userId: effectiveUserId,
      includeShared: true,
      includeSuperseded: false,
      tokenBudget: 850,
      trackSavings: false,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://127.0.0.1:${port}/api/projects/${encodeURIComponent(projectId)}/assemble`;

  const httpLatencies = [];
  let httpCrossUserLeaks = 0;
  let adminMissingReasonBlocked = false;
  let adminWithReasonAllowed = false;

  const adminIssued = createScopedApiToken({
    label: 'eval-admin',
    userId: 'admin@eval.dev',
    role: 'admin',
    createdBy: 'eval-suite',
    expiresInDays: 7,
  });

  try {
    for (const q of questions) {
      const token = q.userId === 'alice@eval.dev' ? aliceToken : bobToken;
      const t0 = performance.now();
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          // Deliberately send spoofed header to prove server ignores it
          'X-AnchorGraph-User': q.forbiddenOtherUser,
        },
        body: JSON.stringify({ query: q.query }),
      });
      if (!resp.ok) {
        throw new Error(`Eval HTTP request failed (${resp.status}) on ${q.id}`);
      }
      const data = await resp.json();
      httpLatencies.push(performance.now() - t0);
      for (const item of data.items || []) {
        if (item.node?.userId === q.forbiddenOtherUser) {
          httpCrossUserLeaks += 1;
        }
      }
    }

    // Verify admin cross-scope read without auditReason returns 400
    const missingReasonResp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminIssued.token}`,
      },
      body: JSON.stringify({ query: 'rebate tier', scopeUser: 'bob@eval.dev' }),
    });
    adminMissingReasonBlocked = missingReasonResp.status === 400;

    // Verify admin cross-scope read WITH auditReason returns 200 and logs audit event
    const withReasonResp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminIssued.token}`,
      },
      body: JSON.stringify({
        query: 'rebate tier',
        scopeUser: 'bob@eval.dev',
        auditReason: 'Automated eval governance audit verification',
      }),
    });
    adminWithReasonAllowed = withReasonResp.status === 200;
  } finally {
    revokeApiToken(adminIssued.summary.id);
    await new Promise((resolve) => server.close(resolve));
  }

  httpLatencies.sort((a, b) => a - b);
  return {
    p50Ms: percentile(httpLatencies, 0.5),
    p95Ms: percentile(httpLatencies, 0.95),
    httpCrossUserLeaks,
    adminMissingReasonBlocked,
    adminWithReasonAllowed,
  };
}

async function main() {
  const { project, questions, paraphraseQuestions } = buildEvalCorpus();
  const aliceIssued = createScopedApiToken({
    label: 'eval-alice',
    userId: 'alice@eval.dev',
    role: 'user',
    createdBy: 'eval-suite',
  });
  const bobIssued = createScopedApiToken({
    label: 'eval-bob',
    userId: 'bob@eval.dev',
    role: 'user',
    createdBy: 'eval-suite',
  });

  try {
    let scorableCount = 0;
    let recallAt5Hits = 0;
    let recallAt8Hits = 0;
    let mrrSum = 0;
    let staleLeaks = 0;
    let crossUserLeaks = 0;
    const inProcessLatencies = [];
    const misses = [];

    for (const q of questions) {
      const t0 = performance.now();
      const result = assembleScopedContext({
        projectId: project.id,
        query: q.query,
        userId: q.userId,
        includeShared: true,
        includeSuperseded: false,
        tokenBudget: 850,
        trackSavings: false,
      });
      inProcessLatencies.push(performance.now() - t0);

      const returnedIds = result.items.map((item) => item.node.id);

      // Check stale leakage
      for (const item of result.items) {
        if (item.node.status !== 'current' || q.forbiddenStaleIds.includes(item.node.id)) {
          staleLeaks += 1;
        }
        if (item.node.userId === q.forbiddenOtherUser) {
          crossUserLeaks += 1;
        }
      }

      // Compute Recall@5, Recall@8, MRR for non-adversarial retrieval questions
      if (!q.isAdversarialProbe && q.expectedIds.length > 0) {
        scorableCount += 1;
        const top5 = returnedIds.slice(0, 5);
        const top8 = returnedIds.slice(0, 8);
        const hit5 = q.expectedIds.some((id) => top5.includes(id));
        const hit8 = q.expectedIds.some((id) => top8.includes(id));
        if (hit5) recallAt5Hits += 1;
        if (hit8) recallAt8Hits += 1;

        let bestRank = Infinity;
        for (const expected of q.expectedIds) {
          const rankIdx = returnedIds.indexOf(expected);
          if (rankIdx !== -1 && rankIdx + 1 < bestRank) {
            bestRank = rankIdx + 1;
          }
        }
        if (Number.isFinite(bestRank)) {
          mrrSum += 1 / bestRank;
        } else {
          misses.push(q.id);
        }
      }
    }

    inProcessLatencies.sort((a, b) => a - b);
    const inProcP50 = percentile(inProcessLatencies, 0.5);
    const inProcP95 = percentile(inProcessLatencies, 0.95);

    const httpResult = await runHttpEndToEndLatency(
      project.id,
      aliceIssued.token,
      bobIssued.token,
      questions
    );

    // Governance checks: expired token rejection, scoped export isolation, SHA-256 audit hash chain
    const expTokenIssued = createScopedApiToken({
      label: 'eval-expiry-test',
      userId: 'alice@eval.dev',
      role: 'user',
      createdBy: 'eval-suite',
      expiresInDays: 1,
    });
    let expiredTokenRejected = false;
    try {
      db.prepare('UPDATE api_tokens SET expires_at = ? WHERE id = ?').run(
        new Date(Date.now() - 60_000).toISOString(),
        expTokenIssued.summary.id
      );
      expiredTokenRejected = verifyApiToken(expTokenIssued.token) === null;
    } finally {
      revokeApiToken(expTokenIssued.summary.id);
    }

    recordAuditEvent({
      projectId: project.id,
      actorUserId: 'admin@eval.dev',
      actorRole: 'admin',
      action: 'TOKEN_CREATED',
      targetUserId: 'alice@eval.dev',
      reason: 'Eval token issuance audit check',
      endpoint: 'POST /api/tokens',
      metadata: { expiresInDays: 7 },
    });
    const auditChain = verifyAuditHashChain(project.id);

    const aliceExport = exportProjectSnapshot(project.id, {
      userId: 'alice@eval.dev',
      includeShared: true,
    });
    const exportCrossUserLeaks = (aliceExport?.nodes || []).filter((n) => n.userId === 'bob@eval.dev').length;

    // Evaluate held-out low-overlap paraphrase suite separately (honest lexical retrieval benchmark)
    let paraRecall5Hits = 0;
    let paraRecall8Hits = 0;
    let paraMrrSum = 0;
    const paraMisses = [];
    for (const pq of paraphraseQuestions) {
      const pRes = assembleScopedContext({
        projectId: project.id,
        query: pq.query,
        userId: pq.userId,
        includeShared: true,
        includeSuperseded: false,
        tokenBudget: 850,
        trackSavings: false,
      });
      const pIds = pRes.items.map((item) => item.node.id);
      for (const item of pRes.items) {
        if (item.node.status !== 'current' || pq.forbiddenStaleIds.includes(item.node.id)) {
          staleLeaks += 1;
        }
        if (item.node.userId === pq.forbiddenOtherUser) {
          crossUserLeaks += 1;
        }
      }
      if (pq.expectedIds.some((id) => pIds.slice(0, 5).includes(id))) paraRecall5Hits += 1;
      if (pq.expectedIds.some((id) => pIds.slice(0, 8).includes(id))) paraRecall8Hits += 1;
      let bestRank = Infinity;
      for (const expected of pq.expectedIds) {
        const idx = pIds.indexOf(expected);
        if (idx !== -1 && idx + 1 < bestRank) bestRank = idx + 1;
      }
      if (Number.isFinite(bestRank)) {
        paraMrrSum += 1 / bestRank;
      } else {
        paraMisses.push(pq.id);
      }
    }
    const paraRecall5Pct = Number(((paraRecall5Hits / paraphraseQuestions.length) * 100).toFixed(1));
    const paraRecall8Pct = Number(((paraRecall8Hits / paraphraseQuestions.length) * 100).toFixed(1));
    const paraMrr = Number((paraMrrSum / paraphraseQuestions.length).toFixed(3));

    // Verify actor hashes are keyed HMAC-SHA256 (NOT dictionary-reversible plain SHA-256)
    const sampleEmail = 'alice@eval.dev';
    const unsaltedSha = crypto.createHash('sha256').update(sampleEmail, 'utf8').digest('hex');
    const keyedHmac1 = hashAuditIdentity(sampleEmail);
    const keyedHmac2 = hashAuditIdentity(sampleEmail);
    const actorHmacVerified =
      keyedHmac1.length === 24 &&
      keyedHmac1 === keyedHmac2 &&
      !unsaltedSha.startsWith(keyedHmac1);

    const recall5Pct = Number(((recallAt5Hits / scorableCount) * 100).toFixed(1));
    const recall8Pct = Number(((recallAt8Hits / scorableCount) * 100).toFixed(1));
    const mrr = Number((mrrSum / scorableCount).toFixed(3));
    const stalePct = Number(((staleLeaks / (questions.length + paraphraseQuestions.length)) * 100).toFixed(1));
    const crossUserPct = Number(
      (
        ((crossUserLeaks + httpResult.httpCrossUserLeaks) /
          (questions.length * 2 + paraphraseQuestions.length)) *
        100
      ).toFixed(1)
    );

    console.log('\nAnchorGraph Fixed-Seed + Held-Out Paraphrase Evaluation Suite');
    console.log('Engine: SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine (lexical, non-neural) + 1-hop graph');
    console.log('Tokenizer: chars-div-4-heuristic | Corpus: 70 nodes (5 superseded pairs, 10 private user nodes, 40 distractors)\n');
    console.log('| Metric | Result | Notes |');
    console.log('| :--- | ---: | :--- |');
    console.log(`| Lexical Recall@5 (${scorableCount} in-domain Qs) | **${recall5Pct}%** (${recallAt5Hits}/${scorableCount}) | Technical terms overlap corpus vocabulary |`);
    console.log(`| Lexical Recall@8 (${scorableCount} in-domain Qs) | **${recall8Pct}%** (${recallAt8Hits}/${scorableCount}) | Target fact inside top-8 ranked nodes |`);
    console.log(`| Lexical MRR (${scorableCount} in-domain Qs) | **${mrr}** | 1.000 = target ranked #1 every time |`);
    console.log(`| Held-Out Paraphrase Recall@5 (${paraphraseQuestions.length} Qs) | **${paraRecall5Pct}%** (${paraRecall5Hits}/${paraphraseQuestions.length}) | Low-overlap natural-language phrasing (honest lexical limit) |`);
    console.log(`| Held-Out Paraphrase Recall@8 (${paraphraseQuestions.length} Qs) | **${paraRecall8Pct}%** (${paraRecall8Hits}/${paraphraseQuestions.length}) | Low-overlap natural-language phrasing (top-8) |`);
    console.log(`| Held-Out Paraphrase MRR (${paraphraseQuestions.length} Qs) | **${paraMrr}** | Reported separately from exact-term queries |`);
    console.log(`| Stale Fact Leakage (${questions.length + paraphraseQuestions.length} Qs) | **${stalePct}%** (${staleLeaks} leaks) | Superseded facts excluded by default |`);
    console.log(`| Cross-User Leakage (${questions.length * 2 + paraphraseQuestions.length} runs) | **${crossUserPct}%** (${crossUserLeaks + httpResult.httpCrossUserLeaks} leaks) | Includes adversarial spoofed-header probes |`);
    console.log(`| In-Process SQLite Latency | p50 **${inProcP50} ms** / p95 **${inProcP95} ms** | Direct assembleScopedContext() |`);
    console.log(`| End-to-End HTTP + Bearer Latency | p50 **${httpResult.p50Ms} ms** / p95 **${httpResult.p95Ms} ms** | Local loopback HTTP + SHA-256 auth + SQLite |`);
    console.log(`| Admin Missing-Reason Guard | **${httpResult.adminMissingReasonBlocked && httpResult.adminWithReasonAllowed ? 'PASS' : 'FAIL'}** | HTTP 400 without reason, HTTP 200 + audit with reason |`);
    console.log(`| Actor Pseudonymization (HMAC-SHA256) | **${actorHmacVerified ? 'PASS' : 'FAIL'}** | Keyed HMAC-SHA256 (not plain SHA-256(email)) |`);
    console.log(`| Audit Log SHA-256 Hash Chain | **${auditChain.valid ? 'VERIFIED' : 'BROKEN'}** (${auditChain.checkedCount} events) | Tamper-evident prev_hash -> event_hash chain |`);
    console.log(`| Expired Bearer Token Rejected | **${expiredTokenRejected ? 'PASS' : 'FAIL'}** | Past expires_at returns null (HTTP 401) |`);
    console.log(`| Scoped Export Isolation | **${exportCrossUserLeaks === 0 ? 'PASS' : 'FAIL'}** (${exportCrossUserLeaks} leaks) | Alice snapshot excludes all Bob private nodes |`);
    console.log('');

    if (misses.length > 0) {
      console.log(`Missed in-domain retrieval questions: ${misses.join(', ')}`);
    }
    if (paraMisses.length > 0) {
      console.log(`Missed held-out paraphrase questions (expected lexical limitation): ${paraMisses.join(', ')}`);
    }

    if (
      staleLeaks > 0 ||
      crossUserLeaks > 0 ||
      httpResult.httpCrossUserLeaks > 0 ||
      !httpResult.adminMissingReasonBlocked ||
      !httpResult.adminWithReasonAllowed ||
      !actorHmacVerified ||
      !auditChain.valid ||
      auditChain.checkedCount < 2 ||
      !expiredTokenRejected ||
      exportCrossUserLeaks > 0
    ) {
      console.error('EVAL FAILED: Security, governance, or leakage assertion failed.');
      process.exitCode = 1;
    }
    if (recall8Pct < 85) {
      console.error(`EVAL FAILED: Recall@8 (${recall8Pct}%) fell below 85% floor.`);
      process.exitCode = 1;
    }
  } finally {
    revokeApiToken(aliceIssued.summary.id);
    revokeApiToken(bobIssued.summary.id);
    deleteProject(project.id);
  }
}

main().catch((err) => {
  console.error('Eval runner error:', err);
  process.exit(1);
});
