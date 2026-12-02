// Bambu Lab: the report mapped, deltas merged, and the MQTT client against a
// fake broker speaking the protocol on a socket (the real broker test is
// scripts/check-bambu-mqtt.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, connect, type Socket } from 'node:net';
import { CANCELLED, closeBambu, errorCode, merge, readBambu, readingOf, statusOf, type BambuPrint } from './backends/bambu.ts';
import { encodeLength, MqttType, PacketReader, publishPacket, readPublish } from './backends/mqtt.ts';

const full = JSON.parse(readFileSync(new URL('./fixtures/bambu/pushall.json', import.meta.url), 'utf8')) as { print: BambuPrint };

test('a full report: printing, its file, progress and time left (minutes), layers and temperatures', () => {
  const r = readingOf(full.print, 1796227200_000);
  assert.equal(r.status, 'printing');
  assert.deepEqual(r.nozzle, { now: 239.6, target: 240 });
  assert.deepEqual(r.bed, { now: 80.1, target: 80 });
  assert.equal(r.chamber?.now, 34);
  assert.equal(r.job?.file, 'gearbox_housing');
  assert.equal(r.job?.progress, 0.62);
  assert.equal(r.job?.leftMs, 72 * 60_000);
  assert.deepEqual([r.job?.layer, r.job?.layers], [143, 231]);
  assert.equal(r.job?.startedAt, 1796220000_000);
});

test('the printer\'s states, a cancelled print among the failed ones, and HMS codes as Bambu writes them', () => {
  assert.equal(statusOf({ gcode_state: 'PREPARE' }), 'preparing');
  assert.equal(statusOf({ gcode_state: 'RUNNING', layer_num: 0, mc_percent: 0 }), 'preparing');
  assert.equal(statusOf({ gcode_state: 'PAUSE' }), 'paused');
  assert.equal(statusOf({ gcode_state: 'FINISH' }), 'finished');
  assert.equal(statusOf({ gcode_state: 'FAILED', print_error: CANCELLED }), 'cancelled');
  assert.equal(statusOf({ gcode_state: 'FAILED', print_error: 0x0300800a }), 'failed');
  assert.equal(statusOf({ gcode_state: 'IDLE' }), 'idle');
  assert.equal(errorCode(0x07008011), '0700-8011');
  assert.equal(readingOf({ ...full.print, gcode_state: 'PAUSE', print_error: 0x07008011 }, 0).message, 'HMS 0700-8011');
});

test('deltas merged into the state: only what changed, objects deep, arrays whole', () => {
  const s = merge(structuredClone(full.print), { mc_percent: 63, ipcam: { timelapse: 'enable' }, hms: [{ attr: 1, code: 2 }] });
  assert.equal(s.mc_percent, 63);
  assert.equal(s.layer_num, 143);
  assert.deepEqual(s.ipcam, { ipcam_dev: '1', ipcam_record: 'enable', timelapse: 'enable', resolution: '1080p' });
  assert.deepEqual(s.hms, [{ attr: 1, code: 2 }]);
});

test('MQTT framing: lengths over several bytes, packets split anyhow across chunks', () => {
  assert.deepEqual([...encodeLength(0)], [0]);
  assert.deepEqual([...encodeLength(127)], [127]);
  assert.deepEqual([...encodeLength(128)], [0x80, 1]);
  assert.deepEqual([...encodeLength(16384)], [0x80, 0x80, 1]);
  const payload = JSON.stringify(full);
  const bytes = Buffer.concat([publishPacket('device/X/report', payload), publishPacket('device/X/report', '{"print":{}}')]);
  const reader = new PacketReader();
  const got = [];
  for (let i = 0; i < bytes.length; i += 7) got.push(...reader.push(bytes.subarray(i, i + 7)));
  assert.equal(got.length, 2);
  assert.equal(got[0]!.type, MqttType.PUBLISH);
  assert.equal(readPublish(got[0]!).payload.toString(), payload);
});

/** A broker that knows one access code, answers pushall with the full report, and nothing else. */
function fakeBroker(code: string) {
  const sockets: Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    const reader = new PacketReader();
    s.on('data', (chunk) => {
      for (const p of reader.push(chunk)) {
        if (p.type === MqttType.CONNECT) {
          const ok = p.body.includes(Buffer.from(code));
          s.write(Buffer.from([MqttType.CONNACK << 4, 2, 0, ok ? 0 : 5]));
        } else if (p.type === MqttType.SUBSCRIBE) s.write(Buffer.from([MqttType.SUBACK << 4, 3, p.body[0]!, p.body[1]!, 0]));
        else if (p.type === MqttType.PUBLISH && readPublish(p).payload.toString().includes('pushall')) s.write(publishPacket('device/SERIAL/report', JSON.stringify(full)));
      }
    });
    s.on('error', () => undefined);
  });
  return { server, close: () => (sockets.forEach((s) => s.destroy()), server.close()) };
}

test('reading a printer over MQTT: the report after pushall; a wrong access code refused in words', async () => {
  const b = fakeBroker('12345678');
  await new Promise<void>((ok) => b.server.listen(0, '127.0.0.1', ok));
  const port = (b.server.address() as { port: number }).port;
  const open = ({ host, port: p }: { host: string; port: number }) => connect({ host, port: p });
  try {
    const r = await readBambu({ host: '127.0.0.1', port, serial: 'SERIAL', accessCode: '12345678', now: 0, open, waitMs: 3000 });
    assert.equal(r.status, 'printing');
    assert.equal(r.job?.layer, 143);
    await assert.rejects(readBambu({ host: '127.0.0.1', port, serial: 'SERIAL', accessCode: 'nope', now: 0, open, waitMs: 3000 }), (e: Error & { problem?: string }) => e.problem === 'auth' && /access code/.test(e.message));
  } finally {
    closeBambu();
    b.close();
  }
});
