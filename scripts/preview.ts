/**
 * Paints the widgets with sample data at the sizes they meet on real
 * panels, in several states, into one sheet: for looking at them while
 * working on the layout. `node --conditions=source scripts/preview.ts <out.png> [locale] [theme]`
 */
import { writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { Registry, composeWidget, normalize } from '@kiosko/core';
import { themeById } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import plugin from '../src/index.ts';
import { demoStatus } from '../src/demo.ts';
import { STATUS } from '../src/source.ts';
import type { PrinterData } from '../src/types.ts';

const [out = 'preview.png', locale = 'en', theme = 'midnight'] = process.argv.slice(2);
const now = Date.UTC(2026, 10, 5, 15, 30);
const base = demoStatus(now, locale);
const MIN = 60_000;
const states: Record<string, PrinterData> = {
  printing: base,
  preparing: { ...base, phase: 'preparing', job: { name: 'gearbox_housing_PETG', progress: 0, layers: 231, leftMs: 196 * MIN }, nozzle: { now: 182, target: 240 } },
  paused: { ...base, phase: 'paused', message: 'Filament runout' },
  finished: { ...base, phase: 'finished', announce: true, job: { ...base.job!, progress: 1, leftMs: 0, endedAt: now - 6 * MIN, elapsedMs: 196 * MIN } },
  failed: { ...base, phase: 'failed', message: 'Heater extruder not heating at expected rate', job: { ...base.job!, progress: 0.41, endedAt: now - 3 * MIN } },
  idle: { ...base, phase: 'idle', job: undefined },
};
const sizes = [
  { w: 940, h: 440 },
  { w: 600, h: 300 },
  { w: 460, h: 460 },
  { w: 300, h: 230 },
  { w: 300, h: 520 },
  { w: 900, h: 110 },
];
const registry = new Registry();
registry.add(core);
registry.add(plugin);
const cfg = normalize({ locale, theme, location: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid' } });
const paint = (type: string, size: { w: number; h: number }, sources?: Record<string, unknown>, options?: Record<string, unknown>) =>
  composeWidget({ cfg, registry, theme: themeById(theme), type, width: size.w, height: size.h, now, ...(sources ? { sources } : {}), ...(options ? { options } : {}), ...(sources ? { data: {} } : {}) }).canvas.toBuffer('image/png');
const shots: { label: string; png: Buffer; w: number; h: number }[] = [];
for (const [name, d] of Object.entries(states)) {
  for (const size of sizes) {
    shots.push({ label: `${name} ${size.w}x${size.h}`, png: paint('3d-printer/job', size, { [STATUS]: d }), w: size.w, h: size.h });
  }
}
for (const size of [{ w: 480, h: 360 }, { w: 640, h: 300 }]) {
  shots.push({ label: `camera ${size.w}x${size.h}`, png: paint('3d-printer/camera', size), w: size.w, h: size.h });
}
const { loadImage } = await import('@napi-rs/canvas');
const W = 1900;
let x = 10, y = 10, rowH = 0;
const placed: { s: (typeof shots)[number]; x: number; y: number }[] = [];
for (const s of shots) {
  if (x + s.w > W) { x = 10; y += rowH + 30; rowH = 0; }
  placed.push({ s, x, y });
  x += s.w + 14; rowH = Math.max(rowH, s.h);
}
const c = createCanvas(W, y + rowH + 30);
const g = c.getContext('2d');
g.fillStyle = '#333';
g.fillRect(0, 0, c.width, c.height);
for (const p of placed) {
  g.drawImage(await loadImage(p.s.png), p.x, p.y + 16);
  g.fillStyle = '#ddd';
  g.font = '12px sans-serif';
  g.fillText(p.s.label, p.x, p.y + 12);
}
writeFileSync(out, c.toBuffer('image/png'));
console.log(out);
