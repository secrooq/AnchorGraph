const WEAK_PLACEHOLDER_EXACT = new Set([
  'changeme',
  'change-me',
  'change_me',
  'test',
  'testing',
  'example',
  'secret',
  'password',
  'admin',
  'default',
  'dummy',
  'placeholder',
  'replace-me',
  'replace_me',
  'your-secret',
  'your_secret',
  'insecure',
  '12345678',
  '1234567890',
  'qwertyuiop',
]);

const WEAK_PLACEHOLDER_PATTERNS: RegExp[] = [
  /^MY_[A-Z0-9_]+$/,
  /changeme/i,
  /change[-_]?me/i,
  /replace[-_]?me/i,
  /your[-_]?secret/i,
  /example[-_]?secret/i,
  /placeholder/i,
  /^(test|example|secret|password|default|dummy|dev|local)[-_]?/i,
];

export interface SecretValidationResult {
  valid: boolean;
  reason?: string;
}

export function validateStrongSecret(raw: string, varName: string): SecretValidationResult {
  const value = (raw || '').trim();
  if (!value) {
    return { valid: false, reason: `${varName} is unset` };
  }
  const lower = value.toLowerCase();
  if (WEAK_PLACEHOLDER_EXACT.has(lower)) {
    return { valid: false, reason: `${varName} uses a known placeholder value` };
  }
  for (const pattern of WEAK_PLACEHOLDER_PATTERNS) {
    if (pattern.test(value)) {
      return { valid: false, reason: `${varName} matches a placeholder or weak template value` };
    }
  }
  if (value.length < 32) {
    return {
      valid: false,
      reason: `${varName} is too short (${value.length} chars; minimum 32 characters required)`,
    };
  }
  const uniqueChars = new Set(value).size;
  if (uniqueChars < 8) {
    return {
      valid: false,
      reason: `${varName} has too little entropy (fewer than 8 unique characters)`,
    };
  }
  return { valid: true };
}

export function validateAdminPasswordSecret(raw: string): SecretValidationResult {
  const value = (raw || '').trim();
  if (!value) {
    return { valid: false, reason: 'ANCHORGRAPH_ADMIN_PASSWORD is unset' };
  }
  const lower = value.toLowerCase();
  if (WEAK_PLACEHOLDER_EXACT.has(lower) || /^MY_[A-Z0-9_]+$/.test(value)) {
    return { valid: false, reason: 'ANCHORGRAPH_ADMIN_PASSWORD uses a weak placeholder value' };
  }
  if (/changeme|replace[-_]?me|placeholder/i.test(value)) {
    return { valid: false, reason: 'ANCHORGRAPH_ADMIN_PASSWORD matches a placeholder value' };
  }
  if (value.length < 8) {
    return { valid: false, reason: 'ANCHORGRAPH_ADMIN_PASSWORD must be at least 8 characters' };
  }
  return { valid: true };
}

export interface AuditHmacConfig {
  valid: boolean;
  sourceVar: 'ANCHORGRAPH_AUDIT_HMAC_SECRET' | 'ANCHORGRAPH_SESSION_SECRET' | null;
  secretValue: string | null;
  invalidReason?: string;
}

export function evaluateAuditHmacConfig(env: NodeJS.ProcessEnv = process.env): AuditHmacConfig {
  const auditRaw = (env.ANCHORGRAPH_AUDIT_HMAC_SECRET || '').trim();
  if (auditRaw) {
    const check = validateStrongSecret(auditRaw, 'ANCHORGRAPH_AUDIT_HMAC_SECRET');
    if (check.valid) {
      return {
        valid: true,
        sourceVar: 'ANCHORGRAPH_AUDIT_HMAC_SECRET',
        secretValue: auditRaw,
      };
    }
    return {
      valid: false,
      sourceVar: null,
      secretValue: null,
      invalidReason: check.reason,
    };
  }

  const sessionRaw = (env.ANCHORGRAPH_SESSION_SECRET || '').trim();
  if (sessionRaw) {
    const check = validateStrongSecret(sessionRaw, 'ANCHORGRAPH_SESSION_SECRET');
    if (check.valid) {
      return {
        valid: true,
        sourceVar: 'ANCHORGRAPH_SESSION_SECRET',
        secretValue: sessionRaw,
      };
    }
    return {
      valid: false,
      sourceVar: null,
      secretValue: null,
      invalidReason: check.reason,
    };
  }

  return {
    valid: false,
    sourceVar: null,
    secretValue: null,
    invalidReason: 'neither ANCHORGRAPH_AUDIT_HMAC_SECRET nor ANCHORGRAPH_SESSION_SECRET is set',
  };
}

export interface StartupSecurityResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  ephemeralHmacKey: boolean;
  firstRunClaimAllowed: boolean;
}

export function evaluateStartupSecurity(params: {
  env?: NodeJS.ProcessEnv;
  hasStoredAdmin: boolean;
}): StartupSecurityResult {
  const env = params.env ?? process.env;
  const isProd = env.NODE_ENV === 'production';
  const allowEphemeral = env.ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC === 'true';
  const allowFirstRunClaim = !isProd || env.ALLOW_FIRST_RUN_CLAIM === 'true';

  const errors: string[] = [];
  const warnings: string[] = [];

  const hmacConfig = evaluateAuditHmacConfig(env);
  const ephemeralHmacKey = !hmacConfig.valid;

  if (ephemeralHmacKey) {
    if (isProd) {
      if (allowEphemeral) {
        warnings.push(
          `[AnchorGraph] WARNING: Running in NODE_ENV=production with ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC=true (${hmacConfig.invalidReason}). ` +
            'Audit actor pseudonyms will reset on every restart and break cross-restart linkage.'
        );
      } else {
        errors.push(
          `[AnchorGraph] FATAL: NODE_ENV=production requires a strong 32+ character ANCHORGRAPH_AUDIT_HMAC_SECRET or ANCHORGRAPH_SESSION_SECRET (${hmacConfig.invalidReason}). ` +
            'Generate one with `openssl rand -hex 32` or explicitly opt into a throwaway demo with ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC=true.'
        );
      }
    } else {
      warnings.push(
        `[AnchorGraph] DEV WARNING: Ephemeral in-memory HMAC key active (${hmacConfig.invalidReason}). ` +
          'Audit actor pseudonyms will reset on server restart.'
      );
    }
  }

  const rawAdminPass = (env.ANCHORGRAPH_ADMIN_PASSWORD || '').trim();
  const adminPassCheck = validateAdminPasswordSecret(rawAdminPass);

  if (isProd) {
    if (rawAdminPass && !adminPassCheck.valid) {
      errors.push(`[AnchorGraph] FATAL: ${adminPassCheck.reason}.`);
    } else if (!adminPassCheck.valid && !params.hasStoredAdmin) {
      if (env.ALLOW_FIRST_RUN_CLAIM === 'true') {
        warnings.push(
          '[AnchorGraph] WARNING: Running in NODE_ENV=production with ALLOW_FIRST_RUN_CLAIM=true on a fresh database. ' +
            'Claim the admin account immediately and remove ALLOW_FIRST_RUN_CLAIM afterward.'
        );
      } else {
        errors.push(
          '[AnchorGraph] FATAL: NODE_ENV=production requires ANCHORGRAPH_ADMIN_PASSWORD (min 8 chars, non-placeholder) on a fresh database to prevent unauthorized first-run admin claim. ' +
            'Set ANCHORGRAPH_ADMIN_PASSWORD or explicitly enable first-boot claim with ALLOW_FIRST_RUN_CLAIM=true.'
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    ephemeralHmacKey,
    firstRunClaimAllowed: allowFirstRunClaim,
  };
}
