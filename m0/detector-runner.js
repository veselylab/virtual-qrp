// Spustí TENTÝŽ detektor, který běží v AudioWorkletu (lib/v12/cw-worklet.js),
// mimo audio vlákno: nad bufferem vzorků, v blocích po 128 vzorcích, na
// virtuálních audio hodinách. Postup přebírá v1.2 (offlineDecode).
// Používá se pro kalibraci (analýza zachyceného VVV) a pro všechny testy.
import { ToneDetectorProcessor } from '../lib/v12/cw-worklet.js';
import { fromDetectorEdge } from './events.js';

export const BLOCK = 128;

export function detectorConfig({ freq, dot = 60, minHz = 200, maxHz = 4500, signalLevel, cutoff }) {
  const c = { type: 'config', freq, dot, minHz, maxHz, enabled: true, leak: 0 };
  if (Number.isFinite(signalLevel)) c.signalLevel = signalLevel;
  if (Number.isFinite(cutoff)) c.cutoff = cutoff;
  return c;
}

// Vrací { events, edges, emissions, processor, levels }.
// emissions: [{frame, emitFrame}] — emitFrame je konec bloku, ve kterém detektor
// hranu potvrdil (konzervativní okamžik, kdy ji audio vlákno může odeslat).
export function runDetector(samples, fs, config, { src = 'mic', collectLevels = false } = {}) {
  const prevRate = Object.getOwnPropertyDescriptor(globalThis, 'sampleRate');
  const prevFrame = Object.getOwnPropertyDescriptor(globalThis, 'currentFrame');
  const edges = [], emissions = [], levels = [];
  let processor;
  try {
    globalThis.sampleRate = fs; globalThis.currentFrame = 0;
    processor = new ToneDetectorProcessor();
    let blockStart = 0;
    processor.port.postMessage = (d) => {
      if (d.type === 'edge') {
        edges.push({ on: d.on, frame: d.frame, level: d.level, threshold: d.threshold });
        emissions.push({ frame: d.frame, emitFrame: blockStart + BLOCK });
      } else if (collectLevels && d.type === 'level') {
        levels.push({ frame: d.frame, env: d.env, threshold: d.threshold, floor: d.floor, peak: d.peak, on: d.on });
      }
    };
    processor.port.onmessage({ data: detectorConfig({ ...config }) });
    const sink = new Float32Array(BLOCK);
    for (let i = 0; i < samples.length; i += BLOCK) {
      blockStart = i; globalThis.currentFrame = i;
      processor.process([[samples.subarray(i, Math.min(samples.length, i + BLOCK))]], [[sink]]);
    }
  } finally {
    if (prevRate) Object.defineProperty(globalThis, 'sampleRate', prevRate); else delete globalThis.sampleRate;
    if (prevFrame) Object.defineProperty(globalThis, 'currentFrame', prevFrame); else delete globalThis.currentFrame;
  }
  const events = edges.map(e => fromDetectorEdge(e, fs, src));
  return { events, edges, emissions, processor, levels };
}
