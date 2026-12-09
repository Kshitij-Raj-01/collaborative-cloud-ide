import { expect, it } from 'vitest';
import { syncListenAddress } from './cluster-network';

it('keeps local servers on loopback and allows an explicit private replica interface', () => {
  expect(syncListenAddress(undefined, false)).toBe('127.0.0.1');
  expect(syncListenAddress(undefined, true)).toBe('127.0.0.1');
  for (const address of ['10.8.0.2', '172.20.1.3', '192.168.1.8', '100.101.2.3']) expect(syncListenAddress(address, true)).toBe(address);
  for (const address of ['0.0.0.0', '127.0.0.1', '8.8.8.8', '169.254.1.1', '::1', 'not-an-address']) expect(() => syncListenAddress(address, true)).toThrow();
  expect(() => syncListenAddress('10.8.0.2', false)).toThrow();
});
