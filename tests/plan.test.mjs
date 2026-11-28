// M0.3: experiment kmitočtového plánu na modelu (bzučák jako u OK1JDV).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RNG } from '../lib/v12/app.js';
import { fromMorse } from '../m0/events.js';
import { addTone, whiteNoise, renderReceiver } from '../m0/dsp.js';
import { makeTraffic } from '../m0/traffic.js';
import { toneComponents } from '../m0/xt-analysis.js';
import { candidateFrequencies, componentLevels, crosstalkAt, keyingAt, rankPairs, recommend, notchesFor, inBand, KEY_TEXT } from '../m0/plan.js';

const FS = 48000;
const PARTS = [[501.2, 0.1], [1503.6, 0.2], [2506, 0.08]];   // základ, 3. a 5. harmonická

function keyed(text, seconds, seed = 3) {
  const m = fromMorse(text, { wpm: 18, variation: 0.06, rng: new RNG(seed), t0: 0.8 });
  const buf = whiteNoise(Math.round(FS * Math.max(seconds, m.duration + 1.5)), 0.003, 4);
  for (const [f, a] of PARTS) addTone(buf, FS, m.events, { freq: f, amp: a, rampMs: 2 });
  return buf;
}
const speaker = (x, c = 0.3, d = 1.5, e = 0.05) => { const o = new Float32Array(x.length), n = Math.tanh(d); for (let i = 0; i < x.length; i++) o[i] = c * (Math.tanh(d * x[i]) / n + e * x[i] * x[i]); return o; };
const band = (p, width, notches, seconds, seed = 7) => renderReceiver({ fs: FS, seconds, p, width, notchHz: notches, stations: makeTraffic({ seconds, seed, stations: 8, offsetRange: width / 2 + 300 }), noiseRms: 0.03 }).data;

const cal = keyed('VVV VVV', 6);
const buzzer = toneComponents(cal, FS, { fb: 1503.6 });
const freqs = candidateFrequencies(buzzer, 1503.6);
const comps = componentLevels(cal, FS, freqs, { wpm: 18 });

test('kandidáti f_d jsou složky bzučáku: základ 501 Hz, 3. a 5. harmonická', () => {
  assert.equal(freqs.length, 3);
  assert.ok(Math.abs(freqs[0] - 501.2) < 3 && Math.abs(freqs[1] - 1503.6) < 5 && Math.abs(freqs[2] - 2506) < 8, freqs.join(', '));
  assert.ok(comps.every(c => c.usable), comps.map(c => `${c.fHz}: ${c.snrDb} dB ${c.decoded}`).join('; '));
});

test('notche výstupu jen mimo propust; v propusti se f_d označí', () => {
  assert.deepEqual(notchesFor([501, 1504, 2506], 600, 500), [1504, 2506]);
  assert.deepEqual(notchesFor([501, 1504, 2506], 1000, 200), [501, 1504, 2506]);
  assert.equal(inBand(501, 600, 500), true);
  assert.equal(inBand(501, 1000, 200), false);
});

test('experiment na modelu: rezerva, pořadí dvojic a doporučení', () => {
  const rows = [];
  for (const { p, width } of [{ p: 600, width: 500 }, { p: 1000, width: 200 }]) {
    const mic = speaker(band(p, width, notchesFor(freqs, p, width), 12));
    for (const c of comps) rows.push({ fHz: c.fHz, p, width, af: 50, ...crosstalkAt(mic, FS, c.fHz, c.signalLevel) });
  }
  const ranking = rankPairs(rows, comps, { opAf: 50 });
  // Dvojice s f_d v propusti jsou v pořadí vždy až za všemi ostatními.
  const firstIn = ranking.findIndex(q => q.inBand), lastOut = ranking.map(q => q.inBand).lastIndexOf(false);
  assert.ok(firstIn > lastOut, ranking.map(q => `${q.fHz}/${q.p}/${q.width}${q.inBand ? '*' : ''}`).join(' '));
  assert.ok(ranking[0].opMarginDb > 0, JSON.stringify(ranking[0]));
  const rec = recommend(ranking);
  assert.ok(rec.pair, rec.reason);
});

test('klíčování během provozu: chybějící a nadbytečné značky na nejlepší dvojici', () => {
  const p = 1000, width = 200, c = comps.find(x => Math.abs(x.fHz - 501.2) < 3);
  const op = keyed(KEY_TEXT, 8, 11), rx = speaker(band(p, width, notchesFor(freqs, p, width), op.length / FS, 9));
  const mic = new Float32Array(op.length); for (let i = 0; i < op.length; i++) mic[i] = op[i] + rx[i];
  const k = keyingAt(mic, FS, c.fHz, c.signalLevel, { wpm: 18 });
  assert.equal(k.expectedMarks, 24);
  assert.ok(k.ok, `„${k.decoded}“ značky ${k.marks}/${k.expectedMarks}`);
  assert.equal(k.missed + k.extra, 0);
});

test('bez kladné rezervy není doporučení', () => {
  const rec = recommend([{ fHz: 501, p: 600, width: 500, inBand: true, usable: true, opMarginDb: -3 }]);
  assert.equal(rec.pair, null);
});

test('doporučení respektuje test klíčování a netestovanou dvojici nedoporučí', () => {
  const R = [
    { fHz: 1504, p: 1000, width: 200, inBand: false, usable: true, opMarginDb: 20, maxMarginDb: 5 },
    { fHz: 501, p: 1000, width: 200, inBand: false, usable: true, opMarginDb: 15, maxMarginDb: 4 },
    { fHz: 2506, p: 600, width: 500, inBand: false, usable: true, opMarginDb: 10, maxMarginDb: 2 },
  ];
  const k = (fHz, ok) => ({ fHz, p: R.find(q => q.fHz === fHz).p, width: R.find(q => q.fHz === fHz).width, ownPair: true, ok });
  assert.equal(recommend(R, [k(1504, false), k(501, true)]).pair.fHz, 501);
  assert.equal(recommend(R, [k(1504, false)]).pair, null);
  assert.equal(recommend(R).pair.fHz, 1504);
});

test('pořadí: nejdřív dvojice bez falešných hran i při plné hlasitosti', () => {
  const comps = [{ fHz: 501, usable: true, signalDbfs: -30 }, { fHz: 1504, usable: true, signalDbfs: -14 }];
  const rows = [
    { fHz: 1504, p: 600, width: 200, af: 50, marginDb: 30 }, { fHz: 1504, p: 600, width: 200, af: 100, marginDb: -7 },
    { fHz: 501, p: 1000, width: 200, af: 50, marginDb: 12 }, { fHz: 501, p: 1000, width: 200, af: 100, marginDb: 3 },
  ];
  const r = rankPairs(rows, comps, { opAf: 50 });
  assert.deepEqual(r.map(q => q.fHz), [501, 1504]);
});
