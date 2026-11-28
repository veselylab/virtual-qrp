// M0.3: tentýž experiment kmitočtového plánu jako v harnessu, ale na modelu
// (bzučák OK1JDV, reproduktor tanh + x²). Slouží jen k porovnání model × zařízení.
// Použití: node tools/plan-model.mjs [slabý|střední] [mírný|střední|tvrdý]
import { RNG } from '../lib/v12/app.js';
import { fromMorse } from '../m0/events.js';
import { addTone, whiteNoise, renderReceiver } from '../m0/dsp.js';
import { makeTraffic } from '../m0/traffic.js';
import { toneComponents, afGain } from '../m0/xt-analysis.js';
import { PLAN_GRID, KEY_TEXT, candidateFrequencies, componentLevels, crosstalkAt, keyingAt, rankPairs, recommend, notchesFor } from '../m0/plan.js';

const FS = 48000, STEP = 15, OP_AF = 50, LEVELS = [OP_AF, 100];
const FUND = { slabý: 0.03, střední: 0.1 }[process.argv[2] ?? 'slabý'];
const SPK = { mírný: { c: 0.3, d: 1.5, e: 0.05 }, střední: { c: 0.5, d: 3, e: 0.15 }, tvrdý: { c: 0.8, d: 6, e: 0.3 } }[process.argv[3] ?? 'střední'];
const PARTS = [[501.2, FUND], [1503.6, 0.2], [2506, 0.08]];

function keyed(text, seconds, seed) {
  const m = fromMorse(text, { wpm: 18, variation: 0.06, rng: new RNG(seed), t0: 0.8 });
  const buf = whiteNoise(Math.round(FS * Math.max(seconds, m.duration + 1.5)), 0.003, seed + 1);
  for (const [f, a] of PARTS) addTone(buf, FS, m.events, { freq: f, amp: a, rampMs: 2 });
  return buf;
}
const speaker = (x, g) => { const { c, d, e } = SPK, o = new Float32Array(x.length), n = Math.tanh(d); for (let i = 0; i < x.length; i++) { const v = x[i] * g; o[i] = c * (Math.tanh(d * v) / n + e * v * v); } return o; };
const rx = (p, width, notches, seconds, seed) => renderReceiver({ fs: FS, seconds, p, width, notchHz: notches, stations: makeTraffic({ seconds, seed, stations: 8, offsetRange: width / 2 + 300 }), noiseRms: 0.03 }).data;
// Model předpokládá plnou hlasitost systému; zisk AF = (AF/100)², jako v aplikaci.
const mic = (p, width, notches, seconds, af, seed) => speaker(rx(p, width, notches, seconds, seed), afGain(af) * 2);

const cal = keyed('VVV VVV', 6, 3);           // kalibrace při ztlumeném výstupu
const freqs = candidateFrequencies(toneComponents(cal, FS, { fb: 1503.6 }), 1503.6);
const comps = componentLevels(cal, FS, freqs, { wpm: 18 });
const rows = [];
for (const { p, width } of PLAN_GRID) for (const af of LEVELS) {
  const m = mic(p, width, notchesFor(freqs, p, width), STEP, af, 7);
  for (const c of comps) rows.push({ fHz: c.fHz, p, width, af, ...crosstalkAt(m, FS, c.fHz, c.signalLevel) });
}
const ranking = rankPairs(rows, comps, { opAf: OP_AF });
const today = ranking.find(q => Math.abs(q.fHz - 1503.6) < 5 && q.p === 600 && q.width === 500);
const picks = [...ranking.filter(q => !q.inBand && q.usable).slice(0, 3)];
if (!picks.includes(today)) picks.push(today);
const keying = [];
for (const pr of picks) {
  const op = keyed(KEY_TEXT, 10, 11), r = mic(pr.p, pr.width, notchesFor(freqs, pr.p, pr.width), op.length / FS, OP_AF, 9);
  for (let i = 0; i < op.length; i++) op[i] += r[i];
  for (const c of comps) keying.push({ fHz: c.fHz, p: pr.p, width: pr.width, ownPair: c.fHz === pr.fHz, ...keyingAt(op, FS, c.fHz, c.signalLevel, { wpm: 18 }) });
}
const rec = recommend(ranking, keying);
const f = (x, w = 7) => String(x ?? '—').padStart(w);
console.log(`model: základ ${process.argv[2] ?? 'slabý'}, reproduktor ${process.argv[3] ?? 'střední'}; složky ${comps.map(c => `${c.fHz} Hz ${c.signalDbfs} dBFS`).join(', ')}`);
console.log('   f_d Hz   RX Hz  šířka  rezerva@50%  rezerva@100%');
for (const q of ranking) console.log(`${f(q.fHz, 8)}${f(q.p, 8)}${f(q.width)}${f(q.opMarginDb, 13)}${f(q.maxMarginDb, 14)}${q.inBand ? '  v propusti' : ''}`);
for (const k of keying.filter(k => k.ownPair)) console.log(`klíčování f_d ${k.fHz} / RX ${k.p} / ${k.width}: „${k.decoded}“ ${k.marks}/${k.expectedMarks} ${k.ok ? 'OK' : 'CHYBA'}`);
console.log(rec.pair ? `doporučeno: f_d ${rec.pair.fHz} Hz, RX ${rec.pair.p} Hz, filtr ${rec.pair.width} Hz (${rec.reason})` : `bez doporučení: ${rec.reason}`);
