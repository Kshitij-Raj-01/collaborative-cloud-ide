import { isIP } from 'node:net';

// A remote sync listener may bind only to an explicitly selected private
// tunnel address. The default stays on loopback for local development.
export function syncListenAddress(value: string | undefined, remoteReplica: boolean): string {
  if (value === undefined) return '127.0.0.1';
  if (!remoteReplica || isIP(value) !== 4) throw new Error('COLLABORATION_LISTEN_ADDRESS requires a remote replica and a private IPv4 address.');
  const [first, second] = value.split('.').map(Number);
  const privateAddress = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) || (first === 100 && second >= 64 && second <= 127);
  if (!privateAddress) throw new Error('COLLABORATION_LISTEN_ADDRESS must be a private tunnel address.');
  return value;
}
