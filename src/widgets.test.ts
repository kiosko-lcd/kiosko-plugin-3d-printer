import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderWidget, widgetState } from '@kiosko/sdk/testing';
import { createCanvas } from '@napi-rs/canvas';
import * as kit from '@loksly/lcd-canvas-kit';
import { localize } from '@kiosko/sdk';
import { drawTemps } from './temps.ts';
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
  for (const s of ['Imprimiendo · Capa 143/231', 'Quedan 1 h 12']) assert.ok(t.includes(s), `${s} in ${t}`);
  // The temperatures in Spanish words, with or without the targets: which one fits the width depends on the font (temps.ts).
  assert.match(t, /Boquilla 240(\/240)? °C/);
  assert.match(t, /Cama 80(\/80)? °C/);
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
  // The printer's words whole (on as many lines as they take), and once.
  const words = paint(job, failed).split(' | ');
  assert.equal(words.filter((l) => l.startsWith('Heater')).length, 1, words.join(' | '));
  assert.ok(words.join(' ').includes('Heater extruder not heating at expected rate'), words.join(' | '));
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
  const lines = paint(job, real({ phase: 'error', message: 'MCU \'mcu\' shutdown: Timer too close', job: undefined })).split(' | ');
  const t = lines.join(' ');
  assert.ok(lines.includes('Error'), t);
  // Wrapped where the font puts it; said once.
  assert.ok(t.includes("MCU 'mcu' shutdown: Timer too close"), t);
  assert.equal(lines.filter((l) => l.startsWith('MCU')).length, 1, t);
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

test('the temperatures are never cut: shorter (no reached targets, icons, the nozzle alone) as the width asks, in every language', () => {
  const heatingUp = real({ phase: 'preparing', nozzle: { now: 182, target: 240 }, bed: { now: 61, target: 80 }, job: { name: 'gear', progress: 0, layers: 231, leftMs: 196 * MIN } });
  const seen = new Set<string>();
  for (const w of [150, 170, 200, 240, 280, 320, 360, 420, 480, 600]) {
    for (const h of [300, 480]) {
      for (const locale of ['en', 'es', 'de', 'zh-Hant', 'zh-Hans']) {
        for (const [d, picture] of [demoStatus(now, locale), heatingUp].flatMap((x) => [[x, 'model'], [x, 'none']] as const)) {
          const texts = renderWidget(job, { now, size: { w, h }, locale, options: { picture }, sources: { [STATUS]: d }, data: {} }).texts;
          for (const t of texts.filter((x) => x.includes('°C'))) {
            assert.ok(!t.includes('…'), `${w}x${h} ${locale}: ${t}`);
            seen.add(t);
          }
        }
      }
    }
  }
  // The steps were all taken somewhere: the targets, the reached ones dropped, the nozzle alone (after an icon).
  assert.ok(seen.has('Nozzle 240/240 °C'), [...seen].join(' | '));
  assert.ok(seen.has('Nozzle 240 °C'), [...seen].join(' | '));
  assert.ok(seen.has('182/240 °C') || seen.has('240 °C'), [...seen].join(' | '));
  assert.ok([...seen].some((t) => /^Düse \d+/.test(t)) && [...seen].some((t) => /^噴嘴 \d+/.test(t)) && [...seen].some((t) => /^喷嘴 \d+/.test(t)));
  // What the 480 px square showed cut before.
  const square = renderWidget(job, { now, size: { w: 480, h: 480 }, locale: 'en', options: { picture: 'none' }, sources: { [STATUS]: sample }, data: {} }).texts.filter((x) => x.includes('°C'));
  assert.ok(square.length > 0 && square.every((t) => !t.includes('…')), square.join(' | '));
});

test('the steps of the temperatures line, narrower and narrower: targets, reached ones dropped, no targets, icons, the nozzle alone, nothing', () => {
  const g = createCanvas(800, 40).getContext('2d');
  for (const locale of ['en', 'es', 'de', 'zh-Hant', 'zh-Hans']) {
    const drawn: string[][] = [];
    const ctx = { t: (x: Parameters<typeof localize>[0]) => localize(x, locale), kit: { ...kit, drawTracked: (gg: never, text: string, x: number, y: number, f: never) => (drawn.at(-1)!.push(text), kit.drawTracked(gg, text, x, y, f)) } } as never;
    let last = '';
    const steps: string[] = [];
    for (let w = 600; w >= 20; w -= 2) {
      drawn.push([]);
      const ok = drawTemps(g as never, ctx, { now: 239.6, target: 240 }, { now: 61, target: 80 }, 0, 30, w, { size: 22, family: 'sans-serif', color: '#fff' });
      const line = ok ? drawn.at(-1)!.filter((t) => t.trim() && t.trim() !== '·').join(' / ') : '';
      assert.ok(!line.includes('…'), `${locale} ${w}: ${line}`);
      if (line !== last) steps.push((last = line));
    }
    assert.equal(steps.length, 7, `${locale}: ${steps.join(' → ')}`);
    assert.match(steps[0]!, /240\/240 °C .*61\/80 °C/);
    assert.match(steps[1]!, /240 °C .*61\/80 °C/, 'the nozzle at its target loses it, the bed still heating keeps it');
    assert.match(steps[2]!, /240 °C .*61 °C/);
    assert.equal(steps[3], '240 °C / 61/80 °C', 'icons instead of words');
    assert.equal(steps[4], '240 °C / 61 °C');
    assert.equal(steps[5], '240 °C', 'the nozzle alone');
    assert.equal(steps.at(-1), '', 'nothing when not even the nozzle fits, rather than cut');
  }
});

test('camera: the bar of progress shows over the picture on every theme, e-ink too', () => {
  for (const theme of ['midnight', 'paper', 'ink']) {
    const r = renderWidget(camera, { now, size: { w: 480, h: 360 }, theme });
    const px = r.canvas.getContext('2d').getImageData(0, 340, 480, 20).data;
    // Along the bar's best row: the filled left (x 100) against the empty right (x 420).
    let best = 0;
    for (let y = 0; y < 20; y++) {
      const at = (x: number) => { const i = (y * 480 + x) * 4; return [px[i]!, px[i + 1]!, px[i + 2]!]; };
      const a = at(100), b = at(420);
      best = Math.max(best, a.reduce((n, v, i) => n + Math.abs(v - b[i]!), 0));
    }
    assert.ok(best > 120, `${theme}: ${best}`);
  }
});
