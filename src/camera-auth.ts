/**
 * Camera addresses travel in the printer's data without their credentials
 * (data reaches every screen, and may be logged); a user and password
 * written in the address the user typed (`http://me:pw@cam/snapshot`) stay
 * here, in this module's memory, for the camera widget's request.
 */
const auth = new Map<string, string>();

/** The address without credentials, after keeping them for `authFor`. Undefined for what isn't an http(s) address. */
export function rememberCamera(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  let s = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  const user = decodeURIComponent(u.username);
  const password = decodeURIComponent(u.password);
  u.username = '';
  u.password = '';
  const clean = u.href;
  if (user) auth.set(clean, `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`);
  else auth.delete(clean);
  return clean;
}

/** The Authorization header kept for a camera address, if any. */
export const authFor = (url: string): string | undefined => auth.get(url);
