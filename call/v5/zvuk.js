// Zvukový řetězec: mikrofon, reproduktor, hlídání poruch a samočinná obnova.
// Po každé relaci protistanice se zvuk postaví znovu: podle hlášení z iPhonu 17 appka po přehrávání klíčování neslyší. Příčina na telefonu zatím není změřená.
// Stavy: OFF, START, RX, TX_PENDING, TX, RX_RECOVERY, FAULT. Příjem (RX) platí, až když z mikrofonu opravdu teče zvuk.
export const LIMIT = { stall: 1500, zero: 1200, late: 1500, tail: 110, verify: 4000, tap: 15000, mic: 15000, slow: 2500, rise: 100, tries: 3, healthy: 30000, pause: [20, 500, 1500] };
const WANT = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
const WORKLET = `registerProcessor('tap',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(512);this.i=0}
process(a){const c=a[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.i++]=c[k];if(this.i===512){this.port.postMessage(this.b.slice());this.i=0}}return true}})`;
const now = () => performance.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), STALE = Symbol('stará obnova');
const drop = s => s?.getTracks?.().forEach(t => { t.onended = t.onmute = t.onunmute = null; t.stop(); });

export class Zvuk {
  constructor({ pcm, change, log }) { Object.assign(this, { pcm, change, log }); this.state = 'OFF'; this.gen = 0; this.tries = 0; this.tap = false; this.cur = null; this.tx = null; this.gate = 0; this.wait = false; this.held = []; this.level = 2; this.top = 0; this.meter(); }
  get live() { return this.state === 'RX' || this.state === 'TX_PENDING' || this.state === 'TX'; }
  meter() { const t = now(); Object.assign(this, { blocks: 0, sound: 0, soundAt: 0, pcmAt: t, rms: 0, peak: 0, zeros: 0, zeroFrom: 0, ct: -1, ctAt: t, badAt: 0, muteAt: 0, rxAt: t, secs: [], sec: null, floor: 0 }); }
  set(s, why = '') { if (s === this.state) return; const old = this.state; this.state = s; this.log('stav', `${old} -> ${s}${why ? ' (' + why + ')' : ''}`); this.change(s, why, old); }

  /* ---------- zapnutí a vypnutí ---------- */
  async start() {                                   // volat přímo z klepnutí
    const g = ++this.gen; this.tries = 0; this.level = 2; this.set('START');
    try { await this.build(g, { mic: true, ctx: true }); }
    catch (e) { if (e === STALE) return; this.halt(); this.state = 'OFF'; this.log('chyba', 'zapnutí: ' + e.name + ' ' + e.message); throw e; }
    try { await this.proof(g, LIMIT.verify); } catch (e) { if (e !== STALE) await this.recover(e.message); return; }
    this.okAt = now(); this.set('RX', 'zapnuto');
  }
  stop() { this.gen++; this.halt(); this.set('OFF'); }
  halt() { this.cut(); this.wait = false; this.held = []; this.unplug(); drop(this.stream); this.ctx?.close?.().catch(() => {}); this.ctx = this.stream = this.track = null; this.tap = false; }
  unplug() { const n = this.node; if (n) { if (n.port) n.port.onmessage = null; n.onaudioprocess = n.onprocessorerror = null; } for (const x of [this.src, n, this.mute]) try { x?.disconnect(); } catch {} this.src = this.node = this.mute = null; }

  // Postaví řetězec, nebo jen jeho porouchanou část. Když mezitím přišel novější pokus, po sobě uklidí.
  async build(g, { mic, ctx, plain = false, rest = false }) {
    try { if (navigator.audioSession && 'type' in navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
    this.unplug(); this.tap = false;
    if (ctx || this.ctx?.state !== 'running') { const old = this.ctx; this.ctx = new (window.AudioContext || window.webkitAudioContext)(); if (old) { old.onstatechange = null; old.close().catch(() => {}); } }
    const c = this.ctx; c.onstatechange = () => { if (g === this.gen) this.log('ctx', c.state); };
    if (rest) { drop(this.stream); this.stream = this.track = null; await Promise.race([c.suspend().catch(() => {}), sleep(400)]); if (g !== this.gen) throw STALE; }   // uspat i výstup; nový AudioContext by na iPhonu chtěl klepnutí
    else c.resume().catch(() => {});
    if (mic || this.track?.readyState !== 'live') {
      drop(this.stream); this.stream = this.track = null; const ask = navigator.mediaDevices.getUserMedia({ audio: { ...WANT } });
      const s = await (this.state === 'START' ? ask : Promise.race([ask, sleep(LIMIT.mic).then(() => null)]));   // při zapnutí se čeká na povolení, jak dlouho je potřeba
      if (!s || g !== this.gen) { ask.then(x => { if (x !== this.stream) drop(x); }).catch(() => {}); if (g !== this.gen) throw STALE; throw Error('mikrofon neodpověděl'); }
      this.stream = s; const t = this.track = s.getAudioTracks()[0]; this.muteAt = t.muted ? now() : 0;
      t.onended = () => { if (g <= this.gen && t === this.track) { this.log('mikrofon', 'ended'); this.recover('mikrofon skončil'); } };
      t.onmute = () => { if (t === this.track) { this.log('mikrofon', 'mute'); this.muteAt = now(); } };
      t.onunmute = () => { if (t === this.track) { this.log('mikrofon', 'unmute'); this.muteAt = 0; } };
      c.resume().catch(() => {}); await this.check(t); if (g !== this.gen) throw STALE;   // s otevřeným mikrofonem smí iOS zvuk rozběhnout i bez klepnutí
    }
    this.src = c.createMediaStreamSource(this.stream); const m = this.mute = c.createGain(); m.gain.value = 0; m.connect(c.destination); this.meter();
    const feed = x => { if (g === this.gen) this.feed(x); };
    if (!plain) try {
      if (c !== this.ready) { const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })); await c.audioWorklet.addModule(url); URL.revokeObjectURL(url); if (g !== this.gen) throw STALE; this.ready = c; }
      const n = this.node = new AudioWorkletNode(c, 'tap'); n.port.onmessage = e => feed(e.data); n.onprocessorerror = () => { if (g === this.gen) { this.log('chyba', 'processorerror'); this.recover('worklet spadl'); } };
    } catch (e) { if (e === STALE) throw e; this.log('zvuk', 'worklet nejde: ' + e.message); plain = true; }
    if (plain) { const n = this.node = c.createScriptProcessor(1024, 1, 1); n.onaudioprocess = e => feed(e.inputBuffer.getChannelData(0).slice()); }
    this.plain = plain; this.src.connect(this.node); this.node.connect(m); this.meter();
  }
  // Skutečné nastavení mikrofonu, jeden pokus o nápravu.
  async check(t) {
    const bad = () => Object.keys(WANT).filter(k => WANT[k] === false && t.getSettings?.()[k] === true);
    if (bad().length && t.applyConstraints) try { await t.applyConstraints({ ...WANT }); } catch (e) { this.log('mikrofon', 'nastavení: ' + e.message); }
    const b = bad(); const s = t.getSettings?.() || {};
    this.log('mikrofon', (b.length ? 'zapnuté úpravy zvuku: ' + b.join(', ') : 'nastavení v pořádku') + ` · ${t.label || 'bez názvu'} · ${s.sampleRate || '—'} Hz · kanálů ${s.channelCount ?? '—'} · ctx ${this.ctx?.sampleRate || '—'} Hz`);
  }
  // Důkaz, že řetězec běží: teče nenulový zvuk a hodiny jdou.
  async proof(g, limit, onTap = () => {}) {
    const t0 = now(), ct0 = this.ctx.currentTime;
    for (;;) {
      await sleep(50); if (g !== this.gen) throw STALE; const c = this.ctx, run = c.state === 'running'; this.tap = !run && now() - t0 > 700; if (this.tap) onTap();
      if (run && this.blocks > 12 && this.sound && now() - this.soundAt > LIMIT.rise && c.currentTime > ct0) { this.tap = false; this.ctAt = this.rxAt = now(); return; }
      if (now() - t0 > (run ? limit : Math.max(limit, LIMIT.tap))) { this.tap = false; throw Error(!run ? 'zvuk stojí' : !this.blocks ? 'mikrofon mlčí' : !this.sound ? 'samé nuly' : 'hodiny stojí'); }
    }
  }
  poke() { const c = this.ctx; if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {}); }   // klepnutí na obrazovku

  /* ---------- obnova ---------- */
  // Nejvýš tři pokusy. Počítadlo se nuluje až po 30 s bez poruchy, aby se obnova nemohla točit dokola.
  async recover(why) {
    if (['OFF', 'FAULT', 'RX_RECOVERY'].includes(this.state)) return;
    this.cut(); this.wait = false; this.held = []; this.set('RX_RECOVERY', why);
    while (this.tries < LIMIT.tries) {
      const n = ++this.tries, g = ++this.gen; this.log('obnova', `pokus ${n}/${LIMIT.tries}: ${why}`); this.change('RX_RECOVERY', why, 'RX_RECOVERY');
      try {
        do { await sleep(LIMIT.pause[n - 1]); if (g !== this.gen) return; } while (document.hidden);   // v pozadí pokusy neplýtvá
        await this.build(g, { mic: n > 1 || !/hodiny|stojí|worklet/.test(why), ctx: n > 1 || /hodiny|stojí|worklet/.test(why), plain: n > 1 && /mlčí|worklet/.test(why) });
        await this.proof(g, LIMIT.verify); this.okAt = now(); this.set('RX', 'obnoveno'); return;
      } catch (e) { if (e === STALE) return; why = e.message || why; this.log('obnova', 'nevyšla: ' + why); }
    }
    this.gen++; this.halt(); this.set('FAULT', why);
  }

  /* ---------- příjem ---------- */
  feed(x) {
    const t = now(); let p = 0, s = 0; for (let i = 0; i < x.length; i++) { const v = x[i]; s += v * v; if (v > p) p = v; else if (-v > p) p = -v; }
    this.blocks++; this.pcmAt = t; this.peak = p; this.rms = Math.sqrt(s / x.length); this.zeros += (p === 0 ? 100 - this.zeros : -this.zeros) * 0.02;
    if (p === 0) this.zeroFrom ||= t;
    else { this.sound++; this.soundAt ||= t; if (this.zeroFrom && this.state === 'RX') this.gate = Math.max(this.gate, t - Math.max(this.zeroFrom, this.rxAt)); this.zeroFrom = 0; }   // nuly, které samy skončily: mikrofon v tichu zvuk vypíná
    if (this.state === 'RX') { const k = Math.floor(t / 1000); if (this.sec?.k !== k) { if (this.sec) this.secs.push(this.sec.m); this.secs = this.secs.slice(-5); this.sec = { k, m: 1 }; } this.sec.m = Math.min(this.sec.m, this.rms); }
    if (p > this.top) this.top = p;                                        // nejsilnější zvuk od posledního zápisu do záznamu
    if (this.wait) { if (this.soundAt && t - this.soundAt > LIMIT.rise) this.held.push(x); return; }   // klíčování, které začalo dřív, než je zvuk ověřený; prvních 100 ms nového mikrofonu se nebere
    if (this.live) this.pcm(x);
  }
  // Volá se z každého snímku. Najde poruchu a spustí obnovu.
  tick() {
    if (!this.live || this.wait) return; const t = now(), c = this.ctx, L = LIMIT; let why = '';
    if (c.currentTime !== this.ct) { this.ct = c.currentTime; this.ctAt = t; }
    if (c.state !== 'running') { if (!this.badAt) { this.badAt = t; this.poke(); } if (t - this.badAt > L.stall) why = 'zvuk stojí'; }
    else if (t - this.ctAt > L.stall || (t - this.pcmAt > L.stall && t - this.ctAt > L.stall / 2)) why = 'hodiny stojí';
    else if (t - this.pcmAt > L.stall) why = 'mikrofon mlčí';
    if (c.state === 'running') this.badAt = 0;
    if (!why && this.state !== 'TX') {
      if (this.zeroFrom && t - Math.max(this.zeroFrom, this.rxAt) > Math.min(15000, Math.max(L.zero, this.gate * 3, this.tries ? 5000 : 0))) why = 'samé nuly';
      else if (this.muteAt && t - Math.max(this.muteAt, this.rxAt) > L.stall) why = 'mikrofon ztlumen';
      else if (this.floor && this.secs.length > 3) { if (Math.max(...this.secs.slice(1)) < this.floor / 20) why = 'mikrofon zeslabl'; this.floor = 0; }
    }
    const x = this.cur;
    if (!why && x) {
      if ((c.currentTime - x.at) * 1000 > x.end + Math.max(this.level ? 60 : L.tail, (c.outputLatency || 0) * 1000 + 40) || (x.ended && t - x.ended > L.tail - 50)) { x.real = Math.round(t - x.wall); this.cut(); this.renew(`konec vysílání, plán ${Math.round(x.end)} ms, skutečně ${x.real} ms`); }
      else if (t - x.wall > x.end + L.late) why = 'vysílání neskončilo';
    }
    if (why) this.recover(/neskončilo/.test(why) ? 'hodiny stojí' : why); else if (this.tries && t - this.okAt > L.healthy) { this.tries = 0; this.log('obnova', 'počítadlo vynulováno'); }
  }

  /* ---------- vysílání protistanice ---------- */
  send({ marks, end, f }) {
    if (this.cur || !this.live) { this.log('chyba', 'druhé vysílání odmítnuto'); return false; }
    const c = this.ctx, at = c.currentTime + 0.06, g = c.createGain(), o = c.createOscillator(); o.frequency.value = f; g.gain.value = 0; o.connect(g); g.connect(c.destination);
    for (const m of marks) { const a = at + m.t0 / 1000, b = at + m.t1 / 1000; g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(0.5, a + 0.005); g.gain.setValueAtTime(0.5, b - 0.005); g.gain.linearRampToValueAtTime(0, b); }
    if (this.secs.length) this.floor = [...this.secs].sort((a, b) => a - b)[this.secs.length >> 1];
    const x = this.cur = this.tx = { o, g, at, end, f, wall: now() + 60, ended: 0, real: null }; o.onended = () => { if (this.cur === x) x.ended = now(); };
    o.start(at); o.stop(at + end / 1000 + 0.05); this.set('TX'); return true;
  }
  // Po vysílání se zvuk uspí, otevře se nový mikrofon a zvuk se probudí. Do té doby platí TX, aby operátor neklíčoval naprázdno.
  // level 2: všechno, 1: jen nový mikrofon (probuzení chtělo klepnutí), 0: nic (iOS se pokaždé ptá na povolení).
  async renew(why) {
    const t = now(), floor = this.floor; let tapped = false;
    if (this.level) {
      const g = ++this.gen; this.wait = true; this.held = [];
      try { await this.build(g, { mic: true, ctx: false, rest: this.level > 1, plain: this.plain }); this.floor = floor; await this.proof(g, LIMIT.verify, () => { tapped = true; }); }
      catch (e) { if (e === STALE) return; this.recover(e.message); return; }
      const ms = Math.round(now() - t); this.log('mikrofon', `po vysílání nový za ${ms} ms${this.level > 1 ? ', i s uspáním zvuku' : ''}`);
      if (tapped && this.level > 1) { this.level = 1; this.log('mikrofon', 'probuzení chtělo klepnutí, příště se zvuk neuspí'); }
      else if (tapped || ms > LIMIT.slow) { this.level = 0; this.log('mikrofon', 'výměna trvá dlouho, příště zůstane otevřený'); }
    }
    const held = this.held; this.held = []; this.wait = false; this.rxAt = now(); this.secs = []; this.sec = null; this.set('RX', why); for (const x of held) this.pcm(x);
  }
  get played() { return this.cur ? (this.ctx.currentTime - this.cur.at) * 1000 : 0; }
  cut() { const x = this.cur; this.cur = null; if (!x) return; x.o.onended = null; try { x.o.stop(); } catch {} for (const n of [x.o, x.g]) try { n.disconnect(); } catch {} }

  /* ---------- pozadí ---------- */
  hide() { this.log('stránka', 'v pozadí'); }
  show() { const t = now(); this.log('stránka', 'zpět'); this.pcmAt = this.ctAt = this.rxAt = t; this.badAt = 0; if (this.muteAt) this.muteAt = t; if (this.zeroFrom) this.zeroFrom = t; this.poke(); if (this.cur && this.ctx) this.cur.wall = t - Math.max(0, this.played); }
}
