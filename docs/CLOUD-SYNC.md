# Login + cloud sync (optional)

Project S works fully **without** an account: chats, Library, Study tools and memory stay in the browser.
With cloud sync on, a student can log in with email + password and get the same chats on phone and laptop.

```
Phone (S) ──┐                         ┌── Laptop (S)
            ├──► Supabase (your free project) ◄──┤
            │    table s_items, Row Level Security: each user sees only their own rows
```

## What syncs

| Syncs | Doesn't sync |
|---|---|
| Chats (text, photos) | API keys (never leave the device) |
| Library notes and ⭐ saved answers | Settings (mode, language…) |
| Study tools: flashcards (with review progress), quizzes (scores), revision plans (ticks) | Files bigger than about 1 MB (big PDFs): only their name syncs, the other device shows "sirf us device pe hai" |
| Memory | 🕶 Temporary chats |

Newest change wins. A delete on one device deletes on the others. Sync runs at login, 4 s after a change, every 2 minutes while S is open, when the internet comes back, and with "🔄 Abhi sync karo".

## Setup (Hinglish, about 10 minutes, free)

1. [supabase.com](https://supabase.com) pe free account banao → **New project** (naam: `project-s`, region: Mumbai/Singapore, ek strong database password).
2. Project khulne ke baad **SQL Editor → New query** → [`supabase.sql`](supabase.sql) ka poora text paste karo → **Run**. ("Success" aana chahiye.)
3. **Authentication → URL Configuration → Site URL** = `https://17shivanshusharma.github.io/Project-S/` (confirm email ka link yahin le jaayega).
   - Chaaho to **Authentication → Sign In / Providers → Email → "Confirm email"** off kar sakte ho: tab sign up karte hi login ho jaata hai (test ke liye aasaan, par fake emails bhi ban sakti hain).
4. **Project Settings → API** se do cheezein copy karo:
   - **Project URL**, jaise `https://abcd1234.supabase.co`
   - **anon public** key (lambi `eyJ…` wali). Ye public key hai, secret nahi. `service_role` key kabhi app mein mat daalna.
5. Do tareeke:
   - **Sab users ke liye (recommended):** `source/src/sync.js` mein `DEFAULT_SYNC = { url: "…", anon: "…" }` bhar do, phir `cd source && npm run release` aur push. Ab users ko bas ⚙ Settings → ☁️ Sync → email/password.
   - **Sirf apne liye:** S → ⚙ Settings → ☁️ Sync → "⚙ Sync server (Supabase)" mein URL + anon key → 💾 Server save karo.
6. ⚙ Settings → ☁️ Sync → email + password → **✨ Naya account** (pehli baar) ya **🔐 Login**. Doosre device pe same email se Login.

## Safety notes

- Row Level Security on hai: anon key se koi bhi doosre user ka data nahi padh sakta, sirf apna (`auth.uid() = user_id`). Bina login koi kuch nahi kar sakta (`anon` ke saare rights hataye gaye).
- Password Supabase rakhta hai (hashed); S sirf login token browser mein rakhta hai. Logout karne pe token hat jaata hai, chats device pe rehti hain.
- Free plan limits: 500 MB database, 50,000 monthly users. Badi files sync nahi hoti, isliye ye kaafi hai.
- Supabase free projects 1 hafte koi use na ho to "pause" ho jaate hain; dashboard se **Restore** dabao.

## Tests

`source/tests/test-sync.cjs` runs two browsers (device A and B) against an in-memory fake Supabase: optional by default, only `*.supabase.co` accepted, short/wrong password messages, sign up + first upload (chats, note, memory), no API key in the cloud, big PDF kept on the device, B sees A's chats/notes/memory, B's flashcard progress reaches A, delete reaches the other device, expired login refreshed, logout keeps chats. 27/27 passed. **Not tested against a real Supabase project** (no account from the build environment); the SQL above has not been run here.
