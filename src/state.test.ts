import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Reading } from './backends/reading.ts';
import { settle, type Memory } from './state.ts';

const MIN = 60_000;
const WINDOW = 30 * MIN;
const printing = (progress: number): Reading => ({ status: 'printing', job: { file: 'parts/gear.gcode', progress, leftMs: 10 * MIN } });

/** Reads in a row: what each one settles to. */
function run(steps: [number, Reading][]) {
  let m: Memory | undefined;
  return steps.map(([at, r]) => {
    const s = settle(m, r, at, WINDOW);
    m = s.memory;
    return s;
  });
}

test('OctoPrint: printing, then Operational at 100 % is finished, announced, shown for the window, then free', () => {
  const [p, done, later, after] = run([
    [0, printing(0.97)],
    [MIN, { status: 'idle', job: { file: 'parts/gear.gcode', progress: 1 } }],
    [10 * MIN, { status: 'idle', job: { file: 'parts/gear.gcode', progress: 1 } }],
    [MIN + WINDOW + 1, { status: 'idle', job: { file: 'parts/gear.gcode', progress: 1 } }],
  ]);
  assert.equal(p!.phase, 'printing');
  assert.equal(done!.phase, 'finished');
  assert.equal(done!.announce, true);
  assert.equal(done!.job?.name, 'gear');
  assert.equal(done!.job?.endedAt, MIN);
  assert.equal(done!.job?.progress, 1);
  assert.equal(later!.phase, 'finished');
  assert.equal(later!.job?.endedAt, MIN, 'it ended when it was first seen ended');
  assert.equal(after!.phase, 'idle');
});

test('OctoPrint: printing, then Operational short of 100 % is cancelled, at the last progress seen', () => {
  const [, c] = run([
    [0, printing(0.42)],
    [MIN, { status: 'idle', job: { file: 'parts/gear.gcode' } }],
  ]);
  assert.equal(c!.phase, 'cancelled');
  assert.equal(c!.job?.progress, 0.42);
});

test('the printer failing mid-print fails the print; a new print clears what ended', () => {
  const [, e, again, next] = run([
    [0, printing(0.3)],
    [MIN, { status: 'error', message: 'MCU shutdown' }],
    [2 * MIN, { status: 'idle' }],
    [3 * MIN, { status: 'printing', job: { file: 'other.gcode', progress: 0.01 } }],
  ]);
  assert.equal(e!.phase, 'error');
  assert.equal(e!.message, 'MCU shutdown');
  assert.equal(again!.phase, 'failed', 'once back, the print it cut short shows as failed');
  assert.equal(next!.phase, 'printing');
  assert.equal(next!.memory.ended, undefined);
});

test('a print found already over when Kiosko starts: shown while recent, never announced; one long over is free', () => {
  const [recent] = run([[10 * MIN, { status: 'finished', job: { file: 'gear.gcode', progress: 1, endedAt: 5 * MIN } }]]);
  assert.equal(recent!.phase, 'finished');
  assert.equal(recent!.announce, undefined);
  const [old] = run([[10 * WINDOW, { status: 'finished', job: { file: 'gear.gcode', progress: 1, endedAt: MIN } }]]);
  assert.equal(old!.phase, 'idle');
  const [unknown] = run([[10 * WINDOW, { status: 'cancelled', job: { file: 'gear.gcode' } }]]);
  assert.equal(unknown!.phase, 'cancelled', 'no time it ended: counted from now');
});

test('Klipper says complete itself: announced when it was seen printing', () => {
  const [, done] = run([
    [0, { status: 'printing', job: { file: 'gear.gcode', progress: 0.99 } }],
    [MIN, { status: 'finished', job: { file: 'gear.gcode', progress: 1, endedAt: MIN - 1000 } }],
  ]);
  assert.equal(done!.phase, 'finished');
  assert.equal(done!.announce, true);
  assert.equal(done!.job?.endedAt, MIN - 1000);
});
