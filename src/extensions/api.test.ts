import { expect, it } from 'vitest';
import { bundledExtensions } from './bundled';
import { extensionActions, loadEnabledExtensions } from './api';

it('contributes only enabled commands and checks file support', () => {
  const input = { path: 'main.ts', text: 'answer', selection: { start: 0, end: 6 } };
  const edits: unknown[] = [];
  expect(extensionActions(bundledExtensions, [], input, edit => edits.push(edit))).toHaveLength(0);
  const actions = extensionActions(bundledExtensions, ['js-tools'], input, edit => edits.push(edit));
  expect(actions).toHaveLength(1); expect(actions[0].enabled).toBe(true); actions[0].run();
  expect(edits).toEqual([{ start: 0, end: 6, text: 'console.log(answer);' }]);
  expect(extensionActions(bundledExtensions, ['js-tools'], { ...input, path: 'notes.md' }, () => {})[0].enabled).toBe(false);
});

it('filters unknown persisted extension IDs and invalid state', () => {
  expect(loadEnabledExtensions({ getItem: () => '["text-tools","unknown"]' }, bundledExtensions)).toEqual(['text-tools']);
  expect(loadEnabledExtensions({ getItem: () => '{' }, bundledExtensions)).toEqual([]);
});
