// Analýza diagnostiky přeslechu (čisté funkce, testované v Node).
// Úroveň na f_b se měří ve dvou šířkách: ±25 Hz (čára) a ±80 Hz (zhruba
// pásmo detektoru). Mechanismus se pozná ze sklonu úrovně na f_b vůči zisku
// výstupu: lineární přenos ≈ 1 dB/dB, 2. řád (H2, IM2) ≈ 2, 3. řád ≈ 3.
import { spectraFrames, meanSpectrumDb, bandLevelDb } from './dsp.js';

export const SERIES_LEVELS = Object.freeze([0, 25, 50, 75, 100]);
export const TONE_LEVELS = Object.freeze([25, 50, 75, 100]);

// Stejné mapování jako AudioIO.setAfGain: zisk = (AF/100)².
export const afGain = pct => (Math.max(0, Math.min(100, pct)) / 100) ** 2;
export const afGainDb = pct => (pct > 0 ? 40 * Math.log10(pct / 100) : -Infinity);

export function rangeLevelDb(spectrumDb, binHz, lo, hi) {
  const a = Math.max(0, Math.floor(lo / binHz)), b = Math.min(spectrumDb.length - 1, Math.ceil(hi / binHz));
  let s = 0; for (let k = a; k <= b; k++) s += Math.pow(10, spectrumDb[k] / 10);
  return 10 * Math.log10(s + 1e-20);
}

// Úrovně jednoho úseku záznamu mikrofonu (nebo digitálního výstupu).
export function analyzeSegment(samples, fs, { fb, p = 600, width = 500, probes = [] }) {
  const { frames, binHz } = spectraFrames(samples, fs);
  const m = meanSpectrumDb(frames);
  const out = {
    fbDb: bandLevelDb(m, binHz, fb, 25),
    fbWideDb: bandLevelDb(m, binHz, fb, 80),
    passDb: rangeLevelDb(m, binHz, p - width / 2, p + width / 2),
    probes: {},
  };
  for (const f of probes) out.probes[Math.round(f)] = bandLevelDb(m, binHz, f, 25);
  return out;
}

// Výkonový přírůstek nad základní úrovní (dB). Pod základ + 1 dB → NaN.
export function excessDb(levelDb, baseDb) {
  if (!(levelDb > baseDb + 1)) return NaN;
  return 10 * Math.log10(Math.pow(10, levelDb / 10) - Math.pow(10, baseDb / 10));
}

// Sklon přímky metodou nejmenších čtverců; body s NaN se vynechají.
export function slope(points) {
  const p = points.filter(q => Number.isFinite(q.x) && Number.isFinite(q.y));
  if (p.length < 2) return NaN;
  const mx = p.reduce((s, q) => s + q.x, 0) / p.length, my = p.reduce((s, q) => s + q.y, 0) / p.length;
  let num = 0, den = 0;
  for (const q of p) { num += (q.x - mx) * (q.y - my); den += (q.x - mx) ** 2; }
  return den > 0 ? num / den : NaN;
}

export function mechanism(s) {
  if (!Number.isFinite(s)) return 'neurčeno (signál pod šumem nebo málo bodů)';
  if (s < 0.6) return 'nesouvisí s hlasitostí výstupu';
  if (s < 1.5) return 'lineární přenos (1. řád): energie na f_b je už ve výstupu nebo jde o frekvenční charakteristiku reproduktoru';
  if (s < 2.5) return '2. řád: harmonická H2 / intermodulace IM2 reproduktoru nebo mikrofonu';
  return '3. a vyšší řád: H3 / IM3, silné zkreslení';
}

// Souhrn série: sklony a první hlasitost, při které vznikají falešné hrany.
export function summarizeSeries({ baseline, series, harmonics }) {
  const pts = (rows, key, base) => rows.filter(r => r.afPct > 0).map(r => ({ x: r.gainDb, y: excessDb(r[key], base) }));
  const fbSlope = slope(pts(series, 'fbWideDb', baseline.fbWideDb));
  const passSlope = slope(pts(series, 'passDb', baseline.passDb));
  const firstFalse = series.find(r => r.edges > 0);
  const h = {};
  for (const k of [...new Set(harmonics.map(r => r.k))]) {
    const rows = harmonics.filter(r => r.k === k);
    const top = rows.at(-1);
    h[`H${k}`] = {
      f0Hz: rows[0]?.f0Hz,
      slope: round(slope(rows.map(r => ({ x: r.gainDb, y: excessDb(r.harmonicDb, baseline.fbDb) })))),
      atMaxDbReFundamental: top ? round(excessDb(top.harmonicDb, baseline.fbDb) - top.fundamentalDb) : null,
      edgesTotal: rows.reduce((s, r) => s + r.edges, 0),
    };
  }
  return {
    fbSlopeDbPerDb: round(fbSlope),
    passbandSlopeDbPerDb: round(passSlope),
    mechanism: mechanism(fbSlope),
    firstAfWithFalseEdges: firstFalse ? firstFalse.afPct : null,
    harmonics: h,
  };
}

const round = x => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
