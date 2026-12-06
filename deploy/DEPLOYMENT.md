# Deploying AnchorGraph (Cloudflare, Docker, VPS, Fly.io, Railway & Custom Hosting)

AnchorGraph runs as a single Node 22+ container with an embedded SQLite WAL knowledge graph (`./data/anchorgraph.db`)—requiring zero external vector databases or Neo4j clusters.

---

## 1. Cloudflare Deployment

### Option A: Cloudflare Containers (Full Stack on Cloudflare)
1. Enable Cloudflare Containers on your account and uncomment the `[[containers]]` section in `wrangler.toml`.
2. Set your chosen AI provider key (optional) and MCP token:
   ```bash
   npx wrangler secret put MCP_API_TOKEN
   npx wrangler secret put OPENAI_API_KEY   # or GEMINI_API_KEY, GROQ_API_KEY, CLOUDFLARE_API_TOKEN, etc.
   npx wrangler deploy
   ```

### Option B: Cloudflare Workers Edge Gateway + Cloudflare Tunnel (`cloudflared`)
Run AnchorGraph on any machine or mini-VPS with local SQLite persistence, expose it securely with zero open firewall ports via Cloudflare Tunnel, and front it with `deploy/cloudflare-worker.ts`:

```bash
# 1. Start AnchorGraph locally or on your server
docker compose up -d

# 2. Expose via Cloudflare Tunnel (gives you a private HTTPS origin)
cloudflared tunnel --url http://localhost:3000

# 3. Deploy the Cloudflare Worker edge gateway (CORS + Bearer token auth)
npx wrangler secret put ANCHORGRAPH_ORIGIN
npx wrangler secret put MCP_API_TOKEN
npx wrangler deploy
```

---

## 2. Custom Self-Hosting (Docker / VPS / Coolify / Dokploy)

```bash
git clone https://github.com/secrooq/AnchorGraph.git
cd AnchorGraph
cp .env.example .env
# Edit .env with your preferred AI provider key (or leave blank for zero-key SQLite mode) + MCP_API_TOKEN
docker compose up -d
```

Place behind Caddy, Nginx, or Traefik for automatic TLS:

```caddyfile
memory.yourdomain.com {
  reverse_proxy 127.0.0.1:3000
}
```

---

## 3. Managed Container Hosts (Fly.io, Railway, Render)

AnchorGraph ships a production multi-stage `Dockerfile` listening on `PORT` (default `3000`).
Mount a persistent volume at `/app/data` so `./data/anchorgraph.db` persists across deploys, and set your chosen AI provider key + `MCP_API_TOKEN` in the platform's environment variables.
