// Virtual QRP, režim CALL: mikrofon -> dekodér z CW pásky -> protistanice -> reproduktor.
import { Station, keying, clean } from './relace.js?v=3';
import { LABEL, patience } from './qso.js?v=3';
import { Ear, NEAR } from './ucho.js?v=4';
import { vvv, settle, verdict } from './kalibrace.js?v=4';
import { RNG } from '../lib/v12/app.js';

const $ = id => document.getElementById(id), out = $('out'), hint = $('hint');
const store = { get: k => { try { return localStorage.getItem('vqrp-' + k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem('vqrp-' + k, v); } catch {} } };
const CODE = Object.fromEntries(Object.entries(MORSE).map(([a, b]) => [b, a]));
const TAIL = 110;                                   // ms po konci zvuku, než ho mikrofon přestane slyšet

let ctx = null, stream = null, src = null, node = null, mute = null, osc = null, wake = null;
let dec = null, scout = null, dx = null, on = false, plain = false, clock = [0, 0];
let other = [], strange = 0;                        // co slyší druhý dekodér na jiném tónu
let turn = null, prev = null, seen = -1, play = null, heard = null, dxMarks = [], mine = [], wpm = 18;

const say = t => { if ($('msg').textContent !== t) $('msg').textContent = t; };
const plainText = cs => Decoder.text(cs).replace(/<(KN|SK|BK|AR)>/g, '$1');
const utc = () => new Date().toISOString().slice(11, 16) + ' UTC';
const now = () => clock[0] + Math.min(300, performance.now() - clock[1]);   // čas dekodéru v ms

/* ---------- zápis ---------- */
function line(who, cls) {
  hint.remove();
  const p = document.createElement('p'), s = document.createElement('small'), t = document.createElement('span');
  p.className = cls; s.textContent = who + ' · ' + utc(); p.append(s, t); out.append(p); out.scrollTop = 1e9; return { p, s, t };
}
const follow = f => { const near = out.scrollHeight - out.scrollTop - out.clientHeight < 90; f(); if (near) out.scrollTop = 1e9; };

/* ---------- kalibrace ---------- */
// Když je tón zamčený, druhý dekodér hlídá, jestli se neozývám na jiném. Pozná mě podle VVV nebo podle značky.
function retune() {
  strange = 0; if (!dec.cal) return;
  if (!scout.f || Math.abs(scout.f - dec.cal) <= NEAR) { scout.done.length = 0; other = []; return; }
  other.push(...scout.done.splice(0)); other = other.slice(-60);
  let cs = other.concat(scout.good() ? scout.tail : []), i = cs.length - 1; while (i > 0 && cs[i].t0 - cs[i - 1].t1 < 4000) i--;
  if (i > 0) { cs = cs.slice(i); other = other.slice(i); }      // jen poslední relace
  const text = clean(Decoder.text(cs)), v = vvv(text);
  if (v?.n >= 3 && v.bad <= v.n / 3 || [dx.myCall, dx.active && dx.station?.call].some(c => c && text.includes(c))) {
    [dec, scout] = [scout, dec]; dec.cal = scout.cal = 0; dec.done.unshift(...other); other = []; seen = -1; if (turn) { turn.el.p.remove(); turn = null; }
  } else if (cs.length > 5 && dec.ms - dec.lastMark > 4000 && scout.ms - scout.lastMark < 4000) strange = scout.f;
}
function calibrate(v) {
  if (v.n < 3 && dec.cal && !v.bad) return 'CAL OK';          // doťuknuté véčko po hotové kalibraci
  const r = verdict(v, dec.snr); if (r.ok) dec.cal = dec.tone; return r.text;
}

/* ---------- moje relace ---------- */
function listen() {
  retune();
  const got = dec.done.splice(0), tail = dec.good() ? dec.tail : [];
  if (got.length || dec.version !== seen) {
    seen = dec.version;
    if (!turn && prev && (got.length || tail.length) && dx.canResume) { dx.resume(); turn = prev; turn.tail = []; if (turn.cs.length) turn.cs[turn.cs.length - 1].sp = true; info = ''; dx.open(true); }   // pokračuje po pauze
    if (!turn && (got.length || tail.length)) { turn = { cs: [], el: line(dx.myCall || 'Ty', 'me'), tail: [] }; dx.open(true); }
    if (turn) { turn.cs.push(...got); mine.push(...got); mine = mine.slice(-60); turn.tail = tail; follow(() => { turn.el.t.textContent = plainText(turn.cs.concat(tail)); }); }
  }
  if (dec.marks.length && dec.ms - dec.lastMark < 200) dx.keying();
  if (!turn || dec.key) return;
  const T = dec.time.T, F = Math.max(1, dec.time.fF || 1), quiet = dec.ms - dec.lastMark, text = clean(Decoder.text(turn.cs.concat(turn.tail))), w = vvv(text);
  if (quiet < (w && !w.rest && (w.n > 2 || dec.cal) ? settle(T, F) : patience(text, T, F, dx.active, dx.style))) return;
  dec.flush(); turn.cs.push(...dec.done.splice(0)); mine.push(...turn.cs.slice(-40)); seen = dec.version;
  let raw = Decoder.text(turn.cs).trim(); const turnCs = turn.cs, el = turn.el; prev = turn; turn = null; dx.open(false);
  if (!raw) { el.p.remove(); if (!out.children.length) out.append(hint); return; }
  el.t.textContent = plainText(turnCs).trim(); wpm = 1200 / T;
  const v = vvv(raw); let cal = '';
  if (v && (v.n > 2 || !v.rest)) { cal = calibrate(v); if (cal === 'CAL OK') cal += dx.active ? ', pokračuj.' : ', volej CQ.'; raw = v.rest; if (!raw) { prev = null; info = cal; return; } }
  const before = info; info = ''; const r = dx.receive(raw, wpm);
  if (['cq', 'direct', 'qso'].includes(r.kind)) dec.cal = dec.tone;     // i z přečtené relace je tón jasný
  if (r.call) { store.set('call', r.call); el.s.textContent = r.call + ' · ' + utc(); }
  info = r.kind === 'noise' || (cal && r.kind === 'ignored') ? cal || before : { cq: 'Výzva přijata, čekej na odpověď.', direct: 'Voláš ' + r.his + ', čekej.', noCall: 'Značku jsem nepřečetl.', ignored: 'Začni výzvou CQ … DE … K.', qrl: 'Nikdo se neozval, kmitočet je volný.' }[r.kind] || info;
}
let info = '';

/* ---------- protistanice ---------- */
function transmit({ text, wpm: w, call }) {
  const k = keying(text, w, CODE, new RNG((text.length * 7919 + Math.round(w * 100)) >>> 0)), id = [...(call || 'QRZ')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const at = ctx.currentTime + 0.06, g = ctx.createGain(); osc = ctx.createOscillator();
  // tón protistanice je od toho mého dost daleko, aby se její dozvuk nepletl do příjmu
  const mineF = dec.cal || dec.f || 620, off = 160 + id % 60; osc.frequency.value = mineF < 700 ? mineF + off : mineF - off; g.gain.value = 0; osc.connect(g); g.connect(ctx.destination);
  for (const m of k.marks) { const a = at + m.t0 / 1000, b = at + m.t1 / 1000; g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(0.5, a + 0.005); g.gain.setValueAtTime(0.5, b - 0.005); g.gain.linearRampToValueAtTime(0, b); }
  osc.start(at); osc.stop(at + k.end / 1000 + 0.05);
  const t0 = now() + 60; dxMarks = k.marks.map(m => ({ t0: t0 + m.t0, t1: t0 + m.t1 }));
  heard = play = { k, at, f: osc.frequency.value, t0, n: 0, el: line(call || 'Protistanice', 'dx') }; info = '';
}
function reveal() { // text naskakuje spolu se zvukem; měří se hodinami zvuku, ať appka nezačne poslouchat dřív, než dohraje
  const t = (ctx.currentTime - play.at) * 1000; let n = play.n; while (n < play.k.chars.length && play.k.chars[n].t1 < t) n++;
  if (n !== play.n) { play.n = n; follow(() => { play.el.t.textContent = play.k.chars.slice(0, n).map(c => c.c + (c.sp ? ' ' : '')).join(''); }); }
  if (t > play.k.end + TAIL) { dec.reopen(play.f); scout.reopen(play.f); play = prev = null; seen = dec.version; }
}

/* ---------- zvuk ---------- */
const WORKLET = `registerProcessor('tap',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(512);this.i=0}
process(a){const c=a[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.i++]=c[k];if(this.i===512){this.port.postMessage(this.b.slice());this.i=0}}return true}})`;
function feed(x) {
  if (!on) return;
  if (play) x.fill(0);                              // vlastní zvuk appka neposlouchá
  scout.push(x.slice()); dec.push(x); clock = [dec.ms, performance.now()];
}
function usePlain() { node?.disconnect(); plain = true; node = ctx.createScriptProcessor(1024, 1, 1); node.onaudioprocess = e => feed(e.inputBuffer.getChannelData(0).slice()); src.connect(node); node.connect(mute); }
async function start() {
  if (!navigator.mediaDevices?.getUserMedia) { say('Tenhle prohlížeč mikrofon nepustí.'); return; }
  $('go').disabled = true; say('Čekám na povolení mikrofonu…');
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume().catch(() => {});
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 800))]);
    src = ctx.createMediaStreamSource(stream); mute = ctx.createGain(); mute.gain.value = 0; mute.connect(ctx.destination); plain = false;
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })); await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      node = new AudioWorkletNode(ctx, 'tap'); node.port.onmessage = e => feed(e.data); src.connect(node); node.connect(mute);
    } catch { usePlain(); }
    dec = new Ear(ctx.sampleRate); scout = new Ear(ctx.sampleRate); other = []; clock = [0, performance.now()]; turn = prev = play = heard = null; seen = -1; dxMarks = []; mine = []; info = '';
    dx = new Station({ myCall: store.get('call'), onTx: transmit, onState: (s, st) => { info = s === 'complete' ? `Spojení hotové: ${st.call}${st.met ? `, ${st.name}, ${st.qth}` : ''}.` : 'Protistanice odešla. Zavolej znovu CQ.'; } });
    const own = ctx; own.onstatechange = () => { if (on && own === ctx && own.state !== 'running' && !document.hidden) own.resume().catch(() => {}); };
    stream.getAudioTracks()[0].onended = () => stop('Mikrofon převzala jiná aplikace. Zapni mě znovu.');
    on = true; $('go').textContent = 'Vypnout'; $('go').classList.add('on'); awake();
  } catch (e) { release(); say(e.name === 'NotAllowedError' ? 'Mikrofon je zakázaný. Povol ho v Nastavení iPhonu u prohlížeče a stránku obnov.' : 'Mikrofon se nespustil: ' + e.message); }
  $('go').disabled = false;
}
function release() { stream?.getTracks().forEach(t => { t.onended = null; t.stop(); }); ctx?.close().catch(() => {}); ctx = stream = src = node = null; wake?.release().catch(() => {}); wake = null; }
function stop(why) { if (!on) return; on = false; try { osc?.stop(); } catch {} release(); play = turn = null; $('go').textContent = 'Zapnout'; $('go').classList.remove('on'); say(why || 'Vypnuto.'); $('num').textContent = ''; }
async function awake() { try { wake = await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && on) { ctx.resume().catch(() => {}); awake(); } });
for (const t of ['touchend', 'click']) document.addEventListener(t, () => { if (on && ctx.state !== 'running') ctx.resume().catch(() => {}); });

/* ---------- páska ---------- */
function drawTape() {
  const c = $('tape'), r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight, g = c.getContext('2d');
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
  const ink = '#1d1a63', red = '#c2240f', K = 0.105, y = h * 0.4, b = 17, px = w - 26, t = dec ? (on ? now() : dec.ms) - 90 : 0, X = v => px - (t - v) * K;
  g.fillStyle = ink; g.globalAlpha = 0.28; for (let s = Math.floor(t / 500); X(s * 500) > -5; s--) g.fillRect(X(s * 500), h - (s % 2 ? 5 : 9), 1, 9); g.globalAlpha = 1;
  const blot = (a, z) => { z = Math.min(z, px); const l = Math.max(3, z - a); g.beginPath(); g.roundRect(a, y - b / 2, l, b, Math.min(l / 2, 5)); g.fill(); };
  const run = (ms, col) => { g.fillStyle = col; for (const m of ms) if (m.t0 < t && X(m.t1) > -20) blot(X(m.t0), X(m.t1)); };
  let live = false;
  if (dec) {
    run(dec.log, ink); run(dxMarks, red); if (on && !play && dec.key) { live = true; g.fillStyle = ink; blot(X(dec.tOf(dec.on)), px); }
    g.font = '700 22px "DIN Alternate","Avenir Next",system-ui,sans-serif'; g.textAlign = 'center';
    const put = (cs, off, col) => { g.fillStyle = col; for (const q of cs) { const x = (X(off + q.t0) + X(off + q.t1)) / 2; if (x > -30 && x < px) g.fillText(q.c.replace(/[<>]/g, ''), x, y + b / 2 + 33); } };
    put(mine.concat(on && !play && dec.good() ? dec.tail : []), 0, ink); if (heard && !out.classList.contains('blind')) put(heard.k.chars.slice(0, heard.n), heard.t0, red);
  }
  g.fillStyle = live || play ? '#d5281b' : ink; g.beginPath(); g.moveTo(px + 2, y); g.lineTo(px + 15, y - 9); g.lineTo(w + 2, y - 9); g.lineTo(w + 2, y + 9); g.lineTo(px + 15, y + 9); g.fill();
}

/* ---------- smyčka ---------- */
let last = performance.now(), et = 0;
function frame() {
  requestAnimationFrame(frame); if (document.hidden) { last = performance.now(); return; }
  const n = performance.now(); if (on) { et += Math.min(500, n - last); dx.advance(et); if (play) reveal(); else listen(); } last = n;
  drawTape(); if (!on) return;
  if (n - clock[1] > 2500) { if (ctx.state !== 'running') { ctx.resume().catch(() => {}); say('Klepni na obrazovku, ať se zvuk rozběhne.'); } else if (!plain) { usePlain(); clock[1] = n; } else stop('Mikrofon se odmlčel. Zapni mě znovu.'); return; }
  say(play ? 'Vysílá protistanice, poslouchej.' : turn ? 'Vysíláš.' : strange ? `Slyším jiný tón, ${Math.round(strange)} Hz. Tvůj? Dej VVV.` : info || (dx.active && dx.style ? 'Jsi na řadě · ' + LABEL[dx.style] : dec.cal ? 'Připraveno, klíčuj.' : 'Zaklíčuj VVV, nebo rovnou CQ.'));
  $('num').textContent = dec.f ? (dec.cal ? 'CAL ' : '') + Math.round(dec.f) + ' Hz · ' + Math.round(dec.wpm) + ' WPM' : 'hledám tón';
}
$('go').onclick = () => on ? stop() : start();
$('clr').onclick = () => { out.replaceChildren(hint); if (turn) turn.el = line(dx.myCall || 'Ty', 'me'); };
$('blind').onclick = () => { const b = out.classList.toggle('blind'); $('blind').textContent = b ? 'Ukázat text protistanice' : 'Skrýt text protistanice'; $('blind').setAttribute('aria-pressed', b); };
frame();
