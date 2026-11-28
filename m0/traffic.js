// Deterministický generátor provozu na pásmu (seed). Slouží pro test
// přeslechu C-06 a pro hromadné testy. Výstupem jsou KeyEvent stanic.
import { RNG } from '../lib/v12/app.js';
import { fromMorse } from './events.js';

const PREFIX = ['OK1', 'OK2', 'OM3', 'OM5', 'DL1', 'DJ5', 'DK3', 'SP9', 'SP3', 'HA5', 'OE3', 'S51', '9A2', 'G4', 'F5', 'I2', 'EA3', 'PA3', 'ON4', 'LZ1', 'YO3', 'YU1', 'UR5', 'HB9', 'LY2'];
const NAMES = ['JAN', 'PETR', 'KARL', 'HANS', 'MARIO', 'JOSE', 'PIOTR', 'LASZLO', 'FRANZ', 'IVAN', 'TOM', 'PAUL', 'MIRO', 'ANDREJ', 'LUC'];
const QTHS = ['PRAHA', 'BRNO', 'WIEN', 'MUNCHEN', 'KRAKOW', 'GYOR', 'ZAGREB', 'LJUBLJANA', 'LYON', 'TORINO', 'GENT', 'SOFIA', 'KOSICE', 'LVIV', 'BERN'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function randomCall(rng) {
  let s = rng.pick(PREFIX);
  const n = rng.int(2, 3);
  for (let i = 0; i < n; i++) s += LETTERS[rng.int(0, 25)];
  return s;
}

// Jedna relace běžného QSO (CQ, odpověď, výměna, rozloučení).
export function randomMessage(rng, me = randomCall(rng), him = randomCall(rng)) {
  const rst = rng.pick(['5NN', '599', '579', '559']);
  const t = rng.int(0, 4);
  if (t === 0) return `CQ CQ CQ DE ${me} ${me} K`;
  if (t === 1) return `${him} DE ${me} ${me} K`;
  if (t === 2) return `${him} DE ${me} GM UR ${rst} ${rst} NAME ${rng.pick(NAMES)} QTH ${rng.pick(QTHS)} HW? ${him} DE ${me} K`;
  if (t === 3) return `R TNX FER QSO 73 ${him} DE ${me} SK`;
  return `QRL? ${me}`;
}

// Stanice na pásmu po dobu `seconds`. offset = odstup tónu od p v Hz.
export function makeTraffic({ seconds = 60, seed = 2026, stations = 6, offsetRange = 900, wpmMin = 14, wpmMax = 26 } = {}) {
  const rng = new RNG(seed);
  const out = [];
  for (let s = 0; s < stations; s++) {
    const call = randomCall(rng);
    const wpm = rng.int(wpmMin, wpmMax);
    const offsetHz = rng.int(-offsetRange, offsetRange);
    const amp = Math.pow(10, rng.int(-30, -10) / 20);
    const events = [];
    let t = rng.next() * 3;
    while (t < seconds) {
      const msg = fromMorse(randomMessage(rng, call), { wpm, variation: 0.08, rng, t0: t, src: `st${s}` });
      if (t + msg.duration > seconds) break;
      events.push(...msg.events);
      t += msg.duration + 0.8 + rng.next() * 3;
    }
    out.push({ call, wpm, offsetHz, amp, events });
  }
  return out;
}
