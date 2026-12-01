# Deploy S's server (Cloudflare Worker), step by step

What it does and why: [BACKEND.md](BACKEND.md). Everything is ready in the repo: [`backend/worker.js`](../backend/worker.js), [`backend/wrangler.toml`](../backend/wrangler.toml), tests (`node backend/test-worker.mjs`, 14/14) and a one-click GitHub button. Checked here with `wrangler deploy --dry-run` (builds fine, 3.7 KB). Only the real deploy needs your Cloudflare account.

Pick **one** way.

## Way A: GitHub button (recommended, nothing to install)

1. [dash.cloudflare.com](https://dash.cloudflare.com) pe free account banao (ya login karo).
2. **Account ID:** dashboard mein **Workers & Pages** kholo → right side mein "Account ID" copy karo.
3. **API token:** profile (upar right) → **My Profile → API Tokens → Create Token** → template **"Edit Cloudflare Workers"** → Use template → Continue → **Create Token** → token copy karo (sirf ek baar dikhta hai).
4. GitHub pe repo kholo → **Settings → Secrets and variables → Actions → New repository secret**, teen secrets:
   - `CLOUDFLARE_API_TOKEN` = step 3 ka token
   - `CLOUDFLARE_ACCOUNT_ID` = step 2 ki ID
   - `GEMINI_KEY` = tumhari Gemini key (aistudio.google.com/apikey)
5. Repo → **Actions → "Deploy S server (Cloudflare Worker)" → Run workflow**. 1-2 minute mein green ✓.
6. Run ke log mein URL dikhega, jaise `https://s-proxy.<tumhara-naam>.workers.dev`.
7. S → ⚙ Settings → 🤖 AI → **Apna server** mein URL paste karo, Gemini key ka box khaali chhodo → Save → 🔌 Test key → "✅ Tumhara server chal raha hai".

Key badalni ho to sirf `GEMINI_KEY` secret update karke workflow dobara chalao.

## Way B: Cloudflare dashboard (copy-paste)

1. **Workers & Pages → Create → Create Worker** → naam `s-proxy` → **Deploy**.
2. **Edit code** → saara code hatao → [`backend/worker.js`](../backend/worker.js) paste → **Deploy**.
3. Worker → **Settings → Variables and Secrets**:
   - `GEMINI_KEY` → type **Secret** → tumhari key
   - `ALLOWED_ORIGINS` → `https://17shivanshusharma.github.io` (file se S.html kholte ho to `,null` bhi jodo)
   - `PER_MINUTE` → `20`
4. Upar wala step 7 (S mein URL paste).

## Way C: Command line (laptop pe Node.js ho to)

```bash
cd backend
npx wrangler login              # browser mein Cloudflare login
npm run deploy                  # wrangler.toml se deploy
npm run set-key                 # GEMINI_KEY paste karo (secret)
```

## After deploy: check

- Browser mein `https://s-proxy.<naam>.workers.dev/v1beta/models` kholo: "This origin is not allowed" aana sahi hai (direct browser tab ka origin allowed nahi).
- S → ⚙ Settings → 🩺 Check → sab ✅.
- Cloudflare free plan: 100,000 requests/day. Google ki apni Gemini limit alag se lagti hai.
