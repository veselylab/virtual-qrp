// Diagnostika přeslechu: analýza pozná mechanismus podle sklonu dB/dB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSegment, slope, excessDb, afGain, afGainDb, summarizeSeries, toneComponents, saturationAf, TONE_LEVELS, SERIES_LEVELS } from '../m0/xt-analysis.js';
import { whiteNoise } from '../m0/dsp.js';

const FS = 48000, FB = 1504;

// Reproduktor jako polynom: y = x + c2·x² + c3·x³ (+ šum mikrofonu).
function speaker(x, { c2 = 0, c3 = 0 }) { return x + c2 * x * x + c3 * x * x * x; }
function tone(f, amp, seconds = 1.5) {
  const n = Math.round(FS * seconds), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin(2 * Math.PI * f * i / FS);
  return out;
}
function micOf(sig, model, noise = 1e-4) {
  const nz = whiteNoise(sig.length, noise, 9), out = new Float32Array(sig.length);
  for (let i = 0; i < sig.length; i++) out[i] = speaker(sig[i], model) + nz[i];
  return out;
}
const baseline = analyzeSegment(whiteNoise(FS * 1.5, 1e-4, 9), FS, { fb: FB });

function harmonicRows(k, model) {
  const f0 = FB / k;
  return TONE_LEVELS.map(pct => {
    const s = analyzeSegment(micOf(tone(f0, 0.5 * afGain(pct)), model), FS, { fb: FB, probes: [f0] });
    return { k, f0Hz: f0, afPct: pct, gainDb: afGainDb(pct), fundamentalDb: s.probes[Math.round(f0)], harmonicDb: s.fbDb, edges: 0 };
  });
}

test('mapování AF GAIN odpovídá výstupu: 50 % = −12 dB, 100 % = 0 dB', () => {
  assert.equal(afGain(50), 0.25);
  assert.ok(Math.abs(afGainDb(50) + 12.04) < 0.01);
  assert.equal(afGainDb(100), 0);
  assert.equal(afGainDb(0), -Infinity);
  assert.deepEqual([...SERIES_LEVELS], [0, 25, 50, 75, 100]);
});

test('sklon a přírůstek nad šumem', () => {
  assert.ok(Math.abs(slope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }]) - 2) < 1e-9);
  assert.ok(Number.isNaN(slope([{ x: 1, y: NaN }])));
  assert.ok(Number.isNaN(excessDb(-80, -80)));
  assert.ok(Math.abs(excessDb(-60, -80) - (-60.04)) < 0.01);
});

test('reproduktor s 2. harmonickou: tón 752 Hz → sklon na 1504 Hz ≈ 2', () => {
  const sum = summarizeSeries({ baseline, series: [], harmonics: harmonicRows(2, { c2: 0.05 }) });
  assert.ok(Math.abs(sum.harmonics.H2.slope - 2) < 0.2, `sklon ${sum.harmonics.H2.slope}`);
});

test('reproduktor s 3. harmonickou: tón 501 Hz → sklon na 1504 Hz ≈ 3', () => {
  const sum = summarizeSeries({ baseline, series: [], harmonics: harmonicRows(3, { c3: 0.2 }) });
  assert.ok(Math.abs(sum.harmonics.H3.slope - 3) < 0.3, `sklon ${sum.harmonics.H3.slope}`);
});

test('lineární únik (obsah výstupu přímo na f_b): sklon ≈ 1 a mechanismus „lineární“', () => {
  const series = SERIES_LEVELS.map(pct => {
    const g = afGain(pct), x = tone(600, 0.3 * g), leak = tone(FB, 0.003 * g);
    const s = analyzeSegment(micOf(x.map((v, i) => v + leak[i]), {}), FS, { fb: FB });
    return { afPct: pct, gainDb: afGainDb(pct), edges: 0, ...s };
  });
  const sum = summarizeSeries({ baseline, series, harmonics: [] });
  assert.ok(Math.abs(sum.fbSlopeDbPerDb - 1) < 0.15, `sklon ${sum.fbSlopeDbPerDb}`);
  assert.ok(Math.abs(sum.passbandSlopeDbPerDb - 1) < 0.15);
  assert.match(sum.mechanism, /lineární/);
});

test('mechanismus 2. řádu ze série provozu (tón v propusti 752 Hz, reproduktor H2)', () => {
  const series = SERIES_LEVELS.map(pct => {
    const s = analyzeSegment(micOf(tone(752, 0.5 * afGain(pct)), { c2: 0.05 }), FS, { fb: FB });
    return { afPct: pct, gainDb: afGainDb(pct), edges: pct >= 75 ? 4 : 0, ...s };
  });
  const sum = summarizeSeries({ baseline, series, harmonics: [] });
  assert.match(sum.mechanism, /2\. řád/);
  assert.equal(sum.firstAfWithFalseEdges, 75);
});

test('M0.2: bzučák s obdélníkovým průběhem 501 Hz → základní tón a pořadí harmonické f_b', () => {
  const n = FS * 2, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.2 * Math.sign(Math.sin(2 * Math.PI * 501.2 * i / FS));
  const c = toneComponents(x, FS, { fb: 2506 });
  assert.ok(Math.abs(c.fundamentalHz - 501.2) < 3, `základní ${c.fundamentalHz}`);
  assert.equal(c.fbHarmonic, 5);
  assert.equal(c.peaks[0].harmonic, 1);
  assert.ok(c.peaks.some(p => p.harmonic === 3 && Math.abs(p.dbReStrongest + 9.5) < 2));
});

test('M0.2: saturace vstupu se pozná a verdikt je označen jako nespolehlivý', () => {
  const rows = [25, 50, 75, 100].map((pct, i) => ({ k: 2, f0Hz: 750, afPct: pct, gainDb: afGainDb(pct), fundamentalDb: [-20, -9, -8.5, -8.4][i], harmonicDb: [-70, -55, -50, -47][i], edges: 0 }));
  assert.equal(saturationAf(rows, 'fundamentalDb'), 75);
  const sum = summarizeSeries({ baseline, series: [], harmonics: rows });
  assert.equal(sum.reliable, false);
  assert.match(sum.warnings.join(' '), /saturaci od AF 75/);
  assert.match(sum.mechanism, /^NESPOLEHLIVÉ/);
});

test('M0.2: čistý sinus a slabý artefakt nevytvoří falešný základní tón', () => {
  const n = FS * 2, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.2 * Math.sin(2 * Math.PI * 2500 * i / FS) + 0.0014 * Math.sin(2 * Math.PI * 2140 * i / FS);
  const c = toneComponents(x, FS, { fb: 2500 });
  assert.equal(c.fundamentalHz, null);
  assert.equal(c.fbHarmonic, null);
});
