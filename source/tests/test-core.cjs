// Regression checks for the existing chat app after V3 (mock Gemini): chat, reload, regenerate,
// settings, temporary chat, backup + restore (now with Study items), no keys in backups.
const fs = require("fs");
const { serve, mockGemini, openApp, load, checker, chromium } = require("./helpers.cjs");
const check = checker("Core");

(async () => {
  const site = await serve();
  const browser = await chromium.launch();
  const ctx = await openApp(browser, site.url, { context: { acceptDownloads: true } });
  let n = 0;
  await mockGemini(ctx, { answer: () => `Answer number ${++n}: $x = 2$`, json: () => JSON.stringify({ title: "Deck", cards: [{ q: "Q1", a: "A1" }] }) });
  const page = await ctx.newPage();
  const errors = await load(page, site.url);

  await page.fill("#input", "Solve x + 1 = 3");
  await page.click("#send");
  await page.waitForSelector(".msg.assistant .act-btn", { timeout: 10000 });
  check("answer streamed and shown", (await page.textContent(".msg.assistant")).includes("Answer number 1"));
  check("maths rendered", (await page.$$(".msg.assistant .katex")).length > 0);
  await page.waitForTimeout(600);
  check("auto title applied", (await page.textContent("#chat-title")) === "Mock Title");
  await page.click(".regen-btn");
  await page.waitForFunction(() => document.querySelector(".msg.assistant:last-of-type, .msg.assistant")?.textContent.includes("Answer number 2"), null, { timeout: 10000 });
  check("regenerate gives a new answer", (await page.$$(".msg.assistant")).length === 1);
  await page.reload();
  await page.evaluate(() => document.getElementById("intro")?.click());
  await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelector("#chat-list .chat-item a").click());
  await page.waitForTimeout(300);
  check("chat kept after reload", (await page.textContent("#messages")).includes("Answer number 2"));

  // Settings: save keeps keys and doesn't touch sync config
  await page.evaluate(() => localStorage.setItem("s-ai:sync-config", JSON.stringify({ url: "https://abc.supabase.co", anon: "anon-key-xxxxxxxxxxxxxxxxxxxx" })));
  await page.evaluate(() => document.getElementById("open-settings").click());
  await page.selectOption("#set-language", "hinglish");
  await page.click('#settings button[value="save"]');
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem("s-ai:settings")));
  check("settings saved, key kept", st.language === "hinglish" && st.geminiKey === "AIzaTEST-KEY-123");
  check("sync config untouched by settings save", (await page.evaluate(() => localStorage.getItem("s-ai:sync-config"))).includes("abc.supabase.co"));

  // Temporary chat: no streak, not saved
  await page.evaluate(() => localStorage.removeItem("s-ai:streak"));
  await page.evaluate(() => document.getElementById("temp-chat").click());
  await page.fill("#input", "secret question");
  await page.click("#send");
  await page.waitForFunction(() => document.querySelectorAll(".msg.assistant .act-btn").length >= 1 && document.body.textContent.includes("Answer number 3"), null, { timeout: 10000 });
  check("temporary chat doesn't count for the streak", (await page.evaluate(() => localStorage.getItem("s-ai:streak"))) === null);

  // Make a study deck, then backup
  await page.evaluate(() => document.getElementById("nav-study").click());
  await page.click("#study-new");
  await page.waitForTimeout(300);
  await page.selectOption("#sd-source", "text");
  await page.fill("#sd-text", "Enough text to make a deck from, about forces and motion and energy.");
  await page.click("#sd-go");
  await page.waitForSelector(".fcard", { timeout: 10000 });
  await page.evaluate(() => document.getElementById("open-settings").click());
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export-chats")]);
  const file = await dl.path();
  const backup = JSON.parse(fs.readFileSync(file, "utf8"));
  check("backup v7 has chats + study items", backup.version === 7 && backup.chats.length === 1 && backup.study.length === 1);
  const raw = fs.readFileSync(file, "utf8");
  check("backup has no key and no sync login", !raw.includes("AIzaTEST") && !raw.includes("sync-session") && !raw.includes("anon-key"));

  // Restore on a fresh device
  const ctx2 = await openApp(browser, site.url);
  await mockGemini(ctx2);
  const p2 = await ctx2.newPage();
  const e2 = await load(p2, site.url);
  p2.on("dialog", (d) => d.accept());
  await p2.evaluate(() => document.getElementById("open-settings").click());
  await p2.setInputFiles("#import-file", file);
  await p2.waitForTimeout(800);
  await p2.evaluate(() => document.getElementById("settings").close());
  await p2.evaluate(() => document.getElementById("nav-study").click());
  await p2.waitForTimeout(300);
  check("restore brings back the study deck", (await p2.textContent("#study-body")).includes("Deck"));
  check("restore brings back the chat", (await p2.$$("#chat-list .chat-item")).length === 1);
  check("no page errors", errors.length + e2.length === 0, [...errors, ...e2].join(" | "));
  await browser.close();
  site.close();
  check.done();
})();
