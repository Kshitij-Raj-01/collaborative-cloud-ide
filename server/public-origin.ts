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

export function previewDomain(value: string | undefined, browserOrigin: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const labels = value.split('.');
  if (!browserOrigin || labels.length < 2 || labels.some(label => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) throw new Error('Invalid COLLABORATION_PREVIEW_DOMAIN.');
  const editorHost = new URL(browserOrigin).hostname;
  if (!editorHost.endsWith(`.${value}`) || editorHost.slice(0, -value.length - 1).includes('.')) throw new Error('Preview domain must be the editor host parent domain.');
  return value;
}
