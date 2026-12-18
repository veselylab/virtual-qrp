// Porozumění relaci operátora a tah protistanice. Bez zvuku a bez UI, aby šlo testovat v Node.
import { QSOEngine, RNG, levenshtein } from '../lib/v12/app.js';

const CALL = /^(?:[A-Z]{1,2}|[A-Z]\d|\d[A-Z])\d{1,2}[A-Z]{1,4}(?:\/(?:P|M|MM|QRP))?$/;
// Uvěřitelná značka: dvě až tři písmena za číslem, u novějších prefixů vždy tři.
const REAL = /^(?:(?:M|2E|MM|MW|MI|IK|IZ|IW|IU|EC)\d[A-Z]{3}|(?!M\d|2E|M[MWI]|I[KZWU]|EC)(?:[A-Z]{1,2}|[A-Z]\d|\d[A-Z])\d[A-Z]{2,3})(?:\/P)?$/;
const END = ['K', 'KN', 'BK', 'SK', 'AR', 'PSE', 'E'];
const words = t => t.split(/\s+/).filter(Boolean);

// Přepis z dekodéru -> čistý text: prosigny, opravy <HH>, nečitelné znaky.
export function clean(raw) {
  return String(raw).toUpperCase().replace(/\S+\s*<HH>/g, ' ').replace(/<BK>/g, ' BK ').replace(/[▯]/g, '*').replace(/\s+/g, ' ').trim();
}

// Skončila relace? Ukončovací signál musí být samostatné poslední slovo.
export function isTerminal(text) {
  const w = words(text), last = w[w.length - 1] || '';
  return w.length > 1 && (/^(?:K|KN|<KN>|BK|<BK>|SK|<SK>|<AR>)$/.test(last) || last.endsWith('?'));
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

// Report bez slova RST nebo UR, i zkrácený (5NN).
function withReport(text) {
  if (/\b(?:RST|UR)\s+[1-5][1-9NAT][1-9NAT]\b/.test(text)) return text;
  const m = text.match(/(?:^|\s)([1-5][1-9N][1-9N])(?=\s|$)/);
  return m ? text.replace(m[1], 'RST ' + m[1]) : text;
}

export class Station {
  constructor({ seed = (Math.random() * 2 ** 32) >>> 0, myCall = '', onTx = () => {}, onInfo = () => {}, onState = () => {} } = {}) {
    Object.assign(this, { seed, myCall, onTx, onInfo, onState }); this.rng = new RNG(seed ^ 0x5bd1e995); this.now = 0; this.eng = null; this.asked = false;
  }
  get station() { return this.eng?.station || null; }
  get state() { return this.eng?.state || 'waitCQ'; }

  fresh(mode, wpm) {
    const w = Math.max(10, Math.min(24, Math.round(wpm || 18)));
    const e = this.eng = new QSOEngine({ seed: this.seed = (this.seed * 1664525 + 1013904223) >>> 0, mode,
      settings: { band: 20, ownCall: this.myCall, wpm: w, myWpm: w, cqNoAnswer: 0, busyPercent: 0, notListening: 0, reaction: 'normal' },
      onEvent: ev => { if (ev.type === 'tx') this.say(ev.text, ev.wpm); if (ev.type === 'complete') { this.onState('complete', e.station); } if (e.state === 'abandoned') this.onState('abandoned', e.station); } });
    const make = e.makeStation.bind(e);
    e.makeStation = call => { let s; do s = make(call); while (!call && !REAL.test(s.call)); return s; };
    e.advanceTo(this.now); e.begin();
  }
  say(text, wpm) {
    const his = this.station?.call || '';
    const t = text === 'E' ? 'E E' : text === `${his} ${his}` ? `${this.myCall} DE ${his} ${his} KN` : text;
    this.onTx({ text: t, wpm: Math.max(10, Math.min(24, wpm)), call: his });
  }
  open(on) { this.eng?.setTurnOpen(on, this.now); }
  advance(now) { if (now > this.now) { this.now = now; this.eng?.advanceTo(now); } }

  // Operátor dovysílal. Vrací, co z toho protistanice pochopila.
  receive(raw, wpm) {
    let text = withReport(clean(raw));
    const w = words(text), cq = w.includes('CQ') || /(?:^|\s)C\s?Q(?=\s|$)/.test(text), active = this.eng && !['waitCQ', 'complete', 'abandoned'].includes(this.state);
    if (w.join('').length < 3 && !text.includes('?') && this.state !== 'waitE') return { kind: 'noise' };
    const call = findCall(text, this.myCall);

    if (cq || (!active && this.asked && call)) {                     // všeobecná výzva
      if (!call) { this.asked = true; this.say('QRZ? QRZ? K', wpm); return { kind: 'noCall' }; }
      this.asked = false; this.myCall = call; this.fresh('A', wpm);
      this.eng.receive(`CQ DE ${call} ${call} K`); return { kind: 'cq', call };
    }
    if (!active) {
      const de = w.indexOf('DE'), his = de > 0 ? findCall(w.slice(0, de).join(' ')) : null;
      if (his && call) { this.myCall = call; this.fresh('C', wpm); this.eng.receive(`${his} DE ${call} K`); return { kind: 'direct', call, his }; }
      if (/QRL/.test(text)) return { kind: 'qrl' };
      return { kind: 'ignored' };
    }
    // Uvnitř spojení: protistanice ví, s kým mluví. Vlastní značku opraví podle CQ, chybějící doplní.
    const me = this.myCall, his = this.station?.call || '';
    const t = words(text); for (let i = 0; i < t.length; i++) for (const n of [1, 2, 3]) {
      const j = t.slice(i, i + n).join('');
      if (n > 1 && (j === me || j === his)) t.splice(i, n, j); else if (n === 1 && j !== his && CALL.test(j) && levenshtein(j, me) === 1) t[i] = me;
    }
    text = t.join(' ');
    if (!new RegExp(`\\bDE\\s+${me.replace('/', '\\/')}`).test(text)) text = `${his} DE ${me} ${text}`;
    this.eng.settings.myWpm = wpm;
    if (this.state === 'waitMyClose' && !/\b73\b|SK/.test(text) && !/\?|AGN|QRS/.test(text)) {   // operátor si chce ještě povídat
      this.eng.send(`R R TNX INFO = 73 ${me} DE ${his} KN`); return { kind: 'chat' };
    }
    this.eng.receive(text); return { kind: 'qso', text };
  }
}

// Text -> časované značky s mírně lidským rukopisem. Časy v ms.
export function keying(text, wpm, map, rng = null) {
  const T = 1200 / wpm, j = v => v * (rng ? 1 + (rng.next() - 0.5) * 0.12 : 1), marks = [], chars = []; let t = 0;
  for (const w of words(text)) {
    for (const c of w.match(/<[A-Z]+>|./g)) {
      const code = map[c]; if (!code) continue; const a = t;
      for (const e of code) { const l = j(e === '-' ? 3 * T : T); marks.push({ t0: t, t1: t + l }); t += l + T; }
      chars.push({ c, t0: a, t1: t - T }); t += j(2 * T);
    }
    if (chars.length) chars[chars.length - 1].sp = true; t += j(4 * T);
  }
  return { marks, chars, end: marks.length ? marks[marks.length - 1].t1 : 0 };
}
