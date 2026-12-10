import { expect, it } from 'vitest';
import { publicOrigin, previewDomain } from './public-origin';

it('accepts a single HTTPS browser origin for the reverse proxy', () => {
  expect(publicOrigin(undefined)).toBeUndefined();
  expect(publicOrigin('https://ide.kshitij-raj.tech')).toBe('https://ide.kshitij-raj.tech');
});

it('requires a valid one-level preview domain beside the editor host', () => {
  expect(previewDomain('kshitij-raj.tech', 'https://ide.kshitij-raj.tech')).toBe('kshitij-raj.tech');
  for (const value of ['kshitij-raj.tech.evil', 'kshitij-raj..tech', '-bad.tech', 'tech']) expect(() => previewDomain(value, 'https://ide.kshitij-raj.tech')).toThrow();
  expect(() => previewDomain('kshitij-raj.tech', undefined)).toThrow();
  expect(() => previewDomain('kshitij-raj.tech', 'https://nested.ide.kshitij-raj.tech')).toThrow();
});

it('rejects origins that could weaken cookie or callback routing', () => {
  for (const value of ['http://ide.example.com', 'https://ide.example.com:8443', 'https://ide.example.com/path', 'https://user@ide.example.com', 'https://ide.example.com?x=1', 'https://ide.example.com/', 'not-a-url']) {
    expect(() => publicOrigin(value)).toThrow('COLLABORATION_PUBLIC_ORIGIN');
  }
});
