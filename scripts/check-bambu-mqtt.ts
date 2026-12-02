/**
 * The Bambu Lab reader against a real MQTT broker (Aedes, in Docker), with
 * a stand-in for the printer's firmware: it answers `pushall` with a full
 * report (src/fixtures/bambu/pushall.json, in the shape the community has
 * documented from P1 and X1 printers) and then sends only what changes, as
 * the P1 and A1 do. Plain TCP: the broker isn't the printer's TLS one.
 *
 *   docker run -d --name kiosko-e2e-mqtt -p 127.0.0.1:18883:1883 -v <dir>:/app -w /app node:24-alpine \
 *     sh -c 'npm i aedes@1 && node broker.mjs'        (broker.mjs: user bblp, password 12345678)
 *   node --conditions=source scripts/check-bambu-mqtt.ts 127.0.0.1 18883
 */
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { closeBambu, readBambu } from '../src/backends/bambu.ts';
import { MqttClient } from '../src/backends/mqtt.ts';

const [host = '127.0.0.1', portArg = '18883'] = process.argv.slice(2);
const port = Number(portArg);
const SERIAL = '01P00A000000000';
const CODE = '12345678';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const open = ({ host: h, port: p }: { host: string; port: number }) => connect({ host: h, port: p });
const full = JSON.parse(readFileSync(new URL('../src/fixtures/bambu/pushall.json', import.meta.url), 'utf8')) as { print: Record<string, unknown> };

// The printer's side.
const printer = new MqttClient(open({ host, port }));
await printer.connect({ clientId: 'fake-printer', username: 'bblp', password: CODE });
printer.subscribe(`device/${SERIAL}/request`);
printer.on('message', (_t, payload) => {
  const m = JSON.parse(payload.toString()) as { pushing?: { command?: string } };
  if (m.pushing?.command === 'pushall') printer.publish(`device/${SERIAL}/report`, JSON.stringify(full));
});
await sleep(300);

const read = (o: { code?: string } = {}) => readBambu({ host, port, serial: SERIAL, accessCode: o.code ?? CODE, now: Date.now(), open, waitMs: 5000 });
let r = await read();
console.log('first   ', r.status, JSON.stringify(r.job), JSON.stringify({ nozzle: r.nozzle, bed: r.bed }));
// Only what changed, as a P1 sends it.
printer.publish(`device/${SERIAL}/report`, JSON.stringify({ print: { command: 'push_status', mc_percent: 63, layer_num: 145, mc_remaining_time: 70, nozzle_temper: 239.8 } }));
await sleep(500);
r = await read();
console.log('delta   ', r.status, JSON.stringify(r.job), JSON.stringify({ nozzle: r.nozzle }));
printer.publish(`device/${SERIAL}/report`, JSON.stringify({ print: { command: 'push_status', gcode_state: 'PAUSE', print_error: 0x07008011 } }));
await sleep(500);
r = await read();
console.log('paused  ', r.status, r.message);
printer.publish(`device/${SERIAL}/report`, JSON.stringify({ print: { command: 'push_status', gcode_state: 'FINISH', mc_percent: 100, mc_remaining_time: 0, print_error: 0 } }));
await sleep(500);
r = await read();
console.log('finish  ', r.status, JSON.stringify(r.job));
printer.publish(`device/${SERIAL}/report`, JSON.stringify({ print: { command: 'push_status', gcode_state: 'FAILED', print_error: 0x0300400c } }));
await sleep(500);
r = await read();
console.log('cancel  ', r.status);
closeBambu();
// A wrong access code: the broker refuses the connection.
try {
  await read({ code: 'wrong' });
  console.log('wrong code: NOT refused');
} catch (err) {
  console.log('wrong code:', (err as Error).name, (err as { problem?: string }).problem, (err as Error).message);
}
// The right code but the wrong serial: no report ever comes.
try {
  await readBambu({ host, port, serial: 'NOTTHISONE', accessCode: CODE, now: Date.now(), open, waitMs: 2000 });
  console.log('wrong serial: answered?');
} catch (err) {
  console.log('wrong serial:', (err as { problem?: string }).problem, (err as Error).message);
}
closeBambu();
printer.end();
