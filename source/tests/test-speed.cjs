// Speed, search and mic checks (all servers are mocks):
//  - web search asks Google (Gemini grounding), web results (DuckDuckGo / Bing via reader) and Wikipedia at the same time
//  - a slow source is skipped after a few seconds instead of making the answer wait
//  - several tool calls run in parallel; Gemini gets a low thinking level in everyday modes
//  - the maths engine doesn't make every answer wait again after it failed to download
//  - mic: when the browser gives no microphone, S shows help (keyboard mic / live link) instead of doing nothing
const { serve, openApp, load, checker, chromium } = require("./helpers.cjs");
const check = checker("Speed + search + mic");

const sse = (chunks) => chunks.map((c) => "data: " + JSON.stringify(c) + "\n\n").join("");
const callSSE = (calls) => sse([{ candidates: [{ content: { role: "model", parts: calls.map((c) => ({ functionCall: c })) } }] }, { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] }]);
const textSSE = (text) => sse([{ candidates: [{ content: { role: "model", parts: [{ text }] } }] }, { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] }]);

const DUCK_MD = `Title: taj mahal at DuckDuckGo

## [Taj Mahal - Wikipedia](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FTaj_Mahal&rut=abc)
[en.wikipedia.org/wiki/Taj_Mahal](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FTaj_Mahal&rut=abc)
[The **Taj Mahal** is an ivory-white marble mausoleum in Agra, built 1631 to 1648.](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FTaj_Mahal&rut=abc)

## [Taj Mahal | History, Location, & Facts | Britannica](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.britannica.com%2Ftopic%2FTaj-Mahal&rut=def)
[www.britannica.com/topic/Taj-Mahal](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.britannica.com%2Ftopic%2FTaj-Mahal&rut=def)
[Shah Jahan built it for his wife Mumtaz Mahal.](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.britannica.com%2Ftopic%2FTaj-Mahal&rut=def)

[Next](https://duckduckgo.com/html/?q=taj&s=10)
`;
const BING_MD = `Title: taj mahal - Search

## [Taj Mahal Official Site](https://www.bing.com/ck/a?!&&p=1&u=a1${Buffer.from("https://www.tajmahal.gov.in/").toString("base64url")}&ntb=1)
Tickets and timings for the Taj Mahal.

## [Taj Mahal travel guide](https://www.bing.com/ck/a?!&&p=2&u=a1${Buffer.from("https://travel.example.com/taj").toString("base64url")}&ntb=1)
How to visit Agra.
`;

async function setup(browser, url, { wikiDelay = 0, duck = "ok", grounding = "ok", thinking400 = false, answerFor, log = [] } = {}) {
  const ctx = await openApp(browser, url, { settings: { geminiKey: "AIzaTEST-KEY-123", provider: "gemini", mode: "normal", alwaysSources: false, webSearch: true, sympy: true } });
  await ctx.route("https://generativelanguage.googleapis.com/**", async (route) => {
    const req = route.request();
    const u = req.url();
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    log.push({ url: u, body, at: Date.now() });
    if (req.method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ models: [] }) });
    if (u.includes(":streamGenerateContent")) {
      if (thinking400 && body.generationConfig?.thinkingConfig)
        return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: 400, message: "Thinking level is not supported for this model." } }) });
      const last = body.contents.at(-1).parts;
      const res = answerFor(body, last);
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: res.calls ? callSSE(res.calls) : textSSE(res.text) });
    }
    if (body.tools?.[0]?.googleSearch) {
      if (grounding !== "ok") return route.fulfill({ status: 429, contentType: "application/json", body: "{}" });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "Google says: Taj Mahal is in Agra, completed in 1653." }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://vertexaisearch.example/redirect/1", title: "unesco.org" } }] } }] }),
      });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "Mock Title" }] } }] }) });
  });
  await ctx.route("https://en.wikipedia.org/**", async (r) => {
    if (wikiDelay) await new Promise((res) => setTimeout(res, wikiDelay));
    const u = new URL(r.request().url());
    if (u.searchParams.get("list") === "search")
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { search: [{ title: "Taj Mahal", snippet: "mausoleum in <b>Agra</b>" }] } }) }).catch(() => {});
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ query: { pages: { 1: { title: "Taj Mahal", extract: "The Taj Mahal is a mausoleum on the Yamuna." } } } }) }).catch(() => {});
  });
  await ctx.route("https://r.jina.ai/**", (r) => {
    const target = r.request().url().slice("https://r.jina.ai/".length);
    if (target.includes("duckduckgo.com")) return duck === "ok" ? r.fulfill({ status: 200, contentType: "text/plain", body: DUCK_MD }) : r.fulfill({ status: 503, body: "busy" });
    if (target.includes("bing.com")) return r.fulfill({ status: 200, contentType: "text/plain", body: BING_MD });
    return r.fulfill({ status: 200, contentType: "text/plain", body: "Title: Page\n\nPage text." });
  });
  return ctx;
}

const toolOutputs = (body) => body.contents.at(-1).parts.filter((p) => p.functionResponse).map((p) => p.functionResponse.response.output);

async function ask(page, q, timeout = 30000) {
  const t0 = Date.now();
  await page.fill("#input", q);
  await page.click("#send");
  await page.waitForSelector(".msg.assistant .act-btn", { timeout });
  return (Date.now() - t0) / 1000;
}

(async () => {
  const site = await serve();
  const browser = await chromium.launch();
  const allErrors = [];

  // 1. Google + web + Wikipedia together, sources numbered under the answer
  {
    const log = [];
    let seenOutput = "";
    const ctx = await setup(browser, site.url, {
      log,
      answerFor: (body, last) => {
        if (last.some((p) => p.functionResponse)) {
          seenOutput = toolOutputs(body).join("\n");
          return { text: "Taj Mahal Agra mein hai [1] [2]." };
        }
        return { calls: [{ name: "web_search", args: { query: "taj mahal" } }] };
      },
    });
    const page = await ctx.newPage();
    allErrors.push(...(await load(page, site.url)));
    await ask(page, "Taj Mahal kab bana?");
    check("search used Google (Gemini grounding)", seenOutput.includes("GOOGLE SEARCH") && seenOutput.includes("completed in 1653"));
    check("search used web results (DuckDuckGo)", seenOutput.includes("WEB RESULTS (DuckDuckGo)") && seenOutput.includes("https://www.britannica.com/topic/Taj-Mahal"));
    check("web results have real links + snippets", seenOutput.includes("Shah Jahan built it") && !seenOutput.includes("duckduckgo.com/l/"));
    check("search used Wikipedia too", seenOutput.includes("WIKIPEDIA") && seenOutput.includes("Yamuna"));
    const srcCount = await page.$$eval(".msg.assistant .sources a, .msg.assistant .src-list a, .msg.assistant details a", (a) => a.length).catch(() => 0);
    check("sources listed under the answer", srcCount >= 3 || (await page.textContent(".msg.assistant")).includes("britannica"), String(srcCount));
    const chat = log.find((x) => x.url.includes(":streamGenerateContent"));
    check("normal mode asks Gemini for low thinking (faster)", chat?.body.generationConfig?.thinkingConfig?.thinkingLevel === "low");
    await ctx.close();
  }

  // 2. DuckDuckGo down + Google off → Bing results; slow Wikipedia is skipped, answer still quick
  {
    let seenOutput = "";
    const ctx = await setup(browser, site.url, {
      duck: "down",
      grounding: "off",
      wikiDelay: 30000,
      answerFor: (body, last) => {
        if (last.some((p) => p.functionResponse)) {
          seenOutput = toolOutputs(body).join("\n");
          return { text: "Done." };
        }
        return { calls: [{ name: "web_search", args: { query: "taj mahal tickets" } }, { name: "web_search", args: { query: "taj mahal timings" } }] };
      },
    });
    const page = await ctx.newPage();
    allErrors.push(...(await load(page, site.url)));
    const sec = await ask(page, "Taj Mahal ticket price?");
    check("Bing backup gives web results when DuckDuckGo is down", seenOutput.includes("WEB RESULTS (Bing)") && seenOutput.includes("https://www.tajmahal.gov.in/"));
    check("slow Wikipedia (30 s) skipped, 2 searches in parallel: answer in under 13 s", sec < 13, sec.toFixed(1) + " s");
    await ctx.close();
  }

  // 3. A model that refuses the thinking setting still answers
  {
    const log = [];
    const ctx = await setup(browser, site.url, { thinking400: true, log, answerFor: () => ({ text: "Hello without thinking level." }) });
    const page = await ctx.newPage();
    allErrors.push(...(await load(page, site.url)));
    await page.evaluate(() => document.getElementById("web-toggle")?.click());
    await ask(page, "hi");
    check("thinking-level 400 → asked again without it", (await page.textContent(".msg.assistant")).includes("Hello without thinking level"));
    await ctx.close();
  }

  // 4. Maths engine can't download: the second calculation doesn't wait again
  {
    let rounds = 0;
    const ctx = await setup(browser, site.url, {
      answerFor: (body, last) => {
        if (last.some((p) => p.functionResponse) && ++rounds >= 2) return { text: "Answer by hand: x = 2." };
        return { calls: [{ name: "run_sympy", args: { code: "solve(x+1-3, x)" } }] };
      },
    });
    await ctx.route("https://cdn.jsdelivr.net/**", (r) => r.abort());
    const page = await ctx.newPage();
    allErrors.push(...(await load(page, site.url)));
    const sec = await ask(page, "solve x + 1 = 3", 60000);
    const txt = await page.textContent(".msg.assistant");
    check("maths answer still comes when SymPy can't load", txt.includes("x = 2"));
    check("failed maths engine isn't retried on every step", sec < 20 && txt.includes("isn't available right now"), sec.toFixed(1) + " s");
    await ctx.close();
  }

  // 5. Mic: browser gives no microphone (like a phone file) → help appears, keyboard option works
  const fakeSR = (mode) => `
    class FakeSR { constructor(){ this.lang=""; }
      start(){ window.__srStarts=(window.__srStarts||0)+1;
        ${mode === "silent" ? "" : mode === "denied" ? "setTimeout(()=>{ const e=new Event('error'); e.error='not-allowed'; this.onerror&&this.onerror(e); this.dispatchEvent && 0; this.__fire('error', e); this.__fire('end', new Event('end')); this.onend&&this.onend(); }, 50);" : "setTimeout(()=>{ this.onaudiostart&&this.onaudiostart(); this.onresult&&this.onresult({results:[Object.assign([{transcript:'namaste duniya'}],{isFinal:true})]}); }, 50);"}
      }
      stop(){ setTimeout(()=>{ this.__fire('end', new Event('end')); this.onend&&this.onend(); }, 10); }
      abort(){ this.stop(); }
      addEventListener(t, f){ (this.__l=this.__l||{})[t]=(this.__l[t]||[]).concat(f); }
      __fire(t, e){ for (const f of (this.__l||{})[t]||[]) f(e); }
    }
    window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;`;
  for (const [modeName, label] of [
    ["silent", "silent mic (no error, nothing happens)"],
    ["denied", "mic permission denied"],
  ]) {
    const ctx = await setup(browser, site.url, { answerFor: () => ({ text: "Voice reply." }) });
    await ctx.addInitScript(fakeSR(modeName));
    const page = await ctx.newPage();
    allErrors.push(...(await load(page, site.url)));
    await page.click("#mic");
    await page.waitForTimeout(modeName === "silent" ? 4200 : 600);
    check(`mic help shown: ${label}`, await page.evaluate(() => document.getElementById("mic-help").open));
    await page.click("#mh-kb");
    check(`keyboard option focuses the message box (${modeName})`, await page.evaluate(() => !document.getElementById("mic-help").open && document.activeElement === document.getElementById("input")));
    if (modeName === "silent") {
      await page.click("#voice-mode");
      await page.waitForTimeout(4200);
      check("voice chat: help shown too", await page.evaluate(() => document.getElementById("mic-help").open));
      await page.click("#mh-kb");
      check("voice chat with keyboard mic: S waits for typed/dictated text", await page.evaluate(() => document.getElementById("voice-pill").dataset.state === "keyboard" && !document.getElementById("voice-pill").hidden));
    }
    await ctx.close();
  }
  {
    const ctx = await setup(browser, site.url, { answerFor: () => ({ text: "x" }) });
    await ctx.addInitScript(fakeSR("works"));
    const page = await ctx.newPage();
    allErrors.push(...(await load(page, site.url)));
    await page.click("#mic");
    await page.waitForTimeout(4200);
    check("working mic types the words, no help popup", (await page.inputValue("#input")).includes("namaste duniya") && !(await page.evaluate(() => document.getElementById("mic-help").open)));
    await ctx.close();
  }

  // 6. Intro sound: browsers block sound until a tap, so a button turns it on without skipping the intro
  {
    const ctx = await setup(browser, site.url, { answerFor: () => ({ text: "x" }) });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => allErrors.push(e.message));
    await page.goto(site.url);
    await page.waitForTimeout(500);
    check("intro shows the sound button", (await page.textContent("#intro-sound")).includes("Tap for sound"));
    await page.click("#intro-sound");
    await page.waitForTimeout(300);
    check("tapping it turns sound on and doesn't skip the intro", (await page.textContent("#intro-sound")) === "🔊" && (await page.evaluate(() => !document.getElementById("intro").classList.contains("leaving"))));
    await page.click("#intro-sound");
    check("tapping again mutes and remembers it", await page.evaluate(() => localStorage.getItem("s-ai:intro-muted") === "1"));
    await ctx.close();
  }

  check("no page errors", allErrors.length === 0, allErrors.join(" | "));
  await browser.close();
  site.close();
  check.done();
})();
