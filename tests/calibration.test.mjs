// SELF-CALIBRATING: VVV jako kalibrace i test provozní připravenosti.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVVV } from '../m0/calibration.js';
import { renderReceiver } from '../m0/dsp.js';
import { makeTraffic } from '../m0/traffic.js';
import { keyedBuzzer, speakerToMic, mix } from './helpers.mjs';

test('VVV: tón, tempo a poměr změřeny ve všech kombinacích 300–4200 Hz × 10–24 WPM × rukopis', () => {
  for (const fb of [300, 520, 700, 1000, 1800, 2700, 3600, 4200])
    for (const wpm of [10, 13, 17, 20, 24])
      for (const variation of [0, 0.12]) {
        const k = keyedBuzzer({ text: 'VVV', wpm, fb, variation, seed: fb * 7 + wpm });
        const r = analyzeVVV(k.samples, 48000);
        const tag = `${fb} Hz ${wpm} WPM var ${variation}`;
        assert.ok(r.ok, `${tag}: ${r.reasons.join('; ')}`);
        assert.ok(Math.abs(r.fb - fb) / fb < 0.01, `${tag}: f_b ${r.fb}`);
        assert.ok(Math.abs(r.wpm - wpm) / wpm < 0.15, `${tag}: WPM ${r.wpm}`);
      }
});

test('VVV za běžícího šumu pásma z reproduktoru (postup kalibrace dle Z-CAL-01)', () => {
  // Bzučák v propusti (500, 700 Hz) s mírným reproduktorem, mimo propust (2600 Hz) se středním.
  for (const [fb, spk] of [[500, { coupling: 0.3, drive: 1.5 }], [700, { coupling: 0.3, drive: 1.5 }], [2600, { coupling: 0.5, drive: 3 }]]) {
    const k = keyedBuzzer({ text: 'VVV VVV', wpm: 18, fb, variation: 0.1, seed: 3 });
    const sec = k.samples.length / 48000;
    const rx = renderReceiver({ fs: 48000, seconds: sec, p: 600, stations: [], noiseRms: 0.03 });
    const r = analyzeVVV(mix(k.samples, speakerToMic(rx.data, spk)), 48000);
    assert.ok(r.ok, `${fb} Hz: ${r.reasons.join('; ')}`);
    assert.ok(Math.abs(r.fb - fb) < 15, `${fb} Hz: f_b ${r.fb}`);
  }
});

test('VVV i za plného provozu na pásmu, je-li bzučák mimo propust', () => {
  const fb = 2600;
  const k = keyedBuzzer({ text: 'VVV VVV', wpm: 18, fb, variation: 0.1, seed: 3 });
  const sec = k.samples.length / 48000;
  const rx = renderReceiver({ fs: 48000, seconds: sec, p: 600, notchHz: fb, stations: makeTraffic({ seconds: sec, seed: 4 }), noiseRms: 0.03 });
  const r = analyzeVVV(mix(k.samples, speakerToMic(rx.data, { coupling: 0.8, drive: 6 })), 48000);
  assert.ok(r.ok, r.reasons.join('; '));
});

test('piezo s harmonickými: kalibrace se zamkne na nejsilnější složku a projde', () => {
  const k = keyedBuzzer({ text: 'VVV', wpm: 16, fb: 2400, harmonics: 2, seed: 8 });
  const r = analyzeVVV(k.samples, 48000);
  assert.ok(r.ok, r.reasons.join('; '));
  assert.ok(Math.abs(r.fb - 2400) < 25);
});

test('ticho a šum: kalibrace neprojde a řekne proč', () => {
  const k = keyedBuzzer({ text: '', micNoiseRms: 0.01, leadIn: 0, tail: 6 });
  const r = analyzeVVV(k.samples, 48000);
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(' '), /tón/);
});

test('jiný text než VVV neprojde', () => {
  for (const text of ['TEST', 'EEE', 'TTT', 'VV']) {
    const r = analyzeVVV(keyedBuzzer({ text, wpm: 18, fb: 2500, seed: 2 }).samples, 48000);
    assert.equal(r.ok, false, `${text}: ${r.text}`);
  }
});

test('příliš slabý bzučák neprojde (kritérium odstupu)', () => {
  const k = keyedBuzzer({ text: 'VVV', wpm: 18, fb: 2500, buzzerAmp: 0.002, micNoiseRms: 0.03, seed: 1 });
  assert.equal(analyzeVVV(k.samples, 48000).ok, false);
});

test('kalibrace je deterministická', () => {
  const k = keyedBuzzer({ text: 'VVV', wpm: 19, fb: 2100, variation: 0.1, seed: 77 });
  const a = analyzeVVV(k.samples, 48000), b = analyzeVVV(k.samples, 48000);
  assert.deepEqual({ ...a, events: undefined }, { ...b, events: undefined });
});
