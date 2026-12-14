// Project S: optional Gemini proxy for Cloudflare Workers (free plan).
//
// Why: in the normal app, each user's Gemini key is stored in their own browser. With this
// Worker, the key lives on YOUR server (as a secret) and never reaches the phone.
//
// Setup (Hinglish steps in docs/BACKEND.md):
//   1. Cloudflare dashboard → Workers → Create → paste this file → Deploy.
//   2. Settings → Variables → add a SECRET named GEMINI_KEY (your key from aistudio.google.com).
//   3. Add a variable ALLOWED_ORIGINS, e.g. "https://17shivanshusharma.github.io".
//      To use S.html opened from a file on your phone, also add "null" (file:// pages send Origin: null).
//   4. In S: Settings → AI → "Apna server" → paste https://<name>.<you>.workers.dev
//
// What it protects: the key (never sent to the browser), which models can be used, request size,
// and how many requests one IP can make per minute.
// Limits of this simple version (be honest about them):
//   - The rate limit is counted per Worker instance in memory. Cloudflare can run several
//     instances, so it's a soft limit. For a strict limit use Cloudflare's Rate Limiting binding or KV.
//   - Anyone who can load an allowed page can use your quota through it (that's how a public app works).
//     Origin checks stop other websites, not scripts that fake the Origin header.

const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"];
const DEFAULT_MAX_BODY = 20_000_000; // bytes (photos/PDFs are sent as base64)
const DEFAULT_PER_MINUTE = 20;
const hits = new Map(); // ip -> [timestamps]

function list(v, fallback) {
  const out = String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
  return out.length ? out : fallback;
}

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
}

function limited(ip, perMinute, now = Date.now()) {
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  if (list.length >= perMinute) {
    hits.set(ip, list);
    return Math.ceil((60_000 - (now - list[0])) / 1000);
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear(); // keep memory small
  return 0;
}

// Results from DuckDuckGo's plain HTML page: [{title, url, snippet}].
const strip = (t) => t.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
export function parseDuckHtml(html, max = 6) {
  const out = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]+class="result__a"|$)/g;
  for (const m of html.matchAll(re)) {
    let url = m[1].replace(/&amp;/g, "&");
    const u = new URL(url, "https://duckduckgo.com");
    if (u.pathname.startsWith("/l/")) url = u.searchParams.get("uddg") || "";
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com/.test(new URL(url).hostname)) continue;
    const sn = m[3].match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(a|td|div)>/);
    out.push({ title: strip(m[2]).slice(0, 200), url, snippet: sn ? strip(sn[1]).slice(0, 300) : "" });
    if (out.length >= max) break;
  }
  return out;
}

export default {
  async fetch(request, env, ctx, upstream = fetch) {
    const origin = request.headers.get("Origin") || "";
    const allowed = list(env.ALLOWED_ORIGINS, []);
    if (!allowed.includes(origin)) return json(403, { error: { message: "This origin is not allowed to use this server." } });
    const h = cors(origin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: h });

    // GET /search?q=...: web results (title, link, snippet) for S's web search, fetched here on the
    // server so the browser doesn't need a reader service. Needs no key.
    const su = new URL(request.url);
    if (request.method === "GET" && su.pathname === "/search") {
      const ip0 = request.headers.get("CF-Connecting-IP") || "unknown";
      const w0 = limited(ip0, Number(env.PER_MINUTE) || DEFAULT_PER_MINUTE);
      if (w0) return json(429, { error: { message: `Too many requests. Try again in ${w0} seconds.` } }, { ...h, "Retry-After": String(w0) });
      const q = (su.searchParams.get("q") || "").slice(0, 300).trim();
      if (!q) return json(400, { error: { message: "Empty search." } }, h);
      try {
        const res = await upstream("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q), { headers: { "User-Agent": "Mozilla/5.0 (compatible; ProjectS/1.0)", "Accept-Language": "en" } });
        const results = parseDuckHtml(await res.text());
        return json(200, { engine: "DuckDuckGo", results }, h);
      } catch (e) {
        return json(502, { error: { message: "Search failed: " + (e?.message || e) } }, h);
      }
    }
    if (!env.GEMINI_KEY) return json(500, { error: { message: "Server has no GEMINI_KEY secret." } }, h);

    const url = new URL(request.url);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const wait = limited(ip, Number(env.PER_MINUTE) || DEFAULT_PER_MINUTE);
    if (wait) return json(429, { error: { message: `Too many requests. Try again in ${wait} seconds.` } }, { ...h, "Retry-After": String(wait) });

    // GET /v1beta/models: lets the app's "Test" button check the server is up.
    if (request.method === "GET" && url.pathname === "/v1beta/models") {
      return json(200, { models: list(env.MODELS, DEFAULT_MODELS).map((m) => ({ name: "models/" + m })) }, h);
    }

    const m = url.pathname.match(/^\/v1beta\/models\/([\w.-]+):(streamGenerateContent|generateContent)$/);
    if (request.method !== "POST" || !m) return json(404, { error: { message: "Not found." } }, h);
    const [, model, method] = m;
    if (!list(env.MODELS, DEFAULT_MODELS).includes(model)) return json(400, { error: { message: `Model ${model} is not allowed on this server.` } }, h);

    const max = Number(env.MAX_BODY) || DEFAULT_MAX_BODY;
    if (Number(request.headers.get("Content-Length") || 0) > max) return json(413, { error: { message: "Request too large." } }, h);
    const body = await request.arrayBuffer();
    if (body.byteLength > max) return json(413, { error: { message: "Request too large." } }, h);

    const target = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}${method === "streamGenerateContent" ? "?alt=sse" : ""}`;
    const res = await upstream(target, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
      body,
    });
    // Stream Google's answer straight back. The key is never in the response.
    const out = new Headers(h);
    out.set("Content-Type", res.headers.get("Content-Type") || "application/json");
    return new Response(res.body, { status: res.status, headers: out });
  },
};

export const _test = { hits, limited };
