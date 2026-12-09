import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanguageSession, LanguageManager } from './language';

it('gets a TypeScript completion through the real LSP process', async () => {
  const root = mkdtempSync(join(tmpdir(), 'coderoom-lsp-'));
  const session = new LanguageSession('sample', root);
  const text = 'const greeting = "hello";\ngree';
  try {
    const results = await session.complete('main.ts', text, text.length, [{ id: 'main', path: 'main.ts', kind: 'file', data: new TextEncoder().encode(text) }]);
    expect(results.some(item => item.label === 'greeting')).toBe(true);
  } finally { await session.dispose(); rmSync(root, { recursive: true, force: true }); }
}, 20000);

it('serializes simultaneous suggestions for one shared workspace', async () => {
  const manager = new LanguageManager(), room = `test-${Date.now()}`;
  const text = 'const greeting = 1;\ngree';
  const files = [{ id: 'main', path: 'main.ts', kind: 'file' as const, data: new TextEncoder().encode(text) }];
  try {
    const results = await Promise.all([manager.complete(room, 'main.ts', text, text.length, files), manager.complete(room, 'main.ts', text, text.length, files)]);
    expect(results.every(items => items.some(item => item.label === 'greeting'))).toBe(true);
  } finally { manager.shutdown(); }
}, 20000);
