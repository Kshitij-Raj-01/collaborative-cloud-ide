import { expect, it } from 'vitest';
import { publicOrigin } from './public-origin';

it('accepts a single HTTPS browser origin for the reverse proxy', () => {
  expect(publicOrigin(undefined)).toBeUndefined();
  expect(publicOrigin('https://ide.kshitij-raj.tech')).toBe('https://ide.kshitij-raj.tech');
});

it('rejects origins that could weaken cookie or callback routing', () => {
  for (const value of ['http://ide.example.com', 'https://ide.example.com:8443', 'https://ide.example.com/path', 'https://user@ide.example.com', 'https://ide.example.com?x=1', 'https://ide.example.com/', 'not-a-url']) {
    expect(() => publicOrigin(value)).toThrow('COLLABORATION_PUBLIC_ORIGIN');
  }
});
