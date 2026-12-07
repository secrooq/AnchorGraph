# Contributing to AnchorGraph

Thank you for helping build AnchorGraph! Whether you are improving retrieval accuracy, refining the graph UI, adding verified agent connectors, or expanding the MIT-licensed SDKs, contributions are welcome.

## Local Development Setup

```bash
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
npm install
cp .env.example .env
npm run dev
```

AnchorGraph starts at `http://localhost:3000` with a local SQLite database (`data/anchorgraph.db`) and a one-time First-Run Admin Claim screen (unless `ANCHORGRAPH_ADMIN_PASSWORD` is set in `.env`).

- To load the optional sample dataset on first boot, set `ANCHORGRAPH_SEED_DEMO=true` in `.env` (or launch a non-regulated starter workspace from the **Cost & Governance** tab).
- To test LLM extraction locally without cloud keys, configure `CUSTOM_LLM_BASE_URL=http://localhost:11434/v1` (e.g. Ollama) — or run with zero keys for deterministic SQLite FTS5 BM25 + 128-dim FNV-1a trigram hash cosine (lexical) + 1-hop graph retrieval.

## Verification Checklist Before Opening a PR

Run all five checks locally before pushing:

```bash
npm run lint        # TypeScript type-checking (tsc --noEmit)
npm run build       # Production Vite bundle verification
npm run eval        # 25-question fixed-seed Recall@K, MRR, isolation & HTTP latency eval
npm run benchmark   # Token-reduction & in-process latency benchmark
python3 -m py_compile sdks/python/anchorgraph/__init__.py sdks/python/anchorgraph/client.py
```

## Pull Request Guidelines

1. Keep changes focused on a single feature or bug fix.
2. Never commit `.env` files, database binaries (`data/*.db`), leaked preview URLs, or real API keys.
3. Preserve server-side identity enforcement: derive `userId` and `role` strictly from verified Bearer tokens, never from client-spoofable headers.
4. Only list an agent connector as **Verified** if it has been tested end-to-end against `POST /mcp` with Bearer authentication.
5. Include reproducible `npm run eval` and `npm run benchmark` before/after numbers when modifying retrieval or token-packing logic.

## License

All contributions to AnchorGraph (server, web UI, and TypeScript/Python SDKs under `/sdks/`) are licensed under the **MIT License** (`/LICENSE` and `/sdks/LICENSE-MIT`).
