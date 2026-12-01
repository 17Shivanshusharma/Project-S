// 🩺 S check in Settings: runs on the device and reports each part. Gemini is a mock here.
const { serve, mockGemini, openApp, load, checker, chromium } = require("./helpers.cjs");
const check = checker("S check");

(async () => {
  const site = await serve();
  const browser = await chromium.launch();
  const ctx = await openApp(browser, site.url);
  await mockGemini(ctx, { json: () => JSON.stringify({ title: "Photosynthesis", cards: [{ q: "Where?", a: "Chloroplast" }, { q: "Makes?", a: "Glucose" }] }) });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await ctx.newPage();
  const errors = await load(page, site.url);
  await page.waitForTimeout(1000); // let the service worker install
  await page.evaluate(() => document.getElementById("open-settings").click());
  await page.click("#run-check");
  await page.waitForSelector("#copy-check:not([hidden])", { timeout: 30000 });
  const lines = await page.$$eval("#check-list li", (l) => l.map((x) => x.textContent));
  const line = (re) => lines.find((l) => re.test(l)) || "";
  console.log(lines.join("\n"));
  check("browser line", /✅ Browser: Chrome/.test(line(/Browser/)));
  check("storage works", /✅ Storage/.test(line(/Storage/)));
  check("offline mode ready", /✅ Offline mode/.test(line(/Offline mode/)));
  check("key test ran", /✅ Gemini key/.test(line(/Gemini key/)));
  check("real-answer step got 56", /✅ Asli jawab.*56/.test(line(/Asli jawab/)));
  check("flashcards JSON step", /✅ Flashcards banana.*2 cards/.test(line(/Flashcards/)));
  check("web search step", /Web search/.test(line(/Web search/)));
  check("sync shown as optional", /➖ Cloud sync/.test(line(/Cloud sync/)));
  await page.click("#copy-check");
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check("report copied, no key inside", clip.includes("Project S check") && !clip.includes("AIzaTEST"));

  // Bad key: clear ❌, and the run still finishes
  await ctx.unroute("https://generativelanguage.googleapis.com/**");
  await ctx.route("https://generativelanguage.googleapis.com/**", (r) => r.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: 400, message: "API key not valid. Please pass a valid API key." } }) }));
  await page.click("#run-check");
  await page.waitForFunction(() => !document.getElementById("run-check").disabled && document.querySelectorAll("#check-list li").length > 5, null, { timeout: 30000 });
  const bad = await page.$$eval("#check-list li", (l) => l.map((x) => x.textContent).join("\n"));
  check("bad key → ❌ on key + answer lines", /❌ Gemini key/.test(bad) && /❌ Asli jawab/.test(bad), bad);
  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  site.close();
  check.done();
})();
