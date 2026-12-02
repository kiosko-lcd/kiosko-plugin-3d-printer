import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connOf, getJson, hostOf, jobName, PrinterError } from './http.ts';
import { answer, fakeFetch, refused } from './test-helpers.ts';

test('an address as typed: a bare host, a port, a path, a web page pasted whole, credentials as basic auth', () => {
  assert.deepEqual(connOf('voron.local'), { base: 'http://voron.local', headers: {} });
  assert.deepEqual(connOf(' http://192.168.1.40:7125/ '), { base: 'http://192.168.1.40:7125', headers: {} });
  assert.equal(connOf('http://octopi.local/octoprint/?#control')?.base, 'http://octopi.local/octoprint');
  assert.equal(connOf('http://voron.local/#/')?.base, 'http://voron.local');
  assert.equal(connOf('http://voron.local/server/info')?.base, 'http://voron.local');
  assert.deepEqual(connOf('http://me:p%40ss@octopi.local', { 'X-Api-Key': 'k' }), { base: 'http://octopi.local', headers: { 'X-Api-Key': 'k', Authorization: `Basic ${Buffer.from('me:p@ss').toString('base64')}` } });
  assert.equal(connOf(''), undefined);
  assert.equal(connOf('ftp://voron.local'), undefined);
  assert.equal(hostOf({ base: 'http://voron.local:7125' }), 'voron.local:7125');
});

test('file names as the panel shows them', () => {
  assert.equal(jobName('parts/gearbox_housing_0.2mm_PETG.gcode'), 'gearbox_housing_0.2mm_PETG');
  assert.equal(jobName('benchy.gcode.3mf'), 'benchy');
  assert.equal(jobName('C:\\prints\\clip.bgcode'), 'clip');
  assert.equal(jobName('.gcode'), '.gcode');
});

test('what goes wrong, in a word: unreachable, the key refused, busy, not JSON', async () => {
  const conn = { base: 'http://printer.example', headers: { 'X-Api-Key': 'secret' } };
  const fail = async (f: ReturnType<typeof fakeFetch>['fetch']) => getJson(conn, '/api/job', {}, f).then(() => undefined, (e: unknown) => e as PrinterError);
  assert.equal((await fail(async () => Promise.reject(refused())))?.problem, 'unreachable');
  assert.equal((await fail(async () => answer('{}', 403)))?.problem, 'auth');
  assert.equal((await fail(async () => answer('{"error":"Printer is not operational"}', 409)))?.problem, 'busy');
  assert.equal((await fail(async () => answer('<html>', 200, 'text/html')))?.problem, 'answer');
  const e = await fail(async () => answer('{}', 401));
  assert.ok(e && !e.message.includes('secret'), 'never the key in a message');
  const { fetch, asked } = fakeFetch({ '/api/job': () => answer('{"state":"Operational"}') });
  assert.deepEqual(await getJson(conn, '/api/job', {}, fetch), { state: 'Operational' });
  assert.equal(asked[0]!.headers['x-api-key'], 'secret');
  assert.match(asked[0]!.headers['user-agent']!, /^kiosko-plugin-3d-printer\//);
});
