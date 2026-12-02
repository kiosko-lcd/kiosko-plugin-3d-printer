/**
 * Printers driven by OctoPrint (OctoPi, a Raspberry Pi beside the printer),
 * through its REST API with an API key (OctoPrint → Settings → Application
 * Keys, or the user's own key).
 *
 * `/api/job` and `/api/printer` each read; the instance's name and webcam
 * (`/api/settings`) now and then; the model's thumbnail when a plugin that
 * extracts the slicer's (PrusaSlicer/Cura/Slicer Thumbnails) adds it to the
 * file's entry.
 *
 * OctoPrint doesn't say a print finished or was cancelled: it goes back to
 * "Operational" either way, with the file still selected. The source tells
 * them apart from what it saw before (state.ts); here a print at 100 % left
 * on "Operational" only says `idle` with its job.
 */
import { getJson, num, PrinterError, type Conn, type Fetch } from '../http.ts';
import { cameraUrl, tempOf, type Reading, type Status } from './reading.ts';

export interface JobAnswer {
  job?: { file?: { name?: string | null; display?: string | null; path?: string | null; origin?: string | null }; estimatedPrintTime?: number | null };
  progress?: { completion?: number | null; printTime?: number | null; printTimeLeft?: number | null };
  state?: string;
  error?: string;
}

export interface PrinterAnswer {
  temperature?: Record<string, { actual?: number | null; target?: number | null }>;
  state?: { text?: string; error?: string; flags?: Record<string, boolean> };
}

export interface FileEntry {
  /** OctoPrint 2.0's own thumbnails: `thumbnail`, and one per size (`thumbnail_300x300`). */
  refs?: Record<string, string>;
  /** What the thumbnail plugins of OctoPrint 1.x add (Slicer Thumbnails, PrusaSlicer Thumbnails). */
  thumbnail?: string;
}

/** The thumbnail of a file: the biggest up to 400 px wide OctoPrint 2.0 offers, its default one, or a plugin's. */
export function thumbOf(entry: FileEntry | undefined): string | null {
  const refs = entry?.refs ?? {};
  const sized = Object.entries(refs)
    .map(([k, v]) => ({ w: Number(/^thumbnail_(\d+)x\d+$/.exec(k)?.[1] ?? NaN), v }))
    .filter((t) => Number.isFinite(t.w) && typeof t.v === 'string');
  const fit = sized.filter((t) => t.w <= 400).sort((a, b) => b.w - a.w)[0] ?? sized.sort((a, b) => a.w - b.w)[0];
  const url = fit?.v ?? refs.thumbnail ?? entry?.thumbnail;
  return typeof url === 'string' && url ? url : null;
}

interface Kept {
  name?: string;
  camera?: string;
  infoAt: number;
  thumbs: Map<string, string | null>;
}
const kept = new Map<string, Kept>();
const keptFor = (conn: Conn): Kept => {
  let k = kept.get(conn.base);
  if (!k) kept.set(conn.base, (k = { infoAt: -Infinity, thumbs: new Map() }));
  return k;
};

/** OctoPrint's state, from the printer's flags (and the job's words when the printer isn't there). */
export function statusOf(job: JobAnswer, printer: PrinterAnswer | null): Status {
  const f = printer?.state?.flags;
  if (!printer || !f) {
    const s = (job.state ?? '').toLowerCase();
    if (s.startsWith('offline') || s === 'closed') return s.includes('error') ? 'error' : 'offline';
    if (s.startsWith('error')) return 'error';
    return 'offline';
  }
  if (f.error) return 'error';
  if (f.closedOrError) return 'offline';
  if (f.paused || f.pausing) return 'paused';
  if (f.cancelling) return 'printing';
  if (f.printing || f.finishing) {
    // Heating before the first layer, still in the file's first lines (completion is a percentage).
    const completion = num(job.progress?.completion) ?? 0;
    const below = (h: { actual?: number | null; target?: number | null } | undefined) => (num(h?.target) ?? 0) > 0 && (num(h?.actual) ?? 0) < (num(h?.target) ?? 0) - 5;
    return completion < 5 && (below(printer.temperature?.tool0) || below(printer.temperature?.bed)) ? 'preparing' : 'printing';
  }
  return 'idle';
}

export interface OctoPrintOptions {
  conn: Conn;
  signal?: AbortSignal | undefined;
  fetch?: Fetch;
  now: number;
}

export async function readOctoPrint({ conn, signal, fetch: f, now }: OctoPrintOptions): Promise<Reading> {
  const k = keptFor(conn);
  const get = <T>(path: string) => getJson<T>(conn, path, { signal }, f);
  const [job, printer] = await Promise.all([
    get<JobAnswer>('/api/job'),
    // 409: no printer connected to OctoPrint (it's off, or its cable out).
    get<PrinterAnswer>('/api/printer?exclude=sd').catch((err: unknown) => {
      if (err instanceof PrinterError && err.problem === 'busy') return null;
      throw err;
    }),
  ]);

  if (now - k.infoAt > 10 * 60_000) {
    k.infoAt = now;
    const settings = await get<{ appearance?: { name?: string }; webcam?: { webcamEnabled?: boolean; snapshotUrl?: string }; plugins?: { classicwebcam?: { snapshot?: string } } }>('/api/settings').catch(() => undefined);
    const name = settings?.appearance?.name?.trim();
    if (name) k.name = name;
    const snap = settings?.plugins?.classicwebcam?.snapshot || (settings?.webcam?.webcamEnabled !== false ? settings?.webcam?.snapshotUrl : undefined);
    k.camera = cameraUrl(conn.base, snap);
  }

  const status = statusOf(job, printer);
  const tool = tempOf(printer?.temperature?.tool0?.actual, printer?.temperature?.tool0?.target);
  const bed = tempOf(printer?.temperature?.bed?.actual, printer?.temperature?.bed?.target);
  const chamber = tempOf(printer?.temperature?.chamber?.actual, printer?.temperature?.chamber?.target);
  const reading: Reading = {
    status,
    ...(k.name ? { name: k.name } : {}),
    ...(k.camera ? { camera: k.camera } : {}),
    ...(tool ? { nozzle: tool } : {}),
    ...(bed ? { bed } : {}),
    ...(chamber ? { chamber } : {}),
  };
  if (status === 'error') {
    const why = (printer?.state?.error || job.error || printer?.state?.text || job.state || '').replace(/^(Offline after error|Error):?\s*/i, '').trim();
    if (why) reading.message = why;
  }

  const file = job.job?.file;
  const path = file?.path ?? file?.name ?? '';
  if (path && status !== 'offline' && status !== 'error') {
    const completion = num(job.progress?.completion);
    const printed = num(job.progress?.printTime);
    // OctoPrint's estimate, or (before it has one) the time so far stretched to the whole.
    // A 0 left half-way is no estimate at all (a file OctoPrint's analysis got wrong).
    const estimate = num(job.progress?.printTimeLeft);
    const left = estimate !== undefined && !(estimate === 0 && (completion ?? 0) < 99) ? estimate : completion !== undefined && completion > 2 && printed ? printed / (completion / 100) - printed : undefined;
    reading.job = {
      file: file?.display || path,
      ...(completion !== undefined ? { progress: Math.max(0, Math.min(1, completion / 100)) } : {}),
      ...(printed !== undefined ? { elapsedMs: printed * 1000, startedAt: now - printed * 1000 } : {}),
      ...(left !== undefined ? { leftMs: left * 1000 } : {}),
    };
    // The thumbnail, from the file's entry, once per file (a plugin puts it there; most installs have one).
    const origin = file?.origin === 'sdcard' ? 'sdcard' : 'local';
    const key = `${origin}/${path}`;
    if (!k.thumbs.has(key)) {
      const entry = await get<FileEntry>(`/api/files/${origin}/${path.split('/').map(encodeURIComponent).join('/')}`).catch(() => undefined);
      k.thumbs.set(key, thumbOf(entry));
      if (k.thumbs.size > 20) k.thumbs.delete(k.thumbs.keys().next().value!);
    }
    const thumb = k.thumbs.get(key);
    if (thumb) reading.thumb = /^https?:/i.test(thumb) ? thumb : `/${thumb.replace(/^\/+/, '')}`;
  }
  return reading;
}

/** Forgets what was kept of every printer (tests). */
export function forgetOctoPrint(): void {
  kept.clear();
}
