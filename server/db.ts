import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AssembledMemoryItem,
  AuditAction,
  AuditEvent,
  EdgeRelation,
  ExcludedMemoryItem,
  FileSyncStatus,
  GraphEdge,
  GraphNode,
  IndustryDomain,
  InteractionKind,
  InteractionRecord,
  McpAuditLog,
  MemoryStatus,
  NodeType,
  Project,
  SavingsSummary,
} from '../src/types.ts';
import { getIndustryTemplate } from './industryTemplates.ts';

export const TOKENIZER_NAME = 'chars-div-4-heuristic (Math.ceil(chars / 4))';
export const RETRIEVAL_ENGINE_NAME =
  'SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine (lexical, non-neural) + 1-hop graph';

const VALID_NODE_TYPES = new Set<NodeType>([
  'architecture',
  'decision',
  'file',
  'command',
  'bug',
  'agent_run',
]);

const VALID_RELATIONS = new Set<EdgeRelation>([
  'MODIFIES',
  'DECIDES',
  'DEPENDS_ON',
  'FIXES',
  'CAUSES',
  'EXECUTES',
  'SUPERSEDES',
  'REFERENCES',
]);

const VALID_INTERACTION_KINDS = new Set<InteractionKind>([
  'command',
  'agent_result',
  'decision',
  'error',
]);

const VALID_STATUSES = new Set<MemoryStatus>(['current', 'superseded', 'deprecated']);

const VALID_DOMAINS = new Set<IndustryDomain>([
  'engineering',
  'healthcare',
  'defense',
  'education',
  'ecommerce',
  'sales',
  'marketing',
  'support',
]);

export const SHARED_USER_SCOPE = 'org-shared';

export function normalizeNodeType(value: string): NodeType {
  const lowered = (value || '').toLowerCase().trim() as NodeType;
  return VALID_NODE_TYPES.has(lowered) ? lowered : 'architecture';
}

export function normalizeRelation(value: string): EdgeRelation {
  const upper = (value || '').toUpperCase().trim() as EdgeRelation;
  return VALID_RELATIONS.has(upper) ? upper : 'REFERENCES';
}

export function normalizeInteractionKind(value: string): InteractionKind {
  const lowered = (value || '').toLowerCase().trim() as InteractionKind;
  return VALID_INTERACTION_KINDS.has(lowered) ? lowered : 'agent_result';
}

export function normalizeStatus(value: string): MemoryStatus {
  const lowered = (value || '').toLowerCase().trim() as MemoryStatus;
  return VALID_STATUSES.has(lowered) ? lowered : 'current';
}

export function normalizeDomain(value: string): IndustryDomain {
  const lowered = (value || '').toLowerCase().trim() as IndustryDomain;
  return VALID_DOMAINS.has(lowered) ? lowered : 'engineering';
}

export function estimateTokens(text: string): number {
  const clean = (text || '').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
const dbPath = path.resolve(dataDir, 'anchorgraph.db');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    repo_slug TEXT NOT NULL,
    domain TEXT NOT NULL DEFAULT 'engineering',
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    type TEXT NOT NULL,
    label TEXT NOT NULL,
    summary TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    file_path TEXT,
    agent_source TEXT NOT NULL DEFAULT 'user',
    user_id TEXT NOT NULL DEFAULT 'org-shared',
    app_id TEXT NOT NULL DEFAULT 'workspace',
    session_id TEXT NOT NULL DEFAULT 'sess_default',
    status TEXT NOT NULL DEFAULT 'current',
    superseded_by TEXT,
    valid_until TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS edges (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    source_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    relation TEXT NOT NULL,
    rationale TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY (source_id) REFERENCES nodes(id) ON DELETE CASCADE,
    FOREIGN KEY (target_id) REFERENCES nodes(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS interactions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'org-shared',
    app_id TEXT NOT NULL DEFAULT 'workspace',
    session_id TEXT NOT NULL DEFAULT 'sess_default',
    kind TEXT NOT NULL,
    command_or_prompt TEXT NOT NULL,
    raw_output TEXT NOT NULL,
    summary TEXT NOT NULL,
    extracted_node_ids TEXT NOT NULL DEFAULT '[]',
    superseded_node_ids TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS mcp_logs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    method TEXT NOT NULL,
    tool_name TEXT,
    agent_client TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'org-shared',
    session_id TEXT NOT NULL DEFAULT 'sess_default',
    status TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    payload_preview TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS savings_events (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT 'all',
    full_tokens INTEGER NOT NULL,
    assembled_tokens INTEGER NOT NULL,
    tokens_saved INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS admin_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    token_prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_node_id TEXT,
    target_user_id TEXT,
    old_value TEXT NOT NULL DEFAULT '',
    new_value TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_nodes_project ON nodes(project_id);
  CREATE INDEX IF NOT EXISTS idx_edges_project ON edges(project_id);
  CREATE INDEX IF NOT EXISTS idx_interactions_project ON interactions(project_id);
  CREATE INDEX IF NOT EXISTS idx_mcp_logs_project ON mcp_logs(project_id);
  CREATE INDEX IF NOT EXISTS idx_savings_project ON savings_events(project_id);
  CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);
  CREATE INDEX IF NOT EXISTS idx_audit_events_project ON audit_events(project_id, created_at);
`);

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('projects', 'domain', "TEXT NOT NULL DEFAULT 'engineering'");
ensureColumn('nodes', 'user_id', "TEXT NOT NULL DEFAULT 'org-shared'");
ensureColumn('nodes', 'app_id', "TEXT NOT NULL DEFAULT 'workspace'");
ensureColumn('nodes', 'session_id', "TEXT NOT NULL DEFAULT 'sess_default'");
ensureColumn('nodes', 'status', "TEXT NOT NULL DEFAULT 'current'");
ensureColumn('nodes', 'superseded_by', 'TEXT');
ensureColumn('nodes', 'valid_until', 'TEXT');
ensureColumn('nodes', 'file_hash', 'TEXT');
ensureColumn('nodes', 'last_synced_at', 'TEXT');
ensureColumn('nodes', 'file_sync_status', "TEXT NOT NULL DEFAULT 'untracked'");
ensureColumn('interactions', 'user_id', "TEXT NOT NULL DEFAULT 'org-shared'");
ensureColumn('interactions', 'app_id', "TEXT NOT NULL DEFAULT 'workspace'");
ensureColumn('interactions', 'session_id', "TEXT NOT NULL DEFAULT 'sess_default'");
ensureColumn('interactions', 'superseded_node_ids', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('interactions', 'extraction_tokens_used', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('mcp_logs', 'user_id', "TEXT NOT NULL DEFAULT 'org-shared'");
ensureColumn('mcp_logs', 'session_id', "TEXT NOT NULL DEFAULT 'sess_default'");
ensureColumn('api_tokens', 'expires_at', 'TEXT');
ensureColumn('audit_events', 'actor_hash', "TEXT NOT NULL DEFAULT ''");
ensureColumn('audit_events', 'target_user_hash', 'TEXT');
ensureColumn('audit_events', 'prev_hash', "TEXT NOT NULL DEFAULT 'genesis'");
ensureColumn('audit_events', 'event_hash', "TEXT NOT NULL DEFAULT ''");

db.exec(`
  CREATE TABLE IF NOT EXISTS deployment_secrets (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_nodes_user ON nodes(project_id, user_id);
  CREATE INDEX IF NOT EXISTS idx_nodes_status ON nodes(project_id, status);

  CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
    node_id UNINDEXED,
    project_id UNINDEXED,
    label,
    summary,
    details,
    file_path,
    tokenize='porter unicode61'
  );

  CREATE TABLE IF NOT EXISTS node_vectors (
    node_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    vector_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_node_vectors_project ON node_vectors(project_id);
`);

const EMBEDDING_DIMS = 128;

function fnv1aHash(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIMS);
  const clean = (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_./\s-]+/g, ' ')
    .trim();
  if (!clean) return Array.from(vec);

  const words = clean.split(/\s+/).filter((w) => w.length >= 2);
  const addFeature = (feat: string, weight: number) => {
    const h1 = fnv1aHash(feat, 2166136261);
    const h2 = fnv1aHash(feat, 374761393);
    const bucket = h1 % EMBEDDING_DIMS;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[bucket] += sign * weight;
  };

  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    addFeature(`w:${w}`, 2.0);
    if (i + 1 < words.length) {
      addFeature(`b:${w}_${words[i + 1]}`, 1.4);
    }
    if (w.length >= 4) {
      const padded = `^${w.slice(0, 24)}$`;
      for (let j = 0; j <= padded.length - 4; j += 1) {
        addFeature(`c:${padded.slice(j, j + 4)}`, 0.55);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIMS; i += 1) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm === 0) return Array.from(vec);

  const out: number[] = new Array(EMBEDDING_DIMS);
  for (let i = 0; i < EMBEDDING_DIMS; i += 1) {
    out[i] = Math.round((vec[i] / norm) * 10000) / 10000;
  }
  return out;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i += 1) dot += a[i] * b[i];
  return dot;
}

function syncNodeSearchIndexes(node: {
  id: string;
  projectId: string;
  label: string;
  summary: string;
  details: string;
  filePath: string | null;
}): void {
  db.prepare('DELETE FROM nodes_fts WHERE node_id = ?').run(node.id);
  db.prepare(
    `INSERT INTO nodes_fts (node_id, project_id, label, summary, details, file_path)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    node.id,
    node.projectId,
    node.label,
    node.summary,
    node.details,
    node.filePath ?? ''
  );

  const vector = computeLocalEmbedding(
    `${node.label} ${node.label} ${node.filePath ?? ''} ${node.summary} ${node.details}`
  );
  db.prepare(
    `INSERT INTO node_vectors (node_id, project_id, vector_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(node_id) DO UPDATE SET
       project_id = excluded.project_id,
       vector_json = excluded.vector_json,
       updated_at = excluded.updated_at`
  ).run(node.id, node.projectId, JSON.stringify(vector), new Date().toISOString());
}

function removeNodeSearchIndexes(nodeId: string): void {
  db.prepare('DELETE FROM nodes_fts WHERE node_id = ?').run(nodeId);
  db.prepare('DELETE FROM node_vectors WHERE node_id = ?').run(nodeId);
}

function backfillMissingSearchIndexes(): void {
  const missing = db
    .prepare(
      `SELECT n.id, n.project_id, n.label, n.summary, n.details, n.file_path
       FROM nodes n
       LEFT JOIN node_vectors v ON v.node_id = n.id
       WHERE v.node_id IS NULL`
    )
    .all() as Array<{
    id: string;
    project_id: string;
    label: string;
    summary: string;
    details: string;
    file_path: string | null;
  }>;

  if (missing.length === 0) return;
  const tx = db.transaction(() => {
    for (const row of missing) {
      syncNodeSearchIndexes({
        id: row.id,
        projectId: row.project_id,
        label: row.label,
        summary: row.summary,
        details: row.details,
        filePath: row.file_path,
      });
    }
  });
  tx();
}

function buildSafeFtsQuery(rawQuery: string): string | null {
  const terms = Array.from(
    new Set(
      (rawQuery || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 14);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t}"*`).join(' OR ');
}

interface ProjectRow {
  id: string;
  name: string;
  repo_slug: string;
  domain: string;
  description: string;
  created_at: string;
  node_count?: number;
  edge_count?: number;
  interaction_count?: number;
}

interface NodeRow {
  id: string;
  project_id: string;
  type: string;
  label: string;
  summary: string;
  details: string;
  file_path: string | null;
  file_hash?: string | null;
  last_synced_at?: string | null;
  file_sync_status?: string;
  agent_source: string;
  user_id: string;
  app_id: string;
  session_id: string;
  status: string;
  superseded_by: string | null;
  valid_until: string | null;
  pinned: number;
  created_at: string;
  updated_at: string;
}

interface EdgeRow {
  id: string;
  project_id: string;
  source_id: string;
  target_id: string;
  relation: string;
  rationale: string;
  created_at: string;
}

interface InteractionRow {
  id: string;
  project_id: string;
  agent_name: string;
  user_id: string;
  app_id: string;
  session_id: string;
  kind: string;
  command_or_prompt: string;
  raw_output: string;
  summary: string;
  extracted_node_ids: string;
  superseded_node_ids: string;
  extraction_tokens_used?: number;
  created_at: string;
}

interface McpLogRow {
  id: string;
  project_id: string;
  method: string;
  tool_name: string | null;
  agent_client: string;
  user_id: string;
  session_id: string;
  status: string;
  duration_ms: number;
  payload_preview: string;
  created_at: string;
}

interface AuditEventRow {
  id: string;
  project_id: string;
  actor_user_id: string;
  actor_hash?: string;
  action: string;
  target_node_id: string | null;
  target_user_id: string | null;
  target_user_hash?: string | null;
  old_value: string;
  new_value: string;
  reason: string;
  prev_hash?: string;
  event_hash?: string;
  created_at: string;
}

function parseJsonStringArray(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    repoSlug: row.repo_slug,
    domain: normalizeDomain(row.domain),
    description: row.description,
    createdAt: row.created_at,
    nodeCount: row.node_count,
    edgeCount: row.edge_count,
    interactionCount: row.interaction_count,
  };
}

function normalizeFileSyncStatus(val: string | undefined): FileSyncStatus {
  if (val === 'synced' || val === 'stale' || val === 'missing') return val;
  return 'untracked';
}

function mapNode(row: NodeRow): GraphNode {
  return {
    id: row.id,
    projectId: row.project_id,
    type: normalizeNodeType(row.type),
    label: row.label,
    summary: row.summary,
    details: row.details,
    filePath: row.file_path,
    fileHash: row.file_hash ?? null,
    lastSyncedAt: row.last_synced_at ?? null,
    fileSyncStatus: normalizeFileSyncStatus(row.file_sync_status),
    agentSource: row.agent_source,
    userId: row.user_id || SHARED_USER_SCOPE,
    appId: row.app_id || 'workspace',
    sessionId: row.session_id || 'sess_default',
    status: normalizeStatus(row.status),
    supersededBy: row.superseded_by ?? null,
    validUntil: row.valid_until ?? null,
    pinned: Boolean(row.pinned),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEdge(row: EdgeRow): GraphEdge {
  return {
    id: row.id,
    projectId: row.project_id,
    sourceId: row.source_id,
    targetId: row.target_id,
    relation: normalizeRelation(row.relation),
    rationale: row.rationale,
    createdAt: row.created_at,
  };
}

function mapInteraction(row: InteractionRow): InteractionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    agentName: row.agent_name,
    userId: row.user_id || SHARED_USER_SCOPE,
    appId: row.app_id || 'workspace',
    sessionId: row.session_id || 'sess_default',
    kind: normalizeInteractionKind(row.kind),
    commandOrPrompt: row.command_or_prompt,
    rawOutput: row.raw_output,
    summary: row.summary,
    extractedNodeIds: parseJsonStringArray(row.extracted_node_ids),
    supersededNodeIds: parseJsonStringArray(row.superseded_node_ids),
    extractionTokensUsed: Number(row.extraction_tokens_used ?? 0),
    createdAt: row.created_at,
  };
}

let cachedAuditHmacKey: Buffer | null = null;

function getAuditHmacKey(): Buffer {
  const envSecret = (
    process.env.ANCHORGRAPH_AUDIT_HMAC_SECRET ||
    process.env.ANCHORGRAPH_SESSION_SECRET ||
    ''
  ).trim();
  if (envSecret && !/^MY_[A-Z0-9_]+$/.test(envSecret)) {
    return crypto
      .createHash('sha256')
      .update(`anchorgraph:audit-actor-hmac-v1:${envSecret}`, 'utf8')
      .digest();
  }
  if (cachedAuditHmacKey) return cachedAuditHmacKey;

  const existing = db
    .prepare('SELECT value FROM deployment_secrets WHERE key = ?')
    .get('audit_hmac_key') as { value: string } | undefined;
  if (existing?.value) {
    cachedAuditHmacKey = Buffer.from(existing.value, 'hex');
    return cachedAuditHmacKey;
  }

  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(
    `INSERT OR IGNORE INTO deployment_secrets (key, value, created_at)
     VALUES ('audit_hmac_key', ?, ?)`
  ).run(generated, new Date().toISOString());

  const persisted = db
    .prepare('SELECT value FROM deployment_secrets WHERE key = ?')
    .get('audit_hmac_key') as { value: string };
  cachedAuditHmacKey = Buffer.from(persisted.value, 'hex');
  return cachedAuditHmacKey;
}

export function hashAuditIdentity(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return '';
  return crypto
    .createHmac('sha256', getAuditHmacKey())
    .update(`actor:${normalized}`, 'utf8')
    .digest('hex')
    .slice(0, 24);
}

function computeAuditHash(fields: {
  prevHash: string;
  id: string;
  projectId: string;
  actorHash: string;
  action: string;
  targetNodeId: string | null;
  targetUserHash: string | null;
  reason: string;
  createdAt: string;
}): string {
  const payload = [
    fields.prevHash,
    fields.id,
    fields.projectId,
    fields.actorHash,
    fields.action,
    fields.targetNodeId ?? '',
    fields.targetUserHash ?? '',
    fields.reason,
    fields.createdAt,
  ].join('|');
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 24);
}

function mapAuditEvent(row: AuditEventRow): AuditEvent {
  const actorHash = row.actor_hash || hashAuditIdentity(row.actor_user_id);
  const targetUserHash =
    row.target_user_hash ?? (row.target_user_id ? hashAuditIdentity(row.target_user_id) : null);
  return {
    id: row.id,
    projectId: row.project_id,
    actorUserId: row.actor_user_id,
    actorHash,
    action: row.action as AuditAction,
    targetNodeId: row.target_node_id,
    targetUserId: row.target_user_id,
    targetUserHash,
    oldValue: row.old_value,
    newValue: row.new_value,
    reason: row.reason,
    prevHash: row.prev_hash || 'genesis',
    eventHash: row.event_hash || '',
    createdAt: row.created_at,
  };
}

function mapMcpLog(row: McpLogRow): McpAuditLog {
  return {
    id: row.id,
    projectId: row.project_id,
    method: row.method,
    toolName: row.tool_name,
    agentClient: row.agent_client,
    userId: row.user_id || SHARED_USER_SCOPE,
    sessionId: row.session_id || 'sess_default',
    status: row.status === 'error' ? 'error' : 'ok',
    durationMs: row.duration_ms,
    payloadPreview: row.payload_preview,
    createdAt: row.created_at,
  };
}

function upgradeSeededProjectWithIdentitiesAndFreshness(): void {
  const project = db
    .prepare('SELECT id FROM projects WHERE id = ?')
    .get('proj_checkout_ledger') as { id: string } | undefined;
  if (!project) return;

  const hasSuperseded = db
    .prepare('SELECT id FROM nodes WHERE id = ?')
    .get('node_dec_redis_lock_old');
  if (hasSuperseded) return;

  const baseTime = new Date(Date.now() - 1000 * 60 * 60 * 18).getTime();
  const ts = (offsetMin: number) => new Date(baseTime + offsetMin * 60_000).toISOString();

  const tx = db.transaction(() => {
    const userUpdates: Array<[string, string, string, string]> = [
      ['node_arch_ledger', SHARED_USER_SCOPE, 'checkout-ledger', 'sess_arch_01'],
      ['node_arch_webhook', SHARED_USER_SCOPE, 'checkout-ledger', 'sess_arch_01'],
      ['node_dec_advisory_lock', SHARED_USER_SCOPE, 'checkout-ledger', 'sess_maya_02'],
      ['node_dec_minor_units', SHARED_USER_SCOPE, 'checkout-ledger', 'sess_arch_01'],
      ['node_file_ledger', 'maya@acme.dev', 'checkout-ledger', 'sess_maya_02'],
      ['node_file_rawbody', 'devon@acme.dev', 'checkout-ledger', 'sess_devon_01'],
      ['node_file_webhook_route', 'maya@acme.dev', 'checkout-ledger', 'sess_maya_02'],
      ['node_file_migration', 'maya@acme.dev', 'checkout-ledger', 'sess_maya_02'],
      ['node_bug_double_charge', 'maya@acme.dev', 'checkout-ledger', 'sess_maya_02'],
      ['node_bug_sig_mismatch', 'devon@acme.dev', 'checkout-ledger', 'sess_devon_01'],
      ['node_cmd_migrate', 'maya@acme.dev', 'checkout-ledger', 'sess_maya_03'],
      ['node_cmd_test_replay', 'devon@acme.dev', 'checkout-ledger', 'sess_devon_02'],
      ['node_run_claude_tx', 'maya@acme.dev', 'checkout-ledger', 'sess_maya_02'],
      ['node_run_claude_tests', 'devon@acme.dev', 'checkout-ledger', 'sess_devon_02'],
    ];
    const updateNodeIdentity = db.prepare(
      'UPDATE nodes SET user_id = ?, app_id = ?, session_id = ? WHERE id = ?'
    );
    for (const [id, userId, appId, sessionId] of userUpdates) {
      updateNodeIdentity.run(userId, appId, sessionId, id);
    }

    db.prepare(
      `INSERT OR IGNORE INTO nodes
        (id, project_id, type, label, summary, details, file_path, agent_source, user_id, app_id, session_id, status, superseded_by, valid_until, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'node_dec_redis_lock_old',
      'proj_checkout_ledger',
      'decision',
      'Redis SETNX Mutex for Webhook Deduplication (Old)',
      'Previously used a 5-second Redis SETNX key to block duplicate Stripe webhook deliveries.',
      'SUPERSEDED: Redis lock TTL expired during slow Postgres commits under peak load, allowing duplicate ledger writes. Replaced by transaction-scoped pg_advisory_xact_lock.',
      'src/billing/ledger.ts',
      'Cursor',
      SHARED_USER_SCOPE,
      'checkout-ledger',
      'sess_legacy_01',
      'superseded',
      'node_dec_advisory_lock',
      ts(95),
      0,
      ts(10),
      ts(95)
    );

    db.prepare(
      `INSERT OR IGNORE INTO nodes
        (id, project_id, type, label, summary, details, file_path, agent_source, user_id, app_id, session_id, status, superseded_by, valid_until, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'node_file_refund_draft_devon',
      'proj_checkout_ledger',
      'file',
      'src/billing/prorationDraft.ts',
      'Devon private WIP helper for multi-seat mid-cycle invoice proration.',
      'Scoped strictly to devon@acme.dev during feature branch prototyping so Maya or other engineers do not pull experimental proration rules into checkout ledger prompts.',
      'src/billing/prorationDraft.ts',
      'Cline',
      'devon@acme.dev',
      'checkout-ledger',
      'sess_devon_03',
      'current',
      null,
      null,
      0,
      ts(260),
      ts(260)
    );

    db.prepare(
      `INSERT OR IGNORE INTO edges (id, project_id, source_id, target_id, relation, rationale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'edge_supersedes_redis',
      'proj_checkout_ledger',
      'node_dec_advisory_lock',
      'node_dec_redis_lock_old',
      'SUPERSEDES',
      'Replaced Redis TTL mutex with transaction-scoped Postgres advisory lock to prevent expiration races',
      ts(95)
    );
  });

  tx();
}

function seedInitialProjectIfEmpty(): void {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM projects').get() as { count: number };
  if (countRow.count > 0) {
    upgradeSeededProjectWithIdentitiesAndFreshness();
    return;
  }

  // Fresh installs start with a clean, immediately workable empty workspace.
  // Set ANCHORGRAPH_SEED_DEMO=true to populate the optional sample graph.
  if (process.env.ANCHORGRAPH_SEED_DEMO !== 'true') {
    db.prepare(
      'INSERT INTO projects (id, name, repo_slug, domain, description, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      'proj_default',
      'My Workspace',
      'workspace/default',
      'engineering',
      'Clean persistent graph memory workspace ready for your AI agents, MCP clients, and sessions.',
      new Date().toISOString()
    );
    return;
  }

  const projectId = 'proj_checkout_ledger';
  const baseTime = new Date(Date.now() - 1000 * 60 * 60 * 18).getTime();
  const ts = (offsetMin: number) => new Date(baseTime + offsetMin * 60_000).toISOString();

  const insertProject = db.prepare(
    'INSERT INTO projects (id, name, repo_slug, domain, description, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertNode = db.prepare(
    `INSERT INTO nodes
      (id, project_id, type, label, summary, details, file_path, agent_source, user_id, app_id, session_id, status, superseded_by, valid_until, pinned, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertEdge = db.prepare(
    `INSERT INTO edges (id, project_id, source_id, target_id, relation, rationale, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertInteraction = db.prepare(
    `INSERT INTO interactions
      (id, project_id, agent_name, user_id, app_id, session_id, kind, command_or_prompt, raw_output, summary, extracted_node_ids, superseded_node_ids, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMcpLog = db.prepare(
    `INSERT INTO mcp_logs (id, project_id, method, tool_name, agent_client, user_id, session_id, status, duration_ms, payload_preview, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    insertProject.run(
      projectId,
      'Checkout Ledger Migration',
      'acme-pay/checkout-ledger',
      'engineering',
      'Double-entry ledger service migrating from legacy webhook handlers to idempotent Postgres transactions.',
      ts(0)
    );

    const nodes: Array<
      [string, NodeType, string, string, string, string | null, string, string, string, MemoryStatus, string | null, number, number]
    > = [
      [
        'node_arch_ledger',
        'architecture',
        'Double-Entry Ledger Core',
        'Append-only ledger table enforcing balanced debit/credit postings per payment intent.',
        'All monetary mutations must write paired debit and credit rows in integer minor units (cents). Direct balance UPDATE statements are forbidden.',
        null,
        'Claude Code',
        SHARED_USER_SCOPE,
        'sess_arch_01',
        'current',
        null,
        1,
        15,
      ],
      [
        'node_arch_webhook',
        'architecture',
        'Stripe Webhook Ingestion Pipeline',
        'Signature-verified webhook ingress queuing payment_intent.succeeded and charge.refunded events.',
        'Webhook route bypasses express.json() so raw Buffer bytes remain intact for HMAC verification before enqueueing idempotent ledger jobs.',
        null,
        'Claude Code',
        SHARED_USER_SCOPE,
        'sess_arch_01',
        'current',
        null,
        1,
        30,
      ],
      [
        'node_dec_redis_lock_old',
        'decision',
        'Redis SETNX Mutex for Webhook Deduplication (Old)',
        'Previously used a 5-second Redis SETNX key to block duplicate Stripe webhook deliveries.',
        'SUPERSEDED: Redis lock TTL expired during slow Postgres commits under peak load, allowing duplicate ledger writes. Replaced by transaction-scoped pg_advisory_xact_lock.',
        'src/billing/ledger.ts',
        'Cursor',
        SHARED_USER_SCOPE,
        'sess_legacy_01',
        'superseded',
        'node_dec_advisory_lock',
        0,
        10,
      ],
      [
        'node_dec_advisory_lock',
        'decision',
        'Postgres Advisory Lock on Idempotency Key',
        'Use pg_advisory_xact_lock(hashtext(idempotency_key)) inside ledger transactions instead of Redis mutex.',
        'Eliminates cross-store lock expiration races when Stripe retries a webhook while a slow DB commit is still in flight. Keep lock lifetime strictly bound to the DB transaction.',
        null,
        'Claude Code',
        SHARED_USER_SCOPE,
        'sess_maya_02',
        'current',
        null,
        1,
        95,
      ],
      [
        'node_dec_minor_units',
        'decision',
        'Strict BigInt Minor Units Everywhere',
        'Represent currency amounts as integer minor units (cents) across API, DB BIGINT, and ledger math.',
        'Prevents floating-point rounding drift during multi-currency partial refunds. Never convert amounts through JavaScript Number floats before persistence.',
        null,
        'Architect',
        SHARED_USER_SCOPE,
        'sess_arch_01',
        'current',
        null,
        1,
        45,
      ],
      [
        'node_file_ledger',
        'file',
        'src/billing/ledger.ts',
        'Core posting engine executing paired debit/credit inserts with advisory transaction locks.',
        'Exports postLedgerEntry() and reverseLedgerEntry(). Enforces SUM(debit) == SUM(credit) before commit.',
        'src/billing/ledger.ts',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'current',
        null,
        0,
        110,
      ],
      [
        'node_file_rawbody',
        'file',
        'src/middleware/rawBody.ts',
        'Captures unparsed request Buffer on /webhooks/stripe prior to global JSON middleware.',
        'Attaches req.rawBody Buffer exclusively for /webhooks/* routes. Must stay mounted before express.json() in server.ts.',
        'src/middleware/rawBody.ts',
        'Claude Code',
        'devon@acme.dev',
        'sess_devon_01',
        'current',
        null,
        1,
        140,
      ],
      [
        'node_file_webhook_route',
        'file',
        'src/routes/stripeWebhook.ts',
        'Verifies Stripe-Signature header and dispatches payment events into ledger posting.',
        'Maps payment_intent.succeeded and charge.refunded to postLedgerEntry() using event.id as the idempotency key.',
        'src/routes/stripeWebhook.ts',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'current',
        null,
        0,
        155,
      ],
      [
        'node_file_migration',
        'file',
        'migrations/0014_ledger_entries.sql',
        'Creates ledger_entries table with unique constraint on (idempotency_key, entry_side).',
        'Adds BIGINT amount_minor column, CHECK (amount_minor > 0), and partial index on created_at for reconciliation scans.',
        'migrations/0014_ledger_entries.sql',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'current',
        null,
        0,
        125,
      ],
      [
        'node_bug_double_charge',
        'bug',
        'Concurrent Webhook Retry Double-Posting',
        'Simultaneous Stripe webhook retries passed the SELECT exists check before either transaction committed.',
        'Root cause: READ COMMITTED isolation allowed two parallel workers to both observe zero rows for event_id and insert duplicate postings. Resolved via pg_advisory_xact_lock + unique composite index.',
        'src/billing/ledger.ts',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'current',
        null,
        1,
        85,
      ],
      [
        'node_bug_sig_mismatch',
        'bug',
        'HMAC Signature Mismatch Behind JSON Parser',
        'Stripe constructEvent threw signature verification error because express.json() mutated req.body first.',
        'Do NOT move app.use(express.json()) above the webhook router. Preserve src/middleware/rawBody.ts mounting order.',
        'src/middleware/rawBody.ts',
        'Claude Code',
        'devon@acme.dev',
        'sess_devon_01',
        'current',
        null,
        1,
        135,
      ],
      [
        'node_cmd_migrate',
        'command',
        'npm run db:migrate -- --env=staging',
        'Applied migration 0014_ledger_entries.sql cleanly to staging Postgres 16 instance.',
        'Exit code 0. Verified unique index idx_ledger_idempotency_side created in 42ms with zero table locks.',
        null,
        'Terminal CLI',
        'maya@acme.dev',
        'sess_maya_03',
        'current',
        null,
        0,
        165,
      ],
      [
        'node_cmd_test_replay',
        'command',
        'npm run test:billing -- --grep "concurrent webhook replay"',
        'Ran 14 concurrency stress tests firing 20 identical webhook deliveries simultaneously.',
        'All 14 assertions passed; exactly 1 debit/credit pair persisted per event_id with 19 clean idempotent no-ops.',
        null,
        'Terminal CLI',
        'devon@acme.dev',
        'sess_devon_02',
        'current',
        null,
        0,
        240,
      ],
      [
        'node_run_claude_tx',
        'agent_run',
        'Cursor: Serialize Ledger Postings',
        'Refactored postLedgerEntry() to acquire pg_advisory_xact_lock and enforce integer minor units.',
        'Modified src/billing/ledger.ts and migrations/0014_ledger_entries.sql. Verified zero regressions across existing refund handlers.',
        'src/billing/ledger.ts',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'current',
        null,
        0,
        120,
      ],
      [
        'node_run_claude_tests',
        'agent_run',
        'Claude Code: Webhook Replay Concurrency Suite',
        'Authored parallel Promise.all webhook replay test harness and rawBody middleware guard test.',
        'Added tests/billing/webhookReplay.test.ts after querying AnchorGraph for the rawBody mounting invariant and advisory lock decision.',
        'tests/billing/webhookReplay.test.ts',
        'Claude Code',
        'devon@acme.dev',
        'sess_devon_02',
        'current',
        null,
        0,
        225,
      ],
      [
        'node_file_refund_draft_devon',
        'file',
        'src/billing/prorationDraft.ts',
        'Devon private WIP helper for multi-seat mid-cycle invoice proration.',
        'Scoped strictly to devon@acme.dev during feature branch prototyping so Maya or other engineers do not pull experimental proration rules into checkout ledger prompts.',
        'src/billing/prorationDraft.ts',
        'Cline',
        'devon@acme.dev',
        'sess_devon_03',
        'current',
        null,
        0,
        260,
      ],
    ];

    for (const [
      id,
      type,
      label,
      summary,
      details,
      filePath,
      agentSource,
      userId,
      sessionId,
      status,
      supersededBy,
      pinned,
      offset,
    ] of nodes) {
      const time = ts(offset);
      insertNode.run(
        id,
        projectId,
        type,
        label,
        summary,
        details,
        filePath,
        agentSource,
        userId,
        'checkout-ledger',
        sessionId,
        status,
        supersededBy,
        status === 'superseded' ? ts(95) : null,
        pinned,
        time,
        time
      );
    }

    const edges: Array<[string, string, string, EdgeRelation, string, number]> = [
      ['edge_01', 'node_dec_advisory_lock', 'node_arch_ledger', 'DECIDES', 'Establishes transaction-scoped locking strategy for ledger writes', 96],
      ['edge_supersedes_redis', 'node_dec_advisory_lock', 'node_dec_redis_lock_old', 'SUPERSEDES', 'Replaced Redis TTL mutex with transaction-scoped Postgres advisory lock', 95],
      ['edge_02', 'node_dec_minor_units', 'node_arch_ledger', 'DECIDES', 'Mandates integer minor units across all debit/credit rows', 48],
      ['edge_03', 'node_file_ledger', 'node_arch_ledger', 'REFERENCES', 'Implements double-entry posting core', 112],
      ['edge_04', 'node_file_migration', 'node_arch_ledger', 'DEPENDS_ON', 'Defines Postgres schema and unique idempotency constraint', 126],
      ['edge_05', 'node_file_webhook_route', 'node_arch_webhook', 'REFERENCES', 'Primary HTTP handler for incoming Stripe webhooks', 156],
      ['edge_06', 'node_file_webhook_route', 'node_file_ledger', 'DEPENDS_ON', 'Invokes postLedgerEntry on verified payment events', 157],
      ['edge_07', 'node_file_webhook_route', 'node_file_rawbody', 'DEPENDS_ON', 'Requires intact Buffer bytes for Stripe HMAC signature check', 158],
      ['edge_08', 'node_run_claude_tx', 'node_file_ledger', 'MODIFIES', 'Added advisory lock acquisition and balanced-pair check', 121],
      ['edge_09', 'node_run_claude_tx', 'node_file_migration', 'MODIFIES', 'Added unique (idempotency_key, entry_side) index', 122],
      ['edge_10', 'node_run_claude_tx', 'node_bug_double_charge', 'FIXES', 'Eliminated READ COMMITTED race condition on concurrent retries', 123],
      ['edge_11', 'node_dec_advisory_lock', 'node_bug_double_charge', 'FIXES', 'Replaces non-atomic pre-check with transaction-scoped advisory lock', 100],
      ['edge_12', 'node_file_rawbody', 'node_bug_sig_mismatch', 'FIXES', 'Captures raw body buffer before express.json middleware runs', 142],
      ['edge_13', 'node_cmd_migrate', 'node_file_migration', 'EXECUTES', 'Applies 0014_ledger_entries.sql to staging database', 166],
      ['edge_14', 'node_run_claude_tests', 'node_file_webhook_route', 'REFERENCES', 'Validates concurrent webhook replay idempotency end-to-end', 226],
      ['edge_15', 'node_run_claude_tests', 'node_dec_advisory_lock', 'REFERENCES', 'Confirms advisory lock prevents duplicate entries under 20x concurrency', 227],
      ['edge_16', 'node_cmd_test_replay', 'node_run_claude_tests', 'EXECUTES', 'Executes concurrency test suite authored by Claude Code', 241],
      ['edge_17', 'node_cmd_test_replay', 'node_bug_double_charge', 'FIXES', 'Regression gate guaranteeing double-posting bug cannot return', 242],
      ['edge_devon_proration_ref', 'node_file_refund_draft_devon', 'node_dec_minor_units', 'REFERENCES', 'Uses integer minor-unit rounding rules for seat proration calculations', 261],
    ];

    for (const [id, sourceId, targetId, relation, rationale, offset] of edges) {
      insertEdge.run(id, projectId, sourceId, targetId, relation, rationale, ts(offset));
    }

    const interactions: Array<
      [string, string, string, string, InteractionKind, string, string, string, string[], string[], number]
    > = [
      [
        'int_01',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'error',
        'Investigate duplicate ledger rows appearing during Stripe webhook burst retries in staging.',
        'Observed two concurrent POST /webhooks/stripe workers both passing SELECT 1 FROM ledger_entries WHERE idempotency_key = $1 under READ COMMITTED isolation before either committed, inserting duplicate postings.',
        'Diagnosed concurrent webhook double-posting race condition under READ COMMITTED isolation in src/billing/ledger.ts.',
        ['node_bug_double_charge', 'node_file_ledger'],
        [],
        85,
      ],
      [
        'int_02',
        'Claude Code',
        SHARED_USER_SCOPE,
        'sess_maya_02',
        'decision',
        'Replace legacy Redis SETNX lock with Postgres pg_advisory_xact_lock.',
        'Selected pg_advisory_xact_lock(hashtext(idempotency_key)) combined with UNIQUE(idempotency_key, entry_side). Superseded the 5s Redis SETNX mutex because lock TTL drifted during slow DB commits.',
        'Locked architectural decision to replace Redis mutex with Postgres transaction-scoped advisory locks for ledger idempotency.',
        ['node_dec_advisory_lock', 'node_arch_ledger', 'node_bug_double_charge'],
        ['node_dec_redis_lock_old'],
        95,
      ],
      [
        'int_03',
        'Claude Code',
        'maya@acme.dev',
        'sess_maya_02',
        'agent_result',
        'Refactor src/billing/ledger.ts and add migration 0014_ledger_entries.sql with advisory locks and BIGINT cents.',
        'Updated postLedgerEntry() to open BEGIN, call SELECT pg_advisory_xact_lock(hashtext($1)), check existing rows, insert balanced debit/credit BIGINT pairs, and commit. Created migrations/0014_ledger_entries.sql.',
        'Implemented transaction-scoped advisory locking in src/billing/ledger.ts and created migration 0014_ledger_entries.sql.',
        ['node_run_claude_tx', 'node_file_ledger', 'node_file_migration', 'node_dec_minor_units'],
        [],
        120,
      ],
      [
        'int_04',
        'Claude Code',
        'devon@acme.dev',
        'sess_devon_01',
        'error',
        'Fix Stripe webhook signature verification failure on staging after middleware cleanup.',
        'stripe.webhooks.constructEvent failed with "No signatures found matching the expected signature for payload". Global express.json() consumed the stream before /webhooks/stripe. Extracted src/middleware/rawBody.ts mounted before JSON parsing.',
        'Resolved HMAC signature mismatch by isolating raw Buffer capture in src/middleware/rawBody.ts ahead of express.json().',
        ['node_bug_sig_mismatch', 'node_file_rawbody', 'node_file_webhook_route'],
        [],
        140,
      ],
      [
        'int_05',
        'Terminal CLI',
        'maya@acme.dev',
        'sess_maya_03',
        'command',
        'npm run db:migrate -- --env=staging',
        'Running 0014_ledger_entries.sql...\nCREATE TABLE ledger_entries\nCREATE UNIQUE INDEX idx_ledger_idempotency_side\nDone in 42ms.',
        'Executed migration 0014_ledger_entries.sql on staging Postgres with zero lock contention.',
        ['node_cmd_migrate', 'node_file_migration'],
        [],
        165,
      ],
      [
        'int_06',
        'Claude Code',
        'devon@acme.dev',
        'sess_devon_02',
        'agent_result',
        'Onboard onto billing ledger context and write 20x concurrent webhook replay stress tests.',
        'Retrieved AnchorGraph context packet scoped to devon@acme.dev + org-shared invariants. Added tests/billing/webhookReplay.test.ts firing 20 parallel signed payloads per payment_intent. Ran npm run test:billing: 14 passed, 0 failed.',
        'Added parallel webhook replay regression test suite and verified idempotent single-posting under 20x concurrency.',
        ['node_run_claude_tests', 'node_cmd_test_replay', 'node_file_webhook_route'],
        [],
        240,
      ],
    ];

    for (const [id, agentName, userId, sessionId, kind, cmd, raw, summary, nodeIds, supIds, offset] of interactions) {
      insertInteraction.run(
        id,
        projectId,
        agentName,
        userId,
        'checkout-ledger',
        sessionId,
        kind,
        cmd,
        raw,
        summary,
        JSON.stringify(nodeIds),
        JSON.stringify(supIds),
        ts(offset)
      );
    }

    const mcpLogs: Array<[string, string, string | null, string, string, string, string, number, string, number]> = [
      ['mcp_01', 'initialize', null, 'cursor', 'maya@acme.dev', 'sess_maya_02', 'ok', 4, '{"protocolVersion":"2025-03-26","clientInfo":{"name":"cursor"}}', 80],
      ['mcp_02', 'tools/call', 'log_interaction', 'cursor', 'maya@acme.dev', 'sess_maya_02', 'ok', 590, '{"userId":"maya@acme.dev","kind":"agent_result","superseded":1}', 121],
      ['mcp_03', 'tools/call', 'assemble_context', 'claude-code', 'devon@acme.dev', 'sess_devon_02', 'ok', 14, '{"userId":"devon@acme.dev","tokenBudget":900,"query":"webhook signature replay"}', 220],
      ['mcp_04', 'tools/call', 'assemble_context', 'cline', 'devon@acme.dev', 'sess_devon_03', 'ok', 11, '{"userId":"devon@acme.dev","tokenBudget":600,"query":"minor unit proration"}', 255],
    ];

    for (const [id, method, toolName, client, userId, sessionId, status, dur, preview, offset] of mcpLogs) {
      insertMcpLog.run(id, projectId, method, toolName, client, userId, sessionId, status, dur, preview, ts(offset));
    }
  });

  tx();
}

seedInitialProjectIfEmpty();

export function listProjects(): Project[] {
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM nodes n WHERE n.project_id = p.id) AS node_count,
        (SELECT COUNT(*) FROM edges e WHERE e.project_id = p.id) AS edge_count,
        (SELECT COUNT(*) FROM interactions i WHERE i.project_id = p.id) AS interaction_count
       FROM projects p
       ORDER BY p.created_at DESC`
    )
    .all() as ProjectRow[];
  return rows.map(mapProject);
}

export function getProject(projectId: string): Project | null {
  const row = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM nodes n WHERE n.project_id = p.id) AS node_count,
        (SELECT COUNT(*) FROM edges e WHERE e.project_id = p.id) AS edge_count,
        (SELECT COUNT(*) FROM interactions i WHERE i.project_id = p.id) AS interaction_count
       FROM projects p WHERE p.id = ?`
    )
    .get(projectId) as ProjectRow | undefined;
  return row ? mapProject(row) : null;
}

export function getDefaultProject(): Project {
  const projects = listProjects();
  if (projects.length > 0) return projects[0];
  return createProject({
    name: 'Default Workspace',
    repoSlug: 'workspace/default',
    domain: 'engineering',
    description: 'Persistent agent memory graph',
  });
}

export function createProject(input: {
  name: string;
  repoSlug: string;
  domain?: IndustryDomain;
  description: string;
}): Project {
  const id = makeId('proj');
  const now = new Date().toISOString();
  const domain = normalizeDomain(input.domain ?? 'engineering');
  db.prepare(
    'INSERT INTO projects (id, name, repo_slug, domain, description, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, input.name.trim(), input.repoSlug.trim(), domain, input.description.trim(), now);
  return {
    id,
    name: input.name.trim(),
    repoSlug: input.repoSlug.trim(),
    domain,
    description: input.description.trim(),
    createdAt: now,
    nodeCount: 0,
    edgeCount: 0,
    interactionCount: 0,
  };
}

export function createProjectFromTemplate(domainInput: string): Project | null {
  const tpl = getIndustryTemplate(domainInput);
  if (!tpl) return null;
  if (tpl.domain === 'healthcare' || tpl.domain === 'defense') {
    return null;
  }

  const projectId = makeId('proj');
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      'INSERT INTO projects (id, name, repo_slug, domain, description, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(projectId, tpl.workspaceName, tpl.slug, tpl.domain, tpl.description, now);

    const keyToId = new Map<string, string>();
    for (const node of tpl.nodes) {
      keyToId.set(node.key, makeId('node'));
    }

    const insertNode = db.prepare(
      `INSERT INTO nodes
        (id, project_id, type, label, summary, details, file_path, agent_source, user_id, app_id, session_id, status, superseded_by, valid_until, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const node of tpl.nodes) {
      const id = keyToId.get(node.key)!;
      const supersededBy = node.supersededByKey ? (keyToId.get(node.supersededByKey) ?? null) : null;
      insertNode.run(
        id,
        projectId,
        node.type,
        node.label,
        node.summary,
        node.details,
        node.filePath,
        node.agentSource,
        node.userId,
        tpl.slug,
        node.sessionId,
        node.status,
        supersededBy,
        node.status === 'superseded' ? now : null,
        node.pinned ? 1 : 0,
        now,
        now
      );
    }

    const insertEdge = db.prepare(
      `INSERT INTO edges (id, project_id, source_id, target_id, relation, rationale, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const edge of tpl.edges) {
      const sId = keyToId.get(edge.sourceKey);
      const tId = keyToId.get(edge.targetKey);
      if (sId && tId) {
        insertEdge.run(makeId('edge'), projectId, sId, tId, edge.relation, edge.rationale, now);
      }
    }

    const insertInteraction = db.prepare(
      `INSERT INTO interactions
        (id, project_id, agent_name, user_id, app_id, session_id, kind, command_or_prompt, raw_output, summary, extracted_node_ids, superseded_node_ids, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const int of tpl.interactions) {
      const nodeIds = int.nodeKeys.map((k) => keyToId.get(k)).filter((x): x is string => Boolean(x));
      const supIds = (int.supersededKeys ?? [])
        .map((k) => keyToId.get(k))
        .filter((x): x is string => Boolean(x));
      insertInteraction.run(
        makeId('int'),
        projectId,
        int.agentName,
        int.userId,
        tpl.slug,
        int.sessionId,
        int.kind,
        int.commandOrPrompt,
        int.rawOutput,
        int.summary,
        JSON.stringify(nodeIds),
        JSON.stringify(supIds),
        now
      );
    }
  });

  tx();
  backfillMissingSearchIndexes();
  return getProject(projectId);
}

export function deleteProject(projectId: string): boolean {
  db.prepare('DELETE FROM nodes_fts WHERE project_id = ?').run(projectId);
  const result = db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  return result.changes > 0;
}

export function getProjectNodes(projectId: string): GraphNode[] {
  const rows = db
    .prepare(
      `SELECT * FROM nodes
       WHERE project_id = ?
       ORDER BY CASE status WHEN 'current' THEN 0 WHEN 'deprecated' THEN 1 ELSE 2 END, pinned DESC, updated_at DESC`
    )
    .all(projectId) as NodeRow[];
  return rows.map(mapNode);
}

export function getProjectEdges(projectId: string): GraphEdge[] {
  const rows = db
    .prepare('SELECT * FROM edges WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectId) as EdgeRow[];
  return rows.map(mapEdge);
}

export function getProjectInteractions(projectId: string, limit = 100): InteractionRecord[] {
  const rows = db
    .prepare('SELECT * FROM interactions WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(projectId, limit) as InteractionRow[];
  return rows.map(mapInteraction);
}

export function getProjectMcpLogs(projectId: string, limit = 60): McpAuditLog[] {
  const rows = db
    .prepare('SELECT * FROM mcp_logs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(projectId, limit) as McpLogRow[];
  return rows.map(mapMcpLog);
}

export function getProjectIdentities(projectId: string): {
  users: string[];
  agents: string[];
  sessions: string[];
} {
  const nodeUsers = db
    .prepare('SELECT DISTINCT user_id FROM nodes WHERE project_id = ?')
    .all(projectId) as Array<{ user_id: string }>;
  const intUsers = db
    .prepare('SELECT DISTINCT user_id FROM interactions WHERE project_id = ?')
    .all(projectId) as Array<{ user_id: string }>;
  const agents = db
    .prepare('SELECT DISTINCT agent_source FROM nodes WHERE project_id = ?')
    .all(projectId) as Array<{ agent_source: string }>;
  const sessions = db
    .prepare('SELECT DISTINCT session_id FROM nodes WHERE project_id = ?')
    .all(projectId) as Array<{ session_id: string }>;

  const userSet = new Set<string>([SHARED_USER_SCOPE]);
  for (const r of [...nodeUsers, ...intUsers]) {
    if (r.user_id) userSet.add(r.user_id);
  }
  const agentSet = new Set<string>();
  for (const r of agents) if (r.agent_source) agentSet.add(r.agent_source);
  const sessionSet = new Set<string>();
  for (const r of sessions) if (r.session_id) sessionSet.add(r.session_id);

  return {
    users: Array.from(userSet).sort((a, b) =>
      a === SHARED_USER_SCOPE ? -1 : b === SHARED_USER_SCOPE ? 1 : a.localeCompare(b)
    ),
    agents: Array.from(agentSet).sort(),
    sessions: Array.from(sessionSet).sort(),
  };
}

export function getProjectFullHistoryTokens(projectId: string): number {
  const nodes = getProjectNodes(projectId);
  const interactions = getProjectInteractions(projectId, 150);
  return (
    nodes.reduce(
      (sum, n) => sum + estimateTokens(`${n.label} ${n.summary} ${n.details} ${n.filePath ?? ''}`),
      0
    ) +
    interactions.reduce(
      (sum, i) => sum + estimateTokens(`${i.commandOrPrompt} ${i.rawOutput} ${i.summary}`),
      0
    )
  );
}

export function recordSavingsEvent(input: {
  projectId: string;
  userId: string;
  fullTokens: number;
  assembledTokens: number;
  tokensSaved: number;
}): void {
  db.prepare(
    `INSERT INTO savings_events (id, project_id, user_id, full_tokens, assembled_tokens, tokens_saved, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    makeId('sav'),
    input.projectId,
    input.userId.slice(0, 80),
    Math.max(0, Math.round(input.fullTokens)),
    Math.max(0, Math.round(input.assembledTokens)),
    Math.max(0, Math.round(input.tokensSaved)),
    new Date().toISOString()
  );
}

export function getProjectSavingsSummary(projectId: string): SavingsSummary {
  const agg = db
    .prepare(
      `SELECT COUNT(*) AS calls,
              COALESCE(SUM(full_tokens), 0) AS full_sum,
              COALESCE(SUM(assembled_tokens), 0) AS assembled_sum,
              COALESCE(SUM(tokens_saved), 0) AS saved_sum
       FROM savings_events
       WHERE project_id = ?`
    )
    .get(projectId) as {
    calls: number;
    full_sum: number;
    assembled_sum: number;
    saved_sum: number;
  };

  const extAgg = db
    .prepare(
      `SELECT COALESCE(SUM(extraction_tokens_used), 0) AS ext_sum
       FROM interactions
       WHERE project_id = ?`
    )
    .get(projectId) as { ext_sum: number };

  const avgReductionPercent =
    agg.full_sum > 0 ? Math.min(99, Math.round((agg.saved_sum / agg.full_sum) * 100)) : 0;

  return {
    totalCalls: agg.calls,
    totalFullTokens: agg.full_sum,
    totalAssembledTokens: agg.assembled_sum,
    totalTokensSaved: agg.saved_sum,
    totalExtractionTokensSpent: extAgg.ext_sum,
    netTokensSaved: agg.saved_sum - extAgg.ext_sum,
    avgReductionPercent,
    currentHistoryTokens: getProjectFullHistoryTokens(projectId),
    tokenizer: TOKENIZER_NAME,
    retrievalMethod: RETRIEVAL_ENGINE_NAME,
  };
}

export function recordAuditEvent(input: {
  projectId: string;
  actorUserId: string;
  action: AuditAction;
  targetNodeId?: string | null;
  targetUserId?: string | null;
  oldValue?: string;
  newValue?: string;
  reason?: string;
}): AuditEvent {
  const id = makeId('aud');
  const now = new Date().toISOString();
  const cleanActor = input.actorUserId.slice(0, 80);
  const actorHash = hashAuditIdentity(cleanActor);
  const cleanTargetUser = input.targetUserId ? input.targetUserId.slice(0, 80) : null;
  const targetUserHash = cleanTargetUser ? hashAuditIdentity(cleanTargetUser) : null;
  const cleanReason = (input.reason ?? '').slice(0, 400);

  const prevRow = db
    .prepare(
      'SELECT event_hash FROM audit_events WHERE project_id = ? ORDER BY rowid DESC LIMIT 1'
    )
    .get(input.projectId) as { event_hash?: string } | undefined;
  const prevHash = prevRow?.event_hash && prevRow.event_hash.length > 0 ? prevRow.event_hash : 'genesis';

  const eventHash = computeAuditHash({
    prevHash,
    id,
    projectId: input.projectId,
    actorHash,
    action: input.action,
    targetNodeId: input.targetNodeId ?? null,
    targetUserHash,
    reason: cleanReason,
    createdAt: now,
  });

  db.prepare(
    `INSERT INTO audit_events
      (id, project_id, actor_user_id, actor_hash, action, target_node_id, target_user_id, target_user_hash, old_value, new_value, reason, prev_hash, event_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    cleanActor,
    actorHash,
    input.action,
    input.targetNodeId ?? null,
    cleanTargetUser,
    targetUserHash,
    (input.oldValue ?? '').slice(0, 500),
    (input.newValue ?? '').slice(0, 500),
    cleanReason,
    prevHash,
    eventHash,
    now
  );
  const row = db.prepare('SELECT * FROM audit_events WHERE id = ?').get(id) as AuditEventRow;
  return mapAuditEvent(row);
}

export function getProjectAuditEvents(projectId: string, limit = 100): AuditEvent[] {
  const rows = db
    .prepare('SELECT * FROM audit_events WHERE project_id = ? ORDER BY rowid DESC LIMIT ?')
    .all(projectId, limit) as AuditEventRow[];
  return rows.map(mapAuditEvent);
}

export function verifyAuditHashChain(projectId: string): {
  valid: boolean;
  checkedCount: number;
  brokenAtEventId?: string;
} {
  const rows = db
    .prepare('SELECT * FROM audit_events WHERE project_id = ? ORDER BY rowid ASC')
    .all(projectId) as AuditEventRow[];

  let expectedPrev = 'genesis';
  for (const row of rows) {
    const actorHash = row.actor_hash || hashAuditIdentity(row.actor_user_id);
    const targetUserHash =
      row.target_user_hash ?? (row.target_user_id ? hashAuditIdentity(row.target_user_id) : null);
    const storedPrev = row.prev_hash || 'genesis';
    if (storedPrev !== expectedPrev) {
      return { valid: false, checkedCount: rows.length, brokenAtEventId: row.id };
    }
    const expectedHash = computeAuditHash({
      prevHash: storedPrev,
      id: row.id,
      projectId: row.project_id,
      actorHash,
      action: row.action,
      targetNodeId: row.target_node_id,
      targetUserHash,
      reason: row.reason,
      createdAt: row.created_at,
    });
    if (row.event_hash !== expectedHash) {
      return { valid: false, checkedCount: rows.length, brokenAtEventId: row.id };
    }
    expectedPrev = row.event_hash;
  }
  return { valid: true, checkedCount: rows.length };
}

function computeWorkspaceFileHash(filePath: string | null): {
  fileHash: string | null;
  fileSyncStatus: FileSyncStatus;
  lastSyncedAt: string | null;
} {
  if (!filePath || !filePath.trim()) {
    return { fileHash: null, fileSyncStatus: 'untracked', lastSyncedAt: null };
  }
  const baseDir = path.resolve(process.cwd());
  const cleaned = filePath.trim().replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, cleaned);
  // Strict path confinement check to prevent directory traversal
  if (!resolved.startsWith(baseDir + path.sep)) {
    return { fileHash: null, fileSyncStatus: 'untracked', lastSyncedAt: null };
  }
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
      return { fileHash: null, fileSyncStatus: 'untracked', lastSyncedAt: null };
    }
    const content = fs.readFileSync(resolved);
    const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
    return {
      fileHash: hash,
      fileSyncStatus: 'synced',
      lastSyncedAt: new Date().toISOString(),
    };
  } catch {
    return { fileHash: null, fileSyncStatus: 'untracked', lastSyncedAt: null };
  }
}

export function checkFileNodeSync(projectId: string, nodeId: string): GraphNode | null {
  const existing = db
    .prepare('SELECT * FROM nodes WHERE id = ? AND project_id = ?')
    .get(nodeId, projectId) as NodeRow | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  if (!existing.file_path) {
    db.prepare('UPDATE nodes SET file_sync_status = ?, last_synced_at = ? WHERE id = ?').run(
      'untracked',
      now,
      nodeId
    );
    return mapNode(db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId) as NodeRow);
  }

  const probe = computeWorkspaceFileHash(existing.file_path);
  let nextStatus: FileSyncStatus = 'untracked';
  let nextHash = existing.file_hash ?? null;

  if (probe.fileHash) {
    if (!existing.file_hash) {
      nextHash = probe.fileHash;
      nextStatus = 'synced';
    } else if (existing.file_hash === probe.fileHash) {
      nextStatus = 'synced';
    } else {
      nextStatus = 'stale';
    }
  } else {
    nextStatus = existing.file_hash ? 'missing' : 'untracked';
  }

  db.prepare(
    'UPDATE nodes SET file_hash = ?, file_sync_status = ?, last_synced_at = ?, updated_at = ? WHERE id = ?'
  ).run(nextHash, nextStatus, now, now, nodeId);

  return mapNode(db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId) as NodeRow);
}

export function hardDeleteIdentityData(params: {
  projectId: string;
  targetUserId: string;
  actorUserId: string;
  reason: string;
}): { deletedNodes: number; deletedInteractions: number; revokedTokens: number } {
  const cleanTarget = params.targetUserId.trim();
  let deletedNodes = 0;
  let deletedInteractions = 0;
  let revokedTokens = 0;

  const tx = db.transaction(() => {
    const nodeIds = (
      db
        .prepare('SELECT id FROM nodes WHERE project_id = ? AND user_id = ?')
        .all(params.projectId, cleanTarget) as Array<{ id: string }>
    ).map((r) => r.id);

    for (const id of nodeIds) {
      removeNodeSearchIndexes(id);
    }

    deletedNodes = db
      .prepare('DELETE FROM nodes WHERE project_id = ? AND user_id = ?')
      .run(params.projectId, cleanTarget).changes;

    deletedInteractions = db
      .prepare('DELETE FROM interactions WHERE project_id = ? AND user_id = ?')
      .run(params.projectId, cleanTarget).changes;

    db.prepare('DELETE FROM mcp_logs WHERE project_id = ? AND user_id = ?').run(
      params.projectId,
      cleanTarget
    );
    db.prepare('DELETE FROM savings_events WHERE project_id = ? AND user_id = ?').run(
      params.projectId,
      cleanTarget
    );

    const now = new Date().toISOString();
    revokedTokens = db
      .prepare('UPDATE api_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, cleanTarget).changes;

    recordAuditEvent({
      projectId: params.projectId,
      actorUserId: params.actorUserId,
      action: 'HARD_DELETE_IDENTITY',
      targetUserId: cleanTarget,
      oldValue: `${deletedNodes} nodes, ${deletedInteractions} interactions, ${revokedTokens} active tokens`,
      newValue: '0 records (hard deleted & tokens revoked)',
      reason: params.reason || 'Identity erasure request',
    });
  });

  tx();
  return { deletedNodes, deletedInteractions, revokedTokens };
}

export function purgeExpiredMemories(params: {
  projectId: string;
  olderThanDays: number;
  includeSupersededOnly?: boolean;
  actorUserId: string;
  reason: string;
}): { deletedNodes: number; deletedInteractions: number } {
  const days = Math.max(1, Math.min(3650, Math.round(params.olderThanDays)));
  const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const supersededOnly = params.includeSupersededOnly !== false;
  let deletedNodes = 0;
  let deletedInteractions = 0;

  const tx = db.transaction(() => {
    const expiredIds = (
      db
        .prepare(
          supersededOnly
            ? "SELECT id FROM nodes WHERE project_id = ? AND pinned = 0 AND status = 'superseded' AND updated_at < ?"
            : 'SELECT id FROM nodes WHERE project_id = ? AND pinned = 0 AND updated_at < ?'
        )
        .all(params.projectId, cutoffIso) as Array<{ id: string }>
    ).map((r) => r.id);

    for (const id of expiredIds) {
      removeNodeSearchIndexes(id);
    }

    deletedNodes = db
      .prepare(
        supersededOnly
          ? "DELETE FROM nodes WHERE project_id = ? AND pinned = 0 AND status = 'superseded' AND updated_at < ?"
          : 'DELETE FROM nodes WHERE project_id = ? AND pinned = 0 AND updated_at < ?'
      )
      .run(params.projectId, cutoffIso).changes;

    deletedInteractions = supersededOnly
      ? 0
      : db
          .prepare('DELETE FROM interactions WHERE project_id = ? AND created_at < ?')
          .run(params.projectId, cutoffIso).changes;

    recordAuditEvent({
      projectId: params.projectId,
      actorUserId: params.actorUserId,
      action: 'RETENTION_PURGE',
      oldValue: `Cutoff: >${days} days (${cutoffIso.slice(0, 10)}), supersededOnly=${supersededOnly}`,
      newValue: `Purged ${deletedNodes} non-pinned nodes, ${deletedInteractions} interactions`,
      reason: params.reason || `Retention policy purge (>${days} days)`,
    });
  });

  tx();
  return { deletedNodes, deletedInteractions };
}

export function createNode(input: {
  projectId: string;
  type: NodeType;
  label: string;
  summary: string;
  details?: string;
  filePath?: string | null;
  agentSource?: string;
  userId?: string;
  appId?: string;
  sessionId?: string;
  status?: MemoryStatus;
  pinned?: boolean;
}): GraphNode {
  const id = makeId('node');
  const now = new Date().toISOString();
  const type = normalizeNodeType(input.type);
  const status = normalizeStatus(input.status ?? 'current');
  const cleanPath = input.filePath ? input.filePath.trim().slice(0, 300) : null;
  const syncInfo = type === 'file' ? computeWorkspaceFileHash(cleanPath) : { fileHash: null, fileSyncStatus: 'untracked' as FileSyncStatus, lastSyncedAt: null };

  db.prepare(
    `INSERT INTO nodes
      (id, project_id, type, label, summary, details, file_path, file_hash, last_synced_at, file_sync_status, agent_source, user_id, app_id, session_id, status, superseded_by, valid_until, pinned, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    type,
    input.label.trim().slice(0, 140),
    input.summary.trim().slice(0, 500),
    (input.details ?? '').trim().slice(0, 4000),
    cleanPath,
    syncInfo.fileHash,
    syncInfo.lastSyncedAt,
    syncInfo.fileSyncStatus,
    (input.agentSource ?? 'user').trim().slice(0, 80),
    (input.userId ?? SHARED_USER_SCOPE).trim().slice(0, 80),
    (input.appId ?? 'workspace').trim().slice(0, 80),
    (input.sessionId ?? 'sess_manual').trim().slice(0, 80),
    status,
    null,
    null,
    input.pinned ? 1 : 0,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow;
  const created = mapNode(row);
  syncNodeSearchIndexes(created);
  return created;
}

export function updateNode(
  projectId: string,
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
    type: NodeType;
  }>,
  actorUserId?: string
): GraphNode | null {
  const existing = db
    .prepare('SELECT * FROM nodes WHERE id = ? AND project_id = ?')
    .get(nodeId, projectId) as NodeRow | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextStatus =
    patch.status !== undefined ? normalizeStatus(patch.status) : normalizeStatus(existing.status);
  const nextValidUntil = nextStatus === 'current' ? null : existing.valid_until ?? now;

  db.prepare(
    `UPDATE nodes
     SET type = ?, label = ?, summary = ?, details = ?, file_path = ?, user_id = ?, status = ?, superseded_by = ?, valid_until = ?, pinned = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  ).run(
    patch.type !== undefined ? normalizeNodeType(patch.type) : existing.type,
    patch.label !== undefined ? patch.label.trim().slice(0, 140) : existing.label,
    patch.summary !== undefined ? patch.summary.trim().slice(0, 500) : existing.summary,
    patch.details !== undefined ? patch.details.trim().slice(0, 4000) : existing.details,
    patch.filePath !== undefined
      ? patch.filePath
        ? patch.filePath.trim().slice(0, 300)
        : null
      : existing.file_path,
    patch.userId !== undefined ? patch.userId.trim().slice(0, 80) : existing.user_id,
    nextStatus,
    patch.supersededBy !== undefined ? patch.supersededBy : existing.superseded_by,
    nextValidUntil,
    patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned,
    now,
    nodeId,
    projectId
  );

  if (existing.status !== 'current' && nextStatus === 'current') {
    recordAuditEvent({
      projectId,
      actorUserId: actorUserId || existing.user_id,
      action: 'RESTORE',
      targetNodeId: nodeId,
      targetUserId: existing.user_id,
      oldValue: `status=${existing.status} (superseded_by=${existing.superseded_by ?? 'none'})`,
      newValue: `status=current (${existing.label})`,
      reason: 'Manually restored superseded fact to current',
    });
  }

  const updatedRow = db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId) as NodeRow;
  const updated = mapNode(updatedRow);
  syncNodeSearchIndexes(updated);
  return updated;
}

export function supersedeNode(params: {
  projectId: string;
  oldNodeId: string;
  newNodeId: string;
  reason: string;
  actorUserId?: string;
}): GraphNode | null {
  if (params.oldNodeId === params.newNodeId) return null;
  const oldNode = db
    .prepare('SELECT * FROM nodes WHERE id = ? AND project_id = ?')
    .get(params.oldNodeId, params.projectId) as NodeRow | undefined;
  const newNode = db
    .prepare('SELECT * FROM nodes WHERE id = ? AND project_id = ?')
    .get(params.newNodeId, params.projectId) as NodeRow | undefined;
  if (!oldNode || !newNode) return null;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE nodes
     SET status = 'superseded', superseded_by = ?, valid_until = ?, pinned = 0, updated_at = ?
     WHERE id = ? AND project_id = ?`
  ).run(params.newNodeId, now, now, params.oldNodeId, params.projectId);

  createEdge({
    projectId: params.projectId,
    sourceId: params.newNodeId,
    targetId: params.oldNodeId,
    relation: 'SUPERSEDES',
    rationale: params.reason || 'Superseded by newer verified project fact',
  });

  recordAuditEvent({
    projectId: params.projectId,
    actorUserId: params.actorUserId || newNode.user_id || SHARED_USER_SCOPE,
    action: 'SUPERSEDE',
    targetNodeId: params.oldNodeId,
    targetUserId: oldNode.user_id,
    oldValue: `[${oldNode.id}] ${oldNode.label}: ${oldNode.summary}`,
    newValue: `[${newNode.id}] ${newNode.label}: ${newNode.summary}`,
    reason: params.reason || 'Superseded by newer verified project fact',
  });

  const updated = db.prepare('SELECT * FROM nodes WHERE id = ?').get(params.oldNodeId) as NodeRow;
  return mapNode(updated);
}

export function deleteNode(projectId: string, nodeId: string): boolean {
  const res = db.prepare('DELETE FROM nodes WHERE id = ? AND project_id = ?').run(nodeId, projectId);
  if (res.changes > 0) {
    removeNodeSearchIndexes(nodeId);
    return true;
  }
  return false;
}

export function createEdge(input: {
  projectId: string;
  sourceId: string;
  targetId: string;
  relation: EdgeRelation;
  rationale?: string;
}): GraphEdge | null {
  if (input.sourceId === input.targetId) return null;

  const sourceExists = db
    .prepare('SELECT id FROM nodes WHERE id = ? AND project_id = ?')
    .get(input.sourceId, input.projectId);
  const targetExists = db
    .prepare('SELECT id FROM nodes WHERE id = ? AND project_id = ?')
    .get(input.targetId, input.projectId);
  if (!sourceExists || !targetExists) return null;

  const relation = normalizeRelation(input.relation);
  const duplicate = db
    .prepare(
      'SELECT * FROM edges WHERE project_id = ? AND source_id = ? AND target_id = ? AND relation = ?'
    )
    .get(input.projectId, input.sourceId, input.targetId, relation) as EdgeRow | undefined;
  if (duplicate) return mapEdge(duplicate);

  const id = makeId('edge');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO edges (id, project_id, source_id, target_id, relation, rationale, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    input.sourceId,
    input.targetId,
    relation,
    (input.rationale ?? '').trim().slice(0, 300),
    now
  );

  const row = db.prepare('SELECT * FROM edges WHERE id = ?').get(id) as EdgeRow;
  return mapEdge(row);
}

export function deleteEdge(projectId: string, edgeId: string): boolean {
  const res = db.prepare('DELETE FROM edges WHERE id = ? AND project_id = ?').run(edgeId, projectId);
  return res.changes > 0;
}

export function createInteraction(input: {
  projectId: string;
  agentName: string;
  userId?: string;
  appId?: string;
  sessionId?: string;
  kind: InteractionKind;
  commandOrPrompt: string;
  rawOutput: string;
  summary: string;
  extractedNodeIds: string[];
  supersededNodeIds?: string[];
  extractionTokensUsed?: number;
}): InteractionRecord {
  const id = makeId('int');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO interactions
      (id, project_id, agent_name, user_id, app_id, session_id, kind, command_or_prompt, raw_output, summary, extracted_node_ids, superseded_node_ids, extraction_tokens_used, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    input.agentName.trim().slice(0, 80),
    (input.userId ?? SHARED_USER_SCOPE).trim().slice(0, 80),
    (input.appId ?? 'workspace').trim().slice(0, 80),
    (input.sessionId ?? makeId('sess')).trim().slice(0, 80),
    normalizeInteractionKind(input.kind),
    input.commandOrPrompt.trim().slice(0, 4000),
    input.rawOutput.trim().slice(0, 12000),
    input.summary.trim().slice(0, 1000),
    JSON.stringify(input.extractedNodeIds),
    JSON.stringify(input.supersededNodeIds ?? []),
    Math.max(0, Math.round(input.extractionTokensUsed ?? 0)),
    now
  );

  const row = db.prepare('SELECT * FROM interactions WHERE id = ?').get(id) as InteractionRow;
  return mapInteraction(row);
}

export function recordMcpLog(input: {
  projectId: string;
  method: string;
  toolName: string | null;
  agentClient: string;
  userId?: string;
  sessionId?: string;
  status: 'ok' | 'error';
  durationMs: number;
  payloadPreview: string;
}): McpAuditLog {
  const id = makeId('mcp');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO mcp_logs (id, project_id, method, tool_name, agent_client, user_id, session_id, status, duration_ms, payload_preview, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    input.method.slice(0, 80),
    input.toolName ? input.toolName.slice(0, 80) : null,
    input.agentClient.slice(0, 80),
    (input.userId ?? SHARED_USER_SCOPE).slice(0, 80),
    (input.sessionId ?? 'sess_mcp').slice(0, 80),
    input.status,
    Math.max(0, Math.round(input.durationMs)),
    input.payloadPreview.slice(0, 320),
    now
  );

  const row = db.prepare('SELECT * FROM mcp_logs WHERE id = ?').get(id) as McpLogRow;
  return mapMcpLog(row);
}

function formatNodeForPacket(node: GraphNode): string {
  const filePart = node.filePath ? ` | ref: ${node.filePath}` : '';
  const scopePart = node.userId === SHARED_USER_SCOPE ? 'shared' : `scope:${node.userId}`;
  const pinPart = node.pinned ? ' [INVARIANT]' : '';
  const detailPart = node.details ? `\n  Details: ${node.details}` : '';
  return `- [${node.id}] (${node.type.toUpperCase()}${pinPart}, ${scopePart}${filePart}) ${node.label}: ${node.summary}${detailPart}`;
}

export function assembleScopedContext(params: {
  projectId: string;
  query: string;
  userId?: string;
  includeShared?: boolean;
  includeSuperseded?: boolean;
  tokenBudget?: number;
  trackSavings?: boolean;
}) {
  const startedAt = Date.now();
  backfillMissingSearchIndexes();

  const allNodes = getProjectNodes(params.projectId);
  const allEdges = getProjectEdges(params.projectId);
  const allInteractions = getProjectInteractions(params.projectId, 150);

  const requestedUser = (params.userId || 'all').trim();
  const includeShared = params.includeShared !== false;
  const includeSuperseded = Boolean(params.includeSuperseded);
  const tokenBudget = Math.max(180, Math.min(8000, Number(params.tokenBudget || 900)));

  const fullHistoryTokens =
    allNodes.reduce(
      (sum, n) => sum + estimateTokens(`${n.label} ${n.summary} ${n.details} ${n.filePath ?? ''}`),
      0
    ) +
    allInteractions.reduce(
      (sum, i) => sum + estimateTokens(`${i.commandOrPrompt} ${i.rawOutput} ${i.summary}`),
      0
    );

  let excludedSupersededCount = 0;
  let excludedOtherUserCount = 0;
  const excludedItems: ExcludedMemoryItem[] = [];

  const eligibleNodes = allNodes.filter((node) => {
    // Always enforce identity isolation FIRST so other users' superseded nodes never leak metadata
    if (requestedUser !== 'all' && requestedUser !== '') {
      const matchesUser = node.userId === requestedUser;
      const matchesShared = includeShared && node.userId === SHARED_USER_SCOPE;
      if (!matchesUser && !matchesShared) {
        excludedOtherUserCount += 1;
        excludedItems.push({
          nodeId: `redacted_${excludedOtherUserCount}`,
          label: '[Redacted — other user scope]',
          userId: 'other-user',
          status: 'current',
          reason: 'other_user',
        });
        return false;
      }
    }
    if (!includeSuperseded && node.status !== 'current') {
      excludedSupersededCount += 1;
      excludedItems.push({
        nodeId: node.id,
        label: node.label,
        userId: node.userId,
        status: node.status,
        reason: 'superseded',
      });
      return false;
    }
    return true;
  });

  const eligibleIdSet = new Set(eligibleNodes.map((n) => n.id));
  const tokens = params.query
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const pathFragments = params.query.match(/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_./-]+/g) ?? [];

  // Stream 1: SQLite FTS5 BM25 ranking (Porter stemmed)
  const bm25Scores = new Map<string, number>();
  const ftsQuery = buildSafeFtsQuery(params.query);
  if (ftsQuery) {
    try {
      const ftsRows = db
        .prepare(
          `SELECT node_id, -bm25(nodes_fts, 0.0, 0.0, 4.0, 2.5, 1.2, 3.0) AS rank_score
           FROM nodes_fts
           WHERE project_id = ? AND nodes_fts MATCH ?
           ORDER BY bm25(nodes_fts, 0.0, 0.0, 4.0, 2.5, 1.2, 3.0)
           LIMIT 40`
        )
        .all(params.projectId, ftsQuery) as Array<{ node_id: string; rank_score: number }>;
      for (const r of ftsRows) {
        if (eligibleIdSet.has(r.node_id) && Number.isFinite(r.rank_score)) {
          bm25Scores.set(r.node_id, Math.max(0.5, Math.min(20, r.rank_score)));
        }
      }
    } catch {
      // Fallback safely if FTS query cannot be evaluated
    }
  }

  // Stream 2: Persisted 128-dim local semantic vector cosine similarity
  const vectorScores = new Map<string, number>();
  if (tokens.length > 0) {
    const queryVec = computeLocalEmbedding(params.query);
    const vecRows = db
      .prepare('SELECT node_id, vector_json FROM node_vectors WHERE project_id = ?')
      .all(params.projectId) as Array<{ node_id: string; vector_json: string }>;
    for (const vr of vecRows) {
      if (!eligibleIdSet.has(vr.node_id)) continue;
      try {
        const nodeVec = JSON.parse(vr.vector_json) as number[];
        const sim = cosineSimilarity(queryVec, nodeVec);
        if (sim >= 0.18) {
          vectorScores.set(vr.node_id, sim);
        }
      } catch {
        // ignore malformed vector
      }
    }
  }

  const scoreMatch = (text: string, weight: number): number => {
    if (!text || tokens.length === 0) return 0;
    const hay = text.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (hay.includes(token)) {
        score += weight;
        if (hay.split(/\W+/).includes(token)) score += weight * 0.5;
      }
    }
    return score;
  };

  const directScores = new Map<string, { score: number; reasons: Set<string> }>();

  for (const node of eligibleNodes) {
    const reasons = new Set<string>();
    let score = 0;

    // Stream 1 signal: SQLite FTS5 BM25
    const bm25 = bm25Scores.get(node.id) ?? 0;
    if (bm25 > 0) {
      score += bm25 * 2.2;
      reasons.add('FTS5 BM25');
    }

    // Stream 2 signal: 128-dim FNV-1a trigram feature-hash cosine similarity (lexical, non-neural)
    const vecSim = vectorScores.get(node.id) ?? 0;
    if (vecSim >= 0.18) {
      score += vecSim * 14;
      reasons.add(`Trigram hash cosine (${vecSim.toFixed(2)})`);
    }

    // Stream 3 signal: Exact entity / file path & symbol matches
    if (pathFragments.length > 0 && node.filePath) {
      for (const frag of pathFragments) {
        if (node.filePath.toLowerCase().includes(frag.toLowerCase())) {
          score += 18;
          reasons.add('Exact entity path match');
        }
      }
    }

    const labelScore = scoreMatch(node.label, 4.0);
    const fileScore = scoreMatch(node.filePath ?? '', 3.5);
    const summaryScore = scoreMatch(node.summary, 2.0);
    const detailScore = scoreMatch(node.details, 1.0);

    if (labelScore > 0 || fileScore > 0) reasons.add('Entity / symbol match');
    if ((summaryScore > 0 || detailScore > 0) && bm25 === 0) reasons.add('Keyword match');

    score += labelScore + fileScore + summaryScore + detailScore;

    if (node.pinned) {
      score += tokens.length === 0 ? 10 : 3.5;
      reasons.add('Pinned invariant');
    }

    if (requestedUser !== 'all' && node.userId === requestedUser && score > 0) {
      score += 2.5;
      reasons.add(`Identity scope (${requestedUser})`);
    }

    if (score > 0 || tokens.length === 0) {
      directScores.set(node.id, { score: Math.max(score, 0.5), reasons });
    }
  }

  // Stream 4: 1-Hop Relational Knowledge Graph Expansion
  const topDirectIds = new Set(
    Array.from(directScores.entries())
      .filter(([, v]) => v.score >= 4)
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 6)
      .map(([id]) => id)
  );

  for (const edge of allEdges) {
    if (!eligibleIdSet.has(edge.sourceId) || !eligibleIdSet.has(edge.targetId)) continue;
    if (edge.relation === 'SUPERSEDES') continue;

    if (topDirectIds.has(edge.sourceId) && !topDirectIds.has(edge.targetId)) {
      const existing = directScores.get(edge.targetId) ?? { score: 0, reasons: new Set<string>() };
      existing.score += 4.2;
      existing.reasons.add(`1-hop via ${edge.relation}`);
      directScores.set(edge.targetId, existing);
    } else if (topDirectIds.has(edge.targetId) && !topDirectIds.has(edge.sourceId)) {
      const existing = directScores.get(edge.sourceId) ?? { score: 0, reasons: new Set<string>() };
      existing.score += 3.8;
      existing.reasons.add(`1-hop via ${edge.relation}`);
      directScores.set(edge.sourceId, existing);
    }
  }

  const ranked = eligibleNodes
    .filter((n) => directScores.has(n.id))
    .map((node) => {
      const entry = directScores.get(node.id)!;
      const line = formatNodeForPacket(node);
      return {
        node,
        score: Number(entry.score.toFixed(1)),
        tokens: estimateTokens(line),
        reasons: Array.from(entry.reasons),
        formattedLine: line,
      };
    })
    .sort((a, b) => b.score - a.score);

  const headerTokens = 45;
  let runningTokens = headerTokens;
  const packed: AssembledMemoryItem[] = [];
  const packedLines: string[] = [];
  let excludedOverBudgetCount = 0;

  for (const candidate of ranked) {
    if (runningTokens + candidate.tokens <= tokenBudget || packed.length === 0) {
      runningTokens += candidate.tokens;
      packed.push({
        node: candidate.node,
        score: candidate.score,
        tokens: candidate.tokens,
        reasons: candidate.reasons,
      });
      packedLines.push(candidate.formattedLine);
    } else {
      excludedOverBudgetCount += 1;
      excludedItems.push({
        nodeId: candidate.node.id,
        label: candidate.node.label,
        userId: candidate.node.userId,
        status: candidate.node.status,
        reason: 'over_budget',
      });
    }
  }

  const packedIds = new Set(packed.map((p) => p.node.id));
  const packedEdges = allEdges.filter(
    (e) => packedIds.has(e.sourceId) && packedIds.has(e.targetId)
  );

  const edgeLines: string[] = [];
  for (const e of packedEdges.slice(0, 12)) {
    const line = `- [${e.sourceId}] --${e.relation}--> [${e.targetId}]: ${e.rationale}`;
    const lineTokens = estimateTokens(line);
    if (runningTokens + lineTokens <= tokenBudget) {
      runningTokens += lineTokens;
      edgeLines.push(line);
    }
  }

  const scopedInteractions = allInteractions
    .filter((i) => {
      if (requestedUser !== 'all' && requestedUser !== '') {
        const matchUser = i.userId === requestedUser;
        const matchShared = includeShared && i.userId === SHARED_USER_SCOPE;
        if (!matchUser && !matchShared) return false;
      }
      return i.extractedNodeIds.some((id) => packedIds.has(id));
    })
    .slice(0, 5);

  const scopeHeader =
    requestedUser === 'all'
      ? 'Admin Cross-Scope Audit (All Identities)'
      : includeShared
        ? `${requestedUser} + org-shared`
        : `${requestedUser} (strict private scope)`;

  const packetSections = [
    `# AnchorGraph Context Packet`,
    `Scope: ${scopeHeader} | Current Facts Only: ${!includeSuperseded ? 'Yes' : 'No'} | Budget: ${tokenBudget} tok (${TOKENIZER_NAME})`,
    `Request: ${params.query || 'Active workspace state'}`,
    '',
    '## Relevant Current Memories',
    ...(packedLines.length > 0 ? packedLines : ['- No matching current memories found for this scope.']),
  ];

  if (edgeLines.length > 0) {
    packetSections.push('', '## Active Relationships', ...edgeLines);
  }

  const promptPacket = packetSections.join('\n');
  const assembledTokens = estimateTokens(promptPacket);
  const tokensSaved = Math.max(0, fullHistoryTokens - assembledTokens);
  const reductionPercent =
    fullHistoryTokens > 0 ? Math.min(99, Math.round((tokensSaved / fullHistoryTokens) * 100)) : 0;

  if (params.trackSavings !== false && fullHistoryTokens > 0) {
    try {
      recordSavingsEvent({
        projectId: params.projectId,
        userId: requestedUser,
        fullTokens: fullHistoryTokens,
        assembledTokens,
        tokensSaved,
      });
    } catch {
      // ignore savings logging errors
    }
  }

  return {
    scope: {
      userId: requestedUser,
      includeShared,
      includeSuperseded,
      tokenBudget,
    },
    metrics: {
      assembledTokens,
      fullHistoryTokens,
      tokensSaved,
      reductionPercent,
      includedNodeCount: packed.length,
      totalNodeCount: allNodes.length,
      excludedSupersededCount,
      excludedOtherUserCount,
      excludedOverBudgetCount,
      retrievalEngine: RETRIEVAL_ENGINE_NAME,
      tokenizer: TOKENIZER_NAME,
      latencyMs: Math.max(1, Date.now() - startedAt),
    },
    items: packed,
    excludedItems: excludedItems.slice(0, 40),
    edges: packedEdges,
    recentInteractions: scopedInteractions,
    promptPacket,
  };
}

export function exportProjectSnapshot(
  projectId: string,
  scope?: { userId?: string; includeShared?: boolean }
) {
  const project = getProject(projectId);
  if (!project) return null;
  let nodes = getProjectNodes(projectId);
  let edges = getProjectEdges(projectId);
  let interactions = getProjectInteractions(projectId, 500);

  if (scope?.userId && scope.userId !== 'all') {
    const allowedScopes = new Set<string>([scope.userId]);
    if (scope.includeShared !== false) {
      allowedScopes.add(SHARED_USER_SCOPE);
    }
    nodes = nodes.filter((n) => allowedScopes.has(n.userId));
    const allowedNodeIds = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => allowedNodeIds.has(e.sourceId) && allowedNodeIds.has(e.targetId));
    interactions = interactions.filter((i) => allowedScopes.has(i.userId));
  }

  return {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    project,
    nodes,
    edges,
    interactions,
  };
}
