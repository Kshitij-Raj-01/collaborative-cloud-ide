import { expect, it } from 'vitest';
import { packageScriptCommand, packageScriptNames } from './project-check';

it('lists only bounded package script names and builds a quoted project command', () => {
  const scripts = packageScriptNames({ scripts: { test: 'node test.js', 'build:prod': 'vite build', 'unsafe;rm': 'x', empty: '', huge: 'x'.repeat(2049) } });
  expect(scripts).toEqual(['build:prod', 'test']);
  expect(packageScriptCommand("my project's code", 'build:prod')).toBe("cd '/workspace/my project'\\''s code' && npm run build:prod");
  expect(packageScriptCommand('react-app', 'build', true)).toBe("cd '/workspace/react-app' && npm run build -- --configLoader native --outDir /tmp/coderoom-build --emptyOutDir");
  expect(packageScriptCommand('react-app', 'dev', true)).toBe("cd '/workspace/react-app' && npm run dev");
  expect(() => packageScriptCommand('project', 'test;rm')).toThrow();
  expect(() => packageScriptCommand('../other', 'test')).toThrow();
});
