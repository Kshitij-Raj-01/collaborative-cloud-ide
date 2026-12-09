// A single browser origin keeps API cookies, document sync and the editor on
// the same site. The reverse proxy forwards only to the loopback control port.
export function publicOrigin(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid COLLABORATION_PUBLIC_ORIGIN.'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash || url.origin !== value) {
    throw new Error('COLLABORATION_PUBLIC_ORIGIN must be an HTTPS origin without a path or port.');
  }
  return url.origin;
}
