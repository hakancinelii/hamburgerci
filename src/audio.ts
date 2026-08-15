/**
 * Procedural audio engine for Hamburgerci
 * All sounds generated via Web Audio API — zero external assets.
 */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxGain: GainNode | null = null;
let muted = false;

function ensureCtx(): AudioContext {
  if (!ctx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    ctx = new Ctx();
    master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);
    sfxGain = ctx.createGain();
    sfxGain.gain.value = 1.0;
    sfxGain.connect(master);
  }
  void ctx.resume();
  return ctx;
}

function out(): GainNode {
  ensureCtx();
  return sfxGain!;
}

export function isMuted(): boolean {
  return muted;
}

export function toggleMute(): boolean {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.6;
  return muted;
}

/* ── Utilities ── */

function osc(
  t: number,
  freq: number,
  dur: number,
  type: OscillatorType,
  vol: number,
  dest?: AudioNode,
) {
  const c = ensureCtx();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(dest ?? out());
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(t: number, dur: number, vol: number, hipass = 800) {
  const c = ensureCtx();
  const len = Math.ceil(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * vol;
  const src = c.createBufferSource();
  src.buffer = buf;
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = hipass;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(hp);
  hp.connect(g);
  g.connect(out());
  src.start(t);
  src.stop(t + dur + 0.05);
}

/* ── Sound effects ── */

/** Ingredient placed on burger — soft "pop" */
export function playAdd() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 680, 0.08, "sine", 0.25);
  osc(t + 0.02, 880, 0.06, "triangle", 0.15);
}

/** Burger served — bright cha-ching bell */
export function playServe() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 1200, 0.15, "sine", 0.3);
  osc(t + 0.08, 1600, 0.12, "sine", 0.25);
  osc(t + 0.15, 2000, 0.18, "triangle", 0.2);
  // cash register "ka-ching"
  noise(t, 0.06, 0.15, 3000);
}

/** Combo sound — rising pitch dings based on combo count */
export function playCombo(combo: number) {
  if (muted) return;
  const t = ensureCtx().currentTime;
  const base = 600 + Math.min(combo, 15) * 80;
  for (let i = 0; i < Math.min(combo, 5); i++) {
    osc(t + i * 0.06, base + i * 120, 0.12, "sine", 0.2);
  }
  if (combo >= 5) {
    osc(t + 0.3, base + 600, 0.25, "triangle", 0.2);
  }
}

/** Money earned — coin drop sound */
export function playMoney() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 2200, 0.05, "square", 0.08);
  osc(t + 0.04, 3300, 0.04, "square", 0.06);
  osc(t + 0.08, 4400, 0.06, "sine", 0.06);
}

/** Error / wrong order — low buzz */
export function playError() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 180, 0.18, "sawtooth", 0.2);
  osc(t + 0.1, 140, 0.22, "sawtooth", 0.18);
}

/** Customer timeout / leave angry — descending tone */
export function playTimeout() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  const c = ensureCtx();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(500, t);
  o.frequency.linearRampToValueAtTime(200, t + 0.3);
  g.gain.setValueAtTime(0.2, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g);
  g.connect(out());
  o.start(t);
  o.stop(t + 0.4);
}

/** Trash / discard burger */
export function playTrash() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  noise(t, 0.12, 0.2, 600);
  osc(t, 250, 0.1, "sine", 0.1);
}

/** New customer arrives — door bell */
export function playSpawn() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 988, 0.08, "sine", 0.12);
  osc(t + 0.1, 1318, 0.1, "sine", 0.1);
}

/** Day end — happy jingle */
export function playDayEnd() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  const notes = [523, 659, 784, 1047];
  notes.forEach((f, i) => {
    osc(t + i * 0.12, f, 0.2, "sine", 0.2);
    osc(t + i * 0.12, f * 1.5, 0.15, "triangle", 0.08);
  });
}

/** Game over — sad descend */
export function playGameOver() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  const notes = [440, 392, 349, 262];
  notes.forEach((f, i) => {
    osc(t + i * 0.2, f, 0.3, "sine", 0.2);
  });
}

/** Football — goal scored! */
export function playGoal() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  // crowd roar
  noise(t, 0.6, 0.25, 200);
  // ascending fanfare
  const fan = [523, 659, 784, 1047, 1318];
  fan.forEach((f, i) => {
    osc(t + 0.05 + i * 0.08, f, 0.2, "triangle", 0.18);
  });
  // whistle
  osc(t + 0.5, 3200, 0.4, "sine", 0.1);
}

/** Football — kick sound */
export function playKick() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  noise(t, 0.04, 0.2, 400);
  osc(t, 180, 0.06, "sine", 0.15);
}

/** Football — pass sound */
export function playPass() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 400, 0.05, "sine", 0.1);
  noise(t, 0.03, 0.08, 1200);
}

/** Button click feedback */
export function playClick() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 800, 0.03, "sine", 0.08);
}

/** Upgrade purchased */
export function playUpgrade() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 440, 0.1, "sine", 0.15);
  osc(t + 0.08, 554, 0.1, "sine", 0.15);
  osc(t + 0.16, 659, 0.12, "sine", 0.18);
  osc(t + 0.24, 880, 0.2, "triangle", 0.12);
}

/** Achievement unlocked — triumphant fanfare */
export function playAchievement() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  const notes = [523, 659, 784, 1047];
  notes.forEach((f, i) => {
    osc(t + i * 0.1, f, 0.25, "sine", 0.2);
    osc(t + i * 0.1 + 0.05, f * 1.25, 0.15, "triangle", 0.1);
  });
  noise(t + 0.35, 0.15, 0.08, 4000);
}

/** Stock purchased */
export function playStock() {
  if (muted) return;
  const t = ensureCtx().currentTime;
  osc(t, 600, 0.06, "sine", 0.1);
  osc(t + 0.05, 750, 0.06, "sine", 0.1);
}
