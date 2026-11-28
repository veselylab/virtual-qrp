// Čisté DSP funkce bez závislosti na prohlížeči. Stejný kód běží v prohlížeči
// (předpočítané AudioBuffery) i v testech v Node.
import { RNG } from '../lib/v12/app.js';
import { marks } from './events.js';

// ── Biquad (RBJ Audio EQ Cookbook), transponovaná přímá forma II ────────────
export class Biquad {
  constructor(c) { Object.assign(this, c); this.z1 = 0; this.z2 = 0; }
  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

function rbj(type, f, fs, q) {
  const w0 = 2 * Math.PI * f / fs, cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
  else if (type === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
  else if (type === 'notch') { b0 = 1; b1 = -2 * cos; b2 = 1; }
  else throw new Error(`Neznámý typ filtru ${type}`);
  const a0 = 1 + alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * cos / a0, a2: (1 - alpha) / a0 };
}

// Butterworth 4. řádu = dvě biquad sekce s Q 0,5412 a 1,3066.
const BW4_Q = [0.5411961, 1.3065630];

// Virtuální CW filtr: horní propust 4. řádu na p − šířka/2 a dolní propust
// 4. řádu na p + šířka/2 (strmost 24 dB/okt.), volitelně notch na fNotch.
// M0.3: notchHz smí být i pole kmitočtů (jen výstup, detekce se nemění).
export function receiverFilter(fs, { p = 600, width = 500, notchHz = null, notchWidth = 120 } = {}) {
  const stages = [];
  for (const q of BW4_Q) stages.push(new Biquad(rbj('highpass', Math.max(20, p - width / 2), fs, q)));
  for (const q of BW4_Q) stages.push(new Biquad(rbj('lowpass', Math.min(fs / 2 - 100, p + width / 2), fs, q)));
  for (const f of [].concat(notchHz ?? []).filter(Boolean)) stages.push(new Biquad(rbj('notch', f, fs, f / notchWidth)));
  return {
    process(x) { for (let i = 0; i < stages.length; i++) x = stages[i].process(x); return x; },
    processBuffer(buf) { for (let i = 0; i < buf.length; i++) buf[i] = this.process(buf[i]); return buf; },
  };
}

// Přičte do bufferu tóny podle událostí (náběh a doběh zvýšeným kosinem).
export function addTone(buf, fs, events, { freq, amp = 0.2, rampMs = 5, t0 = 0 } = {}) {
  const ramp = Math.max(1, Math.round(fs * rampMs / 1000));
  const w = 2 * Math.PI * freq / fs;
  for (const m of marks(events)) {
    const a = Math.round((m.t - t0) * fs), b = Math.round((m.t + m.dur - t0) * fs);
    for (let i = Math.max(0, a); i < Math.min(buf.length, b); i++) {
      const k = Math.min(1, (i - a) / ramp, (b - i) / ramp);
      const env = k >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, k));
      buf[i] += amp * env * Math.sin(w * i);
    }
  }
  return buf;
}

export function whiteNoise(n, rms, seed = 1) {
  const rng = new RNG(seed), out = new Float32Array(n), a = rms * Math.sqrt(3);
  for (let i = 0; i < n; i++) out[i] = a * (rng.next() * 2 - 1);
  return out;
}

export function rms(buf, from = 0, to = buf.length) {
  let s = 0; for (let i = from; i < to; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

export function peak(buf) { let m = 0; for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i])); return m; }

export const PEAK_CEILING = 0.5; // −6 dBFS: strop výstupu daný konstrukcí (V6)

// Výstup přijímače: stanice + šum pásma → virtuální CW filtr (+ notch).
// stations: [{events, offsetHz, amp}], tón stanice = p + offsetHz.
// noiseRms: efektivní hodnota šumu pásma ZA filtrem.
export function renderReceiver({ fs, seconds, p = 600, width = 500, notchHz = null, stations = [], noiseRms = 0.02, seed = 7 }) {
  const n = Math.round(fs * seconds);
  const sig = new Float32Array(n);
  for (const s of stations) addTone(sig, fs, s.events, { freq: p + s.offsetHz, amp: s.amp });
  receiverFilter(fs, { p, width, notchHz }).processBuffer(sig);
  const out = sig;
  if (noiseRms > 0) {
    const noise = whiteNoise(n, 1, seed);
    receiverFilter(fs, { p, width, notchHz }).processBuffer(noise);
    // Měřítko šumu z ustálené části (první 0,1 s je náběh filtru).
    const k = noiseRms / Math.max(1e-12, rms(noise, Math.min(n - 1, Math.round(fs * 0.1))));
    for (let i = 0; i < n; i++) out[i] += k * noise[i];
  }
  const pk = peak(out);
  const scale = pk > PEAK_CEILING ? PEAK_CEILING / pk : 1;
  if (scale !== 1) for (let i = 0; i < n; i++) out[i] *= scale;
  return { data: out, scale, peak: pk * scale };
}

// ── FFT a spektra ─────────────────────────────────────────────────────────
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k], ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br; im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br; im[i + k + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export function fftSizeFor(fs, seconds = 0.085) {
  let n = 256; while (n < fs * seconds) n <<= 1; return n;
}

// Spektra (dB) po rámcích s Hannovým oknem.
export function spectraFrames(samples, fs, { size = fftSizeFor(fs), hop = size } = {}) {
  const win = new Float64Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));
  const frames = [];
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let start = 0; start + size <= samples.length; start += hop) {
    for (let i = 0; i < size; i++) { re[i] = samples[start + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const db = new Float32Array(size / 2);
    for (let k = 0; k < size / 2; k++) db[k] = 10 * Math.log10((re[k] * re[k] + im[k] * im[k]) / (size * size) + 1e-20);
    frames.push(db);
  }
  return { frames, binHz: fs / size };
}

// Průměr spekter v doméně výkonu, vrací dB.
export function meanSpectrumDb(frames) {
  if (!frames.length) return null;
  const acc = new Float64Array(frames[0].length);
  for (const f of frames) for (let k = 0; k < f.length; k++) acc[k] += Math.pow(10, f[k] / 10);
  const out = new Float32Array(acc.length);
  for (let k = 0; k < acc.length; k++) out[k] = 10 * Math.log10(acc[k] / frames.length + 1e-20);
  return out;
}

// Úroveň (dB) v pásmu ±halfWidthHz kolem f.
export function bandLevelDb(spectrumDb, binHz, f, halfWidthHz = 25) {
  const a = Math.max(0, Math.floor((f - halfWidthHz) / binHz)), b = Math.min(spectrumDb.length - 1, Math.ceil((f + halfWidthHz) / binHz));
  let s = 0; for (let k = a; k <= b; k++) s += Math.pow(10, spectrumDb[k] / 10);
  return 10 * Math.log10(s + 1e-20);
}

// 16bit PCM WAV (mono) pro korpus nahrávek.
export function encodeWav(samples, fs) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, fs, true); v.setUint32(28, fs * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return buf;
}

export function decodeWav(arrayBuffer) {
  const v = new DataView(arrayBuffer);
  const fs = v.getUint32(24, true), bits = v.getUint16(34, true), ch = v.getUint16(22, true);
  if (bits !== 16 || ch !== 1) throw new Error('Podporován jen 16bit mono WAV');
  let o = 12;
  while (o + 8 <= v.byteLength) {
    const id = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3)), len = v.getUint32(o + 4, true);
    if (id === 'data') {
      const n = len / 2, out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = v.getInt16(o + 8 + i * 2, true) / 0x7fff;
      return { samples: out, fs };
    }
    o += 8 + len + (len & 1);
  }
  throw new Error('WAV bez bloku data');
}
