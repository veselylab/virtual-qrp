// Mapa rizika přeslechu v modelu: tón bzučáku × model reproduktoru.
// Pro každý tón: kalibrace VVV (signalLevel), 60 s provozu na pásmu s
// ochranou dle selectProtection, operátor neklíčuje. Měří falešné hrany a
// rezervu = o kolik dB zůstala obálka na f_b pod prahem detektoru.
// Použití: node tools/crosstalk-map.mjs [krok Hz] > mapa.md
import { renderReceiver, whiteNoise } from '../m0/dsp.js';
import { makeTraffic } from '../m0/traffic.js';
import { runDetector } from '../m0/detector-runner.js';
import { analyzeVVV, selectProtection } from '../m0/calibration.js';
import { keyedBuzzer, speakerToMic, mix } from '../tests/helpers.mjs';

const FS = 48000, SECONDS = 60, STEP = Number(process.argv[2] || 100);
const SPEAKERS = { mírný: { coupling: 0.3, drive: 1.5 }, střední: { coupling: 0.5, drive: 3 }, tvrdý: { coupling: 0.8, drive: 6 } };
const stations = makeTraffic({ seconds: SECONDS, seed: 11, stations: 8 });

console.log(`| f_b (Hz) | režim | p (Hz) | ${Object.keys(SPEAKERS).map(n => `${n}: hrany / rezerva`).join(' | ')} |`);
console.log(`| --- | --- | --- | ${Object.keys(SPEAKERS).map(() => '---').join(' | ')} |`);
for (let fb = 300; fb <= 4500; fb += STEP) {
  const cal = analyzeVVV(keyedBuzzer({ text: 'VVV', wpm: 18, fb, seed: 1 }).samples, FS);
  const prot = selectProtection(fb, 20);
  const out = renderReceiver({ fs: FS, seconds: SECONDS, p: prot.p, notchHz: prot.notchHz, stations, noiseRms: 0.03 });
  const cells = [];
  for (const spk of Object.values(SPEAKERS)) {
    const mic = mix(speakerToMic(out.data, spk), whiteNoise(out.data.length, 0.003, 5));
    const d = runDetector(mic, FS, { freq: fb, signalLevel: cal.signalLevel }, { collectLevels: true });
    let margin = Infinity;
    for (const l of d.levels) if (!l.on && l.frame > FS * 0.4 && l.env > 0) margin = Math.min(margin, 20 * Math.log10(l.threshold / l.env));
    cells.push(`${d.events.length} / ${Number.isFinite(margin) ? margin.toFixed(1) + ' dB' : '—'}`);
  }
  console.log(`| ${fb} | ${prot.mode} | ${prot.p} | ${cells.join(' | ')} |`);
}
