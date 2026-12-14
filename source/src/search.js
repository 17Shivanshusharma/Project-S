// S's web search, done from the browser with no server of its own.
// Three searches run AT THE SAME TIME, each with a short time limit, and S uses whatever comes back:
//   1. Google Search through the user's own Gemini key (Gemini "grounding"), when the key allows it.
//   2. Web results (like a Google results page: titles, links, snippets) from DuckDuckGo, with Bing
//      as backup, read through a free page reader (r.jina.ai). No key needed. If the user has their
//      own S server (Cloudflare Worker), it fetches the results itself, which is more reliable.
//   3. Wikipedia (free, always works from any browser).
// Every result carries its source links so S can show them under the answer.

const GOOGLE_OFF_KEY = "s-ai:google-search-off-until";
const READER = "https://r.jina.ai/";
const TIME = { google: 12000, web: 9000, wiki: 7000, page: 15000 }; // ms; a slow source is skipped, not waited for

export const WEB_TOOLS = [
  {
    name: "web_search",
    description:
      "Search the web for current or factual information (news, recent events, prices, people, places, dates, facts you are not sure about). Returns short findings with numbered sources. Search again with different words if results are weak.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "What to search for, in English works best" } },
      required: ["query"],
    },
  },
  {
    name: "read_webpage",
    description: "Open a web page by its URL and read its text. Use it for links the user gives, or to read a source in more detail. Call it once per page.",
    parameters: {
      type: "object",
      properties: { url: { type: "string", description: "Full URL starting with http:// or https://" } },
      required: ["url"],
    },
  },
];

const googleOff = () => {
  try {
    return Date.now() < +(localStorage.getItem(GOOGLE_OFF_KEY) || 0);
  } catch {
    return false;
  }
};
const turnGoogleOff = () => {
  try {
    localStorage.setItem(GOOGLE_OFF_KEY, String(Date.now() + 6 * 3600 * 1000)); // try again after 6 hours
  } catch {}
};

const cut = (t, n) => (t.length > n ? t.slice(0, n) + "…" : t);

// A signal that stops after `ms`, or when the outer one (the Stop button) stops.
function limit(outer, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException("Timed out", "TimeoutError")), ms);
  const stop = () => ctrl.abort(outer.reason);
  if (outer?.aborted) stop();
  else outer?.addEventListener("abort", stop, { once: true });
  return {
    signal: ctrl.signal,
    done: () => (clearTimeout(timer), outer?.removeEventListener("abort", stop)),
  };
}
async function timed(outer, ms, fn) {
  const l = limit(outer, ms);
  try {
    return await fn(l.signal);
  } finally {
    l.done();
  }
}

// Google Search via the user's Gemini key. Returns null if it isn't available on their key.
async function googleSearch(query, geminiKey, model, signal) {
  if (!geminiKey || googleOff()) return null;
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `Search Google and report the key facts about: ${query}\nGive dates and numbers exactly as the sources say. Be concise.` }] }],
        tools: [{ googleSearch: {} }],
        generationConfig: { thinkingConfig: { thinkingLevel: "low" }, maxOutputTokens: 1500 },
      }),
    });
  } catch {
    return null;
  }
  if (!res.ok) {
    if ([400, 403, 429].includes(res.status)) turnGoogleOff();
    return null;
  }
  const body = await res.json().catch(() => null);
  const cand = body?.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
  const sources = (cand?.groundingMetadata?.groundingChunks || [])
    .map((c) => c.web)
    .filter((w) => w?.uri)
    .map((w) => ({ title: w.title || w.domain || w.uri, url: w.uri }));
  if (!text) return null;
  return { text, sources };
}

// Search pages wrap result links in redirects; get the real address back.
export function realUrl(href) {
  try {
    const u = new URL(href, "https://duckduckgo.com");
    if (/duckduckgo\.com$/.test(u.hostname) && u.pathname.startsWith("/l/")) return u.searchParams.get("uddg") || null;
    if (/bing\.com$/.test(u.hostname) && u.pathname.startsWith("/ck/")) {
      const v = (u.searchParams.get("u") || "").replace(/^a1/, "").replace(/-/g, "+").replace(/_/g, "/");
      const out = atob(v + "=".repeat((4 - (v.length % 4)) % 4));
      return /^https?:\/\//.test(out) ? out : null;
    }
    return u.href;
  } catch {
    return null;
  }
}
const SKIP_HOST = /(^|\.)(duckduckgo\.com|bing\.com|microsoft\.com|msn\.com|jina\.ai|go\.microsoft\.com)$/;
const clean = (t) =>
  t
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_#>`|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Turn a search results page (as Markdown from the reader) into [{title, url, snippet}].
// On these pages one result is several links to the same address (title, address, snippet),
// so the text up to the next DIFFERENT result becomes the snippet.
export function parseResults(md, max = 6) {
  const re = /(?<!!)\[([^\]\n]{4,300})\]\((https?:\/\/[^)\s]+|\/\/[^)\s]+|\/l\/\?[^)\s]+)\)/g;
  const links = [];
  for (const m of md.matchAll(re)) {
    const url = realUrl(m[2].startsWith("//") ? "https:" + m[2] : m[2]);
    if (!url || !/^https?:\/\//.test(url)) continue;
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      continue;
    }
    if (SKIP_HOST.test(host)) continue;
    links.push({ title: clean(m[1]), url, host, key: url.replace(/[#?].*$/, "").replace(/\/$/, ""), start: m.index, end: m.index + m[0].length });
  }
  const out = [];
  const seen = new Set();
  for (let i = 0; i < links.length && out.length < max; i++) {
    const l = links[i];
    if (seen.has(l.key)) continue;
    if (l.title.length < 4 || /^(next|previous|more results|feedback|images?|videos?|news|maps|settings)$/i.test(l.title)) continue;
    seen.add(l.key);
    let j = i + 1;
    while (j < links.length && links[j].key === l.key) j++;
    const stop = j < links.length ? links[j].start : Math.min(md.length, l.end + 700);
    let snippet = clean(md.slice(l.end, stop));
    // Drop the address line (e.g. "en.wikipedia.org/wiki/Taj_Mahal") that pages show under the title.
    snippet = snippet.replace(new RegExp("^(https?://)?(www\\.)?" + l.host.replace(/^www\./, "").replace(/\./g, "\\.") + "\\S*\\s*"), "").trim();
    out.push({ title: l.title, url: l.url, snippet: cut(snippet, 300) });
  }
  return out;
}

async function readerResults(searchUrl, signal) {
  const res = await fetch(READER + searchUrl, { signal, headers: { Accept: "text/plain" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return parseResults(await res.text());
}

// Web results like a Google results page. Through the user's own server when they have one.
async function webResults(query, signal, server) {
  if (server) {
    try {
      const res = await fetch(`${server.replace(/\/+$/, "")}/search?q=${encodeURIComponent(query)}`, { signal });
      const j = res.ok ? await res.json() : null;
      if (j?.results?.length) return { results: j.results.slice(0, 6), engine: j.engine || "Web" };
    } catch (e) {
      if (signal.aborted) throw e;
    }
  }
  const q = encodeURIComponent(query);
  // DuckDuckGo first, Bing as backup: both asked at once, the first useful answer wins.
  const tries = [
    readerResults(`https://html.duckduckgo.com/html/?q=${q}`, signal).then((r) => ({ results: r, engine: "DuckDuckGo" })),
    readerResults(`https://www.bing.com/search?q=${q}&setlang=en`, signal).then((r) => ({ results: r, engine: "Bing" })),
  ];
  return await Promise.any(tries.map((p) => p.then((x) => (x.results.length >= 2 ? x : Promise.reject(new Error("few results"))))));
}

// Free and always reachable: Wikipedia.
async function wikipediaSearch(query, signal) {
  const api = "https://en.wikipedia.org/w/api.php?format=json&origin=*&";
  const found = await fetch(api + new URLSearchParams({ action: "query", list: "search", srsearch: query, srlimit: "4" }), { signal }).then((r) => r.json());
  const hits = (found?.query?.search || []).slice(0, 4);
  if (!hits.length) return [];
  // Snippets come with the search; the longer intros are a bonus if they arrive in time.
  const ex = await fetch(api + new URLSearchParams({ action: "query", prop: "extracts", exintro: "1", explaintext: "1", exlimit: "3", titles: hits.slice(0, 3).map((h) => h.title).join("|") }), { signal })
    .then((r) => r.json())
    .catch(() => null);
  const extracts = Object.values(ex?.query?.pages || {});
  return hits.map((h) => ({
    title: `${h.title} – Wikipedia`,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
    snippet: cut((extracts.find((p) => p.title === h.title)?.extract || h.snippet.replace(/<[^>]+>/g, "")).trim(), 900),
  }));
}

// Search Google, the web and Wikipedia together. Takes at most ~12 seconds. Never throws
// (except when the user presses Stop); returns a message instead.
export async function webSearch(query, { geminiKey, model, signal, server } = {}) {
  query = String(query || "").trim();
  if (!query) return { text: "Error: empty search.", sources: [], engines: [] };
  const [g, w, wiki] = await Promise.allSettled([
    timed(signal, TIME.google, (s) => googleSearch(query, geminiKey, model, s)),
    timed(signal, TIME.web, (s) => webResults(query, s, server)),
    timed(signal, TIME.wiki, (s) => wikipediaSearch(query, s)),
  ]);
  if (signal?.aborted) throw new DOMException("Stopped", "AbortError");

  const sources = [];
  const parts = [];
  const engines = [];
  const add = (src) => (sources.push(src), sources.length);
  if (g.status === "fulfilled" && g.value) {
    engines.push("Google");
    const nums = g.value.sources.map((s) => add(s));
    parts.push(`GOOGLE SEARCH (summary):\n${g.value.text}` + (nums.length ? `\n(Google's sources: ${nums.map((n) => `[${n}]`).join(" ")})` : ""));
  }
  if (w.status === "fulfilled" && w.value?.results?.length) {
    engines.push(w.value.engine);
    const lines = w.value.results.map((r) => `[${add({ title: r.title, url: r.url })}] ${r.title}${r.snippet ? ": " + r.snippet : ""}`);
    parts.push(`WEB RESULTS (${w.value.engine}):\n${lines.join("\n")}`);
  }
  if (wiki.status === "fulfilled" && wiki.value?.length) {
    engines.push("Wikipedia");
    const lines = wiki.value.map((r) => `[${add({ title: r.title, url: r.url })}] ${r.title}: ${r.snippet}`);
    parts.push(`WIKIPEDIA:\n${lines.join("\n\n")}`);
  }
  if (!parts.length) {
    return {
      text: "Error: web search isn't reachable right now (check the internet). Answer from your own knowledge and say it may be out of date.",
      sources: [],
      engines,
    };
  }
  return { text: `(Searched: ${engines.join(" + ")})\n\n` + parts.join("\n\n"), sources, engines };
}

// Read any page as plain text through a free reader service.
export async function readWebpage(url, signal) {
  url = String(url || "").trim();
  if (!/^https?:\/\//i.test(url)) return { text: "Error: give a full URL starting with https://", sources: [] };
  try {
    const res = await timed(signal, TIME.page, (s) => fetch(READER + url, { signal: s, headers: { Accept: "text/plain" } }).then(async (r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    }));
    let text = res;
    const title = (text.match(/^Title:\s*(.+)$/m) || [])[1] || url;
    text = cut(text, 15000);
    return { text, sources: [{ title, url }] };
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e?.name === "TimeoutError" || e?.name === "AbortError") e = new Error("took too long");
    return { text: `Error: couldn't open ${url} (${e.message}). The site may block readers; try another source.`, sources: [{ title: url, url }] };
  }
}
