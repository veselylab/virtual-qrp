// Prohlížečová audio vrstva M0. Jediné místo, které sahá na Web Audio API
// a mikrofon. Logiku (kalibrace, DSP, ochrana) volá z čistých modulů.
import { fromDetectorEdge } from './events.js';
import { detectorConfig } from './detector-runner.js';
import { renderReceiver } from './dsp.js';
import { makeTraffic } from './traffic.js';

export const MIC_CONSTRAINTS = Object.freeze({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 });
// Zpracování prohlížeče, které musí být vypnuté (P-01). Počet kanálů je jen
// informativní: detektor i záznam berou vždy kanál 0.
const CHECK_KEYS = ['echoCancellation', 'noiseSuppression', 'autoGainControl'];

// Skutečně použitá zařízení (M0.2). Chrome hlásí výchozí zařízení jako
// deviceId 'default'; Safari výstupy nevypisuje (null).
export async function listDevices(trackLabel = null) {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const ins = all.filter(d => d.kind === 'audioinput'), outs = all.filter(d => d.kind === 'audiooutput');
    const def = (list) => (list.find(d => d.deviceId === 'default') || list[0])?.label || null;
    return { input: trackLabel || def(ins), output: outs.length ? def(outs) : null, inputs: ins.map(d => d.label), outputs: outs.map(d => d.label) };
  } catch { return { input: trackLabel, output: null, inputs: [], outputs: [] }; }
}

export class AudioIO {
  constructor({ onEvent = () => {}, onLevel = () => {}, onAudio = () => {}, onLifecycle = () => {} } = {}) {
    Object.assign(this, { onEvent, onLevel, onAudio, onLifecycle });
    this.ctx = null; this.stream = null; this.track = null;
    this.levelCount = 0; this.output = { p: 600, notchHz: null, width: 500 };
    this.noiseSrc = null; this.trafficSrc = null;
  }

  // Musí být zavoláno přímo z kliknutí (uživatelské gesto, iOS).
  async start() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('Web Audio není podporováno');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Mikrofon vyžaduje HTTPS nebo localhost');
    this.audioSession = null;
    if (navigator.audioSession && 'type' in navigator.audioSession) {
      try { navigator.audioSession.type = 'play-and-record'; } catch { /* nepodporováno */ }
      this.audioSession = navigator.audioSession.type;
    }
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    const resumed = ctx.resume();
    ctx.onstatechange = () => this.onLifecycle('audiocontext', ctx.state);
    await this.openMic();
    await resumed;
    await ctx.audioWorklet.addModule(new URL('../lib/v12/cw-worklet.js', import.meta.url));
    await ctx.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));

    const opts = { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] };
    this.detector = new AudioWorkletNode(ctx, 'tone-detector', opts);
    this.capture = new AudioWorkletNode(ctx, 'vqrp-capture', opts);
    this.detector.port.postMessage({ type: 'config', enabled: false });
    this.detector.port.onmessage = (e) => this.onDetectorMessage(e.data);
    this.capture.port.onmessage = (e) => { if (e.data.type === 'audio') this.onAudio(e.data.data, e.data.frame); };
    // Uzly musí být připojené k výstupu, jinak je prohlížeč nemusí zpracovávat.
    this.sink = ctx.createGain(); this.sink.gain.value = 0; this.sink.connect(ctx.destination);
    this.detector.connect(this.sink); this.capture.connect(this.sink);
    this.connectSource();

    // Výstup: zdroje → AF GAIN → reproduktor. Filtr a notch jsou předpočítané
    // v bufferech (dsp.js), strop −6 dBFS je dán konstrukcí (V1, V3, V6).
    this.afGain = ctx.createGain(); this.afGain.gain.value = 0.25; this.afGain.connect(ctx.destination);
    this.noiseGain = ctx.createGain(); this.noiseGain.gain.value = 0; this.noiseGain.connect(this.afGain);
    this.trafficGain = ctx.createGain(); this.trafficGain.gain.value = 0; this.trafficGain.connect(this.afGain);
    return this.info();
  }

  async openMic() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { ...MIC_CONSTRAINTS } });
    this.track = this.stream.getAudioTracks()[0];
    this.track.onended = () => this.onLifecycle('mic', 'ended');
    this.track.onmute = () => this.onLifecycle('mic', 'mute');
    this.track.onunmute = () => this.onLifecycle('mic', 'unmute');
    this.settingsCheck = await this.verifySettings();
    this.devices = await listDevices(this.track.label);
  }

  connectSource() {
    if (this.source) try { this.source.disconnect(); } catch {}
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.detector); this.source.connect(this.capture);
  }

  async reopenMic() {
    try { this.stream?.getTracks().forEach(t => t.stop()); } catch {}
    await this.openMic();
    this.connectSource();
  }

  // Z-AUD-03/04: ověření skutečného nastavení mikrofonu, jeden pokus o nápravu.
  async verifySettings() {
    const read = () => (this.track.getSettings ? this.track.getSettings() : {});
    const diff = (s) => ({
      mismatched: CHECK_KEYS.filter(k => s[k] !== undefined && s[k] !== MIC_CONSTRAINTS[k]),
      unconfirmed: CHECK_KEYS.filter(k => s[k] === undefined),
    });
    const before = read(), d1 = diff(before);
    let after = null, d2 = null;
    if (d1.mismatched.length && this.track.applyConstraints) {
      try { await this.track.applyConstraints({ ...MIC_CONSTRAINTS }); } catch (e) { this.onLifecycle('applyConstraints', e.message); }
      after = read(); d2 = diff(after);
    }
    const final = d2 || d1;
    let capabilities = null;
    try { capabilities = this.track.getCapabilities ? this.track.getCapabilities() : null; } catch {}
    const s = after || before;
    return { requested: { ...MIC_CONSTRAINTS }, before, after, mismatched: final.mismatched, unconfirmed: final.unconfirmed, channelCount: s.channelCount ?? null, sampleRate: s.sampleRate ?? null, capabilities, label: this.track.label };
  }

  onDetectorMessage(d) {
    if (d.type === 'edge') this.onEvent(fromDetectorEdge(d, this.ctx.sampleRate, 'mic'), d);
    else if (d.type === 'level') { this.levelCount++; this.onLevel(d); }
  }

  configureDetector({ freq, dot = 60, signalLevel } = {}) {
    this.detector.port.postMessage(detectorConfig({ freq, dot, signalLevel }));
  }
  disableDetector() { this.detector?.port.postMessage({ type: 'config', enabled: false }); }
  setCapture(on) { this.capture?.port.postMessage({ type: 'capture', on }); }

  makeBuffer(data) {
    const b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
    b.copyToChannel(data, 0);
    return b;
  }

  loopSource(buffer, gainNode, old) {
    if (old) try { old.stop(); old.disconnect(); } catch {}
    const s = this.ctx.createBufferSource();
    s.buffer = buffer; s.loop = true; s.connect(gainNode); s.start();
    return s;
  }

  // Šum pásma přes virtuální CW filtr (a notch), smyčka 8 s.
  // M0.3: šířka filtru a notchHz jako číslo nebo pole (experiment plánu).
  setBand({ p = 600, notchHz = null, width = 500 } = {}) {
    this.output = { p, notchHz, width };
    const r = renderReceiver({ fs: this.ctx.sampleRate, seconds: 8, p, width, notchHz, stations: [], noiseRms: 0.03, seed: 5 });
    this.noiseSrc = this.loopSource(this.makeBuffer(r.data), this.noiseGain, this.noiseSrc);
    if (this.trafficSrc) this.startTraffic();
  }

  fadeNoise(on, seconds = 0.3) {
    const g = this.noiseGain.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(on ? 1 : 0, t + seconds);
  }

  // Provoz virtuálních stanic (60 s smyčka, seed) přes stejný filtr a notch.
  startTraffic(seed = 2026, { seconds = 60, offsetRange = 900 } = {}) {
    const { p, notchHz, width } = this.output;
    const stations = makeTraffic({ seconds, seed, stations: 8, offsetRange });
    const r = renderReceiver({ fs: this.ctx.sampleRate, seconds, p, width, notchHz, stations, noiseRms: 0 });
    this.trafficData = r.data;   // digitální reference pro diagnostiku přeslechu
    this.trafficSrc = this.loopSource(this.makeBuffer(r.data), this.trafficGain, this.trafficSrc);
    this.trafficGain.gain.setValueAtTime(1, this.ctx.currentTime);
    return { stations: stations.length, peak: r.peak };
  }
  stopTraffic() {
    if (this.trafficSrc) try { this.trafficSrc.stop(); this.trafficSrc.disconnect(); } catch {}
    this.trafficSrc = null;
  }

  // Čistý sinus přes AF GAIN (test harmonických reproduktoru). Rampa 10 ms.
  startTone(freq, amp = 0.5) {
    const ctx = this.ctx, t = ctx.currentTime, osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.value = freq; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.01);
    osc.connect(g); g.connect(this.afGain); osc.start(t);
    return { osc, g };
  }
  stopTone(tone) {
    if (!tone || !this.ctx) return;
    const t = this.ctx.currentTime;
    tone.g.gain.cancelScheduledValues(t); tone.g.gain.setValueAtTime(tone.g.gain.value, t); tone.g.gain.linearRampToValueAtTime(0, t + 0.01);
    tone.osc.stop(t + 0.03); tone.osc.onended = () => { tone.osc.disconnect(); tone.g.disconnect(); };
  }

  setAfGain(value01) {
    const g = Math.max(0, Math.min(1, value01)) ** 2;
    this.afGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.02);
    return g;
  }

  // Test smyčky: tónové impulzy na f_b přímo do reproduktoru (mimo notch).
  // Vrací naplánované časy začátků (audio hodiny).
  playBursts(freq, { count = 8, ms = 150, gapMs = 600, amp = 0.3 } = {}) {
    const ctx = this.ctx, t0 = ctx.currentTime + 0.3, starts = [];
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.frequency.value = freq; g.gain.value = 0; osc.connect(g); g.connect(ctx.destination);
    for (let i = 0; i < count; i++) {
      const a = t0 + i * (ms + gapMs) / 1000, b = a + ms / 1000;
      g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(amp, a + 0.003);
      g.gain.setValueAtTime(amp, b - 0.003); g.gain.linearRampToValueAtTime(0, b);
      starts.push(a);
    }
    const end = t0 + count * (ms + gapMs) / 1000;
    osc.start(t0); osc.stop(end + 0.05);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
    return { starts, end };
  }

  info() {
    const c = this.ctx;
    return { sampleRate: c.sampleRate, baseLatency: c.baseLatency ?? null, outputLatency: c.outputLatency ?? null, state: c.state, audioSession: this.audioSession, settingsCheck: this.settingsCheck, devices: this.devices };
  }

  async stop() {
    try { this.stream?.getTracks().forEach(t => t.stop()); } catch {}
    try { await this.ctx?.close(); } catch {}
    this.ctx = null; this.stream = null; this.track = null; this.noiseSrc = null; this.trafficSrc = null;
  }
}
