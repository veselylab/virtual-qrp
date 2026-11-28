// Analýza diagnostiky přeslechu (čisté funkce, testované v Node).
// Úroveň na f_b se měří ve dvou šířkách: ±25 Hz (čára) a ±80 Hz (zhruba
// pásmo detektoru). Mechanismus se pozná ze sklonu úrovně na f_b vůči zisku
// výstupu: lineární přenos ≈ 1 dB/dB, 2. řád (H2, IM2) ≈ 2, 3. řád ≈ 3.
import { spectraFrames, meanSpectrumDb, bandLevelDb } from './dsp.js';

// Složky tónu bzučáku (M0.2): vrcholy max-hold spektra nad mediánem a odhad
// základního tónu, jehož násobky vrcholy vysvětlují. Jen měření.
export function toneComponents(samples, fs, { fb = null, minHz = 150, maxHz = 6000, count = 6, minSnr = 12 } = {}) {
  const { frames, binHz } = spectraFrames(samples, fs);
  if (!frames.length) return null;
  const n = frames[0].length, lo = Math.ceil(minHz / binHz), hi = Math.min(n - 2, Math.floor(maxHz / binHz));
  const mx = new Float32Array(n).fill(-Infinity);
  for (const f of frames) for (let k = lo; k <= hi; k++) if (f[k] > mx[k]) mx[k] = f[k];
  const sorted = Array.from(mx.slice(lo, hi + 1)).sort((a, b) => a - b), median = sorted[sorted.length >> 1];
  const peaks = [];
  for (let k = lo + 1; k < hi; k++) {
    if (mx[k] >= mx[k - 1] && mx[k] > mx[k + 1] && mx[k] - median >= minSnr) {
      const d = 0.5 * (mx[k - 1] - mx[k + 1]) / (mx[k - 1] - 2 * mx[k] + mx[k + 1] || 1);
      peaks.push({ hz: (k + Math.max(-0.5, Math.min(0.5, d))) * binHz, db: mx[k] });
    }
  }
  // Ponech nejsilnější vrchol v každém okolí 40 Hz, pak nejsilnější `count`.
  peaks.sort((a, b) => b.db - a.db);
  const kept = [];
  for (const p of peaks) if (!kept.some(q => Math.abs(q.hz - p.hz) < 40)) kept.push(p);
  const top = kept.slice(0, count), ref = top[0]?.db ?? 0;
  // Základní tón: kandidát f1 = vrchol/m (m ≤ 7), který vysvětlí nejvíc vrcholů
  // do 30 dB pod nejsilnějším (±1,5 %). Přijme se, vysvětlí-li ≥ 3 vrcholy,
  // nebo 2 vrcholy, z nichž jeden leží přímo na f1. Dvě náhodné shody nestačí.
  const strong = top.filter(p => p.db >= ref - 30);
  const harmonicOf = (f, f1) => { const r = f / f1, h = Math.round(r); return h >= 1 && Math.abs(r - h) / h < 0.015 ? h : null; };
  let best = null;
  for (const p of strong) for (let m = 1; m <= 7; m++) {
    const f1 = p.hz / m;
    if (f1 < minHz * 0.8) continue;
    const hs = strong.map(q => harmonicOf(q.hz, f1)).filter(Boolean);
    const ok = hs.length >= 3 || (hs.length === 2 && hs.includes(1));
    if (ok && (!best || hs.length > best.explained || (hs.length === best.explained && f1 > best.hz))) best = { hz: f1, explained: hs.length };
  }
  return {
    peaks: top.map(p => ({ hz: Math.round(p.hz * 10) / 10, dbReStrongest: Math.round((p.db - ref) * 10) / 10, harmonic: best ? harmonicOf(p.hz, best.hz) : null })),
    fundamentalHz: best ? Math.round(best.hz * 10) / 10 : null,
    explainedPeaks: best?.explained ?? 0,
    fbHarmonic: best && fb ? harmonicOf(fb, best.hz) : null,
  };
}

// Saturace: zisk vzroste o Δg ≥ 3 dB, ale úroveň o méně než polovinu → od této
// hlasitosti řetězec nereaguje lineárně (limiter, ořez, zpracování v zařízení).
export function saturationAf(rows, key) {
  const r = rows.filter(q => q.afPct > 0 && Number.isFinite(q[key])).sort((a, b) => a.gainDb - b.gainDb);
  for (let i = 1; i < r.length; i++) {
    const dg = r[i].gainDb - r[i - 1].gainDb, dl = r[i][key] - r[i - 1][key];
    if (dg >= 3 && dl < 0.5 * dg) return r[i].afPct;
  }
  return null;
}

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
// M0.2: sklon se počítá jen z hlasitostí pod saturací; při saturaci nebo
// nemonotónní odezvě je verdikt označen jako nespolehlivý.
export function summarizeSeries({ baseline, series, harmonics }) {
  const satSeries = saturationAf(series, 'passDb');
  const below = (rows, sat) => rows.filter(r => r.afPct > 0 && (sat === null || r.afPct < sat));
  const pts = (rows, key, base) => rows.map(r => ({ x: r.gainDb, y: excessDb(r[key], base) }));
  const usable = below(series, satSeries);
  const fbSlope = slope(pts(usable, 'fbWideDb', baseline.fbWideDb));
  const passSlope = slope(pts(usable, 'passDb', baseline.passDb));
  const firstFalse = series.find(r => r.edges > 0);
  const h = {};
  for (const k of [...new Set(harmonics.map(r => r.k))]) {
    const rows = harmonics.filter(r => r.k === k);
    const sat = saturationAf(rows, 'fundamentalDb');
    const ok = below(rows, sat), top = ok.at(-1);
    h[`H${k}`] = {
      f0Hz: rows[0]?.f0Hz,
      inputSaturatedFromAf: sat,
      slope: round(slope(pts(ok, 'harmonicDb', baseline.fbDb))),
      pointsUsed: ok.length,
      atHighestLinearDbReFundamental: top ? round(excessDb(top.harmonicDb, baseline.fbDb) - top.fundamentalDb) : null,
      edgesTotal: rows.reduce((s, r) => s + r.edges, 0),
    };
  }
  const ordered = series.filter(r => r.afPct > 0).sort((a, b) => a.gainDb - b.gainDb);
  const nonMonotonic = ordered.some((r, i, a) => i > 0 && r.passDb < a[i - 1].passDb - 1);
  const fbNonMonotonic = ordered.some((r, i, a) => i > 0 && r.fbWideDb < a[i - 1].fbWideDb - 3);
  const anySat = satSeries !== null || Object.values(h).some(x => x.inputSaturatedFromAf !== null);
  const reliable = !anySat && !nonMonotonic && !fbNonMonotonic && usable.length >= 2;
  return {
    reliable,
    warnings: [
      ...(satSeries !== null ? [`vstup v saturaci od AF ${satSeries} % (provoz)`] : []),
      ...Object.entries(h).filter(([, x]) => x.inputSaturatedFromAf !== null).map(([k, x]) => `${k}: vstup v saturaci od AF ${x.inputSaturatedFromAf} %`),
      ...(nonMonotonic ? ['úroveň v propusti nerostla s hlasitostí (adaptivní zpracování v zařízení?)'] : []),
      ...(fbNonMonotonic ? ['úroveň na f_b s hlasitostí místy klesla (rušení v místnosti nebo adaptivní zpracování)'] : []),
    ],
    fbSlopeDbPerDb: round(fbSlope),
    passbandSlopeDbPerDb: round(passSlope),
    mechanism: reliable ? mechanism(fbSlope) : `NESPOLEHLIVÉ — ${mechanism(fbSlope)}`,
    firstAfWithFalseEdges: firstFalse ? firstFalse.afPct : null,
    harmonics: h,
  };
}

const round = x => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
