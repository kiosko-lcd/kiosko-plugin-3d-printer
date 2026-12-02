/**
 * The pictures the widgets paint, decoded in their `fetch` (never in
 * `render`): the model's thumbnail the source keeps in the cache folder,
 * and the webcam's snapshot, asked for each time.
 */
import { readFile } from 'node:fs/promises';
import type { CanvasApi, Image } from '@kiosko/sdk';
import { authFor } from './camera-auth.ts';
import { hostOf, PrinterError, type Fetch } from './http.ts';
import type { Thumb } from './types.ts';
import { AGENT } from './version.ts';

const thumbs = new Map<string, Promise<Image>>();

/** The model's thumbnail, decoded once per picture for every tile. */
export function loadThumb(canvas: Pick<CanvasApi, 'loadImage'>, thumb: Thumb): Promise<Image> {
  let p = thumbs.get(thumb.key);
  if (!p) {
    p = readFile(thumb.file).then((b) => canvas.loadImage(b));
    p.catch(() => thumbs.delete(thumb.key));
    if (thumbs.size > 8) thumbs.delete(thumbs.keys().next().value!);
    thumbs.set(thumb.key, p);
  }
  return p;
}

/** Largest snapshot read: a 4K webcam's JPEG is well under this. */
const MAX_SNAPSHOT = 8 * 1024 * 1024;

/** One snapshot of the webcam, decoded; shrunk to `size` when Kiosko can do it in another thread. */
export async function loadSnapshot(canvas: CanvasApi, url: string, o: { signal?: AbortSignal; size?: { width: number; height: number }; fetch?: Fetch } = {}): Promise<Image> {
  const where = hostOf(url);
  const auth = authFor(url);
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(url, { headers: { 'User-Agent': AGENT, Accept: 'image/jpeg,image/*', ...(auth ? { Authorization: auth } : {}) }, ...(o.signal ? { signal: o.signal } : {}) });
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw new PrinterError('timeout', `the camera at ${where} did not answer in time`);
    throw new PrinterError('unreachable', `the camera at ${where} can't be reached${e?.cause?.code ? ` (${e.cause.code})` : ''}`);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new PrinterError(res.status === 401 || res.status === 403 ? 'auth' : 'status', `the camera at ${where} answered HTTP ${res.status}`, res.status);
  }
  const type = res.headers.get('content-type') ?? '';
  if (/multipart\/x-mixed-replace/i.test(type)) {
    await res.body?.cancel().catch(() => undefined);
    throw new PrinterError('answer', `${where} sends a video stream, not a picture: use the snapshot address (?action=snapshot)`);
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_SNAPSHOT) throw new PrinterError('answer', `the camera at ${where} sent ${body.length} bytes`);
  if (o.size && canvas.loadImageScaled) return canvas.loadImageScaled(body, { ...o.size, fit: 'cover' });
  return canvas.loadImage(body);
}
