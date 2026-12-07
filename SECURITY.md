# Security Policy

## Supported Versions

Security fixes are maintained on the `main` branch and latest tagged release.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately using **GitHub Security Advisories** (`Security → Advisories → Report a vulnerability` on `https://github.com/secrooq/AnchorGraph`). Include:

- Affected component or endpoint (e.g., `/mcp`, `/api/*`, `deploy/cloudflare-worker.ts`, CLI hook)
- Reproduction steps or proof of concept
- Potential security impact

We aim to acknowledge reports within 48 hours and publish coordinated fixes promptly.

## Self-Hosting Security Checklist

1. **Fail-closed production startup (`NODE_ENV=production`).** In production, AnchorGraph refuses to start unless a strong 32+ character, non-placeholder `ANCHORGRAPH_SESSION_SECRET` or `ANCHORGRAPH_AUDIT_HMAC_SECRET` is configured (unless `ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC=true` is explicitly set for a throwaway demo, which surfaces a red warning banner in the admin UI) AND `ANCHORGRAPH_ADMIN_PASSWORD` is configured on a fresh database (unless `ALLOW_FIRST_RUN_CLAIM=true` is explicitly enabled for initial setup). In local development (`NODE_ENV=development`), first boot opens a one-time Admin Claim screen (`crypto.scrypt` hashed in SQLite and locked once claimed).
2. **Use per-user scoped Bearer tokens (`ag_tok_...`) for all agents and SDKs.** AnchorGraph derives `userId` and `role` strictly on the server from the SHA-256 hashed Bearer token (or `MCP_API_TOKEN` via `crypto.timingSafeEqual`). Client headers such as `X-AnchorGraph-User` are **ignored**.
3. **Audit admin cross-scope access & exports.** Non-admin callers cannot read or export other users' memories. Admin cross-scope reads (`userId: "all"`) and exports (`GET /export?scopeUser=all`) require an explicit written `auditReason` persisted in the tamper-evident SHA-256 hash-chained `audit_events` table with keyed HMAC-SHA256 actor/target pseudonyms (`ANCHORGRAPH_AUDIT_HMAC_SECRET` or `ANCHORGRAPH_SESSION_SECRET`). Keep this secret strictly outside `data/anchorgraph.db` and outside any backup/export (local dev without an env secret uses an ephemeral in-memory 256-bit key). **Rotation note:** rotating the HMAC secret changes the pseudonym domain for new audit events and intentionally breaks actor linkage with pre-rotation records, while historical SHA-256 hash chains continue to verify.
4. **Keep all LLM provider keys server-side.** Configure `GEMINI_API_KEY`, `OPENAI_API_KEY`, `BEDROCK_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `CLOUDFLARE_API_TOKEN`, or `VERTEX_ACCESS_TOKEN` exclusively in server-side `.env` or secret managers—never in client-side `VITE_*` variables.
5. **Terminate TLS at the edge.** Use Cloudflare Workers/Tunnel, Caddy, or Nginx with HTTPS whenever accessing AnchorGraph across networks.
6. **Regulated Workloads Notice.** AnchorGraph is not certified for HIPAA/PHI or FedRAMP/CMMC/ITAR deployments out of the box; regulated deployments require additional external controls (FIPS encryption at rest, KMS, enterprise OIDC/SSO, SIEM forwarding, and compliance certification).
