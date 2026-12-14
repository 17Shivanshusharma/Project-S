// Sound for the opening intro, made live with Web Audio (no audio files, so S stays one file).
//   0.0–3.6 s  deep rumble + rising whoosh while the black hole grows (zoom)
//   3.6 s      the burst: a big boom, a crack and a fading shimmer
//   4.3 s      a soft chime when "PROJECT S" appears
// Browsers only allow sound after a tap, so if it's blocked the intro shows a "🔊 Tap for sound"
// button; tapping it starts the sound from where the intro is (the tap doesn't skip the intro).
const MUTE_KEY = "s-ai:intro-muted";
export const CHARGE_MS = 3600;
export const TITLE_MS = 4300;

function noiseBuffer(ac, seconds) {
  const buf = ac.createBuffer(1, Math.round(ac.sampleRate * seconds), ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

// Schedule every sound that is still ahead. `elapsed` = ms since the intro started.
export function schedule(ac, out, elapsed) {
  const now = ac.currentTime;
  const at = (ms) => now + Math.max(0, ms - elapsed) / 1000;
  const burstAt = at(CHARGE_MS);

  // 1. Charge: low rumble and a whoosh that rises until the burst.
  if (elapsed < CHARGE_MS) {
    const start = now;
    const rumble = ac.createOscillator();
    rumble.type = "sawtooth";
    rumble.frequency.setValueAtTime(38 + (elapsed / CHARGE_MS) * 40, start);
    rumble.frequency.exponentialRampToValueAtTime(90, burstAt);
    const rf = ac.createBiquadFilter();
    rf.type = "lowpass";
    rf.frequency.value = 180;
    const rg = ac.createGain();
    rg.gain.setValueAtTime(0.04, start);
    rg.gain.exponentialRampToValueAtTime(0.35, burstAt - 0.05);
    rg.gain.exponentialRampToValueAtTime(0.0001, burstAt + 0.08);
    rumble.connect(rf).connect(rg).connect(out);
    rumble.start(start);
    rumble.stop(burstAt + 0.1);

    const whoosh = ac.createBufferSource();
    whoosh.buffer = noiseBuffer(ac, 4);
    const wf = ac.createBiquadFilter();
    wf.type = "bandpass";
    wf.Q.value = 3;
    wf.frequency.setValueAtTime(200 + (elapsed / CHARGE_MS) * 600, start);
    wf.frequency.exponentialRampToValueAtTime(2600, burstAt);
    const wg = ac.createGain();
    wg.gain.setValueAtTime(0.02, start);
    wg.gain.exponentialRampToValueAtTime(0.22, burstAt - 0.05);
    wg.gain.exponentialRampToValueAtTime(0.0001, burstAt + 0.05);
    whoosh.connect(wf).connect(wg).connect(out);
    whoosh.start(start);
    whoosh.stop(burstAt + 0.1);

    // A thin rising tone for tension.
    const tone = ac.createOscillator();
    tone.type = "sine";
    tone.frequency.setValueAtTime(110, start);
    tone.frequency.exponentialRampToValueAtTime(880, burstAt);
    const tg = ac.createGain();
    tg.gain.setValueAtTime(0.0001, start);
    tg.gain.exponentialRampToValueAtTime(0.06, burstAt - 0.05);
    tg.gain.exponentialRampToValueAtTime(0.0001, burstAt + 0.02);
    tone.connect(tg).connect(out);
    tone.start(start);
    tone.stop(burstAt + 0.1);
  }

  // 2. Burst: kick drop + noise boom + bright crack + shimmer tail.
  if (elapsed < CHARGE_MS + 800) {
    const kick = ac.createOscillator();
    kick.type = "sine";
    kick.frequency.setValueAtTime(140, burstAt);
    kick.frequency.exponentialRampToValueAtTime(28, burstAt + 1.2);
    const kg = ac.createGain();
    kg.gain.setValueAtTime(0.9, burstAt);
    kg.gain.exponentialRampToValueAtTime(0.0001, burstAt + 1.6);
    kick.connect(kg).connect(out);
    kick.start(burstAt);
    kick.stop(burstAt + 1.7);

    const boom = ac.createBufferSource();
    boom.buffer = noiseBuffer(ac, 3);
    const bf = ac.createBiquadFilter();
    bf.type = "lowpass";
    bf.frequency.setValueAtTime(2400, burstAt);
    bf.frequency.exponentialRampToValueAtTime(120, burstAt + 2.5);
    const bg = ac.createGain();
    bg.gain.setValueAtTime(0.5, burstAt);
    bg.gain.exponentialRampToValueAtTime(0.0001, burstAt + 2.8);
    boom.connect(bf).connect(bg).connect(out);
    boom.start(burstAt);
    boom.stop(burstAt + 3);

    const shimmer = ac.createBufferSource();
    shimmer.buffer = noiseBuffer(ac, 3);
    const sf = ac.createBiquadFilter();
    sf.type = "highpass";
    sf.frequency.value = 5000;
    const sg = ac.createGain();
    sg.gain.setValueAtTime(0.25, burstAt);
    sg.gain.exponentialRampToValueAtTime(0.0001, burstAt + 2.2);
    shimmer.connect(sf).connect(sg).connect(out);
    shimmer.start(burstAt);
    shimmer.stop(burstAt + 2.5);
  }

  // 3. Title chime: a soft major chord that rings out.
  if (elapsed < TITLE_MS + 1500) {
    const t = at(TITLE_MS);
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = ac.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const g = ac.createGain();
      const s = t + i * 0.09;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.09, s + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 3.2);
      o.connect(g).connect(out);
      o.start(s);
      o.stop(s + 3.3);
    });
  }
}

// Starts the intro sound. Returns { stop() }. `btn` is the 🔊 button inside the intro.
export function introSound(startedAt, btn) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) {
    btn?.remove();
    return { stop() {} };
  }
  let ac = null;
  let out = null;
  let playing = false;
  const muted = () => {
    try {
      return localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      return false;
    }
  };
  const label = () => {
    if (!btn) return;
    btn.textContent = playing ? "🔊" : "🔇 Tap for sound";
    btn.setAttribute("aria-label", playing ? "Sound band karo" : "Sound chalao");
    btn.classList.toggle("on", playing);
  };
  const begin = () => {
    if (playing) return;
    ac ??= new AC();
    out = ac.createGain();
    out.gain.value = 0.8;
    const comp = ac.createDynamicsCompressor(); // keeps the boom loud but not clipping
    out.connect(comp).connect(ac.destination);
    schedule(ac, out, performance.now() - startedAt);
    playing = true;
    label();
  };
  const silence = () => {
    if (out) {
      try {
        out.gain.setTargetAtTime(0.0001, ac.currentTime, 0.05);
      } catch {}
      out = null;
    }
    playing = false;
    label();
  };

  if (!muted()) {
    // Works without a tap only if the browser already allows sound for this page.
    try {
      ac = new AC();
      if (ac.state === "running") begin();
      else {
        ac.resume().then(() => {
          if (ac.state === "running" && !playing && !muted()) begin();
        }).catch(() => {});
      }
    } catch {}
  }
  label();
  if (btn) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation(); // don't skip the intro
      if (playing) {
        silence();
        try {
          localStorage.setItem(MUTE_KEY, "1");
        } catch {}
        return;
      }
      try {
        localStorage.removeItem(MUTE_KEY);
      } catch {}
      ac ??= new AC();
      ac.resume().finally(begin);
    });
  }
  return {
    stop() {
      if (!ac) return;
      if (out) out.gain.setTargetAtTime(0.0001, ac.currentTime, 0.15);
      setTimeout(() => ac.close().catch(() => {}), 1200);
    },
  };
}
