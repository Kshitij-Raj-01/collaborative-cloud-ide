import { describe, expect, it } from 'vitest';
import { initialTree } from './files';
import { planProjectImport } from './import';
import { projectTemplate } from './project-templates';

describe('built-in project templates', () => {
  for (const kind of ['node', 'react'] as const) it(`creates a valid, isolated ${kind} project`, () => {
    const files = projectTemplate(kind);
    const paths = new Set(files.map(item => item.path));
    expect(paths.size).toBe(files.length);
    expect(paths.has('package.json')).toBe(true);
    const packageFile = JSON.parse(files.find(item => item.path === 'package.json')!.text);
    expect(packageFile.scripts).toHaveProperty(kind === 'node' ? 'start' : 'dev');
    const tree = initialTree();
    const created = planProjectImport(tree, { main: 'keep this file' }, files, `${kind}-app`);
    expect(created.contents.main).toBe('keep this file');
    expect(created.tree.entries.filter(item => !item.deleted && item.kind === 'file')).toHaveLength(files.length + 1);
    expect(created.folderIds).toHaveLength(2);
  });

  it('contains a React entry and a runnable Node program without shell setup commands', () => {
    const react = projectTemplate('react');
    expect(react.find(item => item.path === 'index.html')?.text).toContain('/src/main.tsx');
    expect(react.find(item => item.path === 'src/main.tsx')?.text).toContain('createRoot');
    expect(projectTemplate('node').find(item => item.path === 'src/index.js')?.text).toContain('console.log');
    expect(projectTemplate('node').find(item => item.path === 'src/server.js')?.text).toContain('createServer');
  });
});
