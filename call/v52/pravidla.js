// Pravidla, kterými se verze 5 liší od verze 4: ťuknutí po K neruší odpověď, ztracený tón se dá najít i bez VVV.
import { Station } from '../relace.js?v=3';
import { read } from '../qso.js?v=3';
import { Ear } from '../ucho.js?v=4';

// Skutečné klíčování. Ťuknutí dělá jen E, T, I, S a podobné krátké značky.
export const real = t => { const c = t.replace(/[^A-Z0-9/?=]/g, ''), r = c.replace(/[ETISHAMN5]/g, '').length; return r > 1 || (r > 0 && c.length > 2); };
// Relace výslovně ukončená K, KN, BK, SK nebo AR.
export const closed = t => /(?:^|\s)(?:K|KN|BK|SK|VA|AR)(?:\s+[ETI]){0,2}$/.test(t);
// Dává text smysl jako odpověď uvnitř spojení?
export const answer = t => { const r = read(t); return real(t) && (closed(t) || t.endsWith('?') || !!(r.rst || r.name || r.qth || r.b73)); };

export class Stanice extends Station {
  // Dokud protistanice opravdu nezačne vysílat, dá se její odpověď vzít zpět.
  say(text, wpm) { const u = this.undo; super.say(text, wpm); this.undo = u; this.waiting = true; }
  started() { this.undo = null; this.waiting = false; }
  get canResume() { return !!this.undo && this.state !== 'complete' && (this.now - this.undo.at < 4000 || this.waiting || !!this.eng?.events.some(e => e.type === 'tx')); }
  resume() { super.resume(); this.waiting = false; if (this.eng) this.eng.transmitting = false; }
}

export class Ucho extends Ear {
  constructor(sr) { super(sr); this.loud = 0; this.seen = { marks: 0, dropped: 0, unread: 0 }; }
  addMark(t0, t1, snr, pk) { const l = this.lastMark; super.addMark(t0, t1, snr, pk); if (this.lastMark !== l) { this.seen.marks++; this.loud += (pk - this.loud) * (this.loud ? 0.2 : 1); } else this.seen.dropped++; }   // jak silně mě slyší
  endSegment() { if (this.marks?.length && !this.good()) this.seen.unread++; super.endSegment(); }                                                              // úsek, který dekodér nepokládá za telegrafii
  clear() { this.endSegment(); this.done.length = 0; this.resetChain(this.n); this.committedTo = this.ms; this.notch = null; }                                    // po výpadku zvuku
  take(o) { this.cal = o.cal; this.f = o.cal || 0; this.tone = o.tone; this.loud = o.loud; this.seen = o.seen; this.snr = o.snr; Object.assign(this.time, { T: o.time.T, F: o.time.F, d: o.time.d, known: o.time.known }); }   // jiná vzorkovací frekvence
}
