/**
 * Klipper printers, through Moonraker's HTTP API (what Mainsail and Fluidd
 * talk to; port 7125, or 80 behind their nginx).
 *
 * One query of Klipper's objects per read (`print_stats`, `virtual_sdcard`,
 * `display_status`, the extruder and the bed, `webhooks` for Klipper's own
 * state); the file's metadata (the slicer's time estimate and thumbnails)
 * once per file; the webcam list and the printer's name now and then; and
 * the last job of the history when a print is found already over, for when
 * it ended.
 */
import { getJson, num, PrinterError, type Conn, type Fetch } from '../http.ts';
import { cameraUrl, tempOf, type Reading, type Status } from './reading.ts';

interface Objects {
  print_stats?: { filename?: string; state?: string; message?: string; total_duration?: number; print_duration?: number; filament_used?: number; info?: { total_layer?: number | null; current_layer?: number | null } };
  virtual_sdcard?: { progress?: number; is_active?: boolean; file_path?: string | null };
  display_status?: { progress?: number; message?: string | null };
  extruder?: { temperature?: number; target?: number };
  heater_bed?: { temperature?: number; target?: number };
  webhooks?: { state?: string; state_message?: string };
}

export interface Metadata {
  estimated_time?: number;
  layer_count?: number;
  object_height?: number;
  layer_height?: number;
  first_layer_height?: number;
  print_start_time?: number | null;
  thumbnails?: { width?: number; height?: number; relative_path?: string; thumbnail_path?: string }[];
}

const QUERY = '/printer/objects/query?print_stats&virtual_sdcard&display_status&extruder&heater_bed&webhooks';

/** What is asked of a printer seldom, by printer: its name and webcam (10 min), and each file's metadata. */
interface Kept {
  name?: string;
  camera?: string;
  infoAt: number;
  meta: Map<string, Metadata | null>;
  ended: Map<string, number | null>;
}
const kept = new Map<string, Kept>();
const keptFor = (conn: Conn): Kept => {
  let k = kept.get(conn.base);
  if (!k) kept.set(conn.base, (k = { infoAt: -Infinity, meta: new Map(), ended: new Map() }));
  return k;
};

/** A file's path as Moonraker's file API wants it: each folder and the name encoded, the slashes kept. */
const filePath = (file: string) => file.split('/').map(encodeURIComponent).join('/');

/** The thumbnail to show: the biggest up to 400 px wide (slicers write 32, 300 and 400 px ones), as a path on the printer. */
export function thumbOf(file: string, meta: Metadata | null | undefined): string | undefined {
  const thumbs = (meta?.thumbnails ?? []).filter((t) => typeof (t.relative_path ?? t.thumbnail_path) === 'string');
  if (!thumbs.length) return undefined;
  const width = (t: (typeof thumbs)[number]) => num(t.width) ?? 0;
  const fit = thumbs.filter((t) => width(t) <= 400).sort((a, b) => width(b) - width(a))[0] ?? thumbs.sort((a, b) => width(a) - width(b))[0]!;
  const rel = (fit.relative_path ?? fit.thumbnail_path)!;
  // Relative to the file's folder.
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
  return `/server/files/gcodes/${filePath(`${dir}${rel}`)}`;
}

/** Klipper's words without its plumbing: "Error evaluating 'gcode_macro X:gcode': gcode.CommandError: " in front, the line break after. */
export const cleanMessage = (m: string) =>
  m
    .replace(/^Error evaluating '[^']*':\s*/, '')
    .replace(/^[\w.]*(Command)?Error:\s*/, '')
    .split('\n')[0]!
    .trim();

/** Klipper's state and the print's, in the panel's words. */
export function statusOf(o: Objects): Status {
  const klippy = o.webhooks?.state;
  if (klippy === 'shutdown' || klippy === 'error') return 'error';
  const s = o.print_stats?.state;
  switch (s) {
    case 'printing': {
      // Klipper counts printing time from the first plastic laid: before it, heating and homing.
      // A layer or some progress already says otherwise (a file that announces its layers).
      const laid = (num(o.print_stats?.filament_used) ?? 0) > 0 || (num(o.print_stats?.print_duration) ?? 0) > 0;
      const going = (num(o.print_stats?.info?.current_layer) ?? 0) >= 1 || (progressOf(o) ?? 0) >= 0.02;
      return laid || going ? 'printing' : 'preparing';
    }
    case 'paused':
      return 'paused';
    case 'complete':
      return 'finished';
    case 'cancelled':
      return 'cancelled';
    case 'error':
      return 'failed';
    default:
      return 'idle';
  }
}

/** Progress, 0..1: the slicer's own (M73, in display_status) when it gives one, else how far into the file. */
export function progressOf(o: Objects): number | undefined {
  const m73 = num(o.display_status?.progress);
  const file = num(o.virtual_sdcard?.progress);
  const p = m73 !== undefined && m73 > 0 ? m73 : file;
  return p === undefined ? undefined : Math.max(0, Math.min(1, p));
}

/**
 * Time left: the slicer's estimate less the time printed, when the file
 * has one (what Mainsail calls "slicer"); else extrapolated from progress
 * once it means something.
 */
/** Time spent printing, in seconds: Klipper's print_duration, or the whole time so far when it counts none (nothing extruded, a printer with no extruder). */
export function printedOf(o: Objects): number | undefined {
  const printed = num(o.print_stats?.print_duration);
  return printed !== undefined && printed > 0 ? printed : num(o.print_stats?.total_duration) ?? printed;
}

export function leftOf(o: Objects, meta: Metadata | null | undefined, progress: number | undefined): number | undefined {
  const printed = printedOf(o) ?? 0;
  const est = num(meta?.estimated_time);
  if (est !== undefined && est > 0) return Math.max(0, est - printed) * 1000;
  if (progress !== undefined && progress > 0.02 && printed > 0) return Math.max(0, printed / progress - printed) * 1000;
  return undefined;
}

export interface MoonrakerOptions {
  conn: Conn;
  signal?: AbortSignal | undefined;
  fetch?: Fetch;
  now: number;
}

export async function readMoonraker({ conn, signal, fetch: f, now }: MoonrakerOptions): Promise<Reading> {
  const k = keptFor(conn);
  const get = <T>(path: string) => getJson<{ result: T }>(conn, path, { signal }, f).then((r) => r.result);
  let objects: Objects;
  try {
    objects = (await get<{ status: Objects }>(QUERY)).status ?? {};
  } catch (err) {
    // Moonraker up, Klipper not (starting, or its service stopped): say Klipper's own words.
    if (err instanceof PrinterError && (err.problem === 'busy' || err.status === 500)) {
      const info = await get<{ klippy_state?: string; klippy_connected?: boolean }>('/server/info').catch(() => undefined);
      if (info) return { status: info.klippy_state === 'startup' ? 'offline' : 'error', message: info.klippy_state === 'startup' ? 'Klipper is starting' : `Klipper is ${info.klippy_state ?? 'not connected'}` };
    }
    throw err;
  }

  // Its name and webcam, now and then.
  if (now - k.infoAt > 10 * 60_000) {
    k.infoAt = now;
    const [info, cams] = await Promise.all([
      get<{ hostname?: string }>('/printer/info').catch(() => undefined),
      get<{ webcams?: { enabled?: boolean; snapshot_url?: string }[] }>('/server/webcams/list').catch(() => undefined),
    ]);
    if (info?.hostname) k.name = info.hostname;
    const cam = cams?.webcams?.find((c) => c.enabled !== false && c.snapshot_url);
    k.camera = cam ? cameraUrl(conn.base, cam.snapshot_url) : undefined;
  }

  const status = statusOf(objects);
  const ps = objects.print_stats ?? {};
  const file = typeof ps.filename === 'string' ? ps.filename : '';
  const reading: Reading = {
    status,
    ...(k.name ? { name: k.name } : {}),
    ...(k.camera ? { camera: k.camera } : {}),
    ...withTemps(objects),
  };
  if (status === 'error') {
    const why = objects.webhooks?.state_message?.split('\n')[0]?.trim();
    if (why) reading.message = why;
  } else if (status === 'failed' && ps.message) reading.message = cleanMessage(ps.message);

  if (file && status !== 'idle' && status !== 'error') {
    // The file's metadata, once: the slicer's estimate, its layers, its thumbnail.
    if (!k.meta.has(file)) {
      k.meta.set(file, await get<Metadata>(`/server/files/metadata?filename=${encodeURIComponent(file)}`).catch(() => null));
      if (k.meta.size > 20) k.meta.delete(k.meta.keys().next().value!);
    }
    const meta = k.meta.get(file);
    const progress = status === 'finished' ? 1 : progressOf(objects);
    const printed = printedOf(objects);
    const layers = num(ps.info?.total_layer) ?? num(meta?.layer_count);
    const layer = num(ps.info?.current_layer);
    const left = status === 'finished' ? 0 : leftOf(objects, meta, progress);
    const started = num(meta?.print_start_time);
    reading.job = {
      file,
      ...(progress !== undefined ? { progress } : {}),
      ...(printed !== undefined ? { elapsedMs: printed * 1000 } : {}),
      ...(left !== undefined ? { leftMs: left } : {}),
      ...(layers ? { layers } : {}),
      ...(layers && layer !== undefined ? { layer: Math.min(layer, layers) } : {}),
      ...(started ? { startedAt: started * 1000 } : num(ps.total_duration) !== undefined ? { startedAt: now - num(ps.total_duration)! * 1000 } : {}),
    };
    const thumb = thumbOf(file, meta);
    if (thumb) reading.thumb = thumb;
    // Over already when first seen: the history says when it ended.
    if (status === 'finished' || status === 'cancelled' || status === 'failed') {
      if (!k.ended.has(file)) {
        const last = await get<{ jobs?: { filename?: string; end_time?: number | null }[] }>('/server/history/list?limit=1&order=desc').catch(() => undefined);
        const job = last?.jobs?.[0];
        k.ended.set(file, job?.filename === file && num(job.end_time) ? num(job.end_time)! * 1000 : null);
      }
      const ended = k.ended.get(file);
      if (ended) reading.job.endedAt = ended;
    } else k.ended.delete(file);
  }
  return reading;
}

function withTemps(o: Objects): Pick<Reading, 'nozzle' | 'bed'> {
  const nozzle = tempOf(o.extruder?.temperature, o.extruder?.target);
  const bed = tempOf(o.heater_bed?.temperature, o.heater_bed?.target);
  return { ...(nozzle ? { nozzle } : {}), ...(bed ? { bed } : {}) };
}

/** Forgets what was kept of every printer (tests). */
export function forgetMoonraker(): void {
  kept.clear();
}
