# AnchorGraph — Permanent Graph Memory, Token & AI Cost Optimizer (MCP + REST)

**AnchorGraph** is an open-source, self-hostable, graph-based permanent memory server built for **token optimization**, **AI model cost reduction**, and **identity-scoped long-term memory** across coding agents, multi-agent pipelines, and enterprise workflows.

- **Triple-Stream Hybrid Retrieval in One SQLite File**: **SQLite FTS5 BM25 (Porter-stemmed)** + **128-dim Local Semantic Cosine Vectors** + **1-Hop Relational Graph Traversal** — zero external vector DB or Neo4j required.
- **22+ Agents & Frameworks**: **ChatGPT**, **LangGraph**, **CrewAI**, **Hermes**, **OpenClaw**, **Claude Code**, **OpenCode**, **Muse AI / Muse Code**, **Grok**, **Pi**, **Google Antigravity**, **Kilo Code**, **Cursor**, **OpenAI Codex**, **Windsurf**, **Cline**, **Zed**, **T3 Code**, **Replit**, **Bolt**, **Lovable**, and **any Custom Harness**.
- **Bring Your Own AI Provider**: **OpenAI**, **Google Gemini**, **Google Vertex AI**, **AWS Bedrock**, **Groq**, **OpenRouter**, **DeepSeek**, **Cloudflare Workers AI**, **Ollama / vLLM / LiteLLM**, or **zero API keys** (pure deterministic local SQLite retrieval).
- **Deploy Anywhere**: Local Node 22+, Docker Compose, **Cloudflare (Workers Edge Gateway + Containers / Tunnel)**, Fly.io, Railway, Render, or any custom VPS.

---

## Reproducible Benchmark (`npm run benchmark`)

Measured live against AnchorGraph's SQLite FTS5 BM25 + Local Cosine Vector + 1-Hop Graph engine (`tokenBudget: 800`, private user + `org-shared` scope, with superseded facts & other users' private records present):

| Stored Memories | Full-History Tokens | AnchorGraph Packet | Token Reduction | Median Latency | Stale Leakage | Cross-User Leakage |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 1,808 tok | 792 tok | **56.2%** | 3.0 ms | **0%** | **0%** |
| 100 | 7,496 tok | 789 tok | **89.5%** | 4.9 ms | **0%** | **0%** |
| 250 | 19,028 tok | 801 tok | **95.8%** | 9.3 ms | **0%** | **0%** |

Reproduce locally anytime:
```bash
npm run benchmark
```

---

## Key Features

- **Triple-Stream Hybrid Search (Zero External Databases)** — Combines SQLite FTS5 BM25, persisted local semantic cosine vectors, exact entity/path matching, and 1-hop knowledge graph expansion inside one `./data/anchorgraph.db` WAL file.
- **Strict Token-Budgeted Context Assembly (`assemble_context`)** — Enforces a hard token budget per request and meters cumulative token savings in SQLite alongside a multi-model monthly dollar calculator.
- **Multi-User & Enterprise Identity Isolation** — Tags every memory with `userId`, `agentName`, `appId`, and `sessionId` so private user/patient/tenant records never leak while sharing `org-shared` invariants.
- **Visual Graph Governance & Automatic Fact Superseding** — Inspect entities visually, pin non-negotiable invariants, and trace `SUPERSEDES` edges so outdated decisions, dosages, or policies never re-enter prompts.
- **One-Command CLI + Silent Background Auto-Capture Hooks** — Install background hooks (`scripts/hooks/capture-hook.mjs`) for Claude Code, Cursor, Hermes, and OpenCode so confirmed edits and command outputs are captured automatically.
- **Thin TypeScript & Python SDKs** — Zero-dependency clients in `sdks/typescript` (`@anchorgraph/sdk`) and `sdks/python` (`anchorgraph-py`) with drop-in LangGraph and CrewAI helpers.
- **Model & Provider Agnostic** — Swap between OpenAI, Gemini, Vertex AI, AWS Bedrock, Groq, OpenRouter, DeepSeek, Cloudflare Workers AI, or local Ollama with a single `.env` variable.

---

## Use Cases

| Domain / Workflow | How AnchorGraph Is Used |
| :--- | :--- |
| **Multi-Agent Coding & Zero-Amnesia Handoffs** | Switch between Antigravity, Hermes, OpenClaw, Claude Code, OpenCode, Cursor, Pi, or Muse Code mid-sprint without losing architecture invariants or mixing engineers' WIP branches. |
| **LangGraph, CrewAI & ChatGPT Production Workflows** | Replace unbounded chat history windows with a 2-call memory graph (`load_memory` -> agent -> `save_memory`) to cut input token spend by 70–95%. |
| **Healthcare** | Patient-scoped (`patient:*`) longitudinal care graphs with pinned allergy invariants and automatic superseding when medication dosages change. |
| **Defense & Aerospace** | Clearance-compartmented mission intelligence (`clearance:*`) enforcing SOP invariants and superseding outdated ROE/telemetry rules. |
| **Education** | Persistent student mastery & IEP graphs (`student:*`) tracking learning gaps while updating curriculum goals across semesters. |
| **E-Commerce** | Customer sizing, preferences, and order-history memory (`cust:*`) paired with fresh pricing and return policies. |
| **Sales & Revenue** | Account-scoped deal memory (`acct:*`) tracking champions, legal redlines, and superseding outdated commercial proposals. |
| **Marketing** | Brand-voice invariants (`brand:*`) and superseded campaign guidelines shared across content agents. |
| **Customer Support** | Tenant-isolated SLA terms, escalation histories, and resolved incident memory (`tenant:*`). |

---

## Step 1: Self-Host on Docker, Cloudflare, or Custom Hosting

### Option A: Docker Compose (VPS / Local / Coolify / Dokploy)

```bash
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
cp .env.example .env
# Edit .env and configure ANY ONE AI provider below (or leave blank for zero-key SQLite mode)
docker compose up -d
```

### Option B: Cloudflare (Workers Edge Auth Gateway + Cloudflare Tunnel or Containers)

AnchorGraph includes `wrangler.toml`, `deploy/cloudflare-worker.ts`, and `deploy/DEPLOYMENT.md`:

```bash
# Front your self-hosted Docker/Tunnel origin with Cloudflare edge HTTPS, CORS & Bearer auth
npx wrangler secret put ANCHORGRAPH_ORIGIN
npx wrangler secret put MCP_API_TOKEN
npx wrangler deploy
```

See [deploy/DEPLOYMENT.md](./deploy/DEPLOYMENT.md) for **Cloudflare Containers**, **Cloudflare Tunnel (`cloudflared`)**, **Fly.io**, **Railway**, **Render**, and **Caddy/Nginx VPS** guides.

### Option C: Local Node.js (Node 22+)

```bash
npm install && npm run build && npm run start
```

### Supported AI Providers (Server-Side `.env`)

| Provider | `LLM_PROVIDER` | Required `.env` Variables | Default Model |
| :--- | :--- | :--- | :--- |
| **Google Gemini** | `gemini` | `GEMINI_API_KEY` | `gemini-4-hydrogen` |
| **OpenAI** | `openai` | `OPENAI_API_KEY` | `gpt-4o-mini` |
| **Google Vertex AI** | `vertex` | `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GOOGLE_VERTEX_API_KEY` | `gemini-2.5-flash` |
| **AWS Bedrock** | `bedrock` | `BEDROCK_API_KEY`, `AWS_REGION` | `openai.gpt-oss-20b-1:0` |
| **Groq** | `groq` | `GROQ_API_KEY` | `llama-3.3-70b-versatile` |
| **OpenRouter** | `openrouter` | `OPENROUTER_API_KEY` | `openai/gpt-4o-mini` |
| **DeepSeek** | `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` |
| **Cloudflare Workers AI** | `cloudflare` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| **Ollama / vLLM / LiteLLM** | `custom` | `LLM_BASE_URL`, `LLM_MODEL` (optional `LLM_API_KEY`) | `llama3.1:8b` |

---

## Step 2: Connect Agents, Auto-Capture Hooks & SDKs

### Unified CLI (`anchorgraph`)

```bash
# List all 22 supported agents & frameworks
node scripts/anchorgraph-cli.mjs connect --list

# Generate config for Hermes, OpenClaw, Claude Code, OpenCode, Muse, Grok, Pi, ChatGPT, LangGraph, CrewAI, etc.
node scripts/anchorgraph-cli.mjs connect hermes --project proj_checkout_ledger --user dev@company.com
node scripts/anchorgraph-cli.mjs connect openclaw --project proj_checkout_ledger --user dev@company.com
node scripts/anchorgraph-cli.mjs connect opencode --project proj_checkout_ledger --user dev@company.com

# Install silent background auto-capture hooks (Claude Code, Cursor, Hermes, OpenCode)
node scripts/anchorgraph-cli.mjs install-hooks --agent claude-code --project proj_checkout_ledger --user dev@company.com
```

### TypeScript SDK (`sdks/typescript`)

```ts
import { AnchorGraphClient } from "./sdks/typescript";

const memory = new AnchorGraphClient({
  baseUrl: "http://localhost:3000",
  projectId: "proj_checkout_ledger",
  defaultUserId: "dev@company.com",
});

const { promptPacket, metrics } = await memory.assembleContext({
  query: "webhook retry idempotency lock",
  tokenBudget: 800,
});

await memory.remember({
  agentName: "Custom Harness",
  commandOrPrompt: "Add DLQ retry backoff",
  rawOutput: "Updated src/routes/stripeWebhook.ts with exponential backoff.",
});
```

### Python SDK (`sdks/python` — LangGraph & CrewAI Ready)

```python
from anchorgraph import AnchorGraphClient, create_langgraph_nodes, crewai_mcp_server_params

client = AnchorGraphClient(
    base_url="http://localhost:3000",
    project_id="proj_checkout_ledger",
    default_user_id="dev@company.com",
)

# Direct retrieval & persistence
packet = client.assemble_context("webhook retry lock", token_budget=800)["promptPacket"]

# Drop-in LangGraph StateGraph nodes
load_memory, save_memory = create_langgraph_nodes(client, token_budget=800)

# Drop-in CrewAI MCPServerAdapter params
server_params = crewai_mcp_server_params("http://localhost:3000", "proj_checkout_ledger", "dev@company.com")
```

### Quick Agent Config Reference

| Agent / Framework | Command |
| :--- | :--- |
| **Hermes** (`~/.hermes/config.yaml`) | `node scripts/anchorgraph-cli.mjs connect hermes` |
| **OpenClaw** (`mcporter` / `openclaw.json`) | `node scripts/anchorgraph-cli.mjs connect openclaw` |
| **Claude Code** (`claude mcp add` + hooks) | `node scripts/anchorgraph-cli.mjs connect claude-code` |
| **OpenCode** (`opencode.json`) | `node scripts/anchorgraph-cli.mjs connect opencode` |
| **Muse AI / Muse Code** (`.muse/mcp.json`) | `node scripts/anchorgraph-cli.mjs connect muse` |
| **Grok** (xAI Remote MCP Tool) | `node scripts/anchorgraph-cli.mjs connect grok` |
| **Pi** (`~/.pi/agent/extensions/anchorgraph.ts`) | `node scripts/anchorgraph-cli.mjs connect pi` |
| **ChatGPT** (Remote MCP / Responses API) | `node scripts/anchorgraph-cli.mjs connect chatgpt` |
| **LangGraph** (`StateGraph` memory nodes) | `node scripts/anchorgraph-cli.mjs connect langgraph` |
| **CrewAI** (`MCPServerAdapter`) | `node scripts/anchorgraph-cli.mjs connect crewai` |
| **Google Antigravity / Cursor / Kilo Code / Codex / Windsurf / Cline / Zed / T3 Code / Replit / Bolt / Lovable / Custom Harness** | `node scripts/anchorgraph-cli.mjs connect <agent>` |

---

## Roadmap: AnchorGraph Cloud

AnchorGraph is open-source to self-host under **AGPL-3.0**. A managed monthly **AnchorGraph Cloud** tier is planned with multi-region hosted graph storage, SSO/SAML identity enforcement, org-wide token savings analytics, and 100% compatible JSON snapshot migration.

## License

AGPL-3.0 — see [LICENSE](./LICENSE).
