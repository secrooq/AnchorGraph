/**
 * AnchorGraph Cloudflare Worker Edge Gateway
 *
 * Exposes a self-hosted AnchorGraph server (Docker VPS, Cloudflare Tunnel,
 * Fly.io, Railway, or Cloudflare Containers) over Cloudflare's global HTTPS edge.
 *
 * Security model:
 *   - Always strips client-spoofable identity headers (X-AnchorGraph-User).
 *   - Requires `Authorization: Bearer <token>` on `/mcp` at the edge and delegates
 *     per-user SHA-256 token verification (`ag_tok_*`, session tokens, or `MCP_API_TOKEN`)
 *     to the AnchorGraph origin server so scoped user tokens work without sharing one static key.
 *   - Optionally enforces `EDGE_PROXY_SECRET` if configured in Cloudflare Worker secrets.
 */

interface Env {
  ANCHORGRAPH_ORIGIN?: string;
  ALLOWED_ORIGINS?: string;
  EDGE_PROXY_SECRET?: string;
}

function buildCorsHeaders(env: Env, requestOrigin: string | null): Headers {
  const headers = new Headers();
  const allowed = (env.ALLOWED_ORIGINS || '*').trim();
  if (allowed === '*') {
    headers.set('Access-Control-Allow-Origin', '*');
  } else if (
    requestOrigin &&
    allowed
      .split(',')
      .map((s) => s.trim())
      .includes(requestOrigin)
  ) {
    headers.set('Access-Control-Allow-Origin', requestOrigin);
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-MCP-Client, X-Audit-Reason'
  );
  return headers;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = buildCorsHeaders(env, request.headers.get('Origin'));

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const originRaw = (env.ANCHORGRAPH_ORIGIN || '').trim();
    if (!originRaw) {
      return new Response(
        JSON.stringify({
          error:
            'ANCHORGRAPH_ORIGIN secret is not configured. Run `npx wrangler secret put ANCHORGRAPH_ORIGIN` pointing to your AnchorGraph HTTPS origin or Cloudflare Tunnel.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json', ...Object.fromEntries(cors) } }
      );
    }

    let originUrl: URL;
    try {
      originUrl = new URL(originRaw);
      if (originUrl.protocol !== 'https:' && originUrl.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      return new Response(JSON.stringify({ error: 'Invalid ANCHORGRAPH_ORIGIN URL.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...Object.fromEntries(cors) },
      });
    }

    const reqUrl = new URL(request.url);

    // Require Bearer token presence at the edge for /mcp before forwarding to origin SHA-256 auth
    if (reqUrl.pathname.startsWith('/mcp')) {
      const auth = (request.headers.get('Authorization') || '').trim();
      if (!auth.startsWith('Bearer ') || auth.length < 16) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32001,
              message: 'Unauthorized: Missing Authorization: Bearer token.',
            },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json', ...Object.fromEntries(cors) } }
        );
      }
    }

    const targetUrl = new URL(`${reqUrl.pathname}${reqUrl.search}`, originUrl);
    const forwardedHeaders = new Headers(request.headers);
    // Strip spoofable client identity headers at the edge (defense in depth)
    forwardedHeaders.delete('X-AnchorGraph-User');
    forwardedHeaders.delete('X-AnchorGraph-Session');
    forwardedHeaders.set('X-Forwarded-Host', reqUrl.host);
    forwardedHeaders.set('X-Forwarded-Proto', reqUrl.protocol.replace(':', ''));
    if (env.EDGE_PROXY_SECRET && env.EDGE_PROXY_SECRET.trim()) {
      forwardedHeaders.set('X-AnchorGraph-Edge-Proxy', env.EDGE_PROXY_SECRET.trim());
    }

    const upstream = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: forwardedHeaders,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    });

    const outHeaders = new Headers(upstream.headers);
    for (const [k, v] of cors.entries()) {
      outHeaders.set(k, v);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  },
};
