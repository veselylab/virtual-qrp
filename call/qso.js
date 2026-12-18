// Průběh spojení podle karty OK1JDV: 01 SHORT, 02 OP / QTH, 03 OLD SCHOOL.
// Protistanice variantu nezná předem. Pozná ji z první relace operátora a dál odpovídá na obsah každé relace.
import { levenshtein } from '../lib/v12/app.js';

export const LABEL = { short: 'SHORT', op: 'OP / QTH', old: 'OLD SCHOOL' };
const RST = '[1-5][1-9NAT][1-9NAT]', KEY = /^(?:OP|NAME|QTH|LOC|RST|UR|HW|CPY|RIG|ANT|PWR|WX|DE|KN|SK|ES|HR|IS|MY|TNX|TU)$/;
const words = t => t.split(/\s+/).filter(Boolean);

// Co operátor v relaci řekl.
export function read(raw) {
  const text = words(raw.replace(/\b(RST|UR)(?=[1-5][1-9N])/g, '$1 ')).map(w => w.length === 4 && levenshtein(w, 'NAME') === 1 ? 'NAME' : /^QT[A-Z]$/.test(w) ? 'QTH' : w).join(' ');
  const has = re => re.test(text), rst = text.match(new RegExp(`\\b(?:RST|UR)\\s+(?:RST\\s+)?(${RST})(\\s+${RST})?\\b`)) || text.match(/(?:^|\s)([1-5][1-9N][1-9N])(\s+[1-5][1-9N][1-9N])?(?=\s|$)/);
  const n = text.match(/\b(OP|NAME)\s+(?:IS\s+|HR\s+)?([A-Z*]{2,12})(?:\s+([A-Z*]{2,12}))?/), first = n && !KEY.test(n[2]) ? n[2] : '', second = first && n[3] && !KEY.test(n[3]) && levenshtein(first, n[3]) <= 2 ? n[3] : '';
  const r = { text, rst: rst ? rst[1] : '', name: first.includes('*') && second ? second : first, qth: has(/\bQTH\b/), rig: has(/\b(?:RIG|ANT|PWR|WX|TEMP|DIPOLE|VERT)\b/), greet: (text.match(/\b(GM|GA|GE|GD)\b/) || [])[1] || '', sk: has(/\b(?:SK|VA)\b/), b73: has(/\b73\b/), ee: has(/\b(?:SK|VA)\s+(?:E\s*E?|I)$/) };
  const old = (r.greet ? 1 : 0) + has(/\bDR\b/) + (n && n[1] === 'NAME' ? 1 : 0) + (second ? 1 : 0) + (rst && rst[2] ? 1 : 0) + has(/\bLOC\b/) + 2 * has(/\b(?:HW|CPY\??)(?=\s|$)/) + 2 * r.rig;
  r.style = old >= 3 ? 'old' : r.name || r.qth || n ? 'op' : 'short'; return r;
}

function weather(rng, country, month) {
  const t = [0, 1, 5, 10, 15, 19, 22, 22, 17, 11, 5, 1][month] + (/^(?:ES|PT|GR|MT|IT|HR)$/.test(country) ? 7 : /^(?:FI|SE|NO|IS|EE|LV|LT|RU)$/.test(country) ? -5 : 0) + rng.int(-4, 4);
  return { wx: rng.pick(t <= 0 ? ['SNOW', 'CLDY', 'SUNNY', 'FOG'] : t < 20 ? ['RAIN', 'CLDY', 'SUNNY', 'WINDY'] : ['SUNNY', 'SUNNY', 'CLDY', 'HOT']), temp: (t < 0 ? 'MINUS ' : '') + Math.abs(t) };
}

export class Qso {
  // send(text, poslední) vysílá, finish() ukončí spojení beze slova.
  constructor({ me, station, rng, send, finish, month = new Date().getMonth() }) {
    Object.assign(this, { me, s: station, rng, send, finish }); this.seen = ''; this.name = ''; this.style = ''; this.gave = {}; this.asks = 0; this.over = false; this.last = '';
    Object.assign(station, weather(rng, station.country, month), { report: rng.pick(['559', '569', '579', '579', '589', '589', '599']), rig: rng.pick(['IC7300', 'IC7300', 'IC705', 'K3', 'KX2', 'KX3', 'FT891', 'FTDX10', 'TS590', 'QCX']), ant: rng.pick(['DIPOLE', 'DIPOLE', 'VERT', 'EFHW', 'GP', 'LOOP', 'LW', 'INV V', '3 EL YAGI']) });
    station.pwr = /^(?:KX|QCX|IC705)/.test(station.rig) ? rng.pick([5, 10]) : rng.pick([50, 100, 100, 100]);
  }
  get id() { return `${this.me} DE ${this.s.call}`; }
  tx(text, last = false) { this.last = text; this.over = last; this.send(text, last); return { style: this.style }; }

  // Odpověď na výzvu: buď celá, nebo jen holá značka. Variantu tím neurčuje.
  open(full = false) { const bare = !full && this.rng.chance(30); this.tx(bare ? this.s.call : `${this.id} KN`); this.last = `${this.id} ${this.s.call} KN`; }

  heard(raw) {
    const r = read(raw), s = this.s; if (this.over) return { kind: 'noise' };
    const req = this.request(r); if (req) return req;
    if (r.name) this.name = r.name;
    const dear = this.name || 'OM', calls = words(r.text).filter(w => /\d/.test(w) && levenshtein(w, s.call) <= 2), his = calls.length && !calls.includes(s.call) ? `${s.call} ${s.call}` : s.call;   // přeslechnutou značku zopakuje
    const id = `${this.me} DE ${his}`, end = r.sk ? `= 73 ${this.id} SK` : `= ${this.id} KN`;

    if (!this.gave.rst) {                                              // první relace operátora: rozhodne o variantě
      this.seen += ' ' + r.text; const a = read(this.seen.trim());
      if (!a.rst && r.sk) return this.tx(`TU 73 DE ${his} SK`, true);
      if (!a.rst && this.asks++ < 2) return this.tx('UR RST? KN');
      this.style = a.style; this.gave.rst = true; const g = a.greet || 'GD';
      if (a.style === 'short') { this.gave.b73 = true; return this.tx(`R ${s.report} TU 73 DE ${his}${r.sk ? ' SK' : ''}`, r.sk); }
      this.gave.name = true; if (r.sk) this.gave.b73 = true;
      if (a.style === 'op') return this.tx(`${id} = R TNX = UR ${s.report} = OP ${s.name} = QTH ${s.qth} ${end}`, r.sk);
      const hr = a.rig ? ` = HR ${s.pwr} W ES ${s.ant}` : ''; this.gave.rig = a.rig;
      return this.tx(`${id} = ${g} ${dear} = RST ${s.report} ${s.report} = NAME ${s.name} ${s.name} = QTH ${s.qth}${hr} ${end}`, r.sk);
    }
    if (r.sk || (r.b73 && !r.rig)) {                                   // loučení
      if (!this.gave.b73) { this.gave.b73 = true; return this.tx(`TU ${dear} 73 DE ${s.call} SK`, true); }
      if (r.ee) return this.tx('E', true);
      if (this.style !== 'short') return this.tx('E E', true);
      this.over = true; this.finish(); return { style: this.style };
    }
    if (r.rig && !this.gave.rig) {                                     // zařízení a počasí
      this.style = 'old'; this.gave.rig = this.gave.b73 = this.gave.name = true;
      return this.tx(`R ${dear} = HR ${s.pwr} W ES ${s.ant} = WX ${s.wx} TEMP ${s.temp} C = TNX FER FB QSO 73 = ${this.id} KN`);
    }
    if ((r.name || r.qth) && !this.gave.name) { this.style = 'op'; this.gave.name = true; this.gave.b73 = false; return this.tx(`${this.id} = R TNX ${dear} = OP ${s.name} = QTH ${s.qth} = ${this.id} KN`); }
    if (!words(r.text).some(w => !/\d|^(?:DE|K|KN|R|AR|BK|=|E)$/.test(w))) return this.tx(this.last);   // jen značky: zopakuje svou relaci
    this.gave.b73 = true; return this.tx(`R R TNX INFO = 73 ${this.id} KN`);
  }

  // Žádost o opakování, pomalejší tempo nebo jeden údaj.
  request(r) {
    if (r.sk) return null; const t = r.text.replace(/\bCU\s*AGN\b/g, ''), s = this.s, say = (x, keep) => { const l = this.last; this.tx(x); if (keep) this.last = l; return { style: this.style, request: true }; };
    if (/\bQRS\b/.test(t)) { s.wpm = Math.max(10, s.wpm - 4); return say(this.last); }
    const F = 'RST|NAME|OP|QTH|RIG|ANT|PWR|WX', val = { RST: s.report, NAME: s.name, OP: s.name, QTH: s.qth, RIG: s.rig, ANT: s.ant, PWR: s.pwr + ' W', WX: `${s.wx} ${s.temp} C` };
    const ask = [...t.matchAll(new RegExp(`\\b(${F})\\s*(?:AGN\\b\\s*)?\\?|\\b(${F})\\s+AGN\\b|\\bAGN\\s+(?:UR\\s+)?(${F})\\b`, 'g'))].map(m => m[1] || m[2] || m[3]);
    if (ask.length) return say([...new Set(ask)].map(k => `${k} ${val[k]} ${val[k]}`).join(' = ') + ' KN', true);
    if (/\b(?:QRZ|CALL)\s*\?/.test(t) || words(t).some(w => /^[A-Z0-9/]*\d[A-Z0-9/]*\?$/.test(w) && s.call.includes(w.slice(0, -1)))) return say(`DE ${s.call} ${s.call} KN`, true);
    if (/\bAGN\b/.test(t) || /^(?:\S*\d\S*\s+DE\s+\S+\s+)?\?+(?:\s+(?:K|KN))?$/.test(t.trim())) return say(this.last);
    return null;
  }
}

// Kolik ms ticha znamená konec relace. T = tečka, F = jak moc operátor natahuje mezery.
export function patience(text, T, F, active, style) {
  const w = words(text), last = w[w.length - 1] || '', dits = k => k * T * F;
  if (/(?:^|\s)(?:SK|VA)\s+(?:E\s*E|I)$/.test(text)) return Math.max(700, dits(12));
  if (/(?:^|\s)(?:SK|VA)(?:\s+E)?$/.test(text) && active && style === 'old') return Math.max(1500, dits(24));   // ještě může přijít E E
  if (w.length > 2 && /^[ET]$/.test(last) && /^(?:K|KN|BK|SK|VA|AR)$/.test(w[w.length - 2])) return Math.max(700, dits(12));   // ťuknutí po konci
  if (w.length > 1 && /^(?:K|KN|BK|SK|VA|AR)$/.test(last)) return Math.max(700, dits(12));
  if (active && /(?:^|\s)(?:HW|CPY)\s*\?$/.test(text)) return Math.max(3500, dits(45));                        // po HW CPY? ještě přijdou značky a KN
  if (last.endsWith('?')) return Math.max(1500, dits(22));
  if (last === '=') return Math.max(8000, dits(80));
  return active ? Math.max(4500, dits(45)) : Math.max(3000, dits(30));
}
