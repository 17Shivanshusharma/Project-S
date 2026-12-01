// Optional login + cloud sync (Supabase). S works fully without it.
// When the user logs in, chats, Library notes, study items and memory are copied to the
// project's Supabase database (one row per item, only readable by that user: Row Level Security),
// and changes from other devices are pulled in. Newest change wins. API keys are never synced.
//
// Talks to Supabase's REST endpoints directly with fetch (no SDK), so the single file stays small.

// Owner of the deployed app: put your Supabase project URL and anon (public) key here,
// so users only need to log in. Users can also enter them in ⚙ Settings → Cloud sync.
export const DEFAULT_SYNC = { url: "", anon: "" };

const LS = "s-ai:";
const get = (k, d) => {
  try {
    const v = localStorage.getItem(LS + k);
    return v == null ? d : JSON.parse(v);
  } catch {
    return d;
  }
};
const set = (k, v) => {
  try {
    localStorage.setItem(LS + k, JSON.stringify(v));
  } catch {}
};
const del = (k) => {
  try {
    localStorage.removeItem(LS + k);
  } catch {}
};

export const validUrl = (u) => /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(String(u || "").trim());
const BIG_FILE = 1_000_000; // attachments bigger than this (base64 characters) stay on the device

export function createSync(deps) {
  // deps: { db, getMemory(), setMemory(list), onPulled(changes), toast, status(text) }
  const { db } = deps;
  let config = { ...DEFAULT_SYNC, ...get("sync-config", {}) };
  let session = get("sync-session", null);
  let dirty = get("sync-dirty", {}); // "kind:id" -> true (changed) | "del" (deleted)
  let running = null;
  let timer = 0;
  let lastError = "";

  const base = () => config.url.replace(/\/+$/, "");
  const ready = () => validUrl(config.url) && !!config.anon;
  const loggedIn = () => !!session?.access_token;
  const saveDirty = () => set("sync-dirty", dirty);
  const report = (t) => deps.status?.(t);

  async function call(path, { method = "GET", body, auth = true, headers = {} } = {}) {
    const h = { apikey: config.anon, "Content-Type": "application/json", ...headers };
    if (auth) {
      await refreshIfNeeded();
      h.Authorization = `Bearer ${session.access_token}`;
    }
    let res;
    try {
      res = await fetch(base() + path, { method, headers: h, body: body == null ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    } catch {
      throw new Error("Cloud tak nahi pahunch paaye (internet check karo)");
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    if (!res.ok) {
      const msg = json?.msg || json?.message || json?.error_description || json?.error || text.slice(0, 200) || "HTTP " + res.status;
      const e = new Error(msg);
      e.status = res.status;
      if (res.status === 401 && auth) {
        // Session is dead (password changed, logged out elsewhere).
        session = null;
        del("sync-session");
        e.message = "Login khatam ho gaya, dobara login karo";
      }
      throw e;
    }
    return json;
  }

  function keepSession(j) {
    if (!j?.access_token) throw new Error("Login nahi hua");
    session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000, user: { id: j.user?.id, email: j.user?.email } };
    set("sync-session", session);
  }
  async function refreshIfNeeded() {
    if (!session) throw new Error("Pehle login karo");
    if (session.expires_at - Date.now() > 60000) return;
    const j = await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", auth: false, body: { refresh_token: session.refresh_token } }).catch((e) => {
      session = null;
      del("sync-session");
      throw new Error("Login khatam ho gaya, dobara login karo (" + e.message + ")");
    });
    keepSession(j);
  }

  // ---------- Account ----------
  async function signUp(email, password) {
    const j = await call("/auth/v1/signup", { method: "POST", auth: false, body: { email, password } });
    if (j?.access_token) {
      keepSession(j);
      await firstSync();
      return "✅ Account ban gaya aur login ho gaya.";
    }
    return "📧 Account ban gaya. Email mein confirm link aaya hoga: us pe tap karo, phir yahan Login dabao.";
  }
  async function logIn(email, password) {
    const j = await call("/auth/v1/token?grant_type=password", { method: "POST", auth: false, body: { email, password } });
    keepSession(j);
    await firstSync();
    return "✅ Login ho gaya. Chats sync ho rahi hain.";
  }
  async function resetPassword(email) {
    await call("/auth/v1/recover", { method: "POST", auth: false, body: { email } });
    return "📧 Password reset ka link email pe bhej diya.";
  }
  async function logOut() {
    try {
      if (session) await call("/auth/v1/logout", { method: "POST" });
    } catch {}
    session = null;
    del("sync-session");
    del("sync-cursor");
    dirty = {};
    saveDirty();
    clearInterval(timer);
    timer = 0;
  }
  // First sync on this device: everything local counts as changed, so it goes up
  // (unless the cloud already has a newer copy).
  async function firstSync() {
    const [chats, notes, studies] = await Promise.all([db.list(), db.notes(), db.study()]);
    for (const c of chats) dirty["chat:" + c.id] ||= true;
    for (const n of notes) dirty["note:" + n.id] ||= true;
    for (const s of studies) dirty["study:" + s.id] ||= true;
    if (deps.getMemory().length) dirty["memory:all"] ||= true;
    del("sync-cursor");
    saveDirty();
    start();
    return syncNow();
  }

  // ---------- Local changes ----------
  let soon = 0;
  let quiet = false; // true while writing rows that came from the cloud
  function changed(kind, id, deleted = false) {
    if (!loggedIn() || quiet) return;
    dirty[`${kind}:${id}`] = deleted ? "del" : true;
    saveDirty();
    clearTimeout(soon);
    soon = setTimeout(() => syncNow().catch(() => {}), 4000);
  }

  // What goes up: big PDFs/files stay on this device (only their name goes to the cloud).
  function slimChat(chat) {
    const c = structuredClone(chat);
    for (const m of c.messages || [])
      for (const f of m.attachments || [])
        if ((f.data && f.data.length > BIG_FILE) || (f.text && f.text.length > BIG_FILE)) {
          delete f.data;
          delete f.text;
          f.stripped = true;
        }
    return c;
  }
  async function localItem(kind, id) {
    if (kind === "chat") {
      const c = await db.get(id);
      return c && { data: slimChat(c), t: c.updatedAt || 0 };
    }
    if (kind === "note") {
      const n = (await db.notes()).find((x) => x.id === id);
      return n && { data: n, t: n.updatedAt || 0 };
    }
    if (kind === "study") {
      const s = (await db.study()).find((x) => x.id === id);
      return s && { data: s, t: s.updatedAt || 0 };
    }
    if (kind === "memory") return { data: { list: deps.getMemory() }, t: get("memory-at", Date.now()) };
    return null;
  }
  async function localTime(kind, id) {
    if (kind === "chat") return (await db.list()).find((x) => x.id === id)?.updatedAt || 0;
    if (kind === "memory") return get("memory-at", 0);
    return (await localItem(kind, id))?.t || 0;
  }

  // Apply one row from the cloud if it's newer than what this device has.
  async function applyRemote(row) {
    const { kind, id, data, updated_at: t, deleted } = row;
    const key = `${kind}:${id}`;
    const mine = await localTime(kind, id);
    if (mine && mine >= t) return null; // this device has the same or a newer copy (a newer one gets pushed)
    delete dirty[key];
    quiet = true;
    try {
      return await applyRow(kind, id, data, t, deleted, mine);
    } finally {
      quiet = false;
    }
  }
  async function applyRow(kind, id, data, t, deleted, mine) {
    if (kind === "chat") {
      if (deleted) {
        if (mine) await db.del(id);
        return { kind, id, deleted: true };
      }
      // Keep big files this device still has; mark the others as "only on the other device".
      const old = mine ? await db.get(id) : null;
      for (const [mi, m] of (data.messages || []).entries())
        for (const [fi, f] of (m.attachments || []).entries()) {
          if (!f.stripped) continue;
          const local = old?.messages?.[mi]?.attachments?.[fi];
          if (local && local.name === f.name && (local.data || local.text) && !local.stripped) m.attachments[fi] = local;
          else m.attachments[fi] = { kind: "text", mime: "text/plain", name: f.name, text: `(File "${f.name}" sirf us device pe hai jahan se bheji gayi thi; cloud sync mein badi files nahi jaati.)`, stripped: true };
        }
      data.updatedAt = t;
      await db.put(data, false);
    } else if (kind === "note") {
      if (deleted) await db.delNote(id);
      else await db.putRaw("notes", { ...data, updatedAt: t });
    } else if (kind === "study") {
      if (deleted) await db.delStudy(id);
      else await db.putRaw("study", { ...data, updatedAt: t });
    } else if (kind === "memory" && !deleted && Array.isArray(data?.list)) {
      deps.setMemory(data.list);
      set("memory-at", t);
    } else return null;
    return { kind, id, deleted: !!deleted };
  }

  async function pull() {
    const changes = [];
    let cursor = get("sync-cursor", "");
    for (let page = 0; page < 50; page++) {
      const q = `/rest/v1/s_items?select=kind,id,data,updated_at,deleted,server_at&order=server_at.asc&limit=100` + (cursor ? `&server_at=gt.${encodeURIComponent(cursor)}` : "");
      const rows = await call(q);
      for (const r of rows || []) {
        const c = await applyRemote(r);
        if (c) changes.push(c);
        cursor = r.server_at;
      }
      set("sync-cursor", cursor);
      if (!rows || rows.length < 100) break;
    }
    saveDirty();
    return changes;
  }

  async function push() {
    const keys = Object.keys(dirty);
    let sent = 0;
    for (let i = 0; i < keys.length; i += 20) {
      const rows = [];
      for (const key of keys.slice(i, i + 20)) {
        const [kind, ...rest] = key.split(":");
        const id = rest.join(":");
        if (dirty[key] === "del") rows.push({ user_id: session.user.id, kind, id, data: {}, updated_at: Date.now(), deleted: true });
        else {
          const it = await localItem(kind, id);
          if (it) rows.push({ user_id: session.user.id, kind, id, data: it.data, updated_at: it.t || Date.now(), deleted: false });
        }
      }
      if (rows.length) {
        await call("/rest/v1/s_items?on_conflict=user_id,kind,id", { method: "POST", body: rows, headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
        sent += rows.length;
      }
      for (const key of keys.slice(i, i + 20)) delete dirty[key];
      saveDirty();
    }
    return sent;
  }

  async function syncNow() {
    if (!ready() || !loggedIn()) return null;
    if (navigator.onLine === false) {
      report("📴 Offline: net aate hi sync hoga");
      return null;
    }
    if (running) return running;
    report("⏳ Sync ho raha hai…");
    running = (async () => {
      try {
        const changes = await pull();
        const sent = await push();
        set("sync-last", Date.now());
        lastError = "";
        report(`✅ Synced ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
        if (changes.length) deps.onPulled?.(changes);
        return { pulled: changes.length, sent };
      } catch (e) {
        lastError = e.message;
        report("⚠ Sync nahi hua: " + e.message);
        throw e;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function start() {
    if (timer || !ready() || !loggedIn()) return;
    timer = setInterval(() => document.visibilityState === "visible" && syncNow().catch(() => {}), 120000);
    syncNow().catch(() => {});
  }
  addEventListener("online", () => syncNow().catch(() => {}));
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && loggedIn() && syncNow().catch(() => {}));

  return {
    ready,
    loggedIn,
    user: () => session?.user || null,
    config: () => ({ ...config }),
    setConfig(url, anon) {
      config = { url: String(url || "").trim().replace(/\/+$/, ""), anon: String(anon || "").trim() };
      set("sync-config", config);
    },
    lastSync: () => get("sync-last", 0),
    lastError: () => lastError,
    pending: () => Object.keys(dirty).length,
    signUp,
    logIn,
    logOut,
    resetPassword,
    syncNow,
    changed,
    start,
  };
}
