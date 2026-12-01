# Project S V3: engineering report (study tools, offline app, login + sync, device check, server deploy)

Date: 1 December 2026 · Created by Shivanshu Sharma

The owner asked for five upgrades, one after the other. The look of the app was kept; new parts reuse the existing styles.

## 1. What changed

### 1. Testing with real keys, real search and Safari → 🩺 S check
The build environment has no real Gemini/Claude key and no Safari (WebKit could not be downloaded), so this step was turned into a tool the owner can run on any phone, including an iPhone:
- **⚙ Settings → 🩺 Check → Check chalao** tests, on that device: browser, storage (IndexedDB), offline mode (service worker + cache), install, mic support, read-aloud voices, internet, **the saved key** (Gemini / OpenRouter / Claude), **one real AI answer** ("7 × 8" must come back as 56), **a real flashcard JSON request**, **web search** (Google via the key or Wikipedia) and **the page reader** (Links check), and cloud sync if logged in.
- Each line is ✅ / ⚠ / ❌ with a reason in Hinglish. **📋 Report copy karo** copies the result (no key inside) so it can be shared for help.

### 2. Cloudflare Worker deploy kit
- `backend/wrangler.toml` (name `s-proxy`, allowed origin = the GitHub Pages site, 20 requests/min per IP; the key is a secret, never in the file).
- `backend/package.json` scripts: `npm run deploy`, `npm run set-key`, `npm run check` (dry run).
- `.github/workflows/deploy-worker.yml`: **Actions → "Deploy S server" → Run workflow** tests the Worker, deploys it and sets the `GEMINI_KEY` secret, using three repository secrets.
- `docs/DEPLOY-WORKER.md`: three ways (GitHub button, dashboard copy-paste, command line), each in Hinglish steps.

### 3. Login + cloud sync (optional)
- `source/src/sync.js`: email + password login (sign up, login, forgot password, logout) and sync with **Supabase**, using its REST API directly (no SDK, +12 KB).
- Syncs chats, Library notes and saved answers, Study tools (with review progress / scores / ticks) and memory. **Never** API keys, settings, sync login, temporary chats, or files bigger than about 1 MB (only their name; the other device shows "sirf us device pe hai").
- Newest change wins; deletes reach other devices; sync at login, 4 s after a change, every 2 minutes while open, when the internet returns, and with 🔄. Expired logins refresh by themselves.
- `docs/supabase.sql`: one table `s_items` with **Row Level Security** (each account reads/writes only its own rows, anonymous users get nothing), a server time trigger for pulling changes, and a size limit. `docs/CLOUD-SYNC.md`: setup in Hinglish.
- Without a sync server or login, nothing changes: S works exactly as before.

### 4. Study tools (☰ → 🎯 Study tools)
- Made by the AI (one JSON request on the user's own key) from a **Library note / saved answer, a chat, a file (PDF, Word, TXT, photo) or pasted text**. Every chat answer also has a **🃏 Flashcards** button.
- **🃏 Flashcards:** tap to flip; ❌ Bhool gaya (comes back in the same session) / 🤔 Thoda yaad (tomorrow) / ✅ Yaad tha (next box: 1, 2, 4, 7, 15, 30, 60 days). "Aaj N cards revise karne hain", practice-all when nothing is due, view all cards. Maths renders with KaTeX.
- **❓ Quiz:** 4-option MCQs, instant ✅/❌ with a short reason, score saved (last 20 attempts), "Galat wale dobara", and flashcards made from the mistakes. Broken questions from the AI are dropped; answers given as a letter ("B") or as text are understood.
- **📅 Revision plan:** exam date + minutes per day → a day-by-day plan (cut to the days before the exam), "👉 Aaj" highlighted, tick boxes, progress bar, and a note when earlier days are behind.
- **🔥 Streak:** a day counts when you send a (non-temporary) message, review cards, finish a quiz or tick a plan task. Current and best streak, last 14 days, 🔥 count in the menu.
- Saved in IndexedDB (new `study` store, database version 3), so they also work offline. Backups (now version 7) include them; restore merges them.

### 5. Installable app + offline
- `manifest.webmanifest`, icons (192, 512, maskable, Apple touch icon; drawn by `source/icons.cjs`) and `sw.js` (built from `source/src/sw.js`, version changes with every build).
- **📲 Install S** appears in the menu when the browser offers it; on iPhone it explains Share → Add to Home Screen. Chrome reports the app as installable (no installability errors).
- Offline: the app opens with no internet; old chats, Library and Study tools work; a **📴 Offline** pill shows; sending a new question says the internet is needed and keeps the typed text. The SymPy maths engine is cached after its first download. AI, search and sync requests are never cached.
- Opening `index.html` as a file still works (no service worker there, no errors).

### Other
- `fileToAttachment()` split out of `addFiles()` so Study tools use the same file checks.
- Email/URL/number/date inputs in dialogs now use the dialog input style.
- Content Security Policy allows `https://*.supabase.co` (only used when sync is set up).

## 2. What was tested and what passed

All browser tests are now in the repo (`source/tests/`, `cd source && npm test`) and ran in real Chromium at phone size. **AI servers and Supabase were mocks.**

| Test | Checks | Result |
|---|---|---|
| `test-core.cjs`: chat streams + KaTeX, auto title, regenerate, reload keeps chat, settings save keeps key and sync config, temporary chat not counted in streak, backup v7 with study items and without keys/sync login, restore on a new device | 13 | **13 / 13 passed** |
| `test-study.cjs`: streak from earlier days, flashcards from pasted text (JSON mode, prompt content), flip, grades, forgotten card repeats, session end, due count, quiz (bad question dropped, letter answer, right/wrong, score, mistakes → flashcards), revision plan from a Library note (days, minutes, cut to exam date, today, ticks), PDF sent as a file, 🃏 on an answer, everything kept after reload, bad AI output → clear error, no sideways scroll, no page errors | 32 | **32 / 32 passed** |
| `test-pwa.cjs`: manifest, icon sizes, Apple icon, Chrome installability, service worker + cache, app opens offline, offline pill, old chats open offline, offline send message keeps text, Study tools offline, back online, file:// version, no errors | 16 | **16 / 16 passed** |
| `test-sync.cjs`: two devices against a fake Supabase (see docs/CLOUD-SYNC.md) | 27 | **27 / 27 passed** |
| `test-check.cjs`: 🩺 S check with a working mock key (all lines) and a rejected key (❌ lines, run still finishes), report copied without key | 11 | **11 / 11 passed** |
| `backend/test-worker.mjs` (unchanged Worker) | 14 | **14 / 14 passed** |
| `wrangler deploy --dry-run` with the new `wrangler.toml` | – | **passed** (builds, 3.7 KB, bindings correct) |

## 3. What was not tested (needs the owner)

- **Real AI answers with a real key, real Google/Wikipedia search, page reader:** no key in the build environment, and Wikipedia / r.jina.ai / OpenRouter are blocked by its network. → Run **🩺 S check** on your phone; it tests exactly these.
- **iPhone / Safari:** no WebKit browser available here. → Open the site in Safari, run 🩺 S check, try Add to Home Screen and offline.
- **Real Cloudflare deploy:** needs your Cloudflare account (docs/DEPLOY-WORKER.md, ~10 minutes).
- **Real Supabase:** needs a free Supabase project; `docs/supabase.sql` has not been run against a real database here.
- **Real "Install app" prompt on a phone:** Chrome's installability check passed in headless Chrome; the actual prompt needs a phone.

## 4. What needs an account or key

| Feature | Needs |
|---|---|
| AI answers, Study tools generation, 🩺 AI checks | the user's Gemini (free) / OpenRouter (free) / Claude key, or the owner's Worker |
| Worker | owner's Cloudflare account + Gemini key as a secret |
| Login + sync | owner's Supabase project (URL + anon key in `source/src/sync.js` or in Settings) |
| Offline, install, flashcard review, quiz play, plans, streak | nothing (works on the device) |
