// Virtual QRP, režim CALL, verze 5: mikrofon -> dekodér -> protistanice -> reproduktor.
import { keying, clean } from '../relace.js?v=3';
import { LABEL, patience } from '../qso.js?v=3';
import { NEAR } from '../ucho.js?v=4';
import { vvv, settle, verdict } from '../kalibrace.js?v=4';
import { RNG } from '../../lib/v12/app.js';
const VERSION = '5.2', Q = new URL(import.meta.url).search, BUILD = new URLSearchParams(Q).get('b') || 'místní';   // sestavení určuje stránka, moduly se berou stejné
const [{ Zvuk }, { Zaznam, Sila, panel }, { real, closed, answer, Stanice, Ucho }] = await Promise.all(['./zvuk.js', './zaznam.js', './pravidla.js'].map(f => import(f + Q)));

const $ = id => document.getElementById(id), out = $('out'), hint = $('hint'), QS = globalThis.location?.search || '', debug = /[?&]debug=1/.test(QS), same = /[?&]mikrofon=stejny/.test(QS);   // srovnávací pokus: mikrofon se po vysílání nemění
const store = { get: k => { try { return localStorage.getItem('vqrp-' + k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem('vqrp-' + k, v); } catch {} } };
const CODE = Object.fromEntries(Object.entries(MORSE).map(([a, b]) => [b, a]));
const HOLD = 1500;                                  // ms, o kolik nejvýš zdrží odpověď ruch na kmitočtu

const rec = new Zaznam({ version: VERSION, build: BUILD }), log = (a, b) => rec.add(a, b);
const audio = new Zvuk({ pcm: feed, change, log, level: same ? 0 : 2 });
let dec = null, scout = null, sila = null, dx = null, wake = null, base = 0, clock = [0, 0], info = '', bugs = [];
let other = [], strange = 0;                        // co slyší druhý dekodér na jiném tónu
let turn = null, prev = null, shut = false;         // moje relace, minulá relace, relace uzavřená K a čekám na odpověď
let pending = null, play = null, again = null, lost = false, heard = null;   // odpověď čeká, vysílá se, opakuje se po poruše
let seen = -1, dxMarks = [], mine = [], wpm = 18;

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
// Když je tón zamčený, druhý dekodér hlídá, jestli se neozývám na jiném. Pozná mě podle VVV, podle značky, nebo uvnitř spojení podle smysluplné relace.
function retune() {
  strange = 0; if (!dec.cal) return;
  if (!scout.f || Math.abs(scout.f - dec.cal) <= NEAR) { scout.done.length = 0; other = []; return; }
  other.push(...scout.done.splice(0)); other = other.slice(-60);
  let cs = other.concat(scout.good() ? scout.tail : []), i = cs.length - 1; while (i > 0 && cs[i].t0 - cs[i - 1].t1 < 4000) i--;
  if (i > 0) { cs = cs.slice(i); other = other.slice(i); }      // jen poslední relace
  if (!cs.length) return;
  const text = clean(Decoder.text(cs)), v = vvv(text), silent = dec.lastMark < cs[0].t0 + 100 && dec.ms - dec.lastMark > 1500;   // na mém tónu nic
  const T = scout.time.T, F = Math.max(1, scout.time.fF || 1), over = scout.ms - scout.lastMark > patience(text, T, F, true, dx.style);
  const why = v?.n >= 3 && v.bad <= v.n / 3 ? 'VVV' : [dx.myCall, dx.active && dx.station?.call].some(c => c && text.includes(c)) ? 'značka' : dx.active && !shut && silent && over && scout.loud > dec.loud / 4 && answer(text) ? 'relace' : '';
  if (why) {
    log('tón', `přechod ${Math.round(dec.cal)} -> ${Math.round(scout.f)} Hz (${why}: ${text})`);
    [dec, scout] = [scout, dec]; dec.cal = scout.cal = 0; dec.done.unshift(...other); other = []; seen = -1; if (turn) { turn.el?.p.remove(); turn = null; }
  } else if (silent && real(text) && scout.ms - scout.lastMark < 6000) strange = scout.f;
}
function calibrate(v) {
  if (v.n < 3 && dec.cal && !v.bad) return 'CAL OK';          // doťuknuté véčko po hotové kalibraci
  const r = verdict(v, dec.snr); if (r.ok) dec.cal = dec.tone; log('kalibrace', `${r.text}, ${Math.round(dec.tone)} Hz, SNR ${dec.snr.toFixed(0)}`); return r.text;
}

/* ---------- moje relace ---------- */
const textOf = t => clean(Decoder.text(t.cs.concat(t.tail)));
// Opravdu klíčuju: buď pokračuju v minulé relaci (odpověď se zruší), nebo začínám novou.
function openTurn() {
  if (prev && dx.canResume) { dx.resume(); if (prev.cs.length) prev.cs[prev.cs.length - 1].sp = true; turn.cs = prev.cs.concat(turn.cs); turn.el = prev.el.p.isConnected === false ? line(dx.myCall || 'Ty', 'me') : prev.el; info = ''; log('relace', 'pokračuje po pauze'); }
  else turn.el = line(dx.myCall || 'Ty', 'me');
  if (pending) { pending = null; audio.set('RX', 'klíčuješ'); }
  if (audio.tx?.real && !audio.tx.met) { audio.tx.met = true; log('reakce', `první písmeno ${Math.round(performance.now() - audio.tx.wall - audio.tx.end - (dec.ms - (turn.cs[0] || turn.tail[0] || { t0: dec.ms }).t0))} ms po konci odpovědi`); }
  prev = null; shut = false; dx.open(true);
}
function listen() {
  retune();
  const got = dec.done.splice(0), tail = dec.good() ? dec.tail : [];
  if (got.length || dec.version !== seen) {
    seen = dec.version;
    if (!turn && (got.length || tail.length)) turn = { cs: [], tail: [], el: null };
    if (turn) {
      turn.cs.push(...got); mine.push(...got); mine = mine.slice(-60); turn.tail = tail;
      if (!turn.el && (!shut || real(textOf(turn)))) openTurn();                  // po K nestačí ťuknutí, musí přijít text
      if (turn.el) follow(() => { turn.el.t.textContent = plainText(turn.cs.concat(tail)); });
    }
  }
  if (dec.marks.length && dec.ms - dec.lastMark < 200 && (!shut || turn?.el)) dx.keying();
  if (!turn || dec.key) return;
  const T = dec.time.T, F = Math.max(1, dec.time.fF || 1), quiet = dec.ms - dec.lastMark, text = textOf(turn), w = vvv(text);
  if (quiet < (w && !w.rest && (w.n > 2 || dec.cal) ? settle(T, F) : patience(text, T, F, dx.active, dx.style))) return;
  dec.flush(); turn.cs.push(...dec.done.splice(0)); mine.push(...turn.cs.slice(-40)); seen = dec.version;
  if (!turn.el) { log('ťuknutí', text + ', odpověď platí'); turn = null; return; }
  let raw = Decoder.text(turn.cs).trim(); const turnCs = turn.cs, el = turn.el; prev = turn; turn = null; dx.open(false);
  if (!raw) { el.p.remove(); if (!out.children.length) out.append(hint); return; }
  el.t.textContent = plainText(turnCs).trim(); wpm = 1200 / T;
  const v = vvv(raw); let cal = '';
  if (v && (v.n > 2 || !v.rest)) { cal = calibrate(v); if (cal === 'CAL OK') cal += dx.active ? ', pokračuj.' : ', volej CQ.'; raw = v.rest; if (!raw) { prev = null; info = cal; return; } }
  const before = info; info = ''; const r = dx.receive(raw, wpm), took = ['cq', 'direct', 'qso'].includes(r.kind); log('přečteno', `${raw} [${r.kind}] ${Math.round(dec.tone)} Hz, ${wpm.toFixed(0)} WPM, síla ${db(dec.loud)}`);
  if (took) dec.cal = dec.tone;                                         // i z přečtené relace je tón jasný
  shut = took && closed(clean(raw));
  if (r.call) { store.set('call', r.call); el.s.textContent = r.call + ' · ' + utc(); }
  info = r.kind === 'noise' || (cal && r.kind === 'ignored') ? cal || before : { cq: 'Výzva přijata, čekej na odpověď.', direct: 'Voláš ' + r.his + ', čekej.', noCall: 'Značku jsem nepřečetl.', ignored: 'Začni výzvou CQ … DE … K.', qrl: 'Nikdo se neozval, kmitočet je volný.' }[r.kind] || info;
}

/* ---------- protistanice ---------- */
function launch() { // počká na volný kmitočet, ale ruch ji zdrží nejvýš o HOLD
  if ((dec.key || dec.ms - dec.lastMark < 300) && base + dec.ms - pending.at < HOLD) return;
  const p = pending, k = p.k || keying(p.text, p.wpm, CODE, new RNG((p.text.length * 7919 + Math.round(p.wpm * 100)) >>> 0)), id = [...(p.call || 'QRZ')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  // tón protistanice je od toho mého dost daleko, aby se její dozvuk nepletl do příjmu
  const mineF = dec.cal || dec.f || 620, off = 160 + id % 60, f = mineF < 700 ? mineF + off : mineF - off;
  pending = null; turn = prev = null; shut = false; if (!audio.send({ marks: k.marks, end: k.end, f })) return;
  dx.started(); const t0 = now() + 60; dxMarks = k.marks.map(m => ({ t0: t0 + m.t0, t1: t0 + m.t1 }));
  heard = play = { ...p, k, f, t0, n: 0, el: p.el || line(p.call || 'Protistanice', 'dx') }; play.el.t.textContent = ''; info = ''; log('protistanice', (p.again ? 'opakuje: ' : '') + p.text);
}
function reveal(t = audio.played) { // text naskakuje spolu se zvukem
  let n = play.n; while (n < play.k.chars.length && play.k.chars[n].t1 < t) n++;
  if (n !== play.n) { play.n = n; follow(() => { play.el.t.textContent = play.k.chars.slice(0, n).map(c => c.c + (c.sp ? ' ' : '')).join(''); }); }
}

/* ---------- zvuk ---------- */
function feed(x) {
  if (!dec) return; sila.push(x); if (audio.state === 'TX') x.fill(0);                // vlastní zvuk appka neposlouchá
  scout.push(x.slice()); dec.push(x); clock = [dec.ms, performance.now()];
}
function change(s, why, old) {
  const b = $('go'), running = !['OFF', 'FAULT'].includes(s); b.textContent = running ? 'Vypnout' : 'Zapnout'; b.classList.toggle('on', running);
  const sr = audio.ctx?.sampleRate, fresh = () => { const o = dec, p = scout; if (o) base += o.ms; dec = new Ucho(sr); scout = new Ucho(sr); sila = new Sila(sr); if (o) { dec.take(o); scout.take({ ...p, cal: 0 }); } mine = []; dxMarks = []; heard = null; };
  sila?.reset();                                                         // vteřina se nemíchá z vysílání a příjmu
  if (old === 'TX' && s === 'RX') { reveal(1e9); if (dec.sr !== sr) fresh(); dec.reopen(play.f); scout.reopen(play.f); play = prev = null; seen = dec.version; }
  if (s === 'RX_RECOVERY' || s === 'FAULT') {                            // čas spojení stojí, rozdělané věci se zopakují
    if (play && audio.sent) { reveal(1e9); play = null; }
    if (play) { again = { text: play.text, wpm: play.wpm, call: play.call, k: play.k, el: play.el, again: true }; play = heard = null; }
    if (turn?.el) { turn.el.p.remove(); lost = true; dx.open(false); } turn = prev = null; other = [];
    if (s === 'FAULT') { wake?.release().catch(() => {}); wake = null; }
  }
  if (s === 'RX' && /zapnuto|obnoveno/.test(why)) {
    if (!dec || dec.sr !== sr) fresh(); else { dec.clear(); scout.clear(); } seen = dec.version; clock = [dec.ms, performance.now()];
    if (again) { pending = { ...again, at: base + dec.ms }; again = null; info = 'Zvuk obnoven, protistanice opakuje.'; } else if (lost) info = 'Zvuk obnoven, zopakuj relaci.'; else if (why === 'obnoveno') info = 'Zvuk obnoven, klíčuj.';
    lost = false; awake();
  }
}
async function start() {
  if (!navigator.mediaDevices?.getUserMedia) { say('Tenhle prohlížeč mikrofon nepustí.'); return; }
  if (audio.state !== 'FAULT' || !dx) {                                  // po poruše spojení pokračuje, jinak se začíná znovu
    dec = scout = null; base = 0; turn = prev = play = heard = pending = again = null; shut = lost = false; seen = -1; dxMarks = []; mine = []; other = []; info = '';
    dx = new Stanice({ myCall: store.get('call'), onTx: p => { pending = { ...p, at: base + dec.ms }; audio.set('TX_PENDING'); }, onState: (s, st) => { log('spojení', s === 'complete' ? 'hotové ' + st.call : 'protistanice odešla'); info = s === 'complete' ? `Spojení hotové: ${st.call}${st.met ? `, ${st.name}, ${st.qth}` : ''}.` : 'Protistanice odešla. Zavolej znovu CQ.'; } });
  }
  $('go').disabled = true; bugs = [];
  try { const p = audio.start(); await p; }
  catch (e) { change('OFF'); info = ''; idle = e.name === 'NotAllowedError' ? 'Mikrofon je zakázaný. Povol ho v Nastavení iPhonu u prohlížeče a stránku obnov.' : 'Mikrofon se nespustil: ' + e.message; say(idle); }
  $('go').disabled = false;
}
function stop(why = 'Vypnuto.') { audio.stop(); play = turn = pending = again = null; wake?.release().catch(() => {}); wake = null; idle = why; say(why); $('num').textContent = ''; }
async function awake() { try { wake = await navigator.wakeLock.request('screen'); } catch {} }
let idle = '';
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (audio.state !== 'OFF') audio.hide(); rec.save(); } else if (!['OFF', 'FAULT'].includes(audio.state)) { audio.show(); awake(); } });
for (const t of ['touchend', 'click']) document.addEventListener(t, () => audio.touch());
globalThis.addEventListener?.('pagehide', () => rec.save());
globalThis.addEventListener?.('error', e => log('chyba', `${e.message} @${String(e.filename).split('/').pop()}:${e.lineno}`));
globalThis.addEventListener?.('unhandledrejection', e => log('chyba', 'nezachyceno: ' + (e.reason?.message || e.reason)));

/* ---------- páska ---------- */
function drawTape() {
  const c = $('tape'), r = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight, g = c.getContext('2d');
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
  const ink = '#1d1a63', red = '#c2240f', K = 0.105, y = h * 0.4, b = 17, px = w - 26, t = dec ? (audio.live ? now() : dec.ms) - 90 : 0, X = v => px - (t - v) * K;
  g.fillStyle = ink; g.globalAlpha = 0.28; for (let s = Math.floor(t / 500); X(s * 500) > -5; s--) g.fillRect(X(s * 500), h - (s % 2 ? 5 : 9), 1, 9); g.globalAlpha = 1;
  const blot = (a, z) => { z = Math.min(z, px); const l = Math.max(3, z - a); g.beginPath(); g.roundRect(a, y - b / 2, l, b, Math.min(l / 2, 5)); g.fill(); };
  const run = (ms, col) => { g.fillStyle = col; for (const m of ms) if (m.t0 < t && X(m.t1) > -20) blot(X(m.t0), X(m.t1)); };
  let live = false;
  if (dec) {
    run(dec.log, ink); run(dxMarks, red); if (audio.live && !play && dec.key) { live = true; g.fillStyle = ink; blot(X(dec.tOf(dec.on)), px); }
    g.font = '700 22px "DIN Alternate","Avenir Next",system-ui,sans-serif'; g.textAlign = 'center';
    const put = (cs, off, col) => { g.fillStyle = col; for (const q of cs) { const x = (X(off + q.t0) + X(off + q.t1)) / 2; if (x > -30 && x < px) g.fillText(q.c.replace(/[<>]/g, ''), x, y + b / 2 + 33); } };
    put(mine.concat(audio.live && !play && dec.good() ? dec.tail : []), 0, ink); if (heard && !out.classList.contains('blind')) put(heard.k.chars.slice(0, heard.n), heard.t0, red);
  }
  g.fillStyle = live || play ? '#d5281b' : ink; g.beginPath(); g.moveTo(px + 2, y); g.lineTo(px + 15, y - 9); g.lineTo(w + 2, y - 9); g.lineTo(w + 2, y + 9); g.lineTo(px + 15, y + 9); g.fill();
}

/* ---------- diagnostika ---------- */
const db = v => v > 0 ? Math.round(20 * Math.log10(v)) + ' dB' : 'nula', hz = v => v ? Math.round(v) + ' Hz' : '—';
const tone = () => { if (!sila) return 'pípání —'; const r = sila.take(), n = dec.seen; return `${!r ? 'pípání bez dat' : r.keyed ? `pípání ${r.f} Hz ${db(r.top)} klíčováno ${r.keyed} % šum ${db(r.noise)}` : `pípání žádné, nejvíc ${db(r.top)} šum ${db(r.noise)}`} značek ${n.marks} zahozeno ${n.dropped} nečitelných úseků ${n.unread}`; };
const short = () => `${audio.state} mikrofon ${audio.level ? 'nový' : 'stejný'} ctx ${audio.ctx?.state || '—'} ${audio.ctx ? audio.ctx.currentTime.toFixed(1) : ''} bloků ${audio.blocks} rms ${db(audio.rms)} nejvíc ${db(audio.top)} nuly ${audio.zeros.toFixed(0)}% dec ${hz(dec?.f)} cal ${hz(dec?.cal)} druhý ${hz(scout?.f)} ${tone()} snr ${(dec?.snr || 0).toFixed(0)} ${dec ? dec.wpm.toFixed(0) : 0} wpm qso ${dx?.state || '—'}${pending ? ' čeká' : ''}${play ? ' hraje' : ''}${turn ? ' relace' : ''}`;
function detail() {
  const c = audio.ctx, t = audio.track, g = t?.getSettings?.() || {}, ms = v => v == null ? '—' : Math.round(v * 1000) + ' ms', x = audio.tx;
  return [`Virtual QRP ${VERSION} · sestavení ${BUILD} · ${rec.check}`, `zvuk ${audio.state} · pokusy o obnovu ${audio.tries}/3 · ${audio.plain ? 'ScriptProcessor' : 'worklet'} · mikrofon po vysílání ${['stejný', 'nový', 'nový s uspáním'][audio.level]}`,
    `ctx ${c?.state || '—'} ${c ? c.currentTime.toFixed(2) + ' s' : ''} · ${c?.sampleRate || '—'} Hz · base ${ms(c?.baseLatency)} · out ${ms(c?.outputLatency)}`, `session ${navigator.audioSession?.type || 'nepodporováno'}`,
    `mikrofon ${t?.readyState || '—'} · muted ${t?.muted ?? '—'} · enabled ${t?.enabled ?? '—'}`, `EC ${g.echoCancellation ?? '—'} · NS ${g.noiseSuppression ?? '—'} · AGC ${g.autoGainControl ?? '—'} · ${g.sampleRate || '—'} Hz · kanálů ${g.channelCount ?? '—'}`,
    `PCM ${audio.blocks} bloků · poslední před ${Math.round(performance.now() - audio.pcmAt)} ms · RMS ${db(audio.rms)} · špička ${db(audio.peak)} · nuly ${audio.zeros.toFixed(0)} %`, `dec ${hz(dec?.f)} · CAL ${hz(dec?.cal)} · druhý ${hz(scout?.f)} · SNR ${(dec?.snr || 0).toFixed(0)} · ${dec ? dec.wpm.toFixed(0) : '—'} WPM`,
    `QSO ${dx?.state || '—'} ${dx?.style || ''} · play ${!!play} · čeká ${!!pending} · relace ${!!turn?.el} · uzavřeno ${shut}`, `TX plán ${x ? Math.round(x.end) + ' ms' : '—'} · skutečně ${x?.real ? x.real + ' ms' : '—'}`, `chyba: ${rec.last || 'žádná'}`].join('\n');
}
const show = debug ? panel($('note'), rec, detail) : null;

/* ---------- smyčka ---------- */
function step() {
  audio.tick(); if (!audio.live) return;
  if (!play?.again) dx.advance(base + dec.ms);                           // jediný čas spojení: kolik zvuku opravdu přišlo
  if (play) { if (audio.state === 'TX') reveal(); } else { if (pending && audio.state === 'RX') audio.set('TX_PENDING'); if (!pending?.again) listen(); if (pending) launch(); }
}
function status() {
  const s = audio.state, TAP = 'Klepni na obrazovku, ať se zvuk rozběhne.'; if (s === 'OFF') return;
  say(s === 'START' ? audio.tap ? TAP : 'Čekám na povolení mikrofonu…' : s === 'RX_RECOVERY' ? audio.tap ? TAP : `Obnovuji zvuk (${audio.tries}/3)…` : s === 'FAULT' ? 'Zvuk se nepodařilo obnovit. Klepni na Zapnout.'
    : s === 'TX' ? audio.wait ? audio.tap ? TAP : 'Zapínám mikrofon…' : 'Vysílá protistanice, poslouchej.' : turn?.el ? 'Vysíláš.' : strange ? `Slyším jiný tón, ${Math.round(strange)} Hz. Tvůj? Dej VVV.` : info || (dx.active && dx.style ? 'Jsi na řadě · ' + LABEL[dx.style] : dec.cal ? 'Připraveno, klíčuj.' : 'Zaklíčuj VVV, nebo rovnou CQ.'));
  $('num').textContent = !audio.live ? '' : dec.f ? (dec.cal ? 'CAL ' : '') + Math.round(dec.f) + ' Hz · ' + Math.round(dec.wpm) + ' WPM' : 'hledám tón';
}
let sec = 0, quarter = 0;
function frame() {
  requestAnimationFrame(frame); if (document.hidden) return; const n = performance.now();
  try { step(); drawTape(); status(); if (audio.state !== 'OFF' && n - sec > 1000) { sec = n; rec.sample(short()); audio.top = 0; } if (show && n - quarter > 250) { quarter = n; show(); } }
  catch (e) {                                                            // chyba programu nesmí appku tiše zmrazit
    log('chyba', `${e.message} ${String(e.stack).split('\n').slice(1, 3).map(x => x.trim().split('/').pop()).join(' < ')}`); turn = null; bugs = bugs.filter(x => n - x < 10000).concat(n); if (bugs.length > 4) stop('Chyba programu. Klepni na Zapnout.');
  }
}
$('go').onclick = () => ['OFF', 'FAULT'].includes(audio.state) ? start() : stop();
$('clr').onclick = () => { out.replaceChildren(hint); if (turn?.el) turn.el = line(dx.myCall || 'Ty', 'me'); };
$('blind').onclick = () => { const b = out.classList.toggle('blind'); $('blind').textContent = b ? 'Ukázat text protistanice' : 'Skrýt text protistanice'; $('blind').setAttribute('aria-pressed', b); };
log('start', `verze ${VERSION}, sestavení ${BUILD}${debug ? ', diagnostika' : ''}${same ? ', mikrofon po vysílání zůstává' : ''}`); if (BUILD !== 'místní') rec.verify(new URL('./', import.meta.url), BUILD);
frame();
