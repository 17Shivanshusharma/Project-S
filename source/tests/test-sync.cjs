// Optional login + cloud sync between two devices, against an in-memory fake Supabase.
const { serve, mockGemini, fakeSupabase, openApp, load, checker, chromium } = require("./helpers.cjs");
const check = checker("Cloud sync");

(async () => {
  const site = await serve();
  const browser = await chromium.launch();
  const sb = fakeSupabase();
  const device = async (name) => {
    const ctx = await openApp(browser, site.url);
    await mockGemini(ctx, { answer: (b) => `Answer from ${name}.`, json: () => JSON.stringify({ title: "Cells", cards: [{ q: "Cell ka powerhouse?", a: "Mitochondria" }] }) });
    await ctx.route(sb.url + "/**", sb.handle);
    const page = await ctx.newPage();
    const errors = await load(page, site.url);
    return { ctx, page, errors };
  };
  const A = await device("A");
  const B = await device("B");
  const settingsOpen = async (p) => {
    await p.evaluate(() => document.getElementById("open-settings").click());
    await p.waitForSelector("#settings[open]");
  };
  const settingsClose = (p) => p.evaluate(() => document.getElementById("settings").close());
  const status = (p) => p.textContent("#sync-status");
  const waitStatus = (p, re) => p.waitForFunction((src) => new RegExp(src).test(document.getElementById("sync-status").textContent), re.source, { timeout: 10000 });

  // Without sync set up, S works as before
  await settingsOpen(A.page);
  check("sync section explains it's optional and not set", await A.page.isVisible("#sync-off-note"));
  check("login form hidden until a server is set", await A.page.isHidden("#sync-account"));
  // Bad server URL refused
  await A.page.fill("#sync-url", "https://evil.example.com");
  await A.page.fill("#sync-anon", sb.anon);
  await A.page.click("#sync-save-server");
  check("only *.supabase.co accepted", (await status(A.page)).includes("supabase.co"));
  await A.page.fill("#sync-url", sb.url);
  await A.page.click("#sync-save-server");
  check("server saved, login form shown", await A.page.isVisible("#sync-out"));
  await settingsClose(A.page);

  // Device A works offline-first: chat, note, memory and a flashcard deck before logging in
  await A.page.fill("#input", "Mitochondria kya hai?");
  await A.page.click("#send");
  await A.page.waitForSelector(".msg.assistant .act-btn", { timeout: 10000 });
  await A.page.waitForTimeout(500);
  // a big PDF in a chat (stays on device A only)
  await A.page.evaluate(() => document.getElementById("new-chat").click());
  await A.page.waitForTimeout(300);
  const bigPdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(900000, 65)]);
  await A.page.setInputFiles("#file-any", { name: "big.pdf", mimeType: "application/pdf", buffer: bigPdf });
  await A.page.waitForSelector("#tray .tray-item");
  await A.page.fill("#input", "Is PDF ka summary do");
  await A.page.waitForTimeout(1300);
  await A.page.click("#send");
  await A.page.waitForFunction(() => document.querySelectorAll(".msg.assistant .act-btn").length >= 2, null, { timeout: 10000 });
  await A.page.evaluate(() => {
    document.getElementById("nav-library").click();
  });
  await A.page.click('#library .lib-tab[data-tab="notes"]');
  await A.page.click("#lib-new-note");
  await A.page.fill("#note-title", "Biology note");
  await A.page.fill("#note-body", "Cell is the basic unit of life.");
  await A.page.click('#note-dlg button[value="save"]');
  // Sign up on A (after adding a memory)
  await settingsOpen(A.page);
  await A.page.fill("#mem-new", "Main class 11 mein hoon");
  await A.page.click("#mem-add");
  await A.page.fill("#sync-email", "student@example.com");
  await A.page.fill("#sync-pass", "123");
  await A.page.click("#sync-signup");
  await waitStatus(A.page, /❌/);
  check("short password refused", (await status(A.page)).includes("6 letters"));
  await A.page.fill("#sync-pass", "secret123");
  await A.page.click("#sync-signup");
  await waitStatus(A.page, /Account ban gaya|Synced|Sync ho/);
  await A.page.waitForTimeout(1500);
  check("A logged in, shows email", (await A.page.textContent("#sync-user")) === "student@example.com");
  check("password box cleared after login", (await A.page.inputValue("#sync-pass")) === "");
  const kinds = [...sb.rows.values()].map((r) => r.kind).sort().join(",");
  check("first sync uploaded chats, note and memory", kinds.includes("chat,chat") && kinds.includes("note") && kinds.includes("memory"), kinds);
  const all = JSON.stringify([...sb.rows.values()]);
  check("no API key in the cloud", !all.includes("AIzaTEST"));
  const bigRow = [...sb.rows.values()].find((r) => r.kind === "chat" && JSON.stringify(r.data).includes("big.pdf"));
  check("big PDF not uploaded (only its name)", !!bigRow && JSON.stringify(bigRow.data).length < 20000 && bigRow.data.messages[0].attachments[0].stripped === true);
  check("every row belongs to the user", [...sb.rows.values()].every((r) => r.user_id === "user-1"));
  await settingsClose(A.page);

  // Device B: wrong password, then login → gets everything
  await settingsOpen(B.page);
  await B.page.fill("#sync-url", sb.url);
  await B.page.fill("#sync-anon", sb.anon);
  await B.page.click("#sync-save-server");
  await B.page.fill("#sync-email", "student@example.com");
  await B.page.fill("#sync-pass", "wrongpass");
  await B.page.click("#sync-login");
  await waitStatus(B.page, /❌/);
  check("wrong password → clear message", (await status(B.page)).includes("galat"));
  await B.page.fill("#sync-pass", "secret123");
  await B.page.click("#sync-login");
  await waitStatus(B.page, /Synced|Login ho gaya/);
  await B.page.waitForTimeout(1000);
  await settingsClose(B.page);
  const titles = await B.page.$$eval("#chat-list .chat-item a", (els) => els.map((e) => e.textContent).join(" | "));
  check("B sees A's chats in history", /Mock Title|Mitochondria|PDF/.test(titles), titles.slice(0, 120));
  await B.page.evaluate(() => document.getElementById("nav-library").click());
  await B.page.click('#library .lib-tab[data-tab="notes"]');
  await B.page.waitForTimeout(300);
  check("B has A's Library note", (await B.page.textContent("#lib-list")).includes("Biology note"));
  check("B has A's memory", (await B.page.evaluate(() => localStorage.getItem("s-ai:memory"))).includes("class 11"));
  check("B has no key from A (keys never sync)", (await B.page.evaluate(() => JSON.parse(localStorage.getItem("s-ai:settings")).claudeKey || "")) === "");

  // Open the PDF chat on B: the big file shows as "only on the other device", chat still usable
  const pdfChatId = bigRow.id;
  const att = await B.page.evaluate(async (id) => {
    return await new Promise((res) => {
      const r = indexedDB.open("s-ai");
      r.onsuccess = () => {
        const g = r.result.transaction("chats").objectStore("chats").get(id);
        g.onsuccess = () => res(g.result.messages[0].attachments[0]);
      };
    });
  }, pdfChatId);
  check("B: big PDF replaced by a clear note", att.kind === "text" && /sirf us device pe/.test(att.text));

  // B makes a deck and edits a note → A pulls it
  await B.page.evaluate(() => document.getElementById("nav-study").click());
  await B.page.click("#study-new");
  await B.page.waitForTimeout(300);
  await B.page.selectOption("#sd-source", "note");
  await B.page.click("#sd-go");
  await B.page.waitForSelector(".fcard", { timeout: 10000 });
  await B.page.click(".fcard");
  await B.page.click(".grade-good");
  await B.page.evaluate(() => document.getElementById("open-settings").click());
  await B.page.click("#sync-now");
  await waitStatus(B.page, /Sync ho gaya/);
  check("B pushed its deck", [...sb.rows.values()].some((r) => r.kind === "study" && r.data.title === "Cells"));
  await settingsClose(B.page);

  await settingsOpen(A.page);
  await A.page.click("#sync-now");
  await waitStatus(A.page, /Sync ho gaya/);
  check("A pulled 1 change", (await status(A.page)).includes("1 aaye"), await status(A.page));
  await settingsClose(A.page);
  await A.page.evaluate(() => document.getElementById("nav-study").click());
  await A.page.waitForTimeout(300);
  check("A sees B's deck with B's review progress", /Cells[\s\S]*1 cards · 0 aaj due/.test(await A.page.textContent("#study-body")));

  // Delete on A → gone on B; A keeps the big PDF locally
  await A.page.evaluate(() => document.getElementById("nav-history").click());
  const metaIds = (p) => p.evaluate(() => new Promise((res) => {
    const r = indexedDB.open("s-ai");
    r.onsuccess = () => {
      const g = r.result.transaction("meta").objectStore("meta").getAllKeys();
      g.onsuccess = () => res(g.result);
    };
  }));
  const beforeIds = await metaIds(A.page);
  A.page.once("dialog", (d) => d.accept());
  await A.page.evaluate(() => document.querySelector('#chat-list .chat-item button[title="Delete chat"]').click());
  await A.page.waitForTimeout(300);
  const afterIds = await metaIds(A.page);
  const delId = beforeIds.find((x) => !afterIds.includes(x));
  check("chat deleted on A", !!delId);
  await A.page.waitForTimeout(500);
  await settingsOpen(A.page);
  await A.page.click("#sync-now");
  await waitStatus(A.page, /Sync ho gaya/);
  await settingsClose(A.page);
  check("delete reached the cloud as a tombstone", sb.rows.get(`user-1|chat|${delId}`)?.deleted === true);
  await settingsOpen(B.page);
  await B.page.click("#sync-now");
  await waitStatus(B.page, /Sync ho gaya/);
  await settingsClose(B.page);
  const bHas = await B.page.evaluate(async (id) => new Promise((res) => {
    const r = indexedDB.open("s-ai");
    r.onsuccess = () => {
      const g = r.result.transaction("meta").objectStore("meta").get(id);
      g.onsuccess = () => res(!!g.result);
    };
  }), delId);
  check("deleted chat removed on B", bHas === false);

  // Expired token → refresh used, sync still works
  await B.page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("s-ai:sync-session"));
    s.expires_at = Date.now() - 1000;
    localStorage.setItem("s-ai:sync-session", JSON.stringify(s));
  });
  await B.page.reload();
  await B.page.evaluate(() => document.getElementById("intro")?.click());
  await B.page.waitForTimeout(1500);
  const refreshed = sb.log.some((l) => l.path.includes("grant_type=refresh_token"));
  check("expired login refreshed automatically", refreshed);

  // Logout keeps local chats
  await settingsOpen(B.page);
  B.page.once("dialog", (d) => d.accept());
  await B.page.click("#sync-logout");
  await waitStatus(B.page, /Logout/);
  check("logout: login form back", await B.page.isVisible("#sync-out"));
  const left = await B.page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open("s-ai");
    r.onsuccess = () => {
      const g = r.result.transaction("meta").objectStore("meta").getAll();
      g.onsuccess = () => res(g.result.length);
    };
  }));
  check("logout keeps chats on the device", left >= 1, String(left));
  check("no page errors (A, B)", A.errors.length + B.errors.length === 0, [...A.errors, ...B.errors].join(" | "));
  await browser.close();
  site.close();
  check.done();
})();
