/**
 * Talking to a printer's web API: the address the user typed made into a
 * base, and one request with what can go wrong said in words.
 *
 * Plain `fetch` rather than the SDK's `createHttp`: a printer is a box on
 * the desk, not a service with rate limits, and a 409 from OctoPrint ("the
 * printer is not connected") is an answer, not a host to leave alone.
 *
 * Secrets (an API key, a password in the address) live in the source's
 * options and in the headers of a request, never in data, logs or errors.
 */
import { AGENT } from './version.ts';

export type Fetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Where a printer's API is, and the headers it wants. */
export interface Conn {
  /** `http://voron.local`, `http://octopi.local/octoprint`: no trailing slash. */
  base: string;
  headers: Record<string, string>;
}

/** Why a request failed, in a word: what the tile and Settings → Data sources say. */
export type Problem = 'unreachable' | 'timeout' | 'auth' | 'notfound' | 'busy' | 'answer' | 'status';

export class PrinterError extends Error {
  readonly problem: Problem;
  readonly status?: number;
  constructor(problem: Problem, message: string, status?: number) {
    super(message);
    this.name = 'PrinterError';
    this.problem = problem;
    if (status !== undefined) this.status = status;
  }
}

/**
 * The base of a printer's address, or undefined if it isn't one. Accepts a
 * bare host (`voron.local`, `192.168.1.40:7125`), an address with a path
 * (OctoPrint behind `/octoprint`) and the page of a web interface pasted
 * whole (Mainsail's and Fluidd's `/#/…`, OctoPrint's `/?…`): only the
 * origin and the path are kept. A user and password written in it become
 * basic auth (`fetch` refuses addresses with credentials).
 */
export function connOf(url: string, headers: Record<string, string> = {}): Conn | undefined {
  let raw = url.trim();
  if (!raw) return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  const out: Record<string, string> = { ...headers };
  if (u.username) out.Authorization = `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}`;
  u.username = '';
  u.password = '';
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(api|server|printer)(\/.*)?$/i, '');
  return { base: `${u.origin}${path}`, headers: out };
}

/** `voron.local`: a printer named in messages, without credentials. */
export function hostOf(c: Pick<Conn, 'base'> | string): string {
  try {
    return new URL(typeof c === 'string' ? c : c.base).host;
  } catch {
    return typeof c === 'string' ? c : c.base;
  }
}

/** The address of `path` (`/api/job`, or a whole URL the printer gave) on a printer. */
export function urlOf(conn: Conn, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${conn.base}${path.startsWith('/') ? '' : '/'}${path}`;
}

function failureOf(err: unknown, where: string): PrinterError {
  if (err instanceof PrinterError) return err;
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return new PrinterError('timeout', `${where} did not answer in time`);
  const code = e?.cause?.code ?? '';
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ECONNRESET|ETIMEDOUT|UND_ERR/.test(code) || e?.message === 'fetch failed') {
    return new PrinterError('unreachable', `${where} can't be reached${code ? ` (${code})` : ''}`);
  }
  return new PrinterError('unreachable', `${where}: ${e?.message ?? String(err)}`);
}

export interface GetOptions {
  signal?: AbortSignal | undefined;
  /** Largest answer read; more is an error (a printer never sends megabytes of JSON). */
  maxBytes?: number;
  /** Extra headers, on top of the connection's. */
  headers?: Record<string, string>;
  method?: 'GET' | 'POST';
}

/** The body of a GET, as bytes, or a `PrinterError` saying what went wrong. */
export async function getBytes(conn: Conn, path: string, o: GetOptions = {}, fetcher: Fetch = fetch): Promise<{ body: Buffer; type: string }> {
  const url = urlOf(conn, path);
  const where = hostOf(url);
  let res: Response;
  try {
    res = await fetcher(url, { method: o.method ?? 'GET', headers: { 'User-Agent': AGENT, ...conn.headers, ...o.headers }, ...(o.signal ? { signal: o.signal } : {}) });
  } catch (err) {
    throw failureOf(err, where);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 401 || res.status === 403) throw new PrinterError('auth', `${where} refused the key (HTTP ${res.status})`, res.status);
    if (res.status === 404) throw new PrinterError('notfound', `${where} has no ${new URL(url).pathname} (HTTP 404)`, res.status);
    if (res.status === 409 || res.status === 503) throw new PrinterError('busy', `${where} answered HTTP ${res.status}`, res.status);
    throw new PrinterError('status', `${where} answered HTTP ${res.status}`, res.status);
  }
  const max = o.maxBytes ?? 2 * 1024 * 1024;
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new PrinterError('answer', `${where} sent ${declared} bytes, more than the ${max} expected`);
  }
  let body: Buffer;
  try {
    body = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    throw failureOf(err, where);
  }
  if (body.length > max) throw new PrinterError('answer', `${where} sent more than the ${max} bytes expected`);
  return { body, type: res.headers.get('content-type') ?? '' };
}

/** The JSON of a GET. */
export async function getJson<T>(conn: Conn, path: string, o: GetOptions = {}, fetcher: Fetch = fetch): Promise<T> {
  const { body } = await getBytes(conn, path, { maxBytes: 512 * 1024, ...o }, fetcher);
  try {
    return JSON.parse(body.toString('utf8')) as T;
  } catch {
    throw new PrinterError('answer', `${hostOf(urlOf(conn, path))} did not answer JSON at ${path.split('?')[0]}`);
  }
}

/** A finite number, or undefined. */
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** A file's name as the panel shows it: no folders, no `.gcode` / `.gcode.3mf` / `.bgcode`. */
export function jobName(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.(gcode\.3mf|3mf|gcode|gco|g|bgcode)$/i, '') || base;
}
