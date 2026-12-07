# Contributing to AnchorGraph

Thank you for helping build AnchorGraph! Whether you are adding a new AI agent connector, improving retrieval accuracy, refining the graph UI, or expanding our SDKs, contributions are welcome.

## Local Development Setup

```bash
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
npm install
cp .env.example .env
npm run dev
```

AnchorGraph starts at `http://localhost:3000` with a clean, empty SQLite workspace (`data/anchorgraph.db`).

- To load the optional sample dataset on first boot, set `ANCHORGRAPH_SEED_DEMO=true` in `.env` (or launch any industry blueprint from the **Cost & Token ROI** tab).
- To test LLM extraction locally without paid cloud keys, point `LLM_PROVIDER=custom` and `LLM_BASE_URL=http://localhost:11434/v1` at Ollama—or run with zero keys for pure local FTS5 BM25 + Vector + 1-Hop Graph retrieval.

## Verification Checklist Before Opening a PR

Run all four checks locally before pushing:

```bash
npm run lint        # TypeScript type-checking (tsc --noEmit)
npm run build       # Production Vite bundle verification
npm run benchmark   # Token-reduction, freshness & isolation benchmark
python3 -m py_compile sdks/python/anchorgraph/*.py
```

## Good Areas to Contribute

- **Agent Connectors:** Add new coding agents or harnesses to `scripts/install-agent.mjs` and `src/components/McpConnectView.tsx`.
- **Auto-Capture Hooks:** Expand `scripts/hooks/capture-hook.mjs` for additional CLI/IDE event schemas.
- **Retrieval & Benchmarks:** Add realistic multi-domain benchmark suites to `scripts/benchmark.mjs`.
- **SDKs & Frameworks:** Improve `sdks/typescript/` and `sdks/python/` (LangGraph, CrewAI, AutoGen, PydanticAI).
- **Self-Hosting Guides:** Add tested templates under `deploy/` (Kubernetes Helm, Coolify, Render, Dokploy).

## Pull Request Guidelines

1. Keep changes focused on a single feature or bug fix.
2. Never commit `.env` files, database binaries (`data/*.db`), or real API keys.
3. Preserve server-side key isolation (never expose provider API keys to browser code).
4. Include before/after notes or benchmark numbers when changing retrieval or token-packing logic.

## License

By contributing to AnchorGraph, you agree that your contributions will be licensed under the GNU Affero General Public License v3.0 (AGPL-3.0).
