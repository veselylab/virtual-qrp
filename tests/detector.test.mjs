// Detektor v1.2 (záplatovaný rozsah tónu) v celém rozsahu bzučáků a rychlostí.
// Měří syntetickou část C-01 (latence potvrzení hrany) a přesnost časování.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runDetector } from '../m0/detector-runner.js';
import { decodeEvents } from '../m0/decode.js';
import { validate } from '../m0/events.js';
import { keyedBuzzer } from './helpers.mjs';

const TEXT = 'CQ CQ DE OK1JDV OK1JDV K';
const FREQS = [300, 450, 650, 900, 1500, 2500, 3500, 4200];
const WPMS = [10, 14, 18, 24];

test('round-trip: všechny hrany, správný text, 300–4200 Hz × 10–24 WPM', () => {
  for (const fb of FREQS) for (const wpm of WPMS) {
    const k = keyedBuzzer({ text: TEXT, wpm, fb, seed: fb + wpm });
    const d = runDetector(k.samples, 48000, { freq: fb });
    assert.ok(validate(d.events).ok, `${fb} Hz ${wpm} WPM: model`);
    assert.equal(d.events.length, k.truth.length, `${fb} Hz ${wpm} WPM: počet hran`);
    assert.equal(decodeEvents(d.events, { wpm }).text, TEXT, `${fb} Hz ${wpm} WPM: text`);
  }
});

test('C-01 synteticky: hrana potvrzena do 20 ms od skutečné změny (48 kHz, blok 128)', () => {
  let worst = 0;
  for (const fb of FREQS) for (const wpm of WPMS) {
    const k = keyedBuzzer({ text: TEXT, wpm, fb, seed: 7 });
    const d = runDetector(k.samples, 48000, { freq: fb });
    d.emissions.forEach((e, i) => { worst = Math.max(worst, (e.emitFrame / 48000 - k.truth[i].t) * 1000); });
  }
  assert.ok(worst < 20, `nejhorší latence ${worst.toFixed(1)} ms`);
});

test('délky značek zachovány: 95 % značek do ±2 ms, všechny do ±5 ms', () => {
  for (const fb of [650, 2500]) for (const wpm of WPMS) {
    const k = keyedBuzzer({ text: TEXT, wpm, fb, seed: 11 });
    const d = runDetector(k.samples, 48000, { freq: fb });
    const err = [];
    for (let i = 0; i + 1 < d.events.length; i += 2) err.push(((d.events[i + 1].t - d.events[i].t) - (k.truth[i + 1].t - k.truth[i].t)) * 1000);
    const within2 = err.filter(e => Math.abs(e) <= 2).length / err.length;
    assert.ok(within2 >= 0.95, `${fb}/${wpm}: jen ${(100 * within2).toFixed(0)} % do 2 ms`);
    assert.ok(err.every(e => Math.abs(e) <= 5), `${fb}/${wpm}: max ${Math.max(...err.map(Math.abs)).toFixed(2)} ms`);
  }
});

test('slabý bzučák v hlučné místnosti (detekční SNR ~20 dB) stále bez chyb', () => {
  for (const fb of [700, 2500]) {
    const k = keyedBuzzer({ text: TEXT, wpm: 18, fb, buzzerAmp: 0.01, micNoiseRms: 0.02, seed: 5 });
    const d = runDetector(k.samples, 48000, { freq: fb });
    assert.equal(decodeEvents(d.events, { wpm: 18 }).text, TEXT, `${fb} Hz`);
  }
});

test('bez klíčování (jen šum) detektor nevydá žádnou hranu', () => {
  const k = keyedBuzzer({ text: '', fb: 2500, micNoiseRms: 0.02, leadIn: 0, tail: 30 });
  for (const fb of [700, 2500]) assert.equal(runDetector(k.samples, 48000, { freq: fb }).events.length, 0);
});
