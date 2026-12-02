// Klipper (v0.14) through Moonraker, a printer with no motors nor heaters:
// the answers recorded by scripts/capture-moonraker.ts, read back here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanMessage, forgetMoonraker, readMoonraker, statusOf, thumbOf } from './backends/moonraker.ts';
import { answer, fakeFetch, from } from './test-helpers.ts';

const QUERY = '/printer/objects/query?print_stats&virtual_sdcard&display_status&extruder&heater_bed&webhooks';
const conn = { base: 'http://voron.example', headers: {} };
const at = (objects: string, extra: Record<string, () => Response> = {}) => {
  forgetMoonraker();
  return fakeFetch({
    [QUERY]: from(`moonraker/${objects}.json`),
    '/printer/info': from('moonraker/printer-info.json'),
    '/server/webcams/list': from('moonraker/webcams.json'),
    '/server/files/metadata?filename=gearbox_housing.gcode': from('moonraker/metadata.json'),
    '/server/history/list?limit=1&order=desc': from('moonraker/history.json'),
    ...extra,
  });
};
const read = (objects: string, extra?: Record<string, () => Response>) => readMoonraker({ conn, now: Date.UTC(2026, 11, 2, 16), fetch: at(objects, extra).fetch });

test('Klipper idle: ready, its hostname, its webcam on the printer\'s host', async () => {
  const r = await read('idle-objects');
  assert.equal(r.status, 'idle');
  assert.equal(r.name, '93dd7baa3047');
  assert.equal(r.camera, 'http://voron.example/webcam/?action=snapshot');
  assert.equal(r.job, undefined);
});

test('Klipper printing: progress from M73, layers from SET_PRINT_STATS_INFO, the slicer\'s estimate, the 300 px thumbnail', async () => {
  const r = await read('printing-objects');
  assert.equal(r.status, 'printing');
  assert.equal(r.job?.file, 'gearbox_housing.gcode');
  assert.equal(r.job?.layers, 30);
  assert.ok(r.job!.layer! >= 1 && r.job!.layer! < 30);
  assert.ok(r.job!.progress! > 0 && r.job!.progress! < 1);
  assert.ok(r.job!.leftMs! > 0 && r.job!.leftMs! <= 60_000);
  assert.equal(r.thumb, '/server/files/gcodes/.thumbs/gearbox_housing-300x300.png');
});

test('Klipper paused, complete (with when it ended, from the history), cancelled, failed with its words, shut down', async () => {
  assert.equal((await read('paused-objects')).status, 'paused');
  const done = await read('finished-objects');
  assert.equal(done.status, 'finished');
  assert.equal(done.job?.progress, 1);
  assert.equal(done.job?.leftMs, 0);
  assert.equal(done.job?.endedAt, 1796227273450);
  const cancelled = await read('cancelled-objects');
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.job?.file, 'test_cube.gcode');
  assert.equal(cancelled.job?.endedAt, undefined, 'the last job of the history is another file');
  const failed = await read('failed-objects');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.message, 'Heater extruder not heating at expected rate');
  const down = await read('shutdown-objects');
  assert.equal(down.status, 'error');
  assert.equal(down.message, 'Shutdown due to webhooks request');
  assert.equal(down.job, undefined);
});

test('Klipper not ready: Moonraker answers 503 and its server info says why', async () => {
  const r = await read('idle-objects', { [QUERY]: () => answer('{"error":{"code":503,"message":"Klippy Host not connected"}}', 503), '/server/info': () => answer('{"result":{"klippy_state":"startup"}}') });
  assert.equal(r.status, 'offline');
  const e = await read('idle-objects', { [QUERY]: () => answer('{"error":{"code":503}}', 503), '/server/info': () => answer('{"result":{"klippy_state":"error"}}') });
  assert.equal(e.status, 'error');
  assert.equal(e.message, 'Klipper is error');
});

test('temperatures, and heating before the first plastic', () => {
  const objects = { print_stats: { state: 'printing', print_duration: 0, filament_used: 0, info: { current_layer: null } }, virtual_sdcard: { progress: 0.001 }, extruder: { temperature: 182.37, target: 240 }, heater_bed: { temperature: 80.04, target: 80 }, webhooks: { state: 'ready' } };
  assert.equal(statusOf(objects), 'preparing');
  assert.equal(statusOf({ ...objects, print_stats: { ...objects.print_stats, filament_used: 12.5 } }), 'printing');
  assert.equal(statusOf({ ...objects, webhooks: { state: 'shutdown' } }), 'error');
});

test('thumbnails relative to the file\'s folder; Klipper\'s messages without their plumbing', () => {
  assert.equal(thumbOf('parts/gear box.gcode', { thumbnails: [{ width: 32, relative_path: '.thumbs/gear box-32x32.png' }, { width: 400, relative_path: '.thumbs/gear box-400x300.png' }] }), '/server/files/gcodes/parts/.thumbs/gear%20box-400x300.png');
  assert.equal(thumbOf('a.gcode', { thumbnails: [] }), undefined);
  assert.equal(cleanMessage("Error evaluating 'gcode_macro X:gcode': gcode.CommandError: Move out of range: 0.000 400.000\n"), 'Move out of range: 0.000 400.000');
  assert.equal(cleanMessage('MCU shutdown'), 'MCU shutdown');
});
