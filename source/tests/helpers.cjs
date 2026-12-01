// Shared test helpers: a tiny static server for the built app, mocks for Gemini and Supabase,
// and a page opener that skips the intro. AI servers are mocks unless a test says otherwise.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.resolve(__dirname, "..", "out");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };

// Serves the freshly built app the way GitHub Pages serves the repo root.
function serve() {
  const files = {
    "/": path.join(OUT, "S.html"),
    "/index.html": path.join(OUT, "S.html"),
    "/sw.js": path.join(OUT, "sw.js"),
    "/manifest.webmanifest": path.join(ROOT, "manifest.webmanifest"),
  };
  for (const f of fs.readdirSync(path.join(ROOT, "icons"))) files["/icons/" + f] = path.join(ROOT, "icons", f);
  const server = http.createServer((req, res) => {
    const p = files[req.url.split("?")[0]];
    if (!p || !fs.existsSync(p)) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || (p.endsWith("S.html") ? TYPES[".html"] : "application/octet-stream"), "Cache-Control": "no-cache" });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://localhost:${server.address().port}/`, close: () => server.close() })));
}

const sse = (chunks) => chunks.map((c) => "data: " + JSON.stringify(c) + "\n\n").join("");
const geminiText = (text) => sse([{ candidates: [{ content: { role: "model", parts: [{ text }] } }] }, { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] }]);

// Gemini mock. answer(body) returns text for chat answers; json(body) returns the JSON string for Study tools.
async function mockGemini(context, { answer = () => "Mock answer.", json = () => "{}", log = [] } = {}) {
  await context.route("https://generativelanguage.googleapis.com/**", async (route) => {
    const req = route.request();
    const url = req.url();
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    log.push({ url, body });
    if (req.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ models: [{ name: "models/gemini-3.5-flash-lite" }] }) });
    if (url.includes(":streamGenerateContent")) return route.fulfill({ status: 200, contentType: "text/event-stream", body: geminiText(answer(body)) });
    const prompt = (body.contents?.[0]?.parts || []).map((p) => p.text || "").join("\n");
    let text;
    if (body.generationConfig?.responseMimeType === "application/json") text = json(body, prompt);
    else if (/short title/.test(prompt)) text = "Mock Title";
    else if (/7 times 8/.test(prompt)) text = "56";
    else text = "ok";
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) });
  });
  // No real search from tests.
  await context.route("https://en.wikipedia.org/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { search: [] } }) }));
  await context.route("https://r.jina.ai/**", (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "Title: Mock page\n\nMock page text about the Taj Mahal." }));
}

// In-memory Supabase (auth + the s_items table with row level security by user).
function fakeSupabase() {
  const users = new Map(); // email -> {id, password}
  const tokens = new Map(); // access token -> user id
  const refresh = new Map();
  const rows = new Map(); // `${user}|${kind}|${id}` -> row
  let clock = 0;
  const serverAt = () => new Date(Date.UTC(2026, 11, 1) + ++clock * 1000).toISOString().replace("Z", "+00:00");
  const issue = (u) => {
    const at = "at-" + Math.random().toString(36).slice(2);
    const rt = "rt-" + Math.random().toString(36).slice(2);
    tokens.set(at, u.id);
    refresh.set(rt, u);
    return { access_token: at, refresh_token: rt, expires_in: 3600, token_type: "bearer", user: { id: u.id, email: u.email } };
  };
  const log = [];
  async function handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    const json = (status, obj) => route.fulfill({ status, contentType: "application/json", body: obj == null ? "" : JSON.stringify(obj) });
    log.push({ method: req.method(), path: url.pathname + url.search, body });
    if (req.headers()["apikey"] !== "anon-test-key-0123456789abcdef") return json(401, { message: "Invalid API key" });
    const p = url.pathname;
    if (p === "/auth/v1/signup") {
      if (users.has(body.email)) return json(422, { msg: "User already registered" });
      const u = { id: "user-" + (users.size + 1), email: body.email, password: body.password };
      users.set(body.email, u);
      return json(200, issue(u));
    }
    if (p === "/auth/v1/token") {
      if (url.searchParams.get("grant_type") === "password") {
        const u = users.get(body.email);
        if (!u || u.password !== body.password) return json(400, { error: "invalid_grant", error_description: "Invalid login credentials" });
        return json(200, issue(u));
      }
      const u = refresh.get(body.refresh_token);
      if (!u) return json(400, { error_description: "Invalid Refresh Token" });
      refresh.delete(body.refresh_token);
      return json(200, issue(u));
    }
    if (p === "/auth/v1/logout") return json(204, null);
    if (p === "/auth/v1/recover") return json(200, {});
    const uid = tokens.get((req.headers()["authorization"] || "").replace("Bearer ", ""));
    if (!uid) return json(401, { message: "JWT expired" });
    if (p === "/rest/v1/s_items" && req.method() === "POST") {
      for (const r of body) {
        if (r.user_id !== uid) return json(403, { message: "new row violates row-level security policy" });
        rows.set(`${uid}|${r.kind}|${r.id}`, { ...r, server_at: serverAt() });
      }
      return json(201, null);
    }
    if (p === "/rest/v1/s_items" && req.method() === "GET") {
      const gt = (url.searchParams.get("server_at") || "").replace(/^gt\./, "");
      const limit = +url.searchParams.get("limit") || 1000;
      const list = [...rows.values()].filter((r) => r.user_id === uid && (!gt || r.server_at > gt)).sort((a, b) => (a.server_at < b.server_at ? -1 : 1)).slice(0, limit);
      return json(200, list.map(({ user_id, ...r }) => r));
    }
    return json(404, { message: "not found " + p });
  }
  return { url: "https://testproj.supabase.co", anon: "anon-test-key-0123456789abcdef", handle, rows, users, log };
}

async function openApp(browser, baseUrl, { settings = { geminiKey: "AIzaTEST-KEY-123", provider: "gemini" }, context: ctxOpts = {}, init } = {}) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, ...ctxOpts });
  await context.addInitScript(
    ([s, extra]) => {
      if (!localStorage.getItem("s-ai:settings")) localStorage.setItem("s-ai:settings", JSON.stringify({ v2: true, v3: true, v5: true, ...s }));
      if (extra) for (const [k, v] of Object.entries(extra)) if (localStorage.getItem(k) == null) localStorage.setItem(k, v);
    },
    [settings, init],
  );
  return context;
}
async function load(page, url) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.evaluate(() => document.getElementById("intro")?.click());
  await page.waitForFunction(() => !document.getElementById("intro") || getComputedStyle(document.getElementById("intro")).display === "none" || document.getElementById("intro").hidden || !document.getElementById("intro").isConnected, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(300);
  return errors;
}

function checker(name) {
  let pass = 0;
  let fail = 0;
  const check = (label, ok, extra = "") => {
    if (ok) pass++;
    else fail++;
    console.log(`${ok ? "PASS" : "FAIL"} ${label}${extra ? " · " + extra : ""}`);
  };
  check.done = () => {
    console.log(`${name}: ${pass}/${pass + fail} passed`);
    if (fail) process.exitCode = 1;
    return fail;
  };
  return check;
}

module.exports = { serve, mockGemini, fakeSupabase, openApp, load, checker, chromium, geminiText };
