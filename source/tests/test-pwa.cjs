// Installable app + offline: service worker, manifest, icons, opening old chats with no internet.
const path = require("path");
const { serve, mockGemini, openApp, load, checker, chromium } = require("./helpers.cjs");
const check = checker("Offline / PWA");

(async () => {
  const site = await serve();
  const browser = await chromium.launch();
  const ctx = await openApp(browser, site.url);
  await mockGemini(ctx, { answer: () => "Newton ka pehla law: inertia.", json: () => JSON.stringify({ title: "Newton", cards: [{ q: "First law?", a: "Inertia" }] }) });
  const page = await ctx.newPage();
  const errors = await load(page, site.url);

  // Manifest + icons (fetched like the browser would, from the page's links)
  const links = await page.evaluate(() => ({ manifest: document.querySelector('link[rel="manifest"]').href, apple: document.querySelector('link[rel="apple-touch-icon"]').href }));
  const m = await (await fetch(links.manifest)).json();
  const icons = await Promise.all(
    m.icons.map(async (i) => {
      const buf = Buffer.from(await (await fetch(new URL(i.src, links.manifest))).arrayBuffer());
      return { size: `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`, want: i.sizes, purpose: i.purpose }; // PNG header
    }),
  );
  check("manifest: name, standalone, start_url", m.short_name === "Project S" && m.display === "standalone" && m.start_url === "./");
  check("icons load at the right size (192, 512, maskable)", icons.length === 3 && icons.every((i) => i.size === i.want) && icons.some((i) => i.purpose === "maskable"), JSON.stringify(icons));
  check("apple-touch-icon for iPhone", (await fetch(links.apple)).ok);

  // Service worker
  await page.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith("s-app-")), null, { timeout: 15000 });
  check("service worker active + app cached", !!(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active)));

  const cdp = await ctx.newCDPSession(page);
  const inst = await cdp.send("Page.getInstallabilityErrors");
  check("Chrome says the app is installable", inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));
  await cdp.detach();

  // Make a chat and a deck while online
  await page.fill("#input", "Newton ka pehla law?");
  await page.click("#send");
  await page.waitForSelector(".msg.assistant .act-btn", { timeout: 10000 });
  await page.evaluate(() => document.getElementById("nav-study").click());
  await page.click("#study-new");
  await page.waitForTimeout(300);
  await page.selectOption("#sd-source", "chat");
  await page.click("#sd-go");
  await page.waitForSelector(".fcard", { timeout: 10000 });

  // Go offline and reload: the app still opens
  await page.reload(); // this load is controlled by the service worker and refreshes the cache
  await page.waitForTimeout(500);
  await ctx.setOffline(true);
  const resp = await page.reload().catch((e) => e);
  check("app opens with no internet", !(resp instanceof Error) && (await page.title()).includes("Project S"), resp instanceof Error ? resp.message : "");
  await page.evaluate(() => document.getElementById("intro")?.click());
  await page.waitForTimeout(800);
  check("📴 Offline pill shown", await page.isVisible("#net-pill"));
  const items = await page.$$eval("#chat-list .chat-item a", (a) => a.map((x) => x.textContent));
  check("old chats listed offline", items.length === 1, items.join());
  await page.evaluate(() => document.querySelector("#chat-list .chat-item a").click());
  await page.waitForTimeout(400);
  check("old chat opens offline with its answer", (await page.textContent("#messages")).includes("inertia"));
  await page.fill("#input", "Second law?");
  await page.click("#send");
  await page.waitForTimeout(300);
  check("sending offline gives a clear message, typed text kept", (await page.textContent("#toast")).includes("Internet nahi hai") && (await page.inputValue("#input")) === "Second law?");
  await page.evaluate(() => document.getElementById("nav-study").click());
  await page.waitForTimeout(300);
  check("Study tools work offline (deck listed)", (await page.textContent("#study-body")).includes("Newton"));
  await page.click(".study-item >> text=▶ Revise");
  await page.waitForTimeout(300);
  check("flashcard review opens offline", (await page.textContent("#study-body")).includes("First law?") || (await page.textContent("#study-body")).includes("practice"));
  // Back online
  await ctx.setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.waitForTimeout(200);
  check("pill hides when back online", await page.isHidden("#net-pill"));

  // File version (opened from the phone's files): no service worker, no errors
  const fctx = await openApp(browser, site.url);
  const fpage = await fctx.newPage();
  const ferr = await load(fpage, "file://" + path.resolve(__dirname, "../out/S.html"));
  check("opened as a file: still works, no errors", ferr.length === 0 && (await fpage.title()).includes("Project S"), ferr.join(" | "));
  check("install button hidden when the browser makes no install offer", await page.isHidden("#install-app"));
  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  site.close();
  check.done();
})();
