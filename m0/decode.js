// Dekódování seznamu událostí Classifierem v1.2 (diagnostika, testy).
import { Classifier } from '../lib/v12/app.js';
import { feedClassifier } from './events.js';

export function decodeEvents(events, { fs = 48000, wpm = 20, edgeBias = 0, tailMs = 5000 } = {}) {
  const cl = new Classifier({ sampleRate: fs, wpm, edgeBias, endSilence: 1e9 });
  let last = 0;
  for (const ev of events) { cl.tick(ev.t * 1000 - 0.01); feedClassifier(cl, ev, fs); last = ev.t; }
  cl.tick(last * 1000 + tailMs);
  return { text: cl.text.replace(/\s+/g, ' ').trim(), stats: cl.stats() };
}

// Normalizace pro porovnání textů: velká písmena, jedna mezera.
export const normalize = s => String(s).toUpperCase().replace(/\s+/g, ' ').trim();
