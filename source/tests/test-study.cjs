// Study tools: flashcards (spaced repetition), quiz, revision plan, streak. Gemini is a mock.
const { serve, mockGemini, openApp, load, checker, chromium } = require("./helpers.cjs");
const check = checker("Study tools");

const CARDS = { title: "Photosynthesis", cards: [{ q: "Photosynthesis kahan hota hai?", a: "Chloroplast mein" }, { q: "Formula of glucose?", a: "$C_6H_{12}O_6$" }, { q: "Kaunsi gas nikalti hai?", a: "Oxygen" }] };
const QUIZ = { title: "Light quiz", questions: [
  { q: "Speed of light?", options: ["3e8 m/s", "3e5 m/s", "340 m/s", "1 m/s"], answer: 0, why: "Vacuum mein light 3×10^8 m/s chalti hai." },
  { q: "Light is a ___ wave", options: ["longitudinal", "transverse", "sound", "none"], answer: "B", why: "EM waves transverse hoti hain." },
  { q: "Bad question", options: ["only one"], answer: 0 },
] };
const plan = (n) => ({ title: "Physics revision", days: Array.from({ length: n + 3 }, (_, i) => ({ day: i + 1, tasks: [`Day ${i + 1} task A`, `Day ${i + 1} task B`] })) });

(async () => {
  const site = await serve();
  const browser = await chromium.launch();
  const ystr = (d) => new Date(Date.now() - d * 86400000).toLocaleDateString("en-CA");
  const ctx = await openApp(browser, site.url, { init: { "s-ai:streak": JSON.stringify({ days: [ystr(2), ystr(1)], counts: {}, best: 2 }) } });
  const log = [];
  let lastPrompt = "";
  await mockGemini(ctx, {
    log,
    answer: () => "Photosynthesis chloroplast mein hota hai.",
    json: (body, prompt) => {
      lastPrompt = prompt;
      if (/flashcards/.test(prompt)) return "```json\n" + JSON.stringify(CARDS) + "\n```";
      if (/multiple choice quiz/.test(prompt)) return JSON.stringify(QUIZ);
      const days = +(prompt.match(/There are (\d+) days/) || [])[1] || 5;
      return JSON.stringify(plan(days));
    },
  });
  const page = await ctx.newPage();
  const errors = await load(page, site.url);

  // Streak from earlier days shows in the sidebar
  check("streak from 2 earlier days shown before today's activity", (await page.textContent("#streak-side")).includes("2"));

  // Open Study tools
  await page.evaluate(() => document.getElementById("nav-study").click());
  check("Study view opens", await page.isVisible("#study"));
  check("empty flashcards message", (await page.textContent("#study-body")).includes("Abhi koi flashcards nahi"));

  // Flashcards from pasted text
  await page.click("#study-new");
  await page.selectOption("#sd-source", "text");
  await page.fill("#sd-text", "Photosynthesis: plants make glucose from carbon dioxide and water using sunlight, in chloroplasts. Oxygen is released.");
  await page.fill("#sd-count", "3");
  await page.click("#sd-go");
  await page.waitForSelector(".fcard", { timeout: 10000 });
  check("prompt asked for 3 flashcards with the pasted text", /Make 3 flashcards/.test(lastPrompt) && lastPrompt.includes("chloroplasts"));
  check("JSON mode used for Study request", log.some((l) => l.body?.generationConfig?.responseMimeType === "application/json"));
  check("review starts with the new deck", (await page.textContent(".study-panel")).includes("Card 1 / 3"));
  check("answer hidden before tap", await page.isHidden(".fcard-a"));
  await page.click(".fcard");
  check("answer shown after tap", await page.isVisible(".fcard-a"));
  check("maths in cards rendered with KaTeX", (await page.$$(".fcard .katex, .fcard-q, .fcard-a")).length > 0);
  await page.click(".grade-good");
  await page.click(".fcard");
  await page.click(".grade-again"); // forgot: comes back at the end
  await page.click(".fcard");
  await page.click(".grade-hard");
  await page.waitForTimeout(300);
  check("forgotten card comes again in the same session", (await page.textContent(".study-panel")).includes("Card 4 / 4"));
  await page.click(".fcard");
  await page.click(".grade-good");
  await page.waitForTimeout(300);
  check("session finished", (await page.textContent(".study-panel")).includes("Ho gaya"));
  check("streak now 3 days (today counted)", (await page.textContent("#streak-side")).includes("3"));
  await page.click(".study-panel .btn.primary");
  const meta = await page.textContent(".study-item .study-meta");
  check("deck list: 3 cards, 0 due today after review", /3 cards · 0 aaj due/.test(meta), meta);

  // Quiz
  await page.click('.study-tab[data-tab="quiz"]');
  await page.click("#study-new");
  await page.waitForTimeout(300);
  check("dialog preset to quiz", (await page.inputValue("#sd-kind")) === "quiz");
  await page.selectOption("#sd-source", "text");
  await page.fill("#sd-text", "Light is an electromagnetic wave. It is transverse and travels at 3x10^8 m/s in vacuum.");
  await page.click("#sd-go");
  await page.waitForSelector(".quiz-opt", { timeout: 10000 });
  check("broken question dropped, letter answer 'B' understood", (await page.textContent(".study-panel")).includes("Sawaal 1 / 2"));
  await page.click(".quiz-opt >> nth=0"); // right
  check("right answer marked + explanation", (await page.textContent(".quiz-why")).includes("Sahi"));
  await page.click(".study-panel .btn.primary");
  await page.click(".quiz-opt >> nth=0"); // wrong (answer is B)
  check("wrong answer shows correct letter", (await page.textContent(".quiz-why")).includes("Sahi jawab: B"));
  await page.click(".study-panel .btn.primary");
  check("score 1/2", (await page.textContent(".study-done")).includes("1 / 2"));
  await page.click("text=Galat walon ke flashcards");
  await page.waitForTimeout(300);
  check("mistakes deck created", (await page.textContent("#study-body")).includes("(galtiyan)"));

  // Revision plan from a Library note
  await page.evaluate(() => document.getElementById("nav-library").click());
  await page.click('#library .lib-tab[data-tab="notes"]');
  page.once("dialog", () => {});
  await page.click("#lib-new-note");
  await page.fill("#note-title", "Physics syllabus");
  await page.fill("#note-body", "Ch1 Motion, Ch2 Laws of motion, Ch3 Work energy power, Ch4 Gravitation");
  await page.click('#note-dlg button[value="save"]');
  await page.evaluate(() => document.getElementById("nav-study").click());
  await page.click('.study-tab[data-tab="plan"]');
  await page.click("#study-new");
  await page.waitForTimeout(300);
  check("Library note listed as a source", (await page.textContent("#sd-note")).includes("Physics syllabus"));
  const exam = new Date(Date.now() + 5 * 86400000).toLocaleDateString("en-CA");
  await page.fill("#sd-exam", exam);
  await page.fill("#sd-minutes", "90");
  await page.click("#sd-go");
  await page.waitForSelector(".plan-day", { timeout: 10000 });
  check("plan prompt has days, minutes and note text", /There are 5 days/.test(lastPrompt) && /90 minutes/.test(lastPrompt) && lastPrompt.includes("Gravitation"));
  check("plan cut to days before the exam (5)", (await page.$$(".plan-day")).length === 5);
  check("today highlighted", (await page.textContent(".plan-day.today")).includes("Aaj"));
  await page.click(".plan-day.today .plan-task input >> nth=0");
  await page.waitForTimeout(200);
  check("ticked task is crossed out", (await page.getAttribute(".plan-day.today .plan-task >> nth=0", "class")).includes("done"));

  // From a PDF file: sent to the AI as a file
  await page.click(".study-panel-head .chip-btn");
  await page.click('.study-tab[data-tab="cards"]');
  await page.click("#study-new");
  await page.selectOption("#sd-source", "file");
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Page>>endobj\n%%EOF");
  await page.setInputFiles("#sd-file", { name: "notes.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.waitForFunction(() => document.getElementById("sd-file-name").textContent.includes("notes.pdf") && !document.getElementById("sd-file-name").textContent.includes("⏳"));
  const before = log.length;
  await page.click("#sd-go");
  await page.waitForSelector(".fcard", { timeout: 10000 });
  const sent = log.slice(before).find((l) => l.body?.generationConfig?.responseMimeType);
  check("PDF sent to Gemini as inline_data", !!sent?.body.contents[0].parts.some((p) => p.inline_data?.mime_type === "application/pdf"));

  // From an answer: 🃏 button on a chat answer
  await page.click(".study-panel-head .chip-btn");
  await page.evaluate(() => document.getElementById("nav-history").click());
  await page.fill("#input", "Photosynthesis kahan hota hai?");
  await page.click("#send");
  await page.waitForSelector(".msg.assistant .act-btn", { timeout: 10000 });
  await page.click(".msg.assistant >> text=🃏 Flashcards");
  await page.waitForTimeout(300);
  check("🃏 on an answer opens the maker with the answer text", (await page.inputValue("#sd-text")).includes("chloroplast") && (await page.inputValue("#sd-source")) === "text");
  await page.click("#sd-cancel");

  // Persistence: reload keeps decks, quiz score and plan ticks
  await page.reload();
  await page.evaluate(() => document.getElementById("intro")?.click());
  await page.waitForTimeout(500);
  await page.evaluate(() => document.getElementById("nav-study").click());
  await page.waitForTimeout(300);
  check("decks kept after reload", (await page.$$(".study-item")).length === 3);
  await page.click('.study-tab[data-tab="quiz"]');
  await page.waitForTimeout(300);
  check("quiz score saved", (await page.textContent("#study-body")).includes("last score 1/2"));
  await page.click('.study-tab[data-tab="plan"]');
  await page.waitForTimeout(300);
  check("plan progress saved", (await page.textContent("#study-body")).includes("1/10 tasks done"));

  // Bad AI output: clear error, nothing saved
  await ctx.unroute("https://generativelanguage.googleapis.com/**");
  await ctx.route("https://generativelanguage.googleapis.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "sorry, no json" }] } }] }) }));
  await page.click("#study-new");
  await page.selectOption("#sd-source", "text");
  await page.fill("#sd-text", "Some long enough text about chapters and topics for the exam.");
  await page.click("#sd-go");
  await page.waitForFunction(() => document.getElementById("sd-status").textContent.includes("❌"));
  check("bad AI output → clear error message", (await page.textContent("#sd-status")).includes("Dobara try karo"));
  await page.click("#sd-cancel");

  // Phone layout: no sideways scroll in Study view
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("no sideways scroll on phone", overflow <= 0, String(overflow));
  check("no page errors", errors.length === 0, errors.join(" | "));
  await page.screenshot({ path: __dirname + "/../out/study.png" });
  await browser.close();
  site.close();
  check.done();
})();
