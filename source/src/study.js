// Study tools: flashcards (with spaced repetition), quizzes, a revision plan, and a daily streak.
// Everything is made by the AI from the user's own notes, chats, PDFs or pasted text,
// and saved in this browser (IndexedDB "study" store), so it also works offline once made.

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const DAY = 86400000;

// ---------- Dates (local time, so "today" is the user's today) ----------
export const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const dayStart = (t = Date.now()) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const addDays = (key, n) => {
  const [y, m, d] = key.split("-").map(Number);
  return dayKey(new Date(y, m - 1, d + n, 12).getTime());
};

// ---------- Streak: one "active day" = sent a message, reviewed cards, did a quiz or ticked a plan task ----------
const STREAK_KEY = "s-ai:streak";
function readStreak() {
  try {
    const s = JSON.parse(localStorage.getItem(STREAK_KEY) || "{}");
    return { days: Array.isArray(s.days) ? s.days : [], counts: s.counts && typeof s.counts === "object" ? s.counts : {}, best: +s.best || 0 };
  } catch {
    return { days: [], counts: {}, best: 0 };
  }
}
function writeStreak(s) {
  try {
    localStorage.setItem(STREAK_KEY, JSON.stringify(s));
  } catch {}
}
export function streakInfo(now = Date.now()) {
  const s = readStreak();
  const set = new Set(s.days);
  const today = dayKey(now);
  let cur = 0;
  let k = set.has(today) ? today : addDays(today, -1); // yesterday still counts until today ends
  while (set.has(k)) {
    cur++;
    k = addDays(k, -1);
  }
  return { current: cur, best: Math.max(s.best, cur), today: set.has(today), days: set, counts: s.counts };
}
// kind: "chat" | "cards" | "quiz" | "plan"
export function markActive(kind = "chat", now = Date.now()) {
  const s = readStreak();
  const today = dayKey(now);
  const before = streakInfo(now);
  if (!s.days.includes(today)) s.days.push(today);
  s.days = s.days.sort().slice(-400);
  const c = (s.counts[today] ||= {});
  c[kind] = (c[kind] || 0) + 1;
  for (const d of Object.keys(s.counts)) if (d < addDays(today, -60)) delete s.counts[d];
  const after = streakInfo(now);
  s.best = Math.max(s.best, after.current);
  writeStreak(s);
  if (!before.today) onNewDay?.(after.current);
  return after;
}
let onNewDay = null;

// ---------- Spaced repetition (simple Leitner boxes) ----------
const BOX_DAYS = [0, 1, 2, 4, 7, 15, 30, 60];
export function grade(card, how, now = Date.now()) {
  card.reviews = (card.reviews || 0) + 1;
  card.last = now;
  if (how === "again") {
    card.box = 0;
    card.due = now + 10 * 60000; // see it again in this session / soon
  } else if (how === "hard") {
    card.box = Math.max(1, card.box || 0);
    card.due = dayStart(now) + DAY;
  } else {
    card.box = Math.min(BOX_DAYS.length - 1, (card.box || 0) + 1);
    card.due = dayStart(now) + BOX_DAYS[card.box] * DAY;
  }
  return card;
}
export const dueCards = (deck, now = Date.now()) => (deck.cards || []).filter((c) => !c.due || c.due <= now);

// ---------- AI output: find and check the JSON ----------
export function parseJSON(text) {
  let t = String(text || "").trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = t.search(/[[{]/);
  if (start < 0) throw new Error("AI ne JSON nahi diya");
  t = t.slice(start);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  return JSON.parse(t.slice(0, end + 1));
}
const str = (x, n = 2000) => String(x ?? "").trim().slice(0, n);
export function cleanCards(j) {
  const list = Array.isArray(j) ? j : j.cards || j.flashcards || [];
  return list
    .map((c) => ({ q: str(c.q ?? c.question ?? c.front), a: str(c.a ?? c.answer ?? c.back) }))
    .filter((c) => c.q && c.a)
    .slice(0, 60);
}
export function cleanQuiz(j) {
  const list = Array.isArray(j) ? j : j.questions || j.quiz || [];
  return list
    .map((q) => {
      const options = (q.options || q.choices || []).map((o) => str(o, 400)).filter(Boolean).slice(0, 6);
      let answer = q.answer ?? q.correct ?? q.answerIndex;
      if (typeof answer === "string" && !/^\d+$/.test(answer)) {
        const letter = answer.trim().match(/^[A-F](?=$|[).:\s])/i);
        answer = letter ? letter[0].toUpperCase().charCodeAt(0) - 65 : options.findIndex((o) => o.toLowerCase() === answer.trim().toLowerCase());
      }
      return { q: str(q.q ?? q.question), options, answer: +answer, why: str(q.why ?? q.explanation, 1200) };
    })
    .filter((q) => q.q && q.options.length >= 2 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length)
    .slice(0, 40);
}
export function cleanPlan(j, startKey) {
  const list = Array.isArray(j) ? j : j.days || j.plan || [];
  return list
    .map((d, i) => ({ tasks: (Array.isArray(d.tasks) ? d.tasks : [d.task || d.topic]).map((t) => str(typeof t === "object" ? t.text || t.task : t, 300)).filter(Boolean).slice(0, 8), n: +d.day || i + 1 }))
    .filter((d) => d.tasks.length)
    .slice(0, 90)
    .map((d, i) => ({ date: addDays(startKey, i), tasks: d.tasks.map((text) => ({ text, done: false })) }));
}

const KINDS = {
  cards: { icon: "🃏", name: "Flashcards", noun: "deck" },
  quiz: { icon: "❓", name: "Quiz", noun: "quiz" },
  plan: { icon: "📅", name: "Revision plan", noun: "plan" },
};

function promptFor(kind, opts, lang) {
  const langRule = `Write in ${lang}. Keep maths in LaTeX with $...$. Use only facts from the material; do not invent facts.`;
  if (kind === "cards")
    return `Make ${opts.count} flashcards for revising the study material given. Each card: a short question or term on the front ("q") and a clear, short answer on the back ("a", 1 to 3 lines). Cover the most important definitions, formulas, facts and ideas, no duplicates. ${langRule}
Reply with JSON only: {"title": "2 to 6 word topic name", "cards": [{"q": "...", "a": "..."}]}`;
  if (kind === "quiz")
    return `Make a ${opts.count}-question multiple choice quiz from the study material given. Each question has exactly 4 options, one correct. Mix easy and hard questions; wrong options should be believable. "answer" is the index (0 to 3) of the correct option. "why" explains in 1 to 2 lines why it is correct. ${langRule}
Reply with JSON only: {"title": "2 to 6 word topic name", "questions": [{"q": "...", "options": ["...", "...", "...", "..."], "answer": 0, "why": "..."}]}`;
  return `Make a day-by-day revision plan from the study material (syllabus / notes) given. There are ${opts.days} days until the exam (day ${opts.days} is the last day before the exam) and the student can study about ${opts.minutes} minutes a day. Split the topics sensibly over the days, put harder or bigger topics earlier, add short revision of earlier topics every few days, and keep the last 1 to 2 days for full revision and practice questions. Each day has 1 to 5 short, concrete tasks (e.g. "Read Chapter 3: Laws of Motion, make notes", "Solve 10 questions on friction"). ${langRule}
Reply with JSON only: {"title": "2 to 6 word plan name", "days": [{"day": 1, "tasks": ["...", "..."]}]}`;
}

// =====================================================================
// UI
// =====================================================================
export function initStudy(deps) {
  // deps: { store: {list, put, del}, toast, aiJSON(prompt, files), fileToAttachment(file), notes(), chats(), chatText(id),
  //         md(text) -> safe HTML, decorate(el), language() -> "Hinglish" | ..., onChange() }
  const { store, toast, md } = deps;
  let tab = "cards";
  let busy = false;
  onNewDay = (n) => toast(n > 1 ? `🔥 ${n} din ki streak! Aaj ka din bhi count ho gaya.` : "🔥 Aaj ki study shuru! Streak: 1 din.");

  const body = $("#study-body");
  const view = () => !$("#study").hidden;

  function renderStreak() {
    const box = $("#streak-card");
    const s = streakInfo();
    box.innerHTML = "";
    const left = el("div", "streak-main");
    left.append(el("span", "streak-fire", s.current ? "🔥" : "🌱"));
    const t = el("div");
    t.append(el("b", null, s.current ? `${s.current} din ki streak` : "Streak shuru karo"));
    t.append(el("small", null, s.today ? "Aaj ka din ho gaya ✅" : s.current ? "Aaj kuch padho, warna streak toot jaayegi" : "Aaj ek chat, flashcards ya quiz karo"));
    left.append(t);
    const dots = el("div", "streak-dots");
    dots.setAttribute("aria-label", "Last 14 days");
    for (let i = 13; i >= 0; i--) {
      const k = addDays(dayKey(), -i);
      const d = el("i", s.days.has(k) ? "on" : "");
      d.title = k;
      dots.append(d);
    }
    const best = el("small", "streak-best", `Best: ${s.best} din`);
    box.append(left, dots, best);
    const side = $("#streak-side");
    if (side) side.textContent = s.current ? `🔥 ${s.current}` : "";
  }

  async function render() {
    $("#study").classList.remove("in-panel");
    renderStreak();
    document.querySelectorAll(".study-tab").forEach((x) => {
      x.classList.toggle("active", x.dataset.tab === tab);
      x.setAttribute("aria-selected", String(x.dataset.tab === tab));
    });
    $("#study-new").textContent = `＋ Naya ${KINDS[tab].name.toLowerCase()}`;
    const items = (await store.list()).filter((x) => x.kind === tab);
    body.innerHTML = "";
    if (tab === "cards") {
      const due = items.reduce((n, d) => n + dueCards(d).length, 0);
      if (items.length) {
        const row = el("div", "study-summary");
        row.append(el("span", null, due ? `Aaj ${due} cards revise karne hain.` : "Aaj ke saare cards ho gaye ✅"));
        if (due) {
          const b = el("button", "btn primary small-btn", "▶ Sab revise karo");
          b.type = "button";
          b.onclick = () => review(items);
          row.append(b);
        }
        body.append(row);
      }
    }
    if (!items.length) {
      const empty = el("div", "study-empty");
      empty.append(el("p", null, { cards: "Abhi koi flashcards nahi. Apne notes, PDF ya kisi chat se banao, S yaad rakhega kaunsa card kab dobara dikhana hai.", quiz: "Abhi koi quiz nahi. Kisi chapter ya PDF se MCQ quiz banao aur score dekho.", plan: "Abhi koi revision plan nahi. Exam ki date aur syllabus do, S din-wise plan bana dega." }[tab]));
      const b = el("button", "btn primary", `＋ ${KINDS[tab].name} banao`);
      b.type = "button";
      b.onclick = () => openCreate();
      empty.append(b);
      body.append(empty);
      return;
    }
    const list = el("div", "study-list");
    for (const it of items) list.append(card(it));
    body.append(list);
  }

  function card(it) {
    const c = el("div", "lib-card study-item");
    c.append(el("div", "lib-thumb", KINDS[it.kind].icon));
    const info = el("div", "lib-info");
    info.append(el("b", null, it.title));
    let meta = "";
    if (it.kind === "cards") {
      const due = dueCards(it).length;
      const learned = it.cards.filter((x) => (x.box || 0) >= 3).length;
      meta = `${it.cards.length} cards · ${due} aaj due · ${learned} pakke`;
    } else if (it.kind === "quiz") {
      const last = it.attempts?.at(-1);
      meta = `${it.questions.length} sawaal` + (last ? ` · last score ${last.score}/${last.total}` : " · abhi try nahi kiya");
    } else {
      const done = it.days.reduce((n, d) => n + d.tasks.filter((t) => t.done).length, 0);
      const all = it.days.reduce((n, d) => n + d.tasks.length, 0);
      meta = `${it.days.length} din · exam ${it.exam || it.days.at(-1)?.date} · ${done}/${all} tasks done`;
    }
    if (it.source) meta += ` · from ${it.source}`;
    info.append(el("small", "study-meta", meta));
    const acts = el("div", "lib-acts");
    const btn = (label, fn, cls = "chip-btn") => {
      const b = el("button", cls, label);
      b.type = "button";
      b.onclick = fn;
      acts.append(b);
      return b;
    };
    if (it.kind === "cards") {
      btn("▶ Revise", () => review([it], false), "chip-btn primary-chip");
      btn("👁 Sab cards", () => browse(it));
    } else if (it.kind === "quiz") btn("▶ Start", () => playQuiz(it), "chip-btn primary-chip");
    else btn("📅 Kholo", () => showPlan(it), "chip-btn primary-chip");
    btn("✏️ Naam", async () => {
      const t = prompt("Naya naam:", it.title);
      if (!t?.trim()) return;
      it.title = t.trim().slice(0, 80);
      await save(it);
      render();
    });
    btn("🗑", async () => {
      if (!confirm(`"${it.title}" delete karein?`)) return;
      await store.del(it.id);
      deps.onChange?.("study", it.id, true);
      render();
    });
    info.append(acts);
    c.append(info);
    return c;
  }

  async function save(it) {
    it.updatedAt = Date.now();
    await store.put(it);
    deps.onChange?.("study", it.id);
  }

  // A full-screen-ish panel inside the Study view for reviewing / playing / plan.
  function panel(title, onBack) {
    body.innerHTML = "";
    $("#study").classList.add("in-panel"); // focus: hide the header, streak and tabs while studying
    const head = el("div", "study-panel-head");
    const back = el("button", "chip-btn", "← Wapas");
    back.type = "button";
    back.onclick = () => (onBack ? onBack() : render());
    head.append(back, el("b", null, title));
    body.append(head);
    const p = el("div", "study-panel");
    body.append(p);
    $("#study").scrollTop = 0;
    return p;
  }

  // ---------- Flashcards ----------
  function review(decks, onlyDue = true) {
    const queue = [];
    for (const d of decks) for (const c of onlyDue ? dueCards(d) : d.cards) queue.push({ d, c });
    if (!queue.length && !onlyDue) return toast("Is deck mein koi card nahi.");
    if (!queue.length) {
      // Nothing due: offer a practice round with every card.
      if (decks.length === 1 && confirm("Aaj koi card due nahi. Phir bhi saare cards practice karein?")) return review(decks, false);
      return;
    }
    queue.sort(() => Math.random() - 0.5);
    let i = 0;
    let done = 0;
    let right = 0;
    const p = panel(decks.length === 1 ? `🃏 ${decks[0].title}` : "🃏 Aaj ke cards");
    const show = () => {
      p.innerHTML = "";
      if (i >= queue.length) {
        p.append(el("div", "study-done", `✅ Ho gaya! ${done} cards, ${right} yaad the.`));
        const again = el("button", "btn primary", "Wapas list pe");
        again.type = "button";
        again.onclick = () => render();
        p.append(again);
        return;
      }
      const { d, c } = queue[i];
      p.append(el("small", "study-meta", `Card ${i + 1} / ${queue.length}`));
      const flip = el("div", "fcard");
      flip.tabIndex = 0;
      flip.setAttribute("role", "button");
      flip.setAttribute("aria-label", "Card palto");
      const front = el("div", "fcard-q");
      front.innerHTML = md(c.q);
      const back = el("div", "fcard-a");
      back.innerHTML = md(c.a);
      back.hidden = true;
      const hint = el("small", "fcard-hint", "Tap karke answer dekho");
      flip.append(front, hint, back);
      const grades = el("div", "fcard-grades");
      grades.hidden = true;
      const reveal = () => {
        back.hidden = false;
        hint.hidden = true;
        grades.hidden = false;
        flip.classList.add("open");
      };
      flip.onclick = reveal;
      flip.onkeydown = (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), reveal());
      for (const [how, label] of [["again", "❌ Bhool gaya"], ["hard", "🤔 Thoda yaad"], ["good", "✅ Yaad tha"]]) {
        const b = el("button", "btn grade-" + how, label);
        b.type = "button";
        b.onclick = async () => {
          grade(c, how);
          done++;
          if (how !== "again") right++;
          else if (queue.filter((x) => x.c === c).length < 3) queue.push({ d, c }); // once more at the end
          await save(d);
          markActive("cards");
          renderStreak();
          i++;
          show();
        };
        grades.append(b);
      }
      p.append(flip, grades);
    };
    show();
  }
  function browse(deck) {
    const p = panel(`🃏 ${deck.title}`, () => render());
    for (const c of deck.cards) {
      const row = el("details", "fcard-row");
      const s = el("summary");
      s.innerHTML = md(c.q);
      const a = el("div", "fcard-a");
      a.innerHTML = md(c.a);
      row.append(s, a);
      p.append(row);
    }
  }

  // ---------- Quiz ----------
  function playQuiz(quiz, only = null) {
    const qs = only || quiz.questions.map((_, k) => k);
    let i = 0;
    let score = 0;
    const wrong = [];
    const p = panel(`❓ ${quiz.title}`);
    const show = () => {
      p.innerHTML = "";
      if (i >= qs.length) {
        const pct = Math.round((score / qs.length) * 100);
        p.append(el("div", "study-done", `${pct >= 80 ? "🏆" : pct >= 50 ? "👍" : "💪"} Score: ${score} / ${qs.length} (${pct}%)`));
        if (!only) {
          (quiz.attempts ||= []).push({ at: Date.now(), score, total: qs.length });
          quiz.attempts = quiz.attempts.slice(-20);
          save(quiz);
        }
        markActive("quiz");
        renderStreak();
        const row = el("div", "lib-acts");
        if (wrong.length) {
          const again = el("button", "btn primary", `🔁 Galat wale ${wrong.length} dobara`);
          again.type = "button";
          again.onclick = () => playQuiz(quiz, wrong.slice());
          const cards = el("button", "btn", "🃏 Galat walon ke flashcards");
          cards.type = "button";
          cards.onclick = async () => {
            const deck = {
              id: newId(),
              kind: "cards",
              title: `${quiz.title} (galtiyan)`,
              source: "quiz",
              createdAt: Date.now(),
              cards: wrong.map((k) => {
                const q = quiz.questions[k];
                return { id: newId(), q: q.q, a: `${q.options[q.answer]}${q.why ? "\n\n" + q.why : ""}`, box: 0, due: 0 };
              }),
            };
            await save(deck);
            toast(`🃏 ${deck.cards.length} flashcards ban gaye.`);
            tab = "cards";
            render();
          };
          row.append(again, cards);
        }
        const back = el("button", "btn", "Wapas list pe");
        back.type = "button";
        back.onclick = () => render();
        row.append(back);
        p.append(row);
        return;
      }
      const k = qs[i];
      const q = quiz.questions[k];
      p.append(el("small", "study-meta", `Sawaal ${i + 1} / ${qs.length} · Score ${score}`));
      const qe = el("div", "quiz-q");
      qe.innerHTML = md(q.q);
      p.append(qe);
      const opts = el("div", "quiz-opts");
      const why = el("div", "quiz-why");
      why.hidden = true;
      const next = el("button", "btn primary", i + 1 < qs.length ? "Agla →" : "Result dekho");
      next.type = "button";
      next.hidden = true;
      next.onclick = () => {
        i++;
        show();
      };
      q.options.forEach((o, n) => {
        const b = el("button", "quiz-opt");
        b.type = "button";
        b.innerHTML = `<span class="quiz-letter">${String.fromCharCode(65 + n)}</span>`;
        const t = el("span");
        t.innerHTML = md(o);
        b.append(t);
        b.onclick = () => {
          if (opts.dataset.done) return;
          opts.dataset.done = "1";
          const ok = n === q.answer;
          if (ok) score++;
          else wrong.push(k);
          b.classList.add(ok ? "right" : "wrong");
          opts.children[q.answer].classList.add("right");
          why.innerHTML = (ok ? "✅ Sahi! " : `❌ Sahi jawab: ${String.fromCharCode(65 + q.answer)}. `) + (q.why ? md(q.why) : "");
          why.hidden = false;
          next.hidden = false;
          next.focus();
        };
        opts.append(b);
      });
      p.append(opts, why, next);
    };
    show();
  }

  // ---------- Revision plan ----------
  function showPlan(plan) {
    const p = panel(`📅 ${plan.title}`, () => render());
    const today = dayKey();
    const done = plan.days.reduce((n, d) => n + d.tasks.filter((t) => t.done).length, 0);
    const all = plan.days.reduce((n, d) => n + d.tasks.length, 0);
    const bar = el("div", "plan-bar");
    const fill = el("i");
    fill.style.width = (all ? Math.round((done / all) * 100) : 0) + "%";
    bar.append(fill);
    p.append(el("small", "study-meta", `${done}/${all} tasks done · exam ${plan.exam || plan.days.at(-1)?.date}`), bar);
    const behind = plan.days.filter((d) => d.date < today && d.tasks.some((t) => !t.done)).length;
    if (behind) p.append(el("p", "plan-behind", `⚠ ${behind} purane din ke tasks baaki hain. Aaj thoda extra kar lo, ya unhe skip karke aage badho.`));
    for (const d of plan.days) {
      const box = el("div", "plan-day" + (d.date === today ? " today" : d.date < today ? " past" : ""));
      const nice = new Date(d.date + "T12:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
      box.append(el("b", null, d.date === today ? `👉 Aaj · ${nice}` : nice));
      for (const t of d.tasks) {
        const l = el("label", "check plan-task");
        const cb = el("input");
        cb.type = "checkbox";
        cb.checked = !!t.done;
        cb.onchange = async () => {
          t.done = cb.checked;
          await save(plan);
          if (cb.checked) {
            markActive("plan");
            renderStreak();
          }
          l.classList.toggle("done", cb.checked);
        };
        l.classList.toggle("done", !!t.done);
        l.append(cb, el("span", null, t.text));
        box.append(l);
      }
      p.append(box);
      if (d.date === today) setTimeout(() => box.scrollIntoView({ block: "center" }), 50);
    }
  }

  // ---------- Create dialog ----------
  const dlg = $("#study-dlg");
  let file = null;
  function showSourceFields() {
    const src = $("#sd-source").value;
    for (const k of ["note", "chat", "file", "text"]) $(`#sd-${k}-row`).hidden = src !== k;
    const kind = $("#sd-kind").value;
    $("#sd-count-row").hidden = kind === "plan";
    $("#sd-plan-row").hidden = kind !== "plan";
  }
  async function openCreate(preset = {}) {
    if (busy) return toast("Ek cheez ban rahi hai, thoda ruko…");
    $("#sd-kind").value = preset.kind || tab;
    const [notes, chats] = await Promise.all([deps.notes(), deps.chats()]);
    const ns = $("#sd-note");
    ns.innerHTML = "";
    for (const n of notes) ns.add(new Option(`${n.type === "answer" ? "⭐" : "📝"} ${n.title}`, n.id));
    const cs = $("#sd-chat");
    cs.innerHTML = "";
    for (const c of chats.slice(0, 200)) cs.add(new Option(c.title || "Chat", c.id));
    $("#sd-source").value = preset.source || (notes.length ? "note" : chats.length ? "chat" : "file");
    if (preset.chatId) cs.value = preset.chatId;
    $("#sd-text").value = preset.text || "";
    if (preset.text) $("#sd-source").value = "text";
    file = null;
    $("#sd-file-name").textContent = "Koi file nahi chuni";
    $("#sd-status").textContent = "";
    if (!$("#sd-exam").value) $("#sd-exam").value = addDays(dayKey(), 14);
    $("#sd-exam").min = addDays(dayKey(), 1);
    showSourceFields();
    dlg.showModal();
  }
  $("#sd-source").onchange = showSourceFields;
  $("#sd-kind").onchange = showSourceFields;
  $("#sd-pick").onclick = () => $("#sd-file").click();
  $("#sd-file").onchange = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    $("#sd-file-name").textContent = "⏳ " + f.name;
    file = await deps.fileToAttachment(f);
    $("#sd-file-name").textContent = file ? `📎 ${file.name}` : "Ye file nahi chali, doosri chuno";
  };
  $("#sd-cancel").onclick = () => dlg.close();
  $("#sd-go").onclick = async () => {
    if (busy) return;
    const kind = $("#sd-kind").value;
    const src = $("#sd-source").value;
    const status = $("#sd-status");
    let material = "";
    let files = [];
    let source = "";
    if (src === "note") {
      const n = (await deps.notes()).find((x) => x.id === $("#sd-note").value);
      if (!n) return (status.textContent = "Pehle Library mein koi note ya saved answer chuno.");
      material = `# ${n.title}\n\n${n.text}`;
      source = n.title;
    } else if (src === "chat") {
      if (!$("#sd-chat").value) return (status.textContent = "Koi chat nahi mili.");
      const c = await deps.chatText($("#sd-chat").value);
      material = c.text;
      files = c.files;
      source = c.title;
    } else if (src === "file") {
      if (!file) return (status.textContent = "📎 Pehle file chuno (PDF, Word, TXT ya photo).");
      files = [file];
      source = file.name;
    } else {
      material = $("#sd-text").value.trim();
      if (material.length < 40) return (status.textContent = "Thoda aur text paste karo (kam se kam 2-3 lines).");
      source = "pasted text";
    }
    if (!material.trim() && !files.length) return (status.textContent = "Isme padhne layak kuch nahi mila.");
    const count = Math.min(40, Math.max(3, +$("#sd-count").value || 15));
    const exam = $("#sd-exam").value;
    const days = exam ? Math.round((new Date(exam + "T12:00") - new Date(dayKey() + "T12:00")) / DAY) : 14;
    if (kind === "plan" && (!(days >= 1) || days > 90)) return (status.textContent = "Exam ki date kal se 90 din ke andar rakho.");
    const minutes = Math.min(600, Math.max(15, +$("#sd-minutes").value || 60));
    const prompt = promptFor(kind, { count, days, minutes }, deps.language()) + (material ? `\n\nSTUDY MATERIAL:\n${material.slice(0, 200000)}` : "\n\nThe study material is the attached file.");
    busy = true;
    $("#sd-go").disabled = true;
    status.textContent = `⏳ S ${KINDS[kind].name.toLowerCase()} bana raha hai… (10-60 second)`;
    try {
      const raw = await deps.aiJSON(prompt, files, kind === "plan" ? 12000 : 8000);
      const j = parseJSON(raw);
      const title = str(j.title, 80) || source.slice(0, 60) || KINDS[kind].name;
      const base = { id: newId(), kind, title, source: source.slice(0, 80), createdAt: Date.now() };
      let item;
      if (kind === "cards") {
        const cards = cleanCards(j);
        if (!cards.length) throw new Error("AI ne koi card nahi diya");
        item = { ...base, cards: cards.map((c) => ({ id: newId(), ...c, box: 0, due: 0 })) };
      } else if (kind === "quiz") {
        const questions = cleanQuiz(j);
        if (!questions.length) throw new Error("AI ne sahi format mein sawaal nahi diye");
        item = { ...base, questions, attempts: [] };
      } else {
        const planDays = cleanPlan(j, addDays(dayKey(), 0)).slice(0, days);
        if (!planDays.length) throw new Error("AI ne plan nahi diya");
        item = { ...base, days: planDays, exam, minutes };
      }
      await save(item);
      dlg.close();
      tab = kind;
      toast(`${KINDS[kind].icon} "${item.title}" ban gaya!`);
      if (view()) {
        await render();
        if (kind === "cards") review([item]);
        else if (kind === "quiz") playQuiz(item);
        else showPlan(item);
      } else deps.show();
    } catch (err) {
      console.error(err);
      status.textContent = "❌ " + (err?.message || "Kuch gadbad hui") + ". Dobara try karo, ya chhota material do.";
    } finally {
      busy = false;
      $("#sd-go").disabled = false;
    }
  };

  document.querySelectorAll(".study-tab").forEach(
    (t) =>
      (t.onclick = () => {
        tab = t.dataset.tab;
        render();
      }),
  );
  $("#study-new").onclick = () => openCreate();
  renderStreak();
  return {
    render,
    renderStreak,
    openCreate: (preset) => openCreate(preset),
  };
}
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
