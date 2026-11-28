// SELF-TESTING: hromadný round-trip tisíců relací celou audio cestou
// (události → zvuk bzučáku + šum mikrofonu → detektor → Classifier → text).
// Výchozí 1000 relací; BULK=5000 npm run test:bulk pro větší běh.
// Kompletní QSO (QSO Engine) přibude v M3 — harness je na to připravený:
// vstupem i výstupem jsou KeyEvent a vše je deterministické ze seedu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RNG, levenshtein } from '../lib/v12/app.js';
import { runDetector } from '../m0/detector-runner.js';
import { decodeEvents, normalize } from '../m0/decode.js';
import { randomMessage } from '../m0/traffic.js';
import { keyedBuzzer } from './helpers.mjs';

const N = Number(process.env.BULK || 1000);
const FS = 16000;

function run(variationMax, seed) {
  const rng = new RNG(seed);
  const byWpm = new Map();
  let chars = 0, errors = 0, failed = [];
  for (let i = 0; i < N; i++) {
    const text = randomMessage(rng);
    const wpm = rng.int(10, 24);
    const fb = rng.int(400, 3500);
    const variation = rng.next() * variationMax;
    const k = keyedBuzzer({ text, wpm, fb, fs: FS, variation, seed: i + seed, buzzerAmp: 0.05, micNoiseRms: 0.01 });
    const d = runDetector(k.samples, FS, { freq: fb });
    const got = decodeEvents(d.events, { fs: FS, wpm }).text;
    const e = levenshtein(normalize(got), normalize(text));
    chars += text.length; errors += e;
    const w = byWpm.get(wpm) || { chars: 0, errors: 0 }; w.chars += text.length; w.errors += e; byWpm.set(wpm, w);
    if (e && failed.length < 5) failed.push(`${wpm} WPM ${fb} Hz var ${variation.toFixed(2)}: „${text}“ → „${got}“`);
  }
  return { accuracy: 1 - errors / chars, chars, errors, byWpm, failed };
}

const report = (name, r) => {
  const rows = [...r.byWpm.entries()].sort((a, b) => a[0] - b[0]).map(([w, x]) => `${w}:${(100 * (1 - x.errors / x.chars)).toFixed(2)}%`).join(' ');
  console.log(`# ${name}: ${N} relací, ${r.chars} znaků, přesnost ${(100 * r.accuracy).toFixed(3)} % | ${rows}`);
  for (const f of r.failed) console.log(`#   chyba: ${f}`);
};

test(`C-02 synteticky: čisté strojové CW, ${N} relací, 10–24 WPM, 400–3500 Hz → přesnost > 99 %`, () => {
  const r = run(0, 1000);
  report('čisté CW', r);
  assert.ok(r.accuracy > 0.99, `přesnost ${(100 * r.accuracy).toFixed(3)} %`);
});

test(`lidský rukopis (odchylka délek až ±15 %), ${N} relací → měření a report`, () => {
  const r = run(0.15, 5000);
  report('lidský rukopis', r);
  // C-03 cíl stanoví zadavatel po M1 (O-09). Zde jen pojistka proti propadu.
  assert.ok(r.accuracy > 0.95, `přesnost ${(100 * r.accuracy).toFixed(3)} %`);
});
