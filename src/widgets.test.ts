import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderWidget, widgetState } from '@kiosko/sdk/testing';
import { camera } from './camera.ts';
import { demoStatus } from './demo.ts';
import { job } from './job.ts';
import { STATUS } from './source.ts';
import type { PrinterData } from './types.ts';

const MIN = 60_000;
const now = Date.UTC(2026, 10, 5, 15, 30);
const sample = demoStatus(now, 'en');
const real = (d: Partial<PrinterData>): PrinterData => ({ ...sample, demo: false, ...d }) as PrinterData;
const paint = (w: typeof job | typeof camera, d: PrinterData | undefined, o: { size?: { w: number; h: number }; locale?: string; options?: Record<string, unknown> } = {}) =>
  renderWidget(w as never, { now, sources: { [STATUS]: d }, size: o.size ?? { w: 600, h: 300 }, locale: o.locale ?? 'en', ...(o.options ? { options: o.options } : {}), data: {} }).texts.join(' | ');

test('printing: its name, what it does and the layer, how far, how long left and when it will be done, the temperatures', () => {
  const t = paint(job, sample, { size: { w: 940, h: 440 } });
  for (const s of ['gearbox_housing_PETG', 'Printing · Layer 143/231', '62%', '1 h 12 left', 'Nozzle 240/240 °C', 'Bed 80/80 °C']) assert.ok(t.includes(s), `${s} in ${t}`);
  assert.match(t, /Done at \d{1,2}:\d{2}/);
});

test('in Spanish, and as a strip on a low bar', () => {
  const t = paint(job, demoStatus(now, 'es'), { locale: 'es', size: { w: 940, h: 440 } });
  for (const s of ['Imprimiendo · Capa 143/231', 'Quedan 1 h 12', 'Boquilla 240/240 °C', 'Cama 80/80 °C']) assert.ok(t.includes(s), `${s} in ${t}`);
  assert.match(t, /62\s?%/);
  const strip = paint(job, sample, { size: { w: 900, h: 110 } });
  assert.ok(strip.includes('gearbox_housing_PETG') && strip.includes('62%'), strip);
});

test('finished: take the part off, how long it took, when; it keeps its tile; a light sweeps when it has just finished', () => {
  const done = real({ phase: 'finished', announce: true, job: { name: 'gear', progress: 1, leftMs: 0, elapsedMs: 196 * MIN, endedAt: now - 6 * MIN } });
  const t = paint(job, done);
  for (const s of ['Finished · 6 min ago', '100%', 'Took 3 h 16', 'Take the part off the bed']) assert.ok(t.includes(s), `${s} in ${t}`);
  assert.equal(widgetState(job, 'urgent', { sources: { [STATUS]: done } }), true);
  const plan = job.animation!({ trigger: 'data', sources: { [STATUS]: done }, prev: { data: undefined, sources: { [STATUS]: sample } }, options: {} as never, data: undefined, now, working: true, workday: {} as never, box: { x: 0, y: 0, w: 600, h: 300 }, rnd: Math.random });
  assert.equal(plan?.id, 'done');
  assert.equal(job.animation!({ trigger: 'data', sources: { [STATUS]: done }, prev: { data: undefined, sources: { [STATUS]: done } }, options: {} as never, data: undefined, now, working: true, workday: {} as never, box: { x: 0, y: 0, w: 600, h: 300 }, rnd: Math.random }), null);
});

test('failed and paused say why, in the colour of what needs the user, and keep their tile', () => {
  const failed = real({ phase: 'failed', message: 'Heater extruder not heating at expected rate', job: { name: 'gear', progress: 0.41, endedAt: now - 3 * MIN } });
  assert.ok(paint(job, failed).includes('Heater extruder not heating'));
  assert.equal(widgetState(job, 'urgent', { sources: { [STATUS]: failed } }), true);
  const paused = real({ phase: 'paused', message: 'Filament runout' });
  assert.ok(paint(job, paused).includes('Paused · Layer 143/231'));
  assert.equal(widgetState(job, 'urgent', { sources: { [STATUS]: paused } }), true);
  assert.equal(widgetState(job, 'urgent', { sources: { [STATUS]: real({}) } }), false);
});

test('free or off: nothing to show (the tile\'s other widgets go on), idle; not set up: how to', () => {
  const idle = real({ phase: 'idle', job: undefined });
  assert.equal(widgetState(job, 'empty', { sources: { [STATUS]: idle } }), true);
  assert.equal(widgetState(job, 'idle', { sources: { [STATUS]: idle } }), true);
  assert.ok(paint(job, idle).includes('The printer is free'));
  assert.ok(paint(job, real({ phase: 'offline', name: 'Voron', job: undefined })).includes('Voron is off'));
  const unset = real({ configured: false });
  assert.equal(widgetState(job, 'empty', { sources: { [STATUS]: unset } }), false);
  assert.match(paint(job, unset).replaceAll(' | ', ' '), /Settings → Data sources → 3D printer/);
});

test('the printer in trouble with nothing printing: its words', () => {
  const t = paint(job, real({ phase: 'error', message: 'MCU \'mcu\' shutdown: Timer too close', job: undefined }));
  assert.ok(t.includes('Error'), t);
  assert.ok(t.includes("MCU 'mcu' shutdown: Timer too close"), t);
});

test('camera: nothing to show without a camera or with nothing printing (by default); the strip of progress over the picture', () => {
  assert.equal(widgetState(camera, 'empty', { sources: { [STATUS]: real({ camera: undefined }) } }), true);
  assert.equal(widgetState(camera, 'empty', { sources: { [STATUS]: real({ phase: 'idle', job: undefined }) } }), true);
  assert.equal(widgetState(camera, 'empty', { options: { onlyWhilePrinting: false }, sources: { [STATUS]: real({ phase: 'idle', job: undefined }) } }), false);
  assert.equal(widgetState(camera, 'empty', { sources: { [STATUS]: real({}) } }), false);
  const t = renderWidget(camera, { now, size: { w: 480, h: 360 } }).texts.join(' | ');
  assert.ok(t.includes('Printing · 62%') && t.includes('1 h 12 left'), t);
});

test('every layout fits its box, at the sizes panels have', () => {
  for (const size of [{ w: 160, h: 70 }, { w: 300, h: 230 }, { w: 460, h: 460 }, { w: 300, h: 520 }, { w: 1880, h: 440 }, { w: 900, h: 110 }]) {
    for (const d of [sample, real({ phase: 'finished', announce: true, job: { name: 'a_very_long_file_name_from_a_slicer_0.2mm_PETG_MK4_3h12m', progress: 1, endedAt: now - MIN, elapsedMs: 3 * 60 * MIN } })]) {
      for (const locale of ['en', 'de', 'zh-Hant']) {
        const r = renderWidget(job, { now, size, locale, sources: { [STATUS]: d }, data: {} });
        assert.equal(r.error, undefined, `${size.w}x${size.h} ${locale}`);
        assert.equal(r.outside, 0, `${size.w}x${size.h} ${locale}`);
      }
    }
  }
});
