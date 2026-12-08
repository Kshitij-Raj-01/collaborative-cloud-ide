import { expect, it } from 'vitest';
import { assertAiSafeInput } from '../../server/ai-secret-guard';

it('blocks private paths and recognizable credentials without echoing values', () => {
  for (const path of ['.env', 'app/.env.local', '.npmrc', 'id_rsa', 'keys/server.pem', 'config/service-account-prod.json']) {
    expect(() => assertAiSafeInput('Explain', [{ path, text: 'placeholder' }])).toThrow(/may contain credentials/);
  }
  const examples = [
    '-----BEGIN PRIVATE KEY-----',
    `AKIA${'A'.repeat(16)}`,
    `ghp_${'a'.repeat(36)}`,
    `github_pat_${'a'.repeat(36)}`,
    `sk-proj-${'a'.repeat(32)}`,
    `xoxb-${'1'.repeat(24)}`,
  ];
  for (const value of examples) {
    let error: Error | undefined;
    try { assertAiSafeInput('Explain', [{ path: 'src/main.ts', text: `const key = '${value}';` }]); } catch (reason) { error = reason as Error; }
    expect(error?.message).toMatch(/recognizable credential/);
    expect(error?.message).not.toContain(value);
    expect(() => assertAiSafeInput(`Explain ${value}`, [{ path: 'src/main.ts', text: 'safe' }])).toThrow(/request appears to contain/);
  }
});

it('allows ordinary source and placeholder values', () => {
  expect(() => assertAiSafeInput('Explain how this works', [{ path: 'src/main.ts', text: 'const key = process.env.API_KEY;\nexport const value = 1;' }])).not.toThrow();
});
