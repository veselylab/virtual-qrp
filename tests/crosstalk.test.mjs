// PHYSICS FIRST: simulace přeslechu reproduktor → mikrofon.
// Ověřuje, že fyzické oddělení (V1 filtr, V3 notch, V4 úzký detektor) samo
// stačí bez softwarové kompenzace (V5) — v modelu. Skutečnost měří M0 na zařízení.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReceiver } from '../m0/dsp.js';
import { makeTraffic } from '../m0/traffic.js';
import { runDetector } from '../m0/detector-runner.js';
import { selectProtection } from '../m0/calibration.js';
import { decodeEvents } from '../m0/decode.js';
import { keyedBuzzer, speakerToMic, mix } from './helpers.mjs';
import { analyzeVVV } from '../m0/calibration.js';
import { whiteNoise } from '../m0/dsp.js';

const FS = 48000;
const SECONDS = 60;

// Kalibrovaný stav: úroveň bzučáku z VVV (signalLevel) nastaví práh detektoru.
function calibrated(fb, buzzerAmp = 0.1) {
  const cal = analyzeVVV(keyedBuzzer({ text: 'VVV', wpm: 18, fb, buzzerAmp, seed: 1 }).samples, FS);
  assert.ok(cal.ok, cal.reasons.join('; '));
  return { freq: fb, signalLevel: cal.signalLevel };
}

function bandOutput(fb, seconds = SECONDS, seed = 11) {
  const prot = selectProtection(fb, 20);
  const stations = makeTraffic({ seconds, seed, stations: 8 });
  return { prot, out: renderReceiver({ fs: FS, seconds, p: prot.p, notchHz: prot.notchHz, stations, noiseRms: 0.03 }) };
}

const SPEAKERS = { mírný: { coupling: 0.3, drive: 1.5 }, střední: { coupling: 0.5, drive: 3 }, tvrdý: { coupling: 0.8, drive: 6 } };

test('C-06 model: 60 s provozu, operátor neklíčuje, piezo 2,5–4 kHz → 0 hran pro všechny modely reproduktoru', () => {
  for (const fb of [2500, 3000, 3500, 4000]) {
    const cfg = calibrated(fb);
    const { prot, out } = bandOutput(fb);
    for (const [name, spk] of Object.entries(SPEAKERS)) {
      const mic = mix(speakerToMic(out.data, spk), whiteNoise(out.data.length, 0.003, 5));
      const d = runDetector(mic, FS, cfg);
      assert.equal(d.events.length, 0, `bzučák ${fb} Hz, režim ${prot.mode}, reproduktor ${name}: ${d.events.length} hran`);
    }
  }
});

test('ostatní vysílají, zatímco operátor klíčuje (LINK, S&P): text operátora beze chyb', () => {
  const text = 'OK1UKY DE OK1JDV OK1JDV UR 599 599 K';
  for (const fb of [2500, 3500]) {
    const k = keyedBuzzer({ text, wpm: 20, fb, variation: 0.08, seed: 6 });
    const { out } = bandOutput(fb, k.samples.length / FS, 12);
    // Tvrdě zkreslující reproduktor zde záměrně chybí: jeho produkty na f_b
    // bzučák při souběžném vysílání rozbijí (viz tools/crosstalk-map.mjs, M0-RESULTS).
    for (const [name, spk] of Object.entries(SPEAKERS).filter(([n]) => n !== 'tvrdý')) {
      const mic = mix(k.samples, speakerToMic(out.data, spk));
      const d = runDetector(mic, FS, calibrated(fb));
      assert.equal(decodeEvents(d.events, { wpm: 20 }).text, text, `${fb} Hz, reproduktor ${name}`);
    }
  }
});

test('kontrola modelu: bez notche a s bzučákem v propusti přeslech hrany opravdu vytváří', () => {
  // Negativní kontrola — dokazuje, že testy výše nejsou triviálně splněné.
  const fb = 700;
  const stations = makeTraffic({ seconds: 30, seed: 3, stations: 8, offsetRange: 200 });
  const out = renderReceiver({ fs: FS, seconds: 30, p: 600, notchHz: null, stations, noiseRms: 0.03 });
  const d = runDetector(speakerToMic(out.data, SPEAKERS.tvrdý), FS, calibrated(fb));
  assert.ok(d.events.length > 10, `${d.events.length} hran`);
});
