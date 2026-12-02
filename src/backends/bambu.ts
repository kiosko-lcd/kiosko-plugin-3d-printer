/**
 * Bambu Lab printers (X1, P1, A1, H2), on the local network: their MQTT
 * broker on port 8883 (TLS), user `bblp`, the LAN access code shown on the
 * printer's screen as password, and the printer's serial number in the
 * topics. The printer must allow it: "LAN only" mode, and on recent
 * firmware also "Developer mode" (Bambu's Authorization Control turned
 * third-party access off by default in 2025).
 *
 * The printer pushes its state: a full report after a `pushall` request,
 * then only what changed (the P1 and A1 send nothing but changes). The
 * connection is kept open while the source reads it, the reports merged
 * into one state, and closed two minutes after the last read.
 *
 * The certificate is the printer's own, signed by Bambu's CA and naming
 * the serial number: it isn't checked against the system's CAs (it never
 * would pass), only that the connection is encrypted. The access code is
 * the secret.
 *
 * Status only: the printer's camera (RTSP on the X1, a JPEG stream of
 * Bambu's own on port 6000 on the P1 and A1) and the model's thumbnail
 * (inside the 3MF, over FTPS) are not read.
 */
import { connect as tlsConnect } from 'node:tls';
import type { Duplex } from 'node:stream';
import { num, PrinterError } from '../http.ts';
import { MqttClient } from './mqtt.ts';
import { tempOf, type Reading, type Status } from './reading.ts';

/** What the printer reports under `print`, the parts read here. */
export interface BambuPrint {
  gcode_state?: string;
  mc_percent?: number;
  mc_remaining_time?: number;
  layer_num?: number;
  total_layer_num?: number;
  nozzle_temper?: number;
  nozzle_target_temper?: number;
  bed_temper?: number;
  bed_target_temper?: number;
  chamber_temper?: number;
  subtask_name?: string;
  gcode_file?: string;
  gcode_start_time?: string | number;
  print_error?: number;
  [k: string]: unknown;
}

/** `print_error` of a print the user cancelled (0300-400C): Bambu reports those as FAILED. */
export const CANCELLED = 0x0300400c;

export function statusOf(p: BambuPrint): Status {
  switch ((p.gcode_state ?? '').toUpperCase()) {
    case 'PREPARE':
    case 'SLICING':
    case 'INIT':
      return 'preparing';
    case 'RUNNING':
      return (num(p.layer_num) ?? 0) === 0 && (num(p.mc_percent) ?? 0) === 0 ? 'preparing' : 'printing';
    case 'PAUSE':
      return 'paused';
    case 'FINISH':
      return 'finished';
    case 'FAILED':
      return num(p.print_error) === CANCELLED ? 'cancelled' : 'failed';
    case 'IDLE':
      return 'idle';
    default:
      return 'idle';
  }
}

/** An error code as Bambu writes it in its wiki and app: `0300-400C`. */
export const errorCode = (n: number) => {
  const h = (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `${h.slice(0, 4)}-${h.slice(4)}`;
};

/** A report made into a reading. */
export function readingOf(p: BambuPrint, now: number): Reading {
  const status = statusOf(p);
  const nozzle = tempOf(p.nozzle_temper, p.nozzle_target_temper);
  const bed = tempOf(p.bed_temper, p.bed_target_temper);
  const chamber = tempOf(p.chamber_temper, 0);
  const r: Reading = { status, ...(nozzle ? { nozzle } : {}), ...(bed ? { bed } : {}), ...(chamber && chamber.now > 0 ? { chamber } : {}) };
  const err = num(p.print_error) ?? 0;
  if ((status === 'failed' || status === 'paused') && err && err !== CANCELLED) r.message = `HMS ${errorCode(err)}`;
  const file = (typeof p.subtask_name === 'string' && p.subtask_name) || (typeof p.gcode_file === 'string' && p.gcode_file) || '';
  if (file && status !== 'idle') {
    const pct = num(p.mc_percent);
    const left = num(p.mc_remaining_time);
    const layers = num(p.total_layer_num);
    const layer = num(p.layer_num);
    const started = num(p.gcode_start_time);
    r.job = {
      file,
      ...(pct !== undefined ? { progress: status === 'finished' ? 1 : Math.max(0, Math.min(1, pct / 100)) } : {}),
      ...(left !== undefined ? { leftMs: status === 'finished' ? 0 : left * 60_000 } : {}),
      ...(layers ? { layers } : {}),
      ...(layers && layer !== undefined ? { layer: Math.min(layer, layers) } : {}),
      ...(started && started > 1e9 ? { startedAt: started * 1000, elapsedMs: Math.max(0, now - started * 1000) } : {}),
    };
  }
  return r;
}

/** Merges a report into the state: the P1 and A1 send only what changed. Arrays (HMS, AMS trays) are replaced whole. */
export function merge(into: BambuPrint, change: Record<string, unknown>): BambuPrint {
  for (const [k, v] of Object.entries(change)) {
    const old = into[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && old && typeof old === 'object' && !Array.isArray(old)) merge(old as BambuPrint, v as Record<string, unknown>);
    else into[k] = v;
  }
  return into;
}

export type Opener = (o: { host: string; port: number }) => Duplex;

/** The printer's broker, over TLS (see the top of this file about its certificate). */
export const openTls: Opener = ({ host, port }) => tlsConnect({ host, port, rejectUnauthorized: false, ...(/^[\d.]+$|:/.test(host) ? {} : { servername: host }) });

interface Session {
  client: MqttClient;
  state: BambuPrint;
  /** A full report has come. */
  full: boolean;
  ready: Promise<void>;
  lastReadAt: number;
  error?: Error;
  timer?: NodeJS.Timeout;
}
const sessions = new Map<string, Session>();

/** How long a connection stays open after the last read. */
export const LINGER_MS = 2 * 60_000;

function open(key: string, o: { host: string; port: number; serial: string; accessCode: string; open: Opener; now: number }): Session {
  const stream = o.open({ host: o.host, port: o.port });
  const client = new MqttClient(stream);
  const s: Session = { client, state: {}, full: false, lastReadAt: o.now, ready: Promise.resolve() };
  let gotFull: () => void = () => undefined;
  const full = new Promise<void>((ok) => (gotFull = ok));
  client.on('message', (_topic, payload) => {
    let msg: { print?: Record<string, unknown> };
    try {
      msg = JSON.parse(payload.toString('utf8')) as typeof msg;
    } catch {
      return;
    }
    if (!msg.print || typeof msg.print !== 'object') return;
    merge(s.state, msg.print);
    // The answer to pushall: the whole state, with its state of printing.
    if (msg.print.command === 'push_status' && 'gcode_state' in msg.print) {
      s.full = true;
      gotFull();
    }
  });
  client.on('close', (err) => {
    s.error = err ?? new Error('closed');
    if (sessions.get(key) === s) sessions.delete(key);
  });
  s.ready = client
    .connect({ clientId: `kiosko-${Math.random().toString(36).slice(2, 10)}`, username: 'bblp', password: o.accessCode, keepAliveS: 60 })
    .then(() => {
      client.subscribe(`device/${o.serial}/report`);
      client.publish(`device/${o.serial}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }));
      return full;
    });
  // Closed when nobody has read it for a while.
  s.timer = setInterval(() => {
    if (Date.now() - s.lastReadAt > LINGER_MS) {
      clearInterval(s.timer);
      client.end();
    }
  }, 30_000);
  s.timer.unref?.();
  return s;
}

export interface BambuOptions {
  host: string;
  serial: string;
  accessCode: string;
  port?: number;
  now: number;
  signal?: AbortSignal | undefined;
  /** How to open the stream (tests open a plain one to a fake broker). */
  open?: Opener;
  /** How long to wait for the first full report. */
  waitMs?: number;
}

export async function readBambu(o: BambuOptions): Promise<Reading> {
  const port = o.port ?? 8883;
  const key = `${o.host}:${port}|${o.serial}|${o.accessCode}`;
  let s = sessions.get(key);
  if (!s || s.client.isClosed) {
    s = open(key, { host: o.host, port, serial: o.serial, accessCode: o.accessCode, open: o.open ?? openTls, now: o.now });
    sessions.set(key, s);
  }
  s.lastReadAt = Date.now();
  if (!s.full) {
    const wait = o.waitMs ?? 8000;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        s.ready,
        new Promise((_, fail) => {
          timer = setTimeout(() => fail(new PrinterError('timeout', `${o.host} sent no report in ${Math.round(wait / 1000)} s (is the serial number right?)`)), wait);
        }),
        ...(o.signal ? [new Promise((_, fail) => o.signal!.addEventListener('abort', () => fail(new PrinterError('timeout', `${o.host} did not answer in time`)), { once: true }))] : []),
      ]);
    } catch (err) {
      sessions.delete(key);
      s.client.end();
      if (err instanceof PrinterError) throw err;
      const e = err as Error & { refused?: boolean; code?: string };
      if (e.refused) throw new PrinterError('auth', `${o.host} refused the access code (is LAN mode on, and Developer mode on recent firmware?)`);
      if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ENETUNREACH/.test(e.code ?? '')) throw new PrinterError('unreachable', `${o.host} can't be reached on port ${port} (${e.code})`);
      throw new PrinterError('unreachable', `${o.host}: ${e.message}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  if (s.client.isClosed && s.error) {
    sessions.delete(key);
    throw new PrinterError('unreachable', `${o.host} closed the connection: ${s.error.message}`);
  }
  return readingOf(s.state, o.now);
}

/** Closes every connection (tests, and when Kiosko stops the plugin). */
export function closeBambu(): void {
  for (const s of sessions.values()) {
    if (s.timer) clearInterval(s.timer);
    s.client.end();
  }
  sessions.clear();
}
