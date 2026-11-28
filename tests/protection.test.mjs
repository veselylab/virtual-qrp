// Volba režimu ochrany A–D (spec Z-XT-04) a vlastnosti filtru (V1, V3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectProtection } from '../m0/calibration.js';
import { receiverFilter, renderReceiver, PEAK_CEILING, spectraFrames, meanSpectrumDb, bandLevelDb, encodeWav, decodeWav, fft } from '../m0/dsp.js';

test('režimy A–D podle tónu bzučáku a přeslechu', () => {
  assert.equal(selectProtection(2500).mode, 'A');
  assert.equal(selectProtection(150).mode, 'A');
  assert.deepEqual([selectProtection(550).mode, selectProtection(550).p], ['B', 950]);
  assert.deepEqual([selectProtection(900).mode, selectProtection(900).p], ['B', 500]);
  assert.equal(selectProtection(700, 1).mode, 'C');
  assert.equal(selectProtection(700, 1).notchHz, null);
  assert.equal(selectProtection(700, 12).mode, 'D');
  assert.equal(selectProtection(700, null).mode, 'D');
  assert.equal(selectProtection(700, 12).notchHz, 700);
});

test('v režimu B je bzučák od tónu příjmu vždy ≥ 400 Hz (šířka/2 + G)', () => {
  for (let fb = 150; fb <= 1300; fb += 5) {
    const s = selectProtection(fb, 0);
    if (s.mode === 'A' || s.mode === 'B') assert.ok(Math.abs(fb - s.p) >= 400, `${fb}: p ${s.p}`);
    assert.ok(s.p >= 400 && s.p <= 1000);
  }
});

const gainDb = (fs, f, opts) => {
  const flt = receiverFilter(fs, opts);
  const n = fs, w = 2 * Math.PI * f / fs; let s = 0;
  for (let i = 0; i < n; i++) { const y = flt.process(Math.sin(w * i)); if (i > n / 2) s += y * y; }
  return 10 * Math.log10(s / (n / 2 - 1) / 0.5);
};

test('V1: virtuální CW filtr 500 Hz — propust kolem p, útlum mimo', () => {
  const fs = 48000;
  assert.ok(Math.abs(gainDb(fs, 600, { p: 600 })) < 1, 'střed propusti');
  assert.ok(gainDb(fs, 350, { p: 600 }) > -4 && gainDb(fs, 850, { p: 600 }) > -4, 'hrany propusti ~ −3 dB');
  // Butterworth 4. řádu: 24 dB/okt. (1700 Hz = oktáva nad horní hranou)
  assert.ok(gainDb(fs, 1700, { p: 600 }) < -23, '1700 Hz');
  assert.ok(gainDb(fs, 2500, { p: 600 }) < -35, '2500 Hz');
  assert.ok(gainDb(fs, 3500, { p: 600 }) < -45, '3500 Hz');
});

test('V3: notch potlačí tón bzučáku alespoň o 30 dB', () => {
  for (const f of [700, 2500]) {
    const d = gainDb(48000, f, { p: 600, notchHz: f }) - gainDb(48000, f, { p: 600 });
    assert.ok(d < -30, `${f} Hz: ${d.toFixed(1)} dB`);
  }
});

test('V6: výstup nikdy nepřekročí strop −6 dBFS (konstrukcí)', () => {
  const st = [{ events: [{ type: 'down', t: 0.1 }, { type: 'up', t: 0.9 }], offsetHz: 0, amp: 3 }];
  const r = renderReceiver({ fs: 48000, seconds: 1, stations: st, noiseRms: 0.5 });
  let pk = 0; for (const x of r.data) pk = Math.max(pk, Math.abs(x));
  assert.ok(pk <= PEAK_CEILING + 1e-6);
});

test('FFT a spektrum najdou tón; WAV round-trip', () => {
  const fs = 48000, n = fs, x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.3 * Math.sin(2 * Math.PI * 1234 * i / fs);
  const { frames, binHz } = spectraFrames(x, fs);
  const m = meanSpectrumDb(frames);
  assert.ok(bandLevelDb(m, binHz, 1234) - bandLevelDb(m, binHz, 3000) > 60);
  const re = new Float64Array([1, 0, 0, 0]), im = new Float64Array(4); fft(re, im);
  assert.deepEqual([...re], [1, 1, 1, 1]);
  const w = decodeWav(encodeWav(x, fs));
  assert.equal(w.fs, fs);
  assert.ok(Math.abs(w.samples[1000] - x[1000]) < 1e-4);
});
