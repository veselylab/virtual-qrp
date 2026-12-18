// Porozumění relaci operátora a tah protistanice. Bez zvuku a bez UI, aby šlo testovat v Node.
import { QSOEngine, RNG, levenshtein } from '../lib/v12/app.js';
import { Qso } from './qso.js?v=3';

const CALL = /^(?:[A-Z]{1,2}|[A-Z]\d|\d[A-Z])\d{1,2}[A-Z]{1,4}(?:\/(?:P|M|MM|QRP))?$/;
// Uvěřitelná značka: dvě až tři písmena za číslem, u novějších prefixů vždy tři.
const REAL = /^(?:(?:M|2E|MM|MW|MI|IK|IZ|IW|IU|EC)\d[A-Z]{3}|(?!M\d|2E|M[MWI]|I[KZWU]|EC)(?:[A-Z]{1,2}|[A-Z]\d|\d[A-Z])\d[A-Z]{2,3})(?:\/P)?$/;
const END = ['K', 'KN', 'BK', 'SK', 'AR', 'PSE', 'E'];
const words = t => t.split(/\s+/).filter(Boolean);

// Přepis z dekodéru -> čistý text: prosigny, opravy <HH>, nečitelné znaky.
export function clean(raw) {
  return String(raw).toUpperCase().replace(/\S+\s*<HH>/g, ' ').replace(/<(BK|KN|SK|AR)>/g, ' $1 ').replace(/[▯]/g, '*').replace(/\s+/g, ' ').trim();
}

// Vlastní značka operátora: hlasují všechna opakování, i rozsekaná mezerami (OK1 JDV).
export function findCall(text, known = '') {
  const w = words(text.replace(/<[A-Z]+>/g, ' ')), de = w.indexOf('DE'), cq = w.lastIndexOf('CQ');
  let t = w.slice(Math.max(de, cq) + 1);
  while (t.length && END.includes(t[t.length - 1])) t.pop();
  const score = new Map(), add = (c, v) => { if (CALL.test(c)) score.set(c, (score.get(c) || 0) + v); };
  for (let i = 0; i < t.length; i++) { add(t[i], 1); add(t.slice(i, i + 2).join(''), 0.7); add(t.slice(i, i + 3).join(''), 0.6); }
  if (known) for (const [c, v] of score) if (c === known) score.set(c, v + 0.8);
  return [...score].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0] || null;
}

export class Station {
  constructor({ seed = (Math.random() * 2 ** 32) >>> 0, myCall = '', onTx = () => {}, onInfo = () => {}, onState = () => {}, month } = {}) {
    Object.assign(this, { seed, myCall, onTx, onInfo, onState, month }); this.rng = new RNG(seed ^ 0x5bd1e995); this.now = 0; this.eng = null; this.asked = false;
  }
  get station() { return this.eng?.station || null; }
  get state() { return this.eng?.state || 'waitCQ'; }
  get style() { return this.qso?.style || ''; }
  get active() { return !!this.eng && !['waitCQ', 'complete', 'abandoned'].includes(this.state); }

  // Nová protistanice. QSOEngine z CW QSO Traineru drží čas, reakce a urgence, obsah relací řídí Qso.
  fresh(wpm, his = null) {
    const w = Math.max(10, Math.min(24, Math.round(wpm || 18)));
    const e = this.eng = new QSOEngine({ seed: this.seed = (this.seed * 1664525 + 1013904223) >>> 0, mode: 'A',
      settings: { band: 20, ownCall: this.myCall, wpm: w, myWpm: w, cqNoAnswer: 0, busyPercent: 0, notListening: 0, reaction: 'normal' },
      onEvent: ev => { if (ev.type === 'tx') this.say(ev.text, ev.wpm); if (ev.type === 'complete') this.onState('complete', { ...e.station, met: !!this.qso.gave.name }); if (e.state === 'abandoned') this.onState('abandoned', e.station); } });
    e.advanceTo(this.now); e.begin(); let s; do s = e.makeStation(his); while (!his && !REAL.test(s.call));
    e.station = s; s.wpm = Math.max(10, Math.min(24, w + e.rng.int(-1, 1))); e.state = 'waitMyIntro';
    let first = true; this.qso = new Qso({ me: this.myCall, station: s, rng: e.rng, month: this.month,
      send: (text, last) => { e.state = last ? 'completePending' : 'waitMyClose'; e.send(text, first ? e.rng.int(1000, 3000) : undefined); first = false; e.events = e.events.filter(x => x.type !== 'timeout' || x.serial === e.waitSerial).map(x => x.type === 'timeout' ? { ...x, at: x.at + 15000 } : x).sort((x, y) => x.at - y.at); },   // na čtení z karty je čas
      finish: () => { e.state = 'complete'; e.emit('complete'); } });
    this.qso.open(!!his);
  }
  say(text, wpm) {
    this.undo = null; const his = this.station?.call || '', t = text === 'QRZ?' && this.eng ? `${this.myCall} DE ${his} KN` : text;   // druhá urgence
    this.onTx({ text: t, wpm: Math.max(10, Math.min(24, wpm)), call: his });
  }
  open(on) { this.eng?.setTurnOpen(on, this.now); }
  // Operátor právě klíčuje: protistanice nezačne vysílat, dokud není chvíli ticho.
  keying() { this.eng?.keyActivity(this.now, false); }

  // Operátor po krátké pauze pokračuje dřív, než protistanice začala: odpověď se zruší a relace se vyhodnotí znovu celá.
  save() {
    const e = this.eng, q = this.qso;
    this.undo = { at: this.now, eng: e, qso: q, myCall: this.myCall, asked: this.asked, e: e && { state: e.state, rxEndsAt: e.rxEndsAt, wpm: e.station?.wpm }, q: q && { seen: q.seen, name: q.name, style: q.style, gave: { ...q.gave }, asks: q.asks, over: q.over, last: q.last } };
  }
  get canResume() { return !!this.undo && this.now - this.undo.at < 4000 && this.state !== 'complete'; }
  resume() {
    const u = this.undo; this.undo = null; Object.assign(this, { eng: u.eng, qso: u.qso, myCall: u.myCall, asked: u.asked });
    if (u.eng) { u.eng.state = u.e.state; u.eng.rxEndsAt = u.e.rxEndsAt; if (u.eng.station) u.eng.station.wpm = u.e.wpm; u.eng.events = []; u.eng.waitSerial++; if (this.now > u.eng.now) u.eng.advanceTo(this.now); }
    if (u.qso) Object.assign(u.qso, u.q);
  }
  advance(now) { if (now > this.now) { this.now = now; this.eng?.advanceTo(now); } }

  // Operátor dovysílal. Vrací, co z toho protistanice pochopila.
  receive(raw, wpm) {
    let text = clean(raw);
    const w = words(text), cq = w.includes('CQ') || /(?:^|\s)C\s?Q(?=\s|$)/.test(text), active = this.active;
    if (w.join('').length < 3 && !text.includes('?')) return { kind: 'noise' };
    const call = findCall(text, this.myCall); this.save();

    if (cq || (!active && this.asked && call)) {                     // všeobecná výzva
      if (!call) { this.asked = true; this.say('QRZ? QRZ? K', wpm); return { kind: 'noCall' }; }
      this.asked = false; this.myCall = call; this.fresh(wpm); return { kind: 'cq', call };
    }
    if (!active) {
      const de = w.indexOf('DE'), his = de > 0 ? findCall(w.slice(0, de).join(' ')) : null;
      if (his && call) { this.myCall = call; this.fresh(wpm, his); return { kind: 'direct', call, his }; }
      if (/QRL/.test(text)) return { kind: 'qrl' };
      return { kind: 'ignored' };
    }
    // Uvnitř spojení: protistanice ví, s kým mluví. Vlastní značku opraví podle CQ, chybějící doplní.
    const me = this.myCall, his = this.station?.call || '';
    const t = words(text); for (let i = 0; i < t.length; i++) for (const n of [1, 2, 3]) {
      const j = t.slice(i, i + n).join('');
      if (n > 1 && (j === me || j === his)) t.splice(i, n, j); else if (n === 1 && j !== his && CALL.test(j) && levenshtein(j, me) === 1) t[i] = me;
    }
    this.eng.waitSerial++; this.eng.waitTimeouts = 0;                 // operátor se ozval, urgence padá
    return { kind: 'qso', ...this.qso.heard(t.join(' ')) };
  }
}

// Text -> časované značky s mírně lidským rukopisem. Časy v ms.
export function keying(text, wpm, map, rng = null) {
  const T = 1200 / wpm, j = v => v * (rng ? 1 + (rng.next() - 0.5) * 0.12 : 1), marks = [], chars = []; let t = 0;
  for (const w of words(text)) {
    for (const c of /^(?:KN|SK|AR|BK)$/.test(w) ? [`<${w}>`] : w.match(/<[A-Z]+>|./g)) {   // prosigny dohromady
      const code = map[c]; if (!code) continue; const a = t;
      for (const e of code) { const l = j(e === '-' ? 3 * T : T); marks.push({ t0: t, t1: t + l }); t += l + T; }
      chars.push({ c: c.replace(/[<>]/g, ''), t0: a, t1: t - T }); t += j(2 * T);
    }
    if (chars.length) chars[chars.length - 1].sp = true; t += j(4 * T);
  }
  return { marks, chars, end: marks.length ? marks[marks.length - 1].t1 : 0 };
}
