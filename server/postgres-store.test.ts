import { expect, it } from 'vitest';
import { postgresUrl } from './postgres-store';

it('requires a PostgreSQL URL and verified TLS outside loopback', () => {
  expect(postgresUrl('postgresql://user:secret@127.0.0.1:5432/coderoom').ssl).toBe(false);
  expect(postgresUrl('postgresql://user:secret@db.example.com/coderoom').ssl).toEqual({ rejectUnauthorized: true });
  for (const value of [undefined, 'http://db.example.com/coderoom', 'postgresql://db.example.com/', 'postgresql://db.example.com/coderoom?sslmode=disable']) expect(() => postgresUrl(value)).toThrow();
});
