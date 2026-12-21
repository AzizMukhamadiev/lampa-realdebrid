/**
 * Lampa Real-Debrid API relay
 * Deploy as a Cloudflare Worker. No Real-Debrid tokens are stored here.
 */
const RD_ORIGIN = "https://api.real-debrid.com";
const ALLOWED = [
  /^\/oauth\/v2\/(device\/code|device\/credentials|token)$/,
  /^\/rest\/1\.0\/user$/,
  /^\/rest\/1\.0\/torrents$/,
  /^\/rest\/1\.0\/torrents\/addMagnet$/,
  /^\/rest\/1\.0\/torrents\/info\/[A-Za-z0-9_-]+$/,
  /^\/rest\/1\.0\/torrents\/selectFiles\/[A-Za-z0-9_-]+$/,
  /^\/rest\/1\.0\/unrestrict\/link$/
];

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "*";
    const headers = cors(origin);

    if (request.method === "GET" && url.pathname === "/") {\n      return new Response(JSON.stringify({ name: "Lampa Real-Debrid relay", status: "ok" }), {\n        status: 200, headers: { ...headers, "Content-Type": "application/json" }\n      });\n    }\n\n    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (!["GET", "POST"].includes(request.method)) {
      return new Response("Method not allowed", { status: 405, headers });
    }

    if (!ALLOWED.some(pattern => pattern.test(url.pathname))) {
      return new Response("Path not allowed", { status: 404, headers });
    }

    const upstream = new URL(url.pathname + url.search, RD_ORIGIN);
    const forwardHeaders = new Headers();
    const authorization = request.headers.get("Authorization");
    const contentType = request.headers.get("Content-Type");
    if (authorization) forwardHeaders.set("Authorization", authorization);
    if (contentType) forwardHeaders.set("Content-Type", contentType);

    try {
      const upstreamResponse = await fetch(upstream.toString(), {
        method: request.method,
        headers: forwardHeaders,
        body: request.method === "POST" ? await request.arrayBuffer() : undefined,
        redirect: "manual"
      });

      const responseHeaders = new Headers(headers);
      const upstreamType = upstreamResponse.headers.get("Content-Type");
      if (upstreamType) responseHeaders.set("Content-Type", upstreamType);
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: responseHeaders
      });
    } catch (_) {
      return new Response(JSON.stringify({ error: "Upstream request failed" }), {
        status: 502,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }
  }
};
