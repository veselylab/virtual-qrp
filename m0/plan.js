// M0.3 — experiment kmitočtového plánu (PHYSICS FIRST).
// Hledá dvojici (detekční kmitočet f_d, přijímaný tón p a šířka W), která má
// největší SKUTEČNĚ NAMĚŘENOU signálovou rezervu. Kandidáti f_d jsou složky
// bzučáku (základní tón a harmonické). Vše vyhodnocuje tentýž detektor v1.2
// nad zachyceným zvukem z mikrofonu. Žádné potlačování ozvěny.
import { runDetector } from './detector-runner.js';
import { decodeEvents, normalize } from './decode.js';
import { fromMorse, DOWN } from './events.js';

export const PLAN_GRID = Object.freeze([
  { p: 600, width: 500 }, { p: 600, width: 200 },
  { p: 1000, width: 500 }, { p: 1000, width: 200 },
  { p: 1300, width: 500 }, { p: 1300, width: 200 },
]);
export const KEY_TEXT = 'VVV VVV';
export const MIN_COMPONENT_SNR_DB = 20;   // složka musí být spolehlivě detekovatelná
const GUARD_HZ = 50;                      // f_d blíž než W/2 + 50 Hz k p = „v propusti“

const pct = (a, q) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * (b.length - 1)))]; };
const db20 = x => 20 * Math.log10(Math.max(1e-12, x));
const r1 = x => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

export const inBand = (f, p, width) => Math.abs(f - p) < width / 2 + GUARD_HZ;
// Notche výstupu: na všech kandidátech mimo propust (uvnitř by vyřízly stanice).
export const notchesFor = (freqs, p, width) => freqs.filter(f => !inBand(f, p, width));

// Kandidáti f_d: složky bzučáku do 30 dB pod nejsilnější, 200–4500 Hz, max 4.
export function candidateFrequencies(buzzer, fb) {
  const peaks = (buzzer?.peaks || []).filter(q => q.dbReStrongest >= -30 && q.hz >= 200 && q.hz <= 4500 && (!buzzer.fundamentalHz || q.harmonic));
  const list = peaks.map(q => q.hz);
  if (Number.isFinite(fb) && !list.some(f => Math.abs(f - fb) < 5)) list.push(fb);
  return [...new Set(list.map(f => Math.round(f * 10) / 10))].slice(0, 4).sort((a, b) => a - b);
}

// Signál bzučáku na každém kandidátovi: detektor nad zachyceným VVV (výstup ztlumen).
export function componentLevels(samples, fs, freqs, { wpm = 18 } = {}) {
  return freqs.map(f => {
    const d = runDetector(samples, fs, { freq: f }, { collectLevels: true });
    const on = d.levels.filter(l => l.on).map(l => l.env);
    const off = d.levels.filter(l => !l.on && l.frame > fs * 0.35).map(l => l.env);
    const signalLevel = pct(on, 0.9), noiseLevel = pct(off, 0.5);
    const decoded = decodeEvents(d.events, { fs, wpm }).text;
    const vCount = (decoded.match(/V/g) || []).length;
    const snrDb = db20(signalLevel) - db20(noiseLevel);
    return { fHz: f, signalLevel, noiseLevel, snrDb: r1(snrDb), signalDbfs: r1(db20(signalLevel)), decoded, usable: vCount >= 3 && snrDb >= MIN_COMPONENT_SNR_DB };
  });
}

// Přeslech na f_d: operátor neklíčuje, každá hrana je falešná. Rezerva = o kolik
// dB zůstala obálka v celém detekčním pásmu pod prahem (záporná = překročení).
export function crosstalkAt(samples, fs, f, signalLevel) {
  const d = runDetector(samples, fs, { freq: f, signalLevel }, { collectLevels: true });
  let margin = Infinity;
  for (const l of d.levels) if (!l.on && l.frame > fs * 0.35 && l.env > 0 && l.threshold > 0) margin = Math.min(margin, 20 * Math.log10(l.threshold / l.env));
  return { edges: d.events.length, edgesPerMin: r1(d.events.length * 60 / (samples.length / fs)), marginDb: r1(margin) };
}

// Současný příjem a klíčování: operátor klíčuje KEY_TEXT během provozu.
export function keyingAt(samples, fs, f, signalLevel, { wpm = 18, text = KEY_TEXT } = {}) {
  const d = runDetector(samples, fs, { freq: f, signalLevel });
  const marks = d.events.filter(e => e.type === DOWN).length;
  const expectedMarks = fromMorse(text, { wpm }).events.filter(e => e.type === DOWN).length;
  const decoded = decodeEvents(d.events, { fs, wpm }).text;
  return { decoded, ok: normalize(decoded) === normalize(text), marks, expectedMarks, missed: Math.max(0, expectedMarks - marks), extra: Math.max(0, marks - expectedMarks) };
}

// Pořadí dvojic podle naměřené rezervy: nejdřív při provozní hlasitosti, pak
// při maximu. Dvojice s nepoužitelnou složkou nebo f_d v propusti jdou dolů.
export function rankPairs(rows, components, { opAf, maxAf = 100 }) {
  const comp = new Map(components.map(c => [c.fHz, c]));
  const keyOf = r => `${r.fHz}|${r.p}|${r.width}`;
  const pairs = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    if (!pairs.has(k)) pairs.set(k, { fHz: r.fHz, p: r.p, width: r.width, inBand: inBand(r.fHz, r.p, r.width), usable: !!comp.get(r.fHz)?.usable, signalDbfs: comp.get(r.fHz)?.signalDbfs ?? null, byAf: {} });
    pairs.get(k).byAf[r.af] = { marginDb: r.marginDb, edgesPerMin: r.edgesPerMin };
  }
  // Pořadí: použitelná složka mimo propust → bez falešných hran i při plné
  // hlasitosti → rezerva při provozní hlasitosti → rezerva při maximu.
  const op = q => q.byAf[opAf]?.marginDb ?? -Infinity, mx = q => q.byAf[maxAf]?.marginDb ?? -Infinity;
  const score = q => [q.usable && !q.inBand ? 1 : 0, op(q) > 0 && mx(q) > 0 ? 1 : 0, op(q), mx(q)];
  const list = [...pairs.values()].map(q => ({ ...q, opMarginDb: q.byAf[opAf]?.marginDb ?? null, maxMarginDb: q.byAf[maxAf]?.marginDb ?? null }));
  list.sort((a, b) => { const x = score(a), y = score(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; });
  return list;
}

// Doporučení: první dvojice v pořadí s kladnou rezervou při provozní hlasitosti.
// Když proběhl test klíčování, musí ho doporučená dvojice projít; netestovanou
// dvojici v tom případě nedoporučí (pro ni nemáme měření se současným klíčováním).
export function recommend(ranking, keying = []) {
  const tested = q => keying.find(x => x.fHz === q.fHz && x.p === q.p && x.width === q.width && x.ownPair);
  const eligible = ranking.filter(q => q.usable && !q.inBand && q.opMarginDb > 0);
  if (!eligible.length) return { pair: null, reason: 'žádná dvojice nemá kladnou rezervu při provozní hlasitosti: samotné kmitočtové oddělení nestačí, je třeba snížit úroveň reproduktoru nebo použít sluchátka' };
  const best = keying.length ? eligible.find(q => tested(q)?.ok) : eligible[0];
  if (!best) return { pair: null, reason: 'žádná testovaná dvojice neprošla klíčováním během příjmu (chybějící nebo nadbytečné značky)' };
  return { pair: { fHz: best.fHz, p: best.p, width: best.width }, opMarginDb: best.opMarginDb, maxMarginDb: best.maxMarginDb, keyingVerified: !!tested(best), reason: best.maxMarginDb > 0 ? 'bez falešných hran i při plné hlasitosti, největší rezerva při provozní hlasitosti' : 'největší rezerva při provozní hlasitosti; při plné hlasitosti falešné hrany' };
}
