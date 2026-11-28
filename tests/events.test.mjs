// ONE EVENT MODEL: všechny zdroje dávají stejné KeyEvent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RNG } from '../lib/v12/app.js';
import { fromMorse, fromDetectorEdge, validate, marks, keyEvent, DOWN, UP } from '../m0/events.js';

test('fromMorse: střídání down/up, monotónní čas, správný počet značek', () => {
  const { events, duration } = fromMorse('VVV CQ DE OK1JDV K', { wpm: 18, t0: 1 });
  assert.ok(validate(events).ok, validate(events).errors.join(', '));
  // V=4 značky ×3, CQ=8, DE=4, OK1JDV=3+3+5+4+3+4=22, K=3
  assert.equal(marks(events).length, 12 + 8 + 4 + 22 + 3);
  assert.equal(events[0].t, 1);
  assert.ok(duration > 0);
});

test('fromMorse: tečka trvá 1200/WPM ms, čárka trojnásobek', () => {
  for (const wpm of [10, 17, 24]) {
    const m = marks(fromMorse('ET', { wpm }).events);
    assert.ok(Math.abs(m[0].dur - 1.2 / wpm) < 1e-9);
    assert.ok(Math.abs(m[1].dur - 3.6 / wpm) < 1e-9);
  }
});

test('fromMorse s rukopisem je reprodukovatelný ze seedu', () => {
  const a = fromMorse('TEST DE OK1JDV', { wpm: 20, variation: 0.1, rng: new RNG(42) }).events;
  const b = fromMorse('TEST DE OK1JDV', { wpm: 20, variation: 0.1, rng: new RNG(42) }).events;
  const c = fromMorse('TEST DE OK1JDV', { wpm: 20, variation: 0.1, rng: new RNG(43) }).events;
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('fromDetectorEdge převádí hranu detektoru na událost', () => {
  assert.deepEqual(fromDetectorEdge({ on: true, frame: 48000 }, 48000), { type: DOWN, t: 1, src: 'mic' });
  assert.deepEqual(fromDetectorEdge({ on: false, frame: 24000 }, 48000, 'x'), { type: UP, t: 0.5, src: 'x' });
});

test('validate odhalí porušení modelu', () => {
  assert.equal(validate([keyEvent(UP, 0)]).ok, false);
  assert.equal(validate([keyEvent(DOWN, 1), keyEvent(DOWN, 2)]).ok, false);
  assert.equal(validate([keyEvent(DOWN, 2), keyEvent(UP, 1)]).ok, false);
  assert.throws(() => keyEvent('press', 0));
});
