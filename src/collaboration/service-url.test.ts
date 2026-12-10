import { expect, it } from 'vitest';
import { serviceUrl } from './service-url';

it('uses same-host secure sync in deployment and loopback sync in local development', () => {
  expect(serviceUrl(undefined, { protocol: 'https:', host: 'ide.example.com', hostname: 'ide.example.com' })).toBe('wss://ide.example.com/sync');
  expect(serviceUrl(undefined, { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' })).toBe('ws://localhost:1234');
  expect(serviceUrl('wss://sync.example.com/ws', { protocol: 'https:', host: 'ide.example.com', hostname: 'ide.example.com' })).toBe('wss://sync.example.com/ws');
});
