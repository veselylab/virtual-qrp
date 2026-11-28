// Vytvoří WAV pro E2E test v Chrome (virtuální mikrofon):
// 4 s klidu → VVV → 2,5 s klidu → CQ CQ DE OK1JDV K → 3 s klidu.
import { writeFileSync } from 'node:fs';
import { RNG } from '../lib/v12/app.js';
import { fromMorse } from '../m0/events.js';
import { addTone, whiteNoise, encodeWav } from '../m0/dsp.js';

const fs = 48000, fb = Number(process.argv[3] || 2500), wpm = 18;
const out = process.argv[2] || '/tmp/vqrp-e2e.wav';
const a = fromMorse('VVV', { wpm, variation: 0.06, rng: new RNG(1), t0: 4.0 });
const b = fromMorse('CQ CQ DE OK1JDV K', { wpm, variation: 0.06, rng: new RNG(2), t0: 4.0 + a.duration + 2.5 });
const total = 4.0 + a.duration + 2.5 + b.duration + 3.0;
const buf = whiteNoise(Math.round(fs * total), 0.004, 3);
addTone(buf, fs, [...a.events, ...b.events], { freq: fb, amp: 0.2, rampMs: 2 });
writeFileSync(out, Buffer.from(encodeWav(buf, fs)));
console.log(JSON.stringify({ out, seconds: total, fb, wpm, vvvAt: 4.0, textAt: 4.0 + a.duration + 2.5 }));
