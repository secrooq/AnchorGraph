import crypto from 'node:crypto';
import type { Request } from 'express';
import { db, isEphemeralHmacKeyActive } from './db.ts';
import { validateAdminPasswordSecret, validateStrongSecret } from './startupGuard.ts';
import type { ApiTokenSummary, AuthSessionState, UserRole } from '../src/types.ts';

const rawSessionSecret = (process.env.ANCHORGRAPH_SESSION_SECRET || '').trim();
const SESSION_SECRET = validateStrongSecret(rawSessionSecret, 'ANCHORGRAPH_SESSION_SECRET').valid
  ? rawSessionSecret
  : crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

interface AdminRow {
  id: string;
  user_id: string;
  password_hash: string;
  salt: string;
  created_at: string;
}

interface ApiTokenRow {
  id: string;
  label: string;
  user_id: string;
  role: string;
  token_prefix: string;
  token_hash: string;
  created_by: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface VerifiedIdentity {
  userId: string;
  role: UserRole;
  authSource: 'session' | 'api_token' | 'env_token';
  tokenId?: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

export function getEnvAdminPassword(): string {
  const val = (process.env.ANCHORGRAPH_ADMIN_PASSWORD || '').trim();
  if (!validateAdminPasswordSecret(val).valid) return '';
  return val;
}

export function getEnvAdminUser(): string {
  return (process.env.ANCHORGRAPH_ADMIN_USER || 'admin@workspace.local').trim() || 'admin@workspace.local';
}

function getStoredAdmin(): AdminRow | undefined {
  return db.prepare('SELECT * FROM admin_credentials WHERE id = ?').get('primary_admin') as
    | AdminRow
    | undefined;
}

export function hasStoredAdmin(): boolean {
  return Boolean(getStoredAdmin());
}

export function isFirstRunClaimAllowed(): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  return process.env.ALLOW_FIRST_RUN_CLAIM === 'true';
}

export function isSetupRequired(): boolean {
  if (getEnvAdminPassword()) return false;
  return !getStoredAdmin();
}

export function claimInitialAdmin(input: {
  userId: string;
  password: string;
}): { ok: true; userId: string } | { ok: false; status: number; error: string } {
  if (getEnvAdminPassword()) {
    return {
      ok: false,
      status: 409,
      error: 'Admin password is already configured via ANCHORGRAPH_ADMIN_PASSWORD in server environment.',
    };
  }
  if (!isFirstRunClaimAllowed()) {
    return {
      ok: false,
      status: 403,
      error:
        'First-run admin claim is disabled in production. Set ANCHORGRAPH_ADMIN_PASSWORD or explicitly set ALLOW_FIRST_RUN_CLAIM=true for initial setup.',
    };
  }
  const cleanUser = input.userId.trim().slice(0, 80);
  if (!cleanUser || cleanUser.length < 3 || !/^[a-zA-Z0-9._:@+-]+$/.test(cleanUser)) {
    return { ok: false, status: 400, error: 'Provide a valid admin identity (e.g. admin@company.com).' };
  }
  if (!input.password || input.password.length < 8) {
    return { ok: false, status: 400, error: 'Admin password must be at least 8 characters.' };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(input.password, salt);
  const now = new Date().toISOString();

  const res = db
    .prepare(
      `INSERT OR IGNORE INTO admin_credentials (id, user_id, password_hash, salt, created_at)
       VALUES ('primary_admin', ?, ?, ?, ?)`
    )
    .run(cleanUser, passwordHash, salt, now);

  if (res.changes === 0) {
    return { ok: false, status: 409, error: 'Admin account has already been claimed. Sign in instead.' };
  }

  return { ok: true, userId: cleanUser };
}

export function verifyAdminPassword(password: string): { valid: boolean; userId: string } {
  const envPass = getEnvAdminPassword();
  if (envPass) {
    return {
      valid: timingSafeStringEqual(password, envPass),
      userId: getEnvAdminUser(),
    };
  }

  const stored = getStoredAdmin();
  if (!stored) return { valid: false, userId: '' };
  const candidateHash = hashPassword(password, stored.salt);
  return {
    valid: timingSafeStringEqual(candidateHash, stored.password_hash),
    userId: stored.user_id,
  };
}

export function issueSessionToken(userId: string, role: UserRole): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      role,
      exp: Date.now() + SESSION_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `ag_sess_${payload}.${sig}`;
}

export function verifySessionToken(token: string): VerifiedIdentity | null {
  if (!token.startsWith('ag_sess_')) return null;
  const raw = token.slice('ag_sess_'.length);
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!timingSafeStringEqual(sig, expectedSig)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      role?: UserRole;
      exp?: number;
    };
    if (!decoded.sub || !decoded.exp || Date.now() > decoded.exp) return null;
    return {
      userId: decoded.sub,
      role: decoded.role === 'admin' ? 'admin' : 'user',
      authSource: 'session',
    };
  } catch {
    return null;
  }
}

export function createScopedApiToken(input: {
  label: string;
  userId: string;
  role: UserRole;
  createdBy: string;
  expiresInDays?: number;
}): { token: string; summary: ApiTokenSummary } {
  const id = `tok_${crypto.randomBytes(5).toString('hex')}`;
  const rawToken = `ag_tok_${crypto.randomBytes(24).toString('hex')}`;
  const tokenPrefix = rawToken.slice(0, 14);
  const tokenHash = sha256Hex(rawToken);
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const ttlDays =
    typeof input.expiresInDays === 'number' && Number.isFinite(input.expiresInDays)
      ? Math.max(1, Math.min(365, Math.round(input.expiresInDays)))
      : 90;
  const expiresAt = new Date(nowMs + ttlDays * 86_400_000).toISOString();
  const cleanRole: UserRole = input.role === 'admin' ? 'admin' : 'user';
  const cleanUser = input.userId.trim().slice(0, 80);
  const cleanLabel = input.label.trim().slice(0, 80) || `${cleanUser} token`;

  db.prepare(
    `INSERT INTO api_tokens (id, label, user_id, role, token_prefix, token_hash, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    cleanLabel,
    cleanUser,
    cleanRole,
    tokenPrefix,
    tokenHash,
    input.createdBy.slice(0, 80),
    now,
    expiresAt
  );

  return {
    token: rawToken,
    summary: {
      id,
      label: cleanLabel,
      userId: cleanUser,
      role: cleanRole,
      tokenPrefix,
      createdBy: input.createdBy,
      createdAt: now,
      expiresAt,
      lastUsedAt: null,
      revokedAt: null,
    },
  };
}

export function listApiTokens(): ApiTokenSummary[] {
  const rows = db
    .prepare('SELECT * FROM api_tokens ORDER BY created_at DESC LIMIT 100')
    .all() as ApiTokenRow[];
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    userId: r.user_id,
    role: r.role === 'admin' ? 'admin' : 'user',
    tokenPrefix: r.token_prefix,
    createdBy: r.created_by,
    createdAt: r.created_at,
    expiresAt: r.expires_at ?? null,
    lastUsedAt: r.last_used_at,
    revokedAt: r.revoked_at,
  }));
}

export function revokeApiToken(tokenId: string): ApiTokenSummary | null {
  const existing = db.prepare('SELECT * FROM api_tokens WHERE id = ?').get(tokenId) as
    | ApiTokenRow
    | undefined;
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ?').run(now, tokenId);
  return {
    id: existing.id,
    label: existing.label,
    userId: existing.user_id,
    role: existing.role === 'admin' ? 'admin' : 'user',
    tokenPrefix: existing.token_prefix,
    createdBy: existing.created_by,
    createdAt: existing.created_at,
    expiresAt: existing.expires_at ?? null,
    lastUsedAt: existing.last_used_at,
    revokedAt: now,
  };
}

export function verifyApiToken(rawToken: string): VerifiedIdentity | null {
  const envToken = (process.env.MCP_API_TOKEN || '').trim();
  if (envToken && timingSafeStringEqual(rawToken, envToken)) {
    return {
      userId: getEnvAdminUser(),
      role: 'admin',
      authSource: 'env_token',
    };
  }

  if (!rawToken.startsWith('ag_tok_')) return null;
  const hash = sha256Hex(rawToken);
  const row = db
    .prepare('SELECT * FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL')
    .get(hash) as ApiTokenRow | undefined;
  if (!row) return null;
  if (!timingSafeStringEqual(hash, row.token_hash)) return null;
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    return null;
  }

  db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.id
  );

  return {
    userId: row.user_id,
    role: row.role === 'admin' ? 'admin' : 'user',
    authSource: 'api_token',
    tokenId: row.id,
  };
}

export function authenticateRequest(req: Request): VerifiedIdentity | null {
  const authHeader = (req.headers.authorization || '').trim();
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  if (token.startsWith('ag_sess_')) {
    return verifySessionToken(token);
  }
  return verifyApiToken(token);
}

export function buildAuthSessionState(identity: VerifiedIdentity | null): AuthSessionState {
  return {
    authenticated: Boolean(identity),
    setupRequired: isSetupRequired(),
    userId: identity?.userId ?? null,
    role: identity?.role ?? null,
    authSource: identity?.authSource ?? 'none',
    envPasswordConfigured: Boolean(getEnvAdminPassword()),
    ephemeralHmacKey: isEphemeralHmacKeyActive(),
    firstRunClaimAllowed: isFirstRunClaimAllowed(),
  };
}

export function getAuthSessionState(req: Request): AuthSessionState {
  return buildAuthSessionState(authenticateRequest(req));
}
