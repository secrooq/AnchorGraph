/**
 * AnchorGraph Cloudflare Worker Edge Gateway
 *
 * Exposes your self-hosted AnchorGraph server (Docker VPS, Cloudflare Tunnel,
 * Fly.io, Railway, or Cloudflare Containers) over Cloudflare's global HTTPS
 * edge with zero-latency CORS and optional edge Bearer token enforcement.
 */

interface Env {
  ANCHORGRAPH_ORIGIN?: string;
  MCP_API_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i += 1) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

function buildCorsHeaders(env: Env, requestOrigin: string | null): Headers {
  const headers = new Headers();
  const allowed = (env.ALLOWED_ORIGINS || '*').trim();
  if (allowed === '*') {
    headers.set('Access-Control-Allow-Origin', '*');
  } else if (requestOrigin && allowed.split(',').map((s) => s.trim()).includes(requestOrigin)) {
    headers.set('Access-Control-Allow-Origin', requestOrigin);
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-MCP-Client, X-AnchorGraph-User, X-AnchorGraph-Session'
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

    // Enforce edge Bearer token on /mcp when MCP_API_TOKEN is configured
    const configuredToken = (env.MCP_API_TOKEN || '').trim();
    if (configuredToken && reqUrl.pathname.startsWith('/mcp')) {
      const auth = request.headers.get('Authorization') || '';
      if (!timingSafeEqual(auth, `Bearer ${configuredToken}`)) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32001, message: 'Unauthorized: Missing or invalid Bearer token.' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json', ...Object.fromEntries(cors) } }
        );
      }
    }

    const targetUrl = new URL(`${reqUrl.pathname}${reqUrl.search}`, originUrl);
    const forwardedHeaders = new Headers(request.headers);
    forwardedHeaders.set('X-Forwarded-Host', reqUrl.host);
    forwardedHeaders.set('X-Forwarded-Proto', reqUrl.protocol.replace(':', ''));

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
