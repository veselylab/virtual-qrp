// M0 harness: technický prototyp pro akustické testy na zařízení.
// NENÍ to finální UI (design freeze se ho netýká, spec Z-MS-04).
import { AudioIO } from './audio-io.js';
import { analyzeVVV, selectProtection, leakageDb, averageSpectrum } from './calibration.js';
import { Classifier } from '../lib/v12/app.js';
import { DOWN, feedClassifier } from './events.js';
import { decodeEvents } from './decode.js';
import { encodeWav } from './dsp.js';
import { analyzeSegment, summarizeSeries, afGainDb, SERIES_LEVELS, TONE_LEVELS } from './xt-analysis.js';

const VERSION = 'M0.1 · 2026-11-28';
const XT_STEP_SECONDS = 30;   // délka kroku série provozu
const TONE_AMP = 0.5;         // tón testu harmonických = strop výstupu (−6 dBFS)
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const r1 = (x) => Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
const RING_SECONDS = 30;

let io = null;
const S = {
  state: 'OFF', fs: 0, lastFrame: 0, ring: [], cal: null, prot: null, leak: null,
  spec: null, calStart: 0, calTimer: null, tickTimer: null, diagTimer: null,
  classifier: null, resetClassifier: false, armed: false, lastEdgeT: 0,
  text: '', lines: [], edges: 0, lags: [], test: null, level: null, wakeLock: null,
  clock: null, levelRate: 0, lastLevelCount: 0, busy: false,
};

// ── Protokol měření (export JSON pro audit) ────────────────────────────────
const P = {
  app: 'VIRTUAL QRP — By OK1JDV', milestone: 'M0', version: VERSION, started: new Date().toISOString(),
  device: { userAgent: navigator.userAgent, platform: navigator.platform, displayMode: displayMode(), language: navigator.language, screen: `${screen.width}×${screen.height}@${devicePixelRatio}` },
  audio: null, permission: null, measurement: null, calibration: { attempts: [], result: null },
  protection: null, tests: { c06: [], loop: [], xtSeries: [] }, live: {}, lifecycle: [], notes: '',
};

function displayMode() {
  return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true ? 'standalone (PWA)' : 'browser';
}

function log(event, detail = '') {
  const t = io?.ctx ? r1(io.ctx.currentTime) : null;
  P.lifecycle.push({ at: new Date().toISOString(), audioTime: t, event, detail: String(detail) });
  if (P.lifecycle.length > 300) P.lifecycle.shift();
  const el = $('log');
  if (el) el.textContent = P.lifecycle.slice(-25).map(e => `${e.at.slice(11, 19)} ${e.event} ${e.detail}`).join('\n');
}

// ── Stav a lampy ───────────────────────────────────────────────────────────
function setState(state, status = '') {
  S.state = state;
  $('lampVVV').classList.toggle('on', state === 'SEND_VVV');
  $('lampCAL').classList.toggle('on', state === 'CAL_OK' || state === 'TEST');
  $('power').classList.toggle('on', state !== 'OFF');
  $('power').textContent = state === 'OFF' ? 'POWER · zapnout' : 'POWER · vypnout';
  document.body.dataset.state = state;
  if (status) setStatus(status);
  log('state', state);
}
const setStatus = (s) => { $('status').textContent = s; };

// ── Zachycený zvuk: kruhový buffer posledních 30 s ─────────────────────────
function onAudio(data, frame) {
  S.ring.push({ frame, data });
  S.lastFrame = frame + data.length;
  const keepFrom = S.lastFrame - RING_SECONDS * S.fs;
  while (S.ring.length && S.ring[0].frame + S.ring[0].data.length < keepFrom) S.ring.shift();
}
function slice(from, to) {
  from = Math.max(from, S.ring.length ? S.ring[0].frame : to);
  const out = new Float32Array(Math.max(0, to - from));
  for (const c of S.ring) {
    const a = Math.max(from, c.frame), b = Math.min(to, c.frame + c.data.length);
    if (b > a) out.set(c.data.subarray(a - c.frame, b - c.frame), a - from);
  }
  return out;
}
async function waitFrames(target, timeoutMs = 6000) {
  const end = performance.now() + timeoutMs;
  while (S.lastFrame < target) {
    if (!io) throw new Error('přerušeno vypnutím');
    if (performance.now() > end) throw new Error('Mikrofon nedodává zvuk (zkontroluj oprávnění a vstup)');
    await sleep(40);
  }
}

// ── POWER ──────────────────────────────────────────────────────────────────
async function powerOn() {
  if (S.busy) return; S.busy = true;
  try {
    setState('STARTING', 'Startuji audio a mikrofon…');
    io = new AudioIO({ onEvent, onLevel, onAudio, onLifecycle });
    P.audio = await io.start();
    S.fs = io.ctx.sampleRate;
    log('audio', `fs ${S.fs} Hz, base ${fmtS(P.audio.baseLatency)}, out ${fmtS(P.audio.outputLatency)}, session ${P.audio.audioSession ?? '—'}`);
    log('getSettings', settingsLine(P.audio.settingsCheck));
    await requestWakeLock();
    P.permission = await micPermission();
    io.setCapture(true);
    io.setBand({ p: 600, notchHz: null });
    startTimers();

    // Z-XT-02: klidový šum (výstup ztlumen), pak šum pásma a měření přenosu.
    setState('MEASURE', 'Měřím klidový šum…');
    await waitFrames(S.lastFrame + Math.round(0.4 * S.fs));
    let f0 = S.lastFrame; await waitFrames(f0 + S.fs);
    const off = averageSpectrum(slice(f0, f0 + S.fs), S.fs);
    setStatus('Náběh šumu pásma a měření přeslechu…');
    io.fadeNoise(true, 0.3);
    await waitFrames(S.lastFrame + Math.round(0.5 * S.fs));
    f0 = S.lastFrame; await waitFrames(f0 + S.fs);
    const on = averageSpectrum(slice(f0, f0 + S.fs), S.fs);
    S.spec = { off: off.db, on: on.db, binHz: on.binHz };
    P.measurement = { afGain: Number($('af').value) / 100, note: 'spektra 1 s bez výstupu a 1 s se šumem pásma (p 600 Hz, bez notche)' };
    startCalibration();
  } catch (e) {
    if (!io) return;            // operátor mezitím vypnul POWER
    log('error', e.message);
    setStatus(`Chyba: ${e.message}`);
    await powerOff(true);
  } finally { S.busy = false; }
}

async function powerOff(keepStatus = false) {
  clearInterval(S.calTimer); clearInterval(S.tickTimer); clearInterval(S.diagTimer);
  S.test = null;
  try { await S.wakeLock?.release(); } catch {}
  S.wakeLock = null;
  if (io) await io.stop();
  io = null; S.ring = []; S.lastFrame = 0; S.classifier = null;
  setState('OFF', keepStatus ? undefined : 'Vypnuto. Mikrofon uvolněn.');
  $('key').classList.remove('on');
}

// ── Kalibrace VVV (Z-CAL-01) ───────────────────────────────────────────────
function startCalibration() {
  io.disableDetector();
  S.cal = null; S.classifier = null; S.armed = false;
  S.calStart = S.lastFrame;
  setState('SEND_VVV', 'Klíčuj VVV (alespoň tři V).');
  clearInterval(S.calTimer);
  S.calTimer = setInterval(calibrationStep, 1000);
}

function calibrationStep() {
  if (S.state !== 'SEND_VVV' || S.busy) return;
  const to = S.lastFrame, from = S.calStart - Math.round(0.5 * S.fs);
  if (to - S.calStart < 1.5 * S.fs) return;
  if (to - from > 20 * S.fs) { S.calStart = to; return; }   // čisté okno pro nový pokus
  const t0 = performance.now();
  const sliceStart = Math.max(from, S.ring.length ? S.ring[0].frame : from);
  const r = analyzeVVV(slice(from, to), S.fs);
  const ms = Math.round(performance.now() - t0);
  if (r.fb) {
    const a = summarizeCal(r); a.analysisMs = ms;
    P.calibration.attempts.push(a);
    if (P.calibration.attempts.length > 30) P.calibration.attempts.shift();
    if (!r.ok) setStatus(`Kalibrace: ${r.reasons[0]}. Klíčuj VVV znovu.`);
  }
  if (r.ok) finishCalibration(r, sliceStart);
}

function summarizeCal(r) {
  return { ok: r.ok, reasons: r.reasons, fbHz: r1(r.fb), toneSnrDb: r1(r.toneSnrDb), detSnrDb: r1(r.detSnrDb), wpm: r1(r.wpm), ditMs: r1(r.ditMs), edgeBiasMs: r1(r.edgeBiasMs), ratio: r1(r.ratio), ditCv: r1(r.ditCv), driftHz: r1(r.driftHz), text: r.text ?? null, signalLevel: r.signalLevel, noiseLevel: r.noiseLevel, seconds: r1(r.seconds) };
}

function finishCalibration(r, sliceStart) {
  clearInterval(S.calTimer);
  S.cal = r;
  S.leak = leakageDb(S.spec.off, S.spec.on, S.spec.binHz, r.fb);
  S.prot = selectProtection(r.fb, S.leak);
  io.setBand({ p: S.prot.p, notchHz: S.prot.notchHz });
  io.configureDetector({ freq: r.fb, dot: r.ditMs, signalLevel: r.signalLevel });
  newClassifier();
  // Klid pro start dekodéru se počítá od posledního prvku VVV (ne od CAL OK).
  const lastCalEdge = r.events.length ? sliceStart / S.fs + r.events.at(-1).t : io.ctx.currentTime;
  S.armed = false; S.lastEdgeT = lastCalEdge;
  P.calibration.result = summarizeCal(r);
  P.protection = { ...S.prot, leakageDbAtFb: r1(S.leak) };
  setState('CAL_OK', `CAL OK · tón ${Math.round(r.fb)} Hz · ${r1(r.wpm)} WPM · režim ${S.prot.mode} (${S.prot.reason})`);
}

function newClassifier() {
  const r = S.cal;
  S.classifier = new Classifier({
    sampleRate: S.fs, wpm: r.wpm, edgeBias: r.edgeBiasMs || 0, endSilence: 2500,
    onChar: (_c, text) => { S.text = text; renderText(); },
    onFinal: (text) => { S.lines.push(text); if (S.lines.length > 8) S.lines.shift(); S.text = ''; S.resetClassifier = true; renderText(); },
  });
}
function renderText() { $('decoded').textContent = [...S.lines, S.text].filter(Boolean).join('\n') || '—'; }

// ── Události z detektoru (ONE EVENT MODEL) ─────────────────────────────────
function onEvent(ev) {
  S.edges++;
  const lag = (io.ctx.currentTime - ev.t) * 1000;
  S.lags.push(lag); if (S.lags.length > 500) S.lags.shift();
  $('key').classList.toggle('on', ev.type === DOWN);
  const t = S.test;
  if (t?.type === 'c06' || t?.type === 'xt') { t.events.push(ev); return; }
  if (t?.type === 'loop') { if (ev.type === DOWN) t.downs.push(ev); return; }
  if (S.state !== 'CAL_OK') return;
  // Z-CAL-04: dozvuk kalibrace (VVV) nesmí do dekodéru — start až po 1,5 s klidu.
  if (!S.armed) { S.lastEdgeT = ev.t; return; }
  feedClassifier(S.classifier, ev, S.fs);
}

function onLevel(d) {
  S.level = d;
  const t = S.test;
  if ((t?.type === 'c06' || t?.type === 'xt') && !d.on && d.env > 0 && d.threshold > 0) t.margin = Math.min(t.margin, 20 * Math.log10(d.threshold / d.env));
}

function onLifecycle(kind, detail) {
  log(kind, detail);
  if (kind === 'mic' && detail === 'ended' && document.visibilityState === 'visible') recoverMic();
}

function startTimers() {
  clearInterval(S.tickTimer); clearInterval(S.diagTimer);
  S.tickTimer = setInterval(() => {
    if (!io?.ctx || S.state !== 'CAL_OK' || !S.classifier) return;
    const now = io.ctx.currentTime;
    if (!S.armed && now - S.lastEdgeT >= 1.5) { S.armed = true; log('decoder', 'aktivní'); }
    S.classifier.tick(now * 1000);
    if (S.resetClassifier) { S.resetClassifier = false; S.classifier.reset(); }
  }, 50);
  S.clock = { audio: io.ctx.currentTime, wall: performance.now(), minRatio: Infinity, stalls: 0 };
  S.diagTimer = setInterval(updateDiag, 1000);
}

// ── Testy na zařízení ──────────────────────────────────────────────────────
async function runC06(seconds) {
  if (S.state !== 'CAL_OK' || S.busy) return;
  S.busy = true;
  const af = $('af').value, trafficWasOn = !!io.trafficSrc;
  try {
    setState('TEST', `Test přeslechu ${seconds} s: nesahej na klíč. Hlasitost zařízení na maximum.`);
    $('af').value = 100; io.setAfGain(1);
    io.startTraffic();
    S.test = { type: 'c06', events: [], margin: Infinity, start: io.ctx.currentTime };
    for (let s = seconds; s > 0 && S.test; s--) { setStatus(`Test přeslechu: zbývá ${s} s. Nesahej na klíč.`); await sleep(1000); }
    const t = S.test; S.test = null;
    if (!t) return;
    const dec = decodeEvents(t.events, { fs: S.fs, wpm: S.cal.wpm });
    const falseChars = dec.text.replace(/\s/g, '').length;
    const res = { at: new Date().toISOString(), seconds, edges: t.events.length, falseChars, decoded: dec.text, marginDb: r1(t.margin), fbHz: r1(S.cal.fb), mode: S.prot.mode, p: S.prot.p, notchHz: S.prot.notchHz, afGain: 1, pass: falseChars === 0 };
    P.tests.c06.push(res);
    log('C-06', `${res.pass ? 'PASS' : 'FAIL'} hrany ${res.edges}, znaky ${falseChars}, rezerva ${res.marginDb} dB`);
    setState('CAL_OK', `C-06 ${res.pass ? 'PASS' : 'FAIL'}: ${res.edges} hran, ${falseChars} falešných znaků, rezerva ${res.marginDb} dB`);
  } finally {
    if (!trafficWasOn) io?.stopTraffic();
    if (io) { $('af').value = af; io.setAfGain(af / 100); }
    S.busy = false;
  }
}

async function runLoop() {
  if (S.state !== 'CAL_OK' || S.busy) return;
  S.busy = true;
  try {
    setState('TEST', 'Test smyčky: reproduktor pípne 8× tónem bzučáku. Nesahej na klíč.');
    S.test = { type: 'loop', downs: [] };
    const { starts, end } = io.playBursts(S.cal.fb);
    while (io && io.ctx.currentTime < end + 0.6) await sleep(100);
    const t = S.test; S.test = null;
    if (!t || !io) return;      // přerušeno vypnutím
    const lat = [];
    for (const a of starts) { const d = t.downs.find(e => e.t >= a - 0.005 && e.t < a + 0.45); if (d) lat.push((d.t - a) * 1000); }
    lat.sort((x, y) => x - y);
    const res = { at: new Date().toISOString(), fbHz: r1(S.cal.fb), bursts: starts.length, detected: lat.length, latencyMs: lat.length ? { min: r1(lat[0]), median: r1(lat[Math.floor(lat.length / 2)]), max: r1(lat.at(-1)) } : null, baseLatency: io.ctx.baseLatency ?? null, outputLatency: io.ctx.outputLatency ?? null };
    P.tests.loop.push(res);
    log('smyčka', `${res.detected}/${res.bursts}, medián ${res.latencyMs?.median ?? '—'} ms`);
    setState('CAL_OK', res.detected ? `Smyčka: ${res.detected}/${res.bursts} impulzů, latence medián ${res.latencyMs.median} ms` : 'Smyčka neuzavřena: mikrofon impulzy z reproduktoru neslyší (sluchátka?).');
  } finally { S.busy = false; }
}

async function recordWav(seconds = 20) {
  if (!io || S.busy) return;
  S.busy = true;
  try {
    const f0 = S.lastFrame;
    for (let s = seconds; s > 0; s--) { setStatus(`Nahrávám WAV: ${s} s…`); await sleep(1000); }
    await waitFrames(f0 + seconds * S.fs);
    const wav = encodeWav(slice(f0, f0 + seconds * S.fs), S.fs);
    download(new Blob([wav], { type: 'audio/wav' }), `vqrp-m0-${stamp()}.wav`);
    log('WAV', `${seconds} s, ${S.fs} Hz`);
    setStatus('WAV uložen. Přidej do korpusu s popisem (rychlost, text, prostředí).');
  } finally { S.busy = false; }
}

// ── Diagnostika přeslechu: test harmonických + série AF 0–100 % ────────────
// Jen měří. Detektor, kalibrace ani ochrana se nemění.
async function runXtDiagnostics({ stepSeconds = XT_STEP_SECONDS } = {}) {
  if (S.state !== 'CAL_OK' || S.busy) return;
  S.busy = true;
  const afBefore = Number($('af').value), trafficWasOn = !!io.trafficSrc;
  const fs = S.fs, fb = S.cal.fb, p = S.prot.p;
  const res = {
    at: new Date().toISOString(), fbHz: r1(fb), mode: S.prot.mode, p, notchHz: S.prot.notchHz ? r1(S.prot.notchHz) : null,
    stepSeconds, toneAmp: TONE_AMP, afMapping: 'zisk = (AF/100)²: 25 % = −24 dB, 50 % = −12 dB, 75 % = −5 dB, 100 % = 0 dB',
    outputLatency: io.ctx.outputLatency ?? null, baseline: null, harmonics: [], outputReference: null, series: [], summary: null,
  };
  const setAf = (pct) => { $('af').value = pct; io.setAfGain(pct / 100); };
  const measure = async (seconds, skip) => {
    S.test = { type: 'xt', events: [], margin: Infinity };
    const start = S.lastFrame;
    await waitFrames(start + Math.round(seconds * fs), (seconds + 6) * 1000);
    const t = S.test; S.test = null;
    return { seg: slice(start + Math.round(skip * fs), start + Math.round(seconds * fs)), events: t.events, margin: t.margin };
  };
  const levels = (s) => ({ fbDb: r1(s.fbDb), fbWideDb: r1(s.fbWideDb), passDb: r1(s.passDb) });
  try {
    setState('TEST', 'Diagnostika přeslechu (~3 min): nesahej na klíč, hlasitost zařízení neměň.');
    io.stopTraffic(); setAf(0);
    await sleep(400);

    setStatus('Diagnostika 1/3: klidový základ (výstup ztlumen)…');
    const b = await measure(2.5, 0.5);
    res.baseline = { ...levels(analyzeSegment(b.seg, fs, { fb, p })), edges: b.events.length };

    for (const k of [2, 3]) {
      const f0 = fb / k;
      if (f0 < 150) continue;
      for (const pct of TONE_LEVELS) {
        setStatus(`Diagnostika 2/3: čistý tón ${Math.round(f0)} Hz (f_b/${k}), AF ${pct} %…`);
        setAf(pct);
        const tone = io.startTone(f0, TONE_AMP);
        const m = await measure(2.0, 0.5);
        io.stopTone(tone);
        const s = analyzeSegment(m.seg, fs, { fb, p, probes: [f0] });
        res.harmonics.push({ k, f0Hz: r1(f0), afPct: pct, gainDb: r1(afGainDb(pct)), fundamentalDb: r1(s.probes[Math.round(f0)]), harmonicDb: r1(s.fbDb), harmonicWideDb: r1(s.fbWideDb), edges: m.events.length, marginDb: r1(m.margin) });
        await sleep(300);
      }
    }

    setAf(0);
    io.startTraffic();
    const ref = analyzeSegment(io.trafficData, fs, { fb, p });
    res.outputReference = { note: 'digitální výstup provozu před reproduktorem', fbMinusPassDb: r1(ref.fbDb - ref.passDb), fbWideMinusPassDb: r1(ref.fbWideDb - ref.passDb) };
    for (const pct of SERIES_LEVELS) {
      setStatus(`Diagnostika 3/3: provoz pásma, AF ${pct} % (${stepSeconds} s)…`);
      setAf(pct);
      const m = await measure(stepSeconds, Math.min(2, stepSeconds / 4));
      const s = analyzeSegment(m.seg, fs, { fb, p });
      const dec = decodeEvents(m.events, { fs, wpm: S.cal.wpm });
      res.series.push({ afPct: pct, gainDb: r1(afGainDb(pct)), edges: m.events.length, edgesPerMin: r1(m.events.length * 60 / stepSeconds), falseChars: dec.text.replace(/\s/g, '').length, decoded: dec.text, marginDb: r1(m.margin), ...levels(s), fbWideMinusPassDb: r1(s.fbWideDb - s.passDb) });
    }
    res.summary = summarizeSeries(res);
    P.tests.xtSeries.push(res);
    renderXt(res);
    log('diagnostika', `${res.summary.mechanism}; falešné hrany od AF ${res.summary.firstAfWithFalseEdges ?? '—'} %`);
    setState('CAL_OK', `Diagnostika hotová. Mechanismus: ${res.summary.mechanism}.`);
  } catch (e) {
    if (io) { log('diagnostika', `přerušena: ${e.message}`); setState('CAL_OK', `Diagnostika přerušena: ${e.message}`); }
  } finally {
    S.test = null;
    if (io) { if (!trafficWasOn) io.stopTraffic(); setAf(afBefore); }
    S.busy = false;
  }
}

function renderXt(res) {
  const f = (x, w = 7) => String(x ?? '—').padStart(w);
  const lines = [
    `f_b ${res.fbHz} Hz · režim ${res.mode} · p ${res.p} Hz · notch ${res.notchHz ?? 'ne'} · krok ${res.stepSeconds} s`,
    `výstup digitálně: f_b±80 Hz ${res.outputReference.fbWideMinusPassDb} dB vůči propusti`,
    '',
    '  AF %  zisk dB  hrany  znaky  rezerva  f_b±80  propust  rozdíl',
    ...res.series.map(r => `${f(r.afPct, 6)}${f(r.gainDb, 9)}${f(r.edges)}${f(r.falseChars)}${f(r.marginDb, 9)}${f(r.fbWideDb, 8)}${f(r.passDb, 9)}${f(r.fbWideMinusPassDb, 8)}`),
    '',
    `sklon f_b: ${res.summary.fbSlopeDbPerDb ?? '—'} dB/dB · propust: ${res.summary.passbandSlopeDbPerDb ?? '—'} dB/dB`,
    `mechanismus: ${res.summary.mechanism}`,
    ...Object.entries(res.summary.harmonics).map(([k, h]) => `${k} (tón ${h.f0Hz} Hz → f_b): sklon ${h.slope ?? '—'}, při AF 100 % ${h.atMaxDbReFundamental ?? '—'} dB pod základní, hrany ${h.edgesTotal}`),
  ];
  $('xtSummary').textContent = lines.join('\n');
}

function exportXt() {
  return JSON.stringify({
    app: P.app, milestone: 'M0', version: VERSION, exported: new Date().toISOString(), device: P.device,
    audio: P.audio ? { sampleRate: P.audio.sampleRate, baseLatency: P.audio.baseLatency, outputLatency: P.audio.outputLatency, mic: P.audio.settingsCheck?.label } : null,
    calibration: P.calibration.result, protection: P.protection, notes: $('notes').value, xtSeries: P.tests.xtSeries,
  }, null, 2);
}

// ── Diagnostika a verdikty ─────────────────────────────────────────────────
function updateDiag() {
  if (!io?.ctx) return;
  const now = io.ctx.currentTime, wall = performance.now();
  const c = S.clock, ratio = (now - c.audio) / Math.max(1e-6, (wall - c.wall) / 1000);
  if (document.visibilityState === 'visible' && io.ctx.state === 'running') {
    c.minRatio = Math.min(c.minRatio, ratio);
    if (ratio < 0.9) { c.stalls++; log('stall', `audio ${r1(ratio * 100)} % reálného času`); }
  }
  c.audio = now; c.wall = wall;
  S.levelRate = io.levelCount - S.lastLevelCount; S.lastLevelCount = io.levelCount;
  const lv = S.level, cal = S.cal, sc = P.audio?.settingsCheck;
  const lagS = stats(S.lags);
  const rows = [
    ['stav', S.state], ['AudioContext', `${io.ctx.state}, ${S.fs} Hz`],
    ['latence base / out', `${fmtS(io.ctx.baseLatency)} / ${fmtS(io.ctx.outputLatency)}`],
    ['audio session', P.audio?.audioSession ?? 'nepodporováno'],
    ['getSettings', settingsLine(sc)],
    ['tón bzučáku f_b', cal ? `${r1(cal.fb)} Hz (posun PLL ${r1(cal.driftHz)} Hz)` : '—'],
    ['odstup / WPM / poměr', cal ? `${r1(cal.detSnrDb)} dB / ${r1(cal.wpm)} / ${r1(cal.ratio)}` : '—'],
    ['ochrana', S.prot ? `${S.prot.mode}: p ${S.prot.p} Hz, notch ${S.prot.notchHz ? Math.round(S.prot.notchHz) + ' Hz' : 'ne'}, přeslech ${r1(S.leak)} dB` : '—'],
    ['detektor obálka/práh', lv ? `${db(lv.env)} / ${db(lv.threshold)} dBFS${lv.on ? ' · KEY' : ''}` : '—'],
    ['hrany / doručení', `${S.edges} / medián ${lagS.median ?? '—'} ms, max ${lagS.max ?? '—'} ms`],
    ['worklet zprávy/s', `${S.levelRate} (čekáno ~60)`],
    ['audio vs. reálný čas', `${r1(ratio * 100)} % (min ${r1(c.minRatio * 100)} %, výpadky ${c.stalls})`],
    ['Wake Lock', S.wakeLock ? (S.wakeLock.released ? 'uvolněn' : 'aktivní') : (navigator.wakeLock ? 'neaktivní' : 'nepodporováno')],
    ['režim zobrazení', displayMode()],
  ];
  $('diag').innerHTML = rows.map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(String(v))}</td></tr>`).join('');
  P.live = { edges: S.edges, deliveryLagMs: lagS, workletLevelMsgsPerSec: S.levelRate, audioClockMinRatio: r1(c.minRatio * 100), audioStalls: c.stalls };
}

function verdicts() {
  const sc = P.audio?.settingsCheck, c06 = P.tests.c06.at(-1), loop = P.tests.loop.at(-1);
  return {
    'P-01 nastavení mikrofonu respektováno': sc ? { pass: sc.mismatched.length === 0, mismatched: sc.mismatched, unconfirmed: sc.unconfirmed } : null,
    'P-02 výstup na iPhonu při aktivním mikrofonu': { audioSession: P.audio?.audioSession ?? null, note: 'hlasitost a cestu posuď v poznámkách' },
    'P-03 AudioWorklet stabilní': { levelMsgsPerSec: P.live.workletLevelMsgsPerSec, audioClockMinRatioPct: P.live.audioClockMinRatio, stalls: P.live.audioStalls },
    'P-04 tón bzučáku a režim': S.cal ? { fbHz: r1(S.cal.fb), mode: S.prot?.mode } : null,
    'P-05 přenos změřen z náběhu šumu': { leakageDbAtFb: r1(S.leak), measured: Number.isFinite(S.leak) },
    'P-06 / C-06 přeslech': c06 ? { pass: c06.pass, seconds: c06.seconds, falseChars: c06.falseChars, marginDb: c06.marginDb } : null,
    'C-01 doručení hrany (zařízení)': { ...P.live.deliveryLagMs, note: 'detekce sama: synteticky v testech (npm test)' },
    'smyčka reproduktor → mikrofon': loop ? { detected: `${loop.detected}/${loop.bursts}`, latencyMs: loop.latencyMs } : null,
    'P-10 Wake Lock': S.wakeLock ? (S.wakeLock.released ? 'uvolněn' : 'aktivní') : (navigator.wakeLock ? 'nezískán' : 'nepodporováno'),
    'P-11 oprávnění a PWA': { displayMode: displayMode(), permission: P.permission },
    'P-12 pozadí a obnova': summarizeLifecycle(),
    'P-13 jádro v1.2 v AudioWorkletu': { calibrated: !!P.calibration.result },
  };
}

function summarizeLifecycle() {
  const L = P.lifecycle, count = (e, d) => L.filter(x => x.event === e && (d === undefined || x.detail === d)).length;
  return { hidden: count('visibility', 'hidden'), visible: count('visibility', 'visible'), resumeFailed: count('resume-fail'), micEnded: count('mic', 'ended'), micRecovered: count('mic-recovered'), micRecoveryFailed: count('mic-recovery-fail') };
}

function exportProtocol() {
  P.notes = $('notes').value;
  P.exported = new Date().toISOString();
  P.verdicts = verdicts();
  return JSON.stringify(P, null, 2);
}

// ── Životní cyklus: pozadí, Wake Lock, obnova mikrofonu (P-10, P-12) ───────
async function requestWakeLock() {
  if (!navigator.wakeLock) { log('wakelock', 'nepodporováno'); return; }
  try {
    S.wakeLock = await navigator.wakeLock.request('screen');
    S.wakeLock.addEventListener('release', () => log('wakelock', 'uvolněn'));
    log('wakelock', 'získán');
  } catch (e) { log('wakelock', `chyba: ${e.message}`); }
}

async function micPermission() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'nezjistitelné'; }
}

async function recoverMic() {
  if (!io) return;
  try { await io.reopenMic(); log('mic-recovered', settingsLine(io.settingsCheck)); startCalibration(); }
  catch (e) { log('mic-recovery-fail', e.message); setStatus('Mikrofon se nepodařilo obnovit. Vypni a zapni POWER.'); }
}

document.addEventListener('visibilitychange', async () => {
  log('visibility', document.visibilityState);
  if (document.visibilityState !== 'visible' || !io?.ctx) return;
  if (S.state !== 'OFF') await requestWakeLock();
  if (io.ctx.state !== 'running') {
    try { await io.ctx.resume(); } catch (e) { log('resume-fail', e.message); }
    log('resume', io.ctx.state);
    if (io.ctx.state !== 'running') { setStatus('Zvuk pozastaven systémem. Klepni kamkoliv pro obnovení.'); document.addEventListener('pointerdown', () => io?.ctx?.resume().then(() => log('resume', io.ctx.state)), { once: true }); }
  }
  if (io.track?.readyState === 'ended') recoverMic();
});

// ── Pomocné ────────────────────────────────────────────────────────────────
function stats(a) {
  if (!a.length) return { n: 0 };
  const b = [...a].sort((x, y) => x - y);
  return { n: b.length, min: r1(b[0]), median: r1(b[Math.floor(b.length / 2)]), p95: r1(b[Math.floor(0.95 * (b.length - 1))]), max: r1(b.at(-1)) };
}
function settingsLine(sc) {
  if (!sc) return '—';
  if (sc.mismatched.length) return `NEDODRŽENO: ${sc.mismatched.map(k => `${k}=${(sc.after || sc.before)[k]}`).join(', ')}`;
  const ch = `kanály ${sc.channelCount ?? '?'}`;
  return sc.unconfirmed.length ? `OK, nepotvrzeno: ${sc.unconfirmed.join(', ')} · ${ch}` : `OK (EC/NS/AGC vypnuto) · ${ch}`;
}
const fmtS = (x) => Number.isFinite(x) ? `${Math.round(x * 1000)} ms` : '—';
const db = (x) => x > 0 ? (20 * Math.log10(x)).toFixed(1) : '−∞';
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const escapeHtml = (s) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

// ── Ovládání ───────────────────────────────────────────────────────────────
$('power').addEventListener('click', () => (S.state === 'OFF' ? powerOn() : powerOff()));
$('af').addEventListener('input', (e) => io?.ctx && io.setAfGain(e.target.value / 100));
$('traffic').addEventListener('click', () => {
  if (!io?.ctx || S.state !== 'CAL_OK') return;
  if (io.trafficSrc) { io.stopTraffic(); $('traffic').textContent = 'Provoz pásma ▶'; log('provoz', 'stop'); }
  else { io.startTraffic(); $('traffic').textContent = 'Provoz pásma ■'; log('provoz', 'start'); }
});
$('c06short').addEventListener('click', () => runC06(60));
$('c06long').addEventListener('click', () => runC06(600));
$('loop').addEventListener('click', runLoop);
$('wav').addEventListener('click', () => recordWav(20));
$('xt').addEventListener('click', () => runXtDiagnostics());
$('xtExport').addEventListener('click', () => download(new Blob([exportXt()], { type: 'application/json' }), `vqrp-m0-diagnostika-${stamp()}.json`));
$('export').addEventListener('click', () => download(new Blob([exportProtocol()], { type: 'application/json' }), `vqrp-m0-protokol-${stamp()}.json`));
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(exportProtocol()); setStatus('Protokol zkopírován do schránky.'); }
  catch (e) { setStatus(`Kopírování selhalo: ${e.message}`); }
});
$('version').textContent = VERSION;
setState('OFF', 'Vypnuto. Stiskni POWER.');

// Háček pro automatizovaný E2E test (tools/e2e-chrome.py) — SELF-TESTING.
window.vqrpM0 = { state: () => S.state, protocol: () => JSON.parse(exportProtocol()), runLoop, runC06, runXt: runXtDiagnostics };
