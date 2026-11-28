// Automatická kalibrace (spec v1.1, kap. 9) a volba ochrany proti přeslechu
// (kap. 8). Čisté funkce: vstupem jsou vzorky, výstupem rozhodnutí. Tentýž kód
// běží v prohlížeči nad zachyceným zvukem i v testech nad syntetikou a WAV.
import { pickTonePeak, estimateHandTiming, Classifier } from '../lib/v12/app.js';
import { spectraFrames, meanSpectrumDb, bandLevelDb } from './dsp.js';
import { runDetector } from './detector-runner.js';
import { DOWN, feedClassifier } from './events.js';

// Výchozí meze = předpoklad P-09; ladí se měřením v M0 a M1.
export const CAL_DEFAULTS = Object.freeze({
  minHz: 200,          // nejnižší přijatelný tón bzučáku
  maxHz: 4500,         // nejvyšší přijatelný tón bzučáku
  minToneSnrDb: 15,    // vrchol spektra nad mediánem (pickTonePeak v1.2)
  minDetSnrDb: 15,     // obálka značky nad klidovou obálkou detektoru
  minV: 3,             // nejméně tři znaky V
  ratioMin: 2.0,       // poměr čárka/tečka lidského klíčování
  ratioMax: 4.5,
  maxDriftHz: 30,      // stabilita tónu (dolaďování PLL detektoru)
  maxDitCv: 0.35,      // konzistence délek teček
});

const percentile = (a, q) => {
  if (!a.length) return NaN;
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.max(0, Math.floor(q * (b.length - 1))))];
};
const db20 = x => 20 * Math.log10(Math.max(1e-12, x));

// Analýza zachyceného VVV. Vrací vždy objekt s ok/reasons a změřenými hodnotami.
export function analyzeVVV(samples, fs, options = {}) {
  const o = { ...CAL_DEFAULTS, ...options };
  const r = { ok: false, reasons: [], fs, seconds: samples.length / fs };

  // 1) Tón bzučáku: vrchol spektra (pickTonePeak v1.2, rozšířený rozsah).
  const { frames, binHz } = spectraFrames(samples, fs);
  try {
    const tone = pickTonePeak(frames, binHz, { minHz: o.minHz, maxHz: Math.min(o.maxHz, fs / 2 - 300), minSnr: o.minToneSnrDb });
    r.fb = tone.hz; r.toneSnrDb = tone.snr;
  } catch (e) {
    r.reasons.push(`tón: ${e.message}`);
    return r;
  }

  // 2) Hrany: tentýž detektor jako v AudioWorkletu.
  const det = runDetector(samples, fs, { freq: r.fb, minHz: o.minHz, maxHz: o.maxHz }, { collectLevels: true });
  r.events = det.events;
  r.driftHz = det.processor.freq - r.fb;
  const onEnv = det.levels.filter(l => l.on).map(l => l.env);
  const offEnv = det.levels.filter(l => !l.on && l.frame > fs * 0.35).map(l => l.env);
  r.signalLevel = percentile(onEnv, 0.9);
  r.noiseLevel = percentile(offEnv, 0.5);
  r.detSnrDb = db20(r.signalLevel) - db20(r.noiseLevel);

  // 3) Tempo a asymetrie hran (estimateHandTiming v1.2).
  let timing = null;
  try {
    timing = estimateHandTiming(det.edges, fs);
    r.wpm = timing.wpm; r.ditMs = timing.dot; r.edgeBiasMs = timing.edgeBias;
  } catch (e) {
    r.reasons.push(`tempo: ${e.message}`);
  }

  // 4) Dekódování (Classifier v1.2) a ověření, že jde o VVV.
  if (timing) {
    const cl = new Classifier({ sampleRate: fs, wpm: timing.wpm, edgeBias: timing.edgeBias, endSilence: 1e9 });
    for (const ev of det.events) { cl.tick(ev.t * 1000 - 0.01); feedClassifier(cl, ev, fs); }
    cl.tick(samples.length / fs * 1000 + 5000);
    const text = cl.text.replace(/\s+/g, ' ').trim();
    const st = cl.stats();
    r.text = text;
    r.vCount = (text.match(/V/g) || []).length;
    r.otherChars = text.replace(/[V\s]/g, '').length;
    r.ratio = st.ratio;
    const dits = st.marks.filter(x => x - timing.edgeBias < 1.9 * cl.dot);
    const mean = dits.reduce((a, b) => a + b, 0) / Math.max(1, dits.length);
    r.ditCv = dits.length > 1 ? Math.sqrt(dits.reduce((s, x) => s + (x - mean) ** 2, 0) / dits.length) / mean : NaN;
    r.marks = st.markCount;
  }

  // 5) Kritéria použitelnosti (spec Z-CAL-02).
  const fail = (cond, msg) => { if (cond) r.reasons.push(msg); };
  fail(!(r.detSnrDb >= o.minDetSnrDb), `odstup ${fmt(r.detSnrDb)} dB < ${o.minDetSnrDb} dB`);
  fail(!(Math.abs(r.driftHz) <= o.maxDriftHz), `tón nestabilní (posun ${fmt(r.driftHz)} Hz)`);
  if (timing) {
    fail(!(r.vCount >= o.minV), `rozpoznáno ${r.vCount ?? 0}× V, potřeba ${o.minV}`);
    fail(r.otherChars > Math.floor((r.vCount || 0) / 3), `jiné znaky než V: „${r.text}“`);
    fail(!(r.ratio >= o.ratioMin && r.ratio <= o.ratioMax), `poměr čárka/tečka ${fmt(r.ratio)} mimo ${o.ratioMin}–${o.ratioMax}`);
    fail(!(r.ditCv <= o.maxDitCv), `nestejné tečky (CV ${fmt(r.ditCv)})`);
  }
  r.ok = r.reasons.length === 0;
  return r;
}

const fmt = x => Number.isFinite(x) ? (Math.round(x * 10) / 10).toString() : '—';

// ── Ochrana proti přeslechu (spec kap. 8, Z-XT-04) ─────────────────────────
export const XT_DEFAULTS = Object.freeze({ p0: 600, width: 500, guard: 150, pMin: 400, pMax: 1000, pStep: 10, leakLimitDb: 3 });

// fb: tón bzučáku; leakageDb: o kolik se na fb zvedne úroveň mikrofonu, když
// hraje šum pásma (null = neznámo). Vrací {mode, p, notchHz, reason}.
export function selectProtection(fb, leakageDb = null, options = {}) {
  const o = { ...XT_DEFAULTS, ...options };
  const clear = p => Math.abs(fb - p) >= o.width / 2 + o.guard;
  if (clear(o.p0)) return { mode: 'A', p: o.p0, notchHz: fb, reason: 'bzučák mimo propust' };
  let best = null;
  for (let p = o.pMin; p <= o.pMax; p += o.pStep) {
    if (clear(p) && (best === null || Math.abs(p - o.p0) < Math.abs(best - o.p0))) best = p;
  }
  if (best !== null) return { mode: 'B', p: best, notchHz: fb, reason: `tón příjmu posunut na ${best} Hz` };
  if (leakageDb !== null && Number.isFinite(leakageDb) && leakageDb < o.leakLimitDb) {
    return { mode: 'C', p: o.p0, notchHz: null, reason: `nelze oddělit, přeslech ${fmt(leakageDb)} dB (nízký)` };
  }
  return { mode: 'D', p: o.p0, notchHz: fb, reason: leakageDb === null ? 'nelze oddělit, přeslech neznámý' : `nelze oddělit, přeslech ${fmt(leakageDb)} dB` };
}

// Přenos výstup → mikrofon na frekvenci f z průměrných spekter
// bez výstupu (off) a s šumem pásma (on). Kladné dB = výstup je v mikrofonu slyšet.
export function leakageDb(spectrumOffDb, spectrumOnDb, binHz, f) {
  if (!spectrumOffDb || !spectrumOnDb) return null;
  return bandLevelDb(spectrumOnDb, binHz, f) - bandLevelDb(spectrumOffDb, binHz, f);
}

export function averageSpectrum(samples, fs) {
  const { frames, binHz } = spectraFrames(samples, fs);
  return { db: meanSpectrumDb(frames), binHz };
}

// Počet značek (stisků) v událostech — pomocník pro testy a protokol.
export const countMarks = events => events.filter(e => e.type === DOWN).length;
