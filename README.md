<div align="center">

<img src="./assets/anchorgraph-banner.jpg" alt="AnchorGraph — Versioned Graph Memory & MCP Server" width="100%" />

# AnchorGraph

### Self-Hostable Versioned Graph Memory & MCP Server for Coding Agents

[![License: MIT](https://img.shields.io/badge/license-MIT-emerald.svg)](./LICENSE)
[![CI](https://github.com/secrooq/AnchorGraph/actions/workflows/ci.yml/badge.svg)](https://github.com/secrooq/AnchorGraph/actions/workflows/ci.yml)
[![MCP Protocol](https://img.shields.io/badge/MCP-2025--03--26-0f172a.svg)](#verified-agent-integrations)

**Server-side Bearer auth · Hybrid lexical+graph retrieval · Supersede audit trail · GDPR per-identity erasure**

[How It Works](#how-it-works-ai-agents-permanent-memory--cost-reduction) · [Visual Overview](#visual-overview) · [Quickstart](#quickstart) · [Security Model](#security-model) · [Verified Benchmarks & Evals](#verified-benchmarks--evals) · [Verified Agents](#verified-agent-integrations) · [License](#license)

</div>

---

## What AnchorGraph Actually Is

AnchorGraph is a local-first, self-hostable knowledge graph memory server (SQLite + Express + Streamable HTTP MCP) built for coding agents and engineering teams. Instead of replaying an unbounded chat transcript on every turn, AnchorGraph stores versioned facts (`architecture`, `decision`, `file`, `command`, `bug`, `agent_run`), tracks superseded decisions with an immutable audit trail, and assembles a token-budgeted context packet scoped strictly to the authenticated caller.

### Technical Architecture (No Hidden Magic)

| Subsystem | Actual Implementation |
| :--- | :--- |
| **Storage** | Embedded SQLite (`better-sqlite3`, WAL mode) stored locally at `data/anchorgraph.db` |
| **Authentication** | Server-side `Authorization: Bearer <token>` (SHA-256 hashed in `api_tokens`, HMAC session tokens, or `MCP_API_TOKEN` via `crypto.timingSafeEqual`). Client headers like `X-AnchorGraph-User` are **ignored**. |
| **Retrieval Engine** | **SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine (lexical, non-neural) + 1-hop graph neighborhood expansion**. Deterministic, zero external embedding API required. *(Caveat: lexical trigrams do not perform deep neural semantic paraphrase matching.)* |
| **Tokenizer** | `chars-div-4-heuristic` (`Math.ceil(chars / 4)`), labeled explicitly in UI and telemetry. |
| **Write Safety** | 2-step **Diff-Before-Compile** preview (`POST /interactions/preview` → human review → `POST /interactions/commit`). Unattended MCP/hook captures never auto-pin invariants. |
| **Governance** | Immutable `audit_events` log (`SUPERSEDE`, `RESTORE`, `CROSS_SCOPE_READ`, `HARD_DELETE_IDENTITY`, `RETENTION_PURGE`, `TOKEN_CREATED`, `TOKEN_REVOKED`), SHA-256 `FILE` node drift checks, per-identity hard delete, and admin retention purge. |

---

## How It Works: AI Agents, Permanent Memory & Cost Reduction

### 1. How to Use AnchorGraph with AI Agents

AnchorGraph sits alongside your coding agent (Claude Code, Cursor, Windsurf, Cline, or a custom TypeScript/Python agent) as a local or self-hosted **MCP (Model Context Protocol) / REST memory server**. Every agent turn follows a simple two-call loop:

```text
  Before a turn (Read)                         After a turn (Write)
  ────────────────────                         ────────────────────
  1. Agent calls assemble_context()            3. Agent finishes task & calls log_interaction()
     (or get_onboarding_brief at start)           (or hook / UI Diff-Before-Compile review)
  2. AnchorGraph runs local SQLite             4. Durable facts & edges are saved to SQLite;
     FTS5 + trigram + 1-hop graph                 outdated decisions are marked "superseded"
     and returns a <=800-token packet             so future turns never see stale rules
```

1. **Mint a scoped Bearer token (`ag_tok_...`):** Create one token per developer or agent in **MCP & Self-Host → Scoped API Tokens**. The server derives `userId` and `role` strictly from that token.
2. **Connect your agent:** Run `node scripts/install-agent.mjs --agent claude-code` (or `cursor`, `windsurf`, `cline`, `custom`) to paste the MCP config, or embed `sdks/typescript` / `sdks/python` in your custom agent loop.
3. **Read before reasoning:** Call `assemble_context` with the current task query and a `tokenBudget` (e.g., `600–800` tokens). Inject the returned `promptPacket` into the agent's prompt instead of pasting old chat transcripts.
4. **Write after confirming:** Call `log_interaction` (or review proposed graph updates in the **Diff-Before-Compile** UI) to save confirmed architecture decisions, bug root causes, file constraints, and test commands.

### 2. How It Creates Permanent, Long-Term Memory

Standard AI chat sessions are ephemeral: once you start a new thread, compact the context window, or switch from Claude Code to Cursor, everything the agent learned disappears. AnchorGraph makes memory permanent and reliable over months in four ways:

- **Durable On-Disk Graph (`data/anchorgraph.db`):** Instead of raw chat logs, AnchorGraph stores structured, typed nodes (`architecture`, `decision`, `file`, `command`, `bug`, `agent_run`) connected by typed relationships (`DEPENDS_ON`, `FIXES`, `SUPERSEDES`, `REFERENCES`) inside a persistent SQLite database (local disk or mounted container volume).
- **Portable Across Sessions & Agents:** Because memory lives in AnchorGraph rather than inside one IDE's chat history, a constraint recorded by Claude Code today can be retrieved by Cursor, Cline, or a Python automation script weeks later.
- **Versioned Memory Instead of Append-Only Bloat (`SUPERSEDES`):** Flat memory stores degrade over time because superseded decisions stay mixed with current ones. AnchorGraph explicitly versions facts (`current` vs. `superseded`): when a new decision replaces an old one, the old fact is archived in the tamper-evident audit log and excluded from future context packets by default.
- **Per-User Isolation + Org-Shared Invariants:** Team-wide rules (`org-shared`) are available to every connected agent, while personal branch work stays strictly isolated to the authenticated token's `userId`.

### 3. How It Reduces AI Token & API Costs

LLM costs spike in multi-session engineering work for two reasons: **replaying huge raw histories on every turn**, and **wasted retries when an agent forgets a prior constraint or follows an outdated decision**.

- **Hard Token Budget on Every Read (`0` retrieval API cost):** Instead of re-sending 5,000–20,000+ tokens of past conversation and files on each turn, `assemble_context` runs locally in SQLite (<10 ms, zero embedding API calls) and packs only the highest-ranked `current` facts + 1-hop dependencies inside your `tokenBudget` (e.g., `800` tokens).
- **Cheap-Model Write Compilation:** Optional LLM extraction (`POST /interactions/preview`) runs *only* on write turns when compiling new memories—and can be backed by a low-cost Flash/mini model (`gemini-2.5-flash`, `gpt-4.1-mini`, `deepseek-chat`, Groq, etc.) while your main agent runs on a frontier reasoning model.
- **Honest Cost Math (No Inflated Claims):** Gross token savings are highest on long-running workflows that would otherwise replay large histories (`55.6%–95.7%` gross packet reduction vs. naive full-history replay in our benchmark below). Real-world **net** savings depend on how much history your agent replays, whether your LLM provider already gives prompt-caching discounts, and how often you run write-turn extraction. AnchorGraph tracks both **gross avoided tokens** and **extraction LLM overhead** live in its **Cost & Token ROI** dashboard and sensitivity calculator so you can model real net savings for your own workload.

### 4. Honest Fit & Current Limits

| Area | What AnchorGraph Delivers Today |
| :--- | :--- |
| **Best for** | Coding teams, versioned architectural decisions, file/repository constraints, code symbols, and file paths—where deterministic lexical + graph retrieval scores **100% Recall@5** in our fixed-seed eval. |
| **Known retrieval limit** | Heavily paraphrased natural-language queries with no keyword overlap score **62.5% Recall@5** (`75.0%` Recall@8) in our held-out paraphrase eval. AnchorGraph is a **lexical + graph** engine (SQLite FTS5 + FNV-1a trigrams + 1-hop graph), not a neural semantic embedding database. |
| **Cost savings** | Reported packet reductions are **gross** vs. naive full-history replay, not a guaranteed fixed ROI. Real **net** savings depend on how much history you would otherwise replay minus write-turn extraction overhead—use the in-app **Cost & Token ROI** calculator to see the exact split. |
| **Not ready for** | Regulated Healthcare (HIPAA/PHI) or Defense (FedRAMP/CMMC/ITAR) production workloads, enterprise SSO/SAML, or multi-region managed cloud hosting. Those remain design concepts / future roadmap items. |

---

## Visual Overview

### System Architecture & Bearer Auth Flow

![AnchorGraph System Architecture](./assets/anchorgraph-architecture.svg)

### Knowledge Graph & Immutable Version Audit Log

![AnchorGraph Knowledge Graph Workspace](./assets/anchorgraph-graph-preview.svg)

### Context Assembly, Retrieval Signals & Excluded Nodes Audit

![AnchorGraph Context Assembly & Retrieval Audit](./assets/anchorgraph-context-assembly.svg)

---

## Security Model

1. **Fail-Closed Production Startup & First-Run Admin Claim:**
   - **Local dev (`NODE_ENV=development`):** On a fresh database without `ANCHORGRAPH_ADMIN_PASSWORD`, AnchorGraph opens a one-time Admin Claim screen (`crypto.scrypt` salted hash in SQLite `admin_credentials`, returning `409 Conflict` on re-claim) and logs a dev warning if running with an ephemeral HMAC key.
   - **Production (`NODE_ENV=production`):** Startup is **fail-closed by default**. The server refuses to boot (`process.exit(1)`) unless:
     1. `ANCHORGRAPH_AUDIT_HMAC_SECRET` or `ANCHORGRAPH_SESSION_SECRET` is set to a strong **32+ character**, non-placeholder secret (or `ANCHORGRAPH_ALLOW_EPHEMERAL_HMAC=true` is explicitly set for a throwaway demo, which logs a loud warning and displays a red **"Ephemeral HMAC key"** banner in the admin UI).
     2. `ANCHORGRAPH_ADMIN_PASSWORD` is configured (or an admin already exists in SQLite, or `ALLOW_FIRST_RUN_CLAIM=true` is explicitly set for initial first boot only).
   - `docker-compose.yml` explicitly sets `NODE_ENV=production` and uses fail-fast `${VAR:?...}` interpolation so Compose fails before starting the container if secrets are missing.
2. **Scoped Bearer Tokens with Expiry & Audit Logging:** Admins mint per-user Bearer tokens (`ag_tok_...`, shown once, stored only as SHA-256 hashes with an enforced expiry TTL in `api_tokens`). Every issuance and revocation is recorded in the hash-chained `audit_events` table. Every REST and `/mcp` call derives `userId` and `role` strictly from the verified token on the server.
3. **Audited Cross-Scope Reads & Exports:** Non-admin callers can only read or export their own identity plus `org-shared` records. Admin cross-scope reads (`userId: "all"`) and cross-scope exports (`GET /export?scopeUser=all`) require an explicit written `auditReason`, which is persisted with **keyed HMAC-SHA256** actor/target pseudonyms and a tamper-evident SHA-256 hash chain (`prev_hash → event_hash`, zero raw memory text). High-entropy random Bearer tokens (`ag_tok_...`) continue to be stored as SHA-256 hashes.
   - **HMAC Key Boundary:** Configure a 32+ character `ANCHORGRAPH_AUDIT_HMAC_SECRET` (or `ANCHORGRAPH_SESSION_SECRET`) strictly in your server environment or secret manager—**never inside `data/anchorgraph.db` and never inside any export**, so database backups cannot leak the pseudonymization key.
   - **Secret Rotation:** Rotating `ANCHORGRAPH_AUDIT_HMAC_SECRET` / `ANCHORGRAPH_SESSION_SECRET` moves new actor/target pseudonyms into a new cryptographic domain, so new audit entries will not link to pre-rotation pseudonyms. Historical SHA-256 hash chains (`prev_hash → event_hash`) continue to verify intact.
4. **In-Memory Browser Sessions:** The web UI keeps session/API Bearer tokens strictly in React memory (never `localStorage` or `sessionStorage`).
5. **Hard Erasure & Retention:** `DELETE /api/projects/:id/identities/:userId` removes an identity's nodes, interactions, and revokes their active Bearer tokens while recording a hash-chained erasure event. Admins can purge aged non-pinned superseded records via `POST /api/projects/:id/retention/purge`.

---

## Quickstart

```bash
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`:
1. Claim the initial admin password (or set `ANCHORGRAPH_ADMIN_PASSWORD` in `.env` before starting).
2. Open **MCP & Self-Host → Scoped API Tokens** to mint a user-scoped `ag_tok_...` Bearer token for your coding agent.
3. Connect one of the 5 verified agent connectors below.

### Optional AI Provider Configuration (Extraction & Synthesis)

AnchorGraph works with zero LLM keys for deterministic lexical+graph retrieval (`assemble_context` and manual/raw logging). To enable single-pass LLM fact extraction (`POST /interactions/preview`) or grounded answer synthesis (`synthesize: true`), set any one provider in `.env` (real, current provider models):

| Provider | Environment Variables | Default Model |
| :--- | :--- | :--- |
| **Google Gemini** | `GEMINI_API_KEY`, `GEMINI_MODEL` | `gemini-2.5-flash` |
| **OpenAI** | `OPENAI_API_KEY`, `OPENAI_MODEL` | `gpt-4.1-mini` |
| **AWS Bedrock** | `BEDROCK_API_KEY`, `BEDROCK_REGION`, `BEDROCK_MODEL` | `amazon.nova-lite-v1:0` |
| **Groq** | `GROQ_API_KEY`, `GROQ_MODEL` | `llama-3.3-70b-versatile` |
| **OpenRouter** | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | `google/gemini-2.5-flash` |
| **DeepSeek** | `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL` | `deepseek-chat` |
| **Cloudflare Workers AI** | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_MODEL` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| **Google Vertex AI** | `VERTEX_PROJECT_ID`, `VERTEX_LOCATION`, `VERTEX_ACCESS_TOKEN`, `VERTEX_MODEL` | `gemini-2.5-flash` |
| **Custom OpenAI-Compatible** | `CUSTOM_LLM_BASE_URL`, `CUSTOM_LLM_API_KEY`, `CUSTOM_LLM_MODEL` | User-specified |

---

## Verified Agent Integrations

Every connector below has been verified against AnchorGraph's Bearer-authenticated Streamable HTTP MCP endpoint (`POST /mcp?projectId=...`) or REST API. Generate ready-to-paste configs with `node scripts/install-agent.mjs --agent <name>`.

| Connector | Transport | Auth Header | Config Target |
| :--- | :--- | :--- | :--- |
| **Claude Code** | Streamable HTTP MCP + `PostToolUse` hook | `Authorization: Bearer ${ANCHORGRAPH_TOKEN}` | `claude mcp add` / `.claude/settings.json` |
| **Cursor** | Streamable HTTP MCP + `afterFileEdit` hook | `Authorization: Bearer ${env:ANCHORGRAPH_TOKEN}` | `.cursor/mcp.json` / `.cursor/hooks.json` |
| **Windsurf** | Streamable HTTP MCP | `Authorization: Bearer ${env:ANCHORGRAPH_TOKEN}` | `~/.codeium/windsurf/mcp_config.json` |
| **Cline** | Streamable HTTP MCP | `Authorization: Bearer ${env:ANCHORGRAPH_TOKEN}` | `cline_mcp_settings.json` |
| **Custom Agent / SDKs** | REST + MCP + MIT TS & Python SDKs | `Authorization: Bearer <token>` | `sdks/typescript`, `sdks/python` |

**Planned / Community (not end-to-end verified in CI):** OpenAI Codex CLI, Zed, OpenCode, LangGraph, CrewAI, ChatGPT Actions. Community PRs with automated tests are welcome.

### Example: Claude Code

```bash
export ANCHORGRAPH_TOKEN="ag_tok_your_user_scoped_token"

claude mcp add --transport http anchorgraph "http://localhost:3000/mcp?projectId=proj_default" \
  --header "Authorization: Bearer ${ANCHORGRAPH_TOKEN}" \
  --header "X-MCP-Client: claude-code"
```

### Example: TypeScript SDK (MIT Licensed)

```ts
import { AnchorGraphClient } from './sdks/typescript/index.ts';

const memory = new AnchorGraphClient({
  baseUrl: 'http://localhost:3000',
  projectId: 'proj_default',
  apiToken: process.env.ANCHORGRAPH_TOKEN!,
});

const packet = await memory.assembleContext({
  query: 'How do we prevent concurrent Stripe webhook double-postings?',
  tokenBudget: 800,
});
```

---

## Verified Benchmarks & Evals

All numbers below are reproducible directly from this repository (`npm run eval` and `npm run benchmark`, executed automatically in GitHub Actions CI).

### 1. Fixed-Seed + Held-Out Paraphrase Eval & Security Suite (`npm run eval`)

Fixed corpus of 70 nodes (5 superseded decision pairs, 10 private user nodes across `alice@eval.dev` and `bob@eval.dev`, 15 shared engineering nodes, and 40 background distractors), tested both in-process and over local loopback HTTP with SHA-256 Bearer authentication and deliberate spoofed `X-AnchorGraph-User` headers. **In-domain lexical queries** and **held-out low-overlap paraphrase queries** are reported separately so you can see both exact-term accuracy and the real-world boundary of lexical retrieval:

| Metric | Measured Result | Notes |
| :--- | ---: | :--- |
| **In-Domain Lexical Recall@5** (23 Qs) | **100.0%** (23/23) | Technical terms overlap corpus vocabulary |
| **In-Domain Lexical Recall@8** (23 Qs) | **100.0%** (23/23) | Ground-truth target node inside top-8 results |
| **In-Domain Lexical MRR** (23 Qs) | **1.000** | 1.000 = target node ranked #1 on every retrieval Q |
| **Held-Out Paraphrase Recall@5** (8 Qs) | **62.5%** (5/8) | Low-overlap natural-language phrasing (honest lexical limit) |
| **Held-Out Paraphrase Recall@8** (8 Qs) | **75.0%** (6/8) | Low-overlap natural-language phrasing (top-8) |
| **Held-Out Paraphrase MRR** (8 Qs) | **0.597** | Reported separately from technical-term queries |
| **Stale Fact Leakage** (33 Qs) | **0.0%** (0 leaks) | Superseded facts excluded by default |
| **Cross-User Leakage** (58 runs) | **0.0%** (0 leaks) | Includes adversarial cross-user & spoofed-header probes |
| **In-Process SQLite Latency** | **p50 2.61 ms / p95 3.79 ms** | Direct `assembleScopedContext()` |
| **End-to-End HTTP + Bearer Latency** | **p50 6.75 ms / p95 9.46 ms** | Loopback HTTP + SHA-256 token lookup + SQLite |
| **Governance & Crypto Checks** | **5 / 5 PASS** | Missing-reason HTTP 400, keyed HMAC-SHA256 actor hashes, SHA-256 hash chain, expired token 401, scoped export isolation |

*Honesty Note: AnchorGraph's zero-API retrieval engine (SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine + 1-hop graph) excels when coding agents query with code symbols, file paths, or domain terms (`100%` Recall@5), and drops to `62.5%` Recall@5 / `75.0%` Recall@8 on heavily paraphrased queries with minimal keyword overlap. Do not treat the in-domain lexical score as general semantic recall.*

### 2. Token-Budget Benchmark vs. Worst-Case Naive Replay (`npm run benchmark`)

Measures gross prompt packet size (`chars-div-4-heuristic`, 800-token target budget) compared to a **worst-case naive baseline** that replays every stored memory on every turn:

| Stored Memories | Naive Full-History | AnchorGraph Packet | Gross Token Reduction | In-Process Median Latency | Stale Leakage | Cross-User Leakage |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 1,808 tok | 803 tok | **55.6%** | 1.93 ms | 0% | 0% |
| 100 | 7,496 tok | 800 tok | **89.3%** | 4.00 ms | 0% | 0% |
| 250 | 19,028 tok | 812 tok | **95.7%** | 6.58 ms | 0% | 0% |

**Important Cost Caveat:** Real-world **net** savings depend on (a) what percentage of turns would otherwise replay long history (many coding sessions already use prompt caching or short windows), and (b) the LLM token overhead spent compiling memories on write turns (`extractionTokensUsed`). AnchorGraph tracks both **gross avoided tokens** and **extraction LLM overhead** separately in its live telemetry dashboard, and provides an interactive sensitivity calculator rather than fixed ROI promises.

---

## Deployment

### Docker Compose (Self-Hosted)

```bash
cp .env.example .env
# Set ANCHORGRAPH_ADMIN_PASSWORD and ANCHORGRAPH_SESSION_SECRET in .env
docker compose up -d
```

### Cloudflare Containers / Custom Hosting

See `wrangler.toml`, `deploy/DEPLOYMENT.md`, `Dockerfile`, and `docker-compose.yml` for containerized deployment behind HTTPS with persistent volume storage for `data/anchorgraph.db`.

---

## Domain Templates & Regulated Industries Notice

AnchorGraph includes optional starter templates for **Software Engineering**, **E-Commerce**, **Education**, **Sales & RevOps**, **Marketing**, and **Customer Support**.

> **Healthcare & Defense — Design Concepts Only (Not Production-Ready):**
> Healthcare (HIPAA / PHI) and Defense (FedRAMP / CMMC / ITAR) are **not** offered as launchable production workspaces. Running AnchorGraph in regulated environments requires independent security controls outside this repository, including FIPS-validated encryption at rest, KMS-managed keys, BAA/ATO authorization, enterprise OIDC/SSO, SIEM log forwarding, and formal compliance certification.

---

## License

AnchorGraph (server, web UI, and TypeScript/Python client SDKs under `/sdks/`) is licensed under the **[MIT License](./LICENSE)** (with an additional copy at [`sdks/LICENSE-MIT`](./sdks/LICENSE-MIT)). You can self-host, modify, and embed AnchorGraph freely in open-source or commercial products.
