// Společné generátory pro testy: „virtuální mikrofon“.
import { RNG } from '../lib/v12/app.js';
import { fromMorse } from '../m0/events.js';
import { addTone, whiteNoise, renderReceiver } from '../m0/dsp.js';

// Klíčování operátora přes bzučák zachycené mikrofonem.
// micNoiseRms: šum mikrofonu/místnosti (širokopásmový), buzzerAmp: amplituda tónu.
export function keyedBuzzer({ text, wpm = 20, fb = 2500, fs = 48000, buzzerAmp = 0.1, micNoiseRms = 0.003,
  variation = 0, seed = 1, leadIn = 0.6, tail = 1.5, harmonics = 0 } = {}) {
  const rng = new RNG(seed);
  const m = fromMorse(text, { wpm, variation, rng, t0: leadIn, src: 'truth' });
  const n = Math.round(fs * (leadIn + m.duration + tail));
  const buf = micNoiseRms > 0 ? whiteNoise(n, micNoiseRms, seed + 99) : new Float32Array(n);
  addTone(buf, fs, m.events, { freq: fb, amp: buzzerAmp, rampMs: 2 });
  // Piezo bzučák není čistý sinus: volitelné liché harmonické.
  for (let h = 1; h <= harmonics; h++) {
    const f = fb * (2 * h + 1);
    if (f < fs / 2 - 500) addTone(buf, fs, m.events, { freq: f, amp: buzzerAmp / (2 * h + 1), rampMs: 2 });
  }
  return { samples: buf, truth: m.events, duration: m.duration, leadIn };
}

// Reproduktor → mikrofon: nelinearita reproduktoru (tanh) a vazba.
export function speakerToMic(output, { coupling = 0.3, drive = 3 } = {}) {
  const out = new Float32Array(output.length), norm = Math.tanh(drive);
  for (let i = 0; i < output.length; i++) out[i] = coupling * Math.tanh(drive * output[i]) / norm;
  return out;
}

export function mix(a, b) {
  const n = Math.max(a.length, b.length), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (a[i] || 0) + (b[i] || 0);
  return out;
}

export { renderReceiver };
