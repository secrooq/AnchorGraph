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

1. **Always set `MCP_API_TOKEN` before exposing `/mcp` publicly.** AnchorGraph verifies `Authorization: Bearer <token>` using constant-time comparison (`crypto.timingSafeEqual`).
2. **Keep all LLM provider keys server-side.** Configure `GEMINI_API_KEY`, `OPENAI_API_KEY`, `BEDROCK_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `CLOUDFLARE_API_TOKEN`, or `GOOGLE_VERTEX_API_KEY` exclusively in server-side `.env` or secret managers—never in client-side `VITE_*` variables.
3. **Terminate TLS at the edge.** Use Cloudflare Workers/Tunnel, Caddy, or Nginx with HTTPS whenever accessing AnchorGraph across networks.
4. **Enforce identity scoping in enterprise deployments.** Pass verified user identifiers via `X-AnchorGraph-User` or explicit `userId` arguments to guarantee zero cross-user context leakage.
