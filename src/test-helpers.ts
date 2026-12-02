/**
 * Fakes for the tests: the answers recorded from real servers (src/fixtures,
 * see scripts/capture-*.ts) served by a `fetch` that also keeps what was asked.
 */
import { readFileSync } from 'node:fs';
import type { Fetch } from './http.ts';

export const fixtureText = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
/** A recorded answer: its status and body. */
export const recorded = (name: string): { status: number; body: string } => JSON.parse(fixtureText(name)) as { status: number; body: string };

export function answer(body: string | Buffer, status = 200, contentType = 'application/json'): Response {
  return new Response(new Uint8Array(typeof body === 'string' ? Buffer.from(body) : body), { status, headers: { 'content-type': contentType } });
}

/** A `fetch` answering by path (and query) from `routes`, recording each request; unknown paths are 404. */
export function fakeFetch(routes: Record<string, () => Response>) {
  const asked: { url: URL; headers: Record<string, string> }[] = [];
  const fetch: Fetch = async (input, init) => {
    const url = new URL(String(input));
    asked.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])) });
    const route = routes[`${url.pathname}${url.search}`] ?? routes[url.pathname];
    return route ? route() : answer('{"error":"not found"}', 404);
  };
  return { fetch, asked };
}

/** A recorded answer as a route. */
export const from = (name: string) => () => {
  const r = recorded(name);
  return answer(r.body, r.status);
};

/** What `fetch` throws when nothing listens. */
export const refused = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 192.0.2.1:80'), { code: 'ECONNREFUSED' }) });
