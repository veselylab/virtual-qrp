// ONE EVENT MODEL
// Každý přechod klíče ve Virtual QRP je jedna událost KeyEvent:
//   { type: 'down' | 'up', t: sekundy na hodinách zdroje, src: původ }
// Stejný tvar produkuje detektor mikrofonu, syntéza virtuálních stanic, testy
// a později LINK. Nic jiného mezi moduly neputuje.
import { MorseCode } from '../lib/v12/app.js';

export const DOWN = 'down';
export const UP = 'up';

export function keyEvent(type, t, src = '') {
  if (type !== DOWN && type !== UP) throw new Error(`Neplatný typ události: ${type}`);
  if (!Number.isFinite(t)) throw new Error('Čas události musí být konečné číslo');
  return { type, t, src };
}

// Text → události (časování z MorseCode v1.2). t0 v sekundách.
export function fromMorse(text, { wpm = 20, variation = 0, rng = null, t0 = 0, src = 'synth' } = {}) {
  const code = MorseCode.events(text, wpm, { variation, rng });
  const events = [];
  for (const m of code.events) {
    events.push(keyEvent(DOWN, t0 + m.on / 1000, src));
    events.push(keyEvent(UP, t0 + m.off / 1000, src));
  }
  return { events, duration: code.duration / 1000, dot: code.dot / 1000 };
}

// Zpráva 'edge' z detektoru v1.2 ({on, frame}) → událost.
export function fromDetectorEdge(msg, sampleRate, src = 'mic') {
  return keyEvent(msg.on ? DOWN : UP, msg.frame / sampleRate, src);
}

// Událost → Classifier v1.2 (pracuje s čísly snímků).
export function feedClassifier(classifier, ev, sampleRate) {
  classifier.edge(ev.type === DOWN, Math.round(ev.t * sampleRate));
}

// Kontrola invariantů: střídání down/up, nerostoucí čas není dovolen.
export function validate(events) {
  const errors = [];
  let last = null;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type !== DOWN && e.type !== UP) errors.push(`#${i}: typ ${e.type}`);
    if (!Number.isFinite(e.t)) errors.push(`#${i}: čas`);
    if (last) {
      if (e.type === last.type) errors.push(`#${i}: dvakrát ${e.type}`);
      if (e.t < last.t) errors.push(`#${i}: čas jde zpět`);
    } else if (e.type !== DOWN) errors.push('#0: první událost musí být down');
    last = e;
  }
  return { ok: errors.length === 0, errors };
}

// Události → značky [{t, dur}] (pro render a měření).
export function marks(events) {
  const out = [];
  let down = null;
  for (const e of events) {
    if (e.type === DOWN) down = e.t;
    else if (down !== null) { out.push({ t: down, dur: e.t - down }); down = null; }
  }
  return out;
}
