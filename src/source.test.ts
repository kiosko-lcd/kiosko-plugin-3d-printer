import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceAlerts } from '@kiosko/sdk/testing';
import { forgetOctoPrint } from './backends/octoprint.ts';
import { alertsOf, forgetStatus, readStatus, statusSource, type StatusOptions } from './source.ts';
import { answer, fakeFetch, fixtureText, from } from './test-helpers.ts';
import type { PrinterData } from './types.ts';

const OPTIONS: StatusOptions = { kind: 'octoprint', url: 'http://octopi.example', apiKey: 'k', serial: '', accessCode: '', name: '', camera: '', finishedMs: 30 * 60_000 };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8b40000000049454e44ae426082', 'hex');

test('an OctoPrint print from start to finish: the phases, the thumbnail kept once in the cache folder, the finish announced', async () => {
  forgetOctoPrint();
  forgetStatus();
  const cacheDir = mkdtempSync(join(tmpdir(), 'kiosko-3dp-'));
  let moment = 'idle';
  const { fetch, asked } = fakeFetch({
    '/api/job': () => from(`octoprint/${moment}-job.json`)(),
    '/api/printer?exclude=sd': () => from(`octoprint/${moment}-printer.json`)(),
    '/api/settings': () => answer(fixtureText('octoprint/settings.json')),
    '/api/files/local/gearbox_housing.gcode': from('octoprint/file-entry.json'),
    '/downloads/thumbs/local/gearbox_housing.gcode': () => answer(PNG, 200, 'image/png'),
  });
  try {
    const read = (now: number) => readStatus({ options: OPTIONS, now, cacheDir }, { fetch });
    const phases: string[] = [];
    let d: PrinterData | undefined;
    for (const [i, m] of ['idle', 'heating', 'printing', 'paused', 'printing', 'finished'].entries()) {
      moment = m;
      d = await read(1_000_000 + i * 60_000);
      phases.push(d.phase);
    }
    assert.deepEqual(phases, ['idle', 'preparing', 'printing', 'paused', 'printing', 'finished']);
    assert.equal(d!.name, 'Kiosko test');
    assert.equal(d!.announce, true);
    assert.equal(d!.job?.name, 'gearbox_housing');
    assert.deepEqual(readFileSync(d!.thumb!.file), PNG);
    assert.equal(asked.filter((a) => a.url.pathname.startsWith('/downloads/thumbs')).length, 1, 'downloaded once');
    assert.ok(asked.every((a) => a.headers['x-api-key'] === 'k'));
    assert.ok(!JSON.stringify(d).includes('"k"'), 'never the key in the data');
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('not set up: says so, asks nothing; a Bambu Lab needs its serial and access code too', async () => {
  const cacheDir = tmpdir();
  const { fetch, asked } = fakeFetch({});
  assert.equal((await readStatus({ options: { ...OPTIONS, url: '' }, now: 0, cacheDir }, { fetch })).configured, false);
  assert.equal((await readStatus({ options: { ...OPTIONS, kind: 'bambu', url: '192.168.1.50', serial: '' }, now: 0, cacheDir }, { fetch })).configured, false);
  assert.equal(asked.length, 0);
});

test('a camera address with a user and password: the data carries it without them', async () => {
  forgetOctoPrint();
  forgetStatus();
  const { fetch } = fakeFetch({ '/api/job': from('octoprint/idle-job.json'), '/api/printer?exclude=sd': from('octoprint/idle-printer.json') });
  const d = await readStatus({ options: { ...OPTIONS, camera: 'http://me:secret@cam.example/snapshot.jpg' }, now: 0, cacheDir: tmpdir() }, { fetch });
  assert.equal(d.camera, 'http://cam.example/snapshot.jpg');
});

test('alerts: a failed print and the printer\'s error (amber), a fresh finish (blue, for a while); nothing for the sample or a print found over', () => {
  const base: PrinterData = { configured: true, backend: 'moonraker', name: 'Voron', phase: 'printing', at: 0 };
  const job = { name: 'gear', progress: 0.4, endedAt: 1000 };
  const [failed] = alertsOf({ ...base, phase: 'failed', job, message: 'Heater extruder not heating at expected rate', announce: true }, 2000);
  assert.equal(failed?.level, 'warn');
  assert.equal(failed?.id, 'failed-gear-1000');
  assert.equal(failed?.text, 'gear · Heater extruder not heating at expected rate');
  const [error] = alertsOf({ ...base, phase: 'error', message: 'MCU shutdown' }, 0);
  assert.equal(error?.level, 'warn');
  assert.equal(error?.source, 'Voron');
  const [done] = alertsOf({ ...base, phase: 'finished', job: { ...job, progress: 1 }, announce: true }, 2000);
  assert.equal(done?.level, 'info');
  assert.equal(done?.expiresAt, 1000 + 15 * 60_000);
  assert.deepEqual(alertsOf({ ...base, phase: 'finished', job: { ...job, progress: 1 } }, 2000), [], 'found over: not news');
  assert.deepEqual(alertsOf({ ...base, phase: 'finished', job: { ...job, progress: 1 }, announce: true }, 1000 + 16 * 60_000), []);
  assert.deepEqual(sourceAlerts(statusSource, {}), [], 'the sample');
});
