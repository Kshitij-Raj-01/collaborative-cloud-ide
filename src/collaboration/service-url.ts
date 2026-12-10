// Production ingress serves the editor, API and WebSocket on one HTTPS host.
// Local development keeps its separate loopback control port.
export function serviceUrl(configured: string | undefined, page: Pick<Location, 'protocol' | 'host' | 'hostname'>): string {
  return configured || (page.protocol === 'https:' ? `wss://${page.host}/sync` : `ws://${page.hostname}:1234`);
}
