/**
 * What one read of a printer gives, whatever it runs, before the source
 * adds what it remembers (when a print ended, that a print that vanished
 * was cancelled): see state.ts.
 */
import type { Temp } from '../types.ts';

export type Status = 'idle' | 'offline' | 'preparing' | 'printing' | 'paused' | 'finished' | 'cancelled' | 'failed' | 'error';

export interface Reading {
  /**
   * `failed`: the print stopped on an error; `error`: the printer itself is
   * in trouble (Klipper shut down, OctoPrint lost its board), whatever the
   * print; `offline`: the API answers but the printer behind it is off.
   */
  status: Status;
  /** The printer's own name for itself (its hostname, OctoPrint's title). */
  name?: string;
  message?: string;
  job?: {
    /** As the printer names it, folders and extension included. */
    file: string;
    progress?: number;
    startedAt?: number;
    elapsedMs?: number;
    leftMs?: number;
    layer?: number;
    layers?: number;
    /** When it ended, when the printer remembers it (Moonraker's history). */
    endedAt?: number;
  };
  nozzle?: Temp;
  bed?: Temp;
  chamber?: Temp;
  /** Where the model's thumbnail is, on the printer's API (a path or an address), when it has one. */
  thumb?: string;
  /** A webcam snapshot address, absolute. */
  camera?: string;
}

/** A temperature pair, when both are numbers. */
export function tempOf(now: unknown, target: unknown): Temp | undefined {
  const n = typeof now === 'number' && Number.isFinite(now) ? now : undefined;
  if (n === undefined) return undefined;
  const t = typeof target === 'number' && Number.isFinite(target) ? target : 0;
  return { now: Math.round(n * 10) / 10, target: Math.round(t * 10) / 10 };
}

/**
 * A webcam address the printer gave, made reachable from here. Relative
 * ones go on the printer's own host. One on `localhost` / `127.0.0.1` is
 * the printer's view of itself (OctoPrint's default
 * `http://127.0.0.1:8080/?action=snapshot`, crowsnest's): that port only
 * listens there, and OctoPi and MainsailOS publish it through their web
 * server under `/webcam/`, so that is where it is asked for.
 */
export function cameraUrl(printerBase: string, raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const origin = new URL(printerBase).origin;
  let u: URL;
  try {
    u = new URL(raw.trim(), `${origin}/`);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(u.hostname)) {
    const path = u.pathname.startsWith('/webcam') ? u.pathname : `/webcam${u.pathname}`;
    return `${origin}${path}${u.search}`;
  }
  return u.href;
}
