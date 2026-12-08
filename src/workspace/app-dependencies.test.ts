import { expect, it } from 'vitest';
import { dependencyPlan } from '../../server/app-dependencies';
import type { SourceEntry } from './source';

const source = (path: string, value: object): SourceEntry => ({ id: path, path, kind: 'file', data: new TextEncoder().encode(JSON.stringify(value)) });

it('skips fixed React packages and prepares additional npm registry dependencies', () => {
  const fixed = source('app/package.json', { dependencies: { react: '19.3.1', 'react-dom': '19.3.1' }, devDependencies: { vite: '8.4.0', typescript: '7.0.2', '@vitejs/plugin-react': '6.3.0', '@types/react': '19.3.3', '@types/react-dom': '19.3.0' } });
  expect(dependencyPlan([fixed], 'react')).toBeNull();
  const extra = source('app/package.json', { dependencies: { react: '19.3.1', 'react-dom': '19.3.1', 'is-number': '7.0.0' }, devDependencies: { vite: '8.4.0', typescript: '7.0.2', '@vitejs/plugin-react': '6.3.0' } });
  const plan = dependencyPlan([extra], 'react');
  expect(plan?.volume).toMatch(/^coderoom-deps-[a-f0-9]{40}$/);
  expect(JSON.parse(plan!.manifest).dependencies['is-number']).toBe('7.0.0');
  expect(dependencyPlan([extra], 'node')?.hash).toBe(plan?.hash);
});

it('refuses local, remote and conflicting package specifications', () => {
  for (const spec of ['file:../secret', 'git+https://example.test/repo', 'latest', '*']) {
    expect(() => dependencyPlan([source('app/package.json', { dependencies: { example: spec } })], 'node')).toThrow('npm registry');
  }
  expect(() => dependencyPlan([source('one/package.json', { dependencies: { example: '1.0.0' } }), source('two/package.json', { dependencies: { example: '2.0.0' } })], 'node')).toThrow('Conflicting');
});
