/**
 * The pictures of the README and the store (docs/*.png), painted by Kiosko's
 * own compositor with the sample data, at the sizes panels have.
 *
 *   node --conditions=source scripts/screenshots.ts
 */
import { writeFileSync } from 'node:fs';
import { Registry, composeWidget, normalize } from '@kiosko/core';
import { themeById } from '@kiosko/sdk';
import core from '@kiosko/plugin-core';
import { demoStatus } from '../src/demo.ts';
import plugin from '../src/index.ts';
import { STATUS } from '../src/source.ts';

const registry = new Registry();
registry.add(core);
registry.add(plugin);
const cfg = normalize({ locale: 'en', theme: 'midnight', location: { latitude: 40.4168, longitude: -3.7038, name: 'Madrid' } });
const theme = themeById('midnight');
const now = Date.parse('2026-11-05T15:30:00');
const MIN = 60_000;
const sample = demoStatus(now, 'en');
const finished = { ...sample, phase: 'finished', announce: true, job: { ...sample.job!, progress: 1, leftMs: 0, elapsedMs: 196 * MIN, endedAt: now - 6 * MIN } };

const shots: [string, string, number, number, Record<string, unknown>?][] = [
  ['job.png', 'job', 600, 300],
  ['camera.png', 'camera', 480, 360],
  ['job-bar.png', 'job', 1880, 440],
  ['job-strip.png', 'job', 1880, 140],
  ['job-square.png', 'job', 480, 480],
  ['job-small.png', 'job', 320, 240],
  ['job-finished.png', 'job', 600, 300, finished],
];
for (const [file, w, width, height, status] of shots) {
  const r = composeWidget({ cfg, registry, theme, type: `3d-printer/${w}`, width, height, now, ...(status ? { sources: { [STATUS]: { ...status, demo: true } }, data: {} } : {}) });
  writeFileSync(new URL(`../docs/${file}`, import.meta.url), r.canvas.toBuffer('image/png'));
  console.log(`docs/${file}`);
}
