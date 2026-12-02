// OctoPrint 2.0.2 with its virtual printer: the answers recorded by
// scripts/capture-octoprint.ts at each moment of a print, read back here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetOctoPrint, readOctoPrint, thumbOf } from './backends/octoprint.ts';
import { answer, fakeFetch, fixtureText, from, recorded } from './test-helpers.ts';

const conn = { base: 'http://octopi.example', headers: { 'X-Api-Key': 'k' } };
const at = (moment: string) => {
  forgetOctoPrint();
  return fakeFetch({
    '/api/job': from(`octoprint/${moment}-job.json`),
    '/api/printer?exclude=sd': from(`octoprint/${moment}-printer.json`),
    '/api/settings': () => answer(fixtureText('octoprint/settings.json')),
    '/api/files/local/gearbox_housing.gcode': from('octoprint/file-entry.json'),
  });
};
const read = (moment: string) => readOctoPrint({ conn, now: Date.UTC(2026, 11, 2, 16), fetch: at(moment).fetch });

test('OctoPrint idle: ready, its name and webcam from its settings, the temperatures', async () => {
  const r = await read('idle');
  assert.equal(r.status, 'idle');
  assert.equal(r.name, 'Kiosko test');
  // http://127.0.0.1:8080/?action=snapshot is the Pi's view of itself: asked through its web server.
  assert.equal(r.camera, 'http://octopi.example/webcam/?action=snapshot');
  assert.deepEqual(r.nozzle, { now: 21.3, target: 0 });
  assert.equal(r.job, undefined);
});

test('OctoPrint heating before the first layer is preparing; then printing, with the time left stretched from the time so far', async () => {
  const heating = await read('heating');
  assert.equal(heating.status, 'preparing');
  assert.equal(heating.job?.file, 'gearbox_housing.gcode');
  const printing = await read('printing');
  assert.equal(printing.status, 'printing');
  assert.ok(printing.job!.progress! > 0.2 && printing.job!.progress! < 0.3);
  assert.equal(printing.job!.elapsedMs, 30_000);
  assert.ok(printing.job!.leftMs! > 60_000 && printing.job!.leftMs! < 150_000, String(printing.job!.leftMs));
  // OctoPrint 2.0's own thumbnail, the 300 px one.
  assert.match(printing.thumb!, /^http:\/\/octopi\.example\/downloads\/thumbs\/local\/gearbox_housing\.gcode\?size=300x300/);
});

test('OctoPrint paused, finished (back to Operational at 100 %), cancelled (Operational, no progress), and without its printer', async () => {
  assert.equal((await read('paused')).status, 'paused');
  const finished = await read('finished');
  assert.equal(finished.status, 'idle', 'OctoPrint says nothing more: the source tells it apart (state.ts)');
  assert.equal(finished.job?.progress, 1);
  const cancelled = await read('cancelled');
  assert.equal(cancelled.status, 'idle');
  assert.equal(cancelled.job?.progress, undefined);
  const offline = await read('offline');
  assert.equal(recorded('octoprint/offline-printer.json').status, 409);
  assert.equal(offline.status, 'offline');
  assert.equal(offline.job, undefined);
});

test('thumbnails: the biggest up to 400 px, the default one, or a 1.x plugin\'s', () => {
  assert.equal(thumbOf({ refs: { thumbnail: 'a', thumbnail_32x32: 'small', thumbnail_300x300: 'big', thumbnail_600x600: 'huge' } }), 'big');
  assert.equal(thumbOf({ refs: { thumbnail: 'a', thumbnail_600x600: 'huge' } }), 'huge');
  assert.equal(thumbOf({ refs: { thumbnail: 'a' } }), 'a');
  assert.equal(thumbOf({ thumbnail: 'plugin/prusaslicerthumbnails/thumbnail/x.png?20240101' }), 'plugin/prusaslicerthumbnails/thumbnail/x.png?20240101');
  assert.equal(thumbOf({}), null);
});
