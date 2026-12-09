import { expect, it } from 'vitest';
import { AppManager } from './app-manager';
import { WorkspaceStore } from './workspaces';
import { initialTree } from '../src/workspace/files';
import { planProjectImport } from '../src/workspace/import';
import { projectTemplate } from '../src/workspace/project-templates';
import type { EnvironmentManager } from './environments';
import type { IdentityStore } from './identity';
import { workspaceSources } from '../src/workspace/source';
import { createHash } from 'node:crypto';

it('resolves a saved package script from the authorized project folder', () => {
  const store = new WorkspaceStore();
  const project = planProjectImport(initialTree(), { main: '' }, projectTemplate('node'), 'node-app');
  const room = store.import({ entries: project.tree.entries, contents: project.contents });
  const sources = workspaceSources(store.exportSnapshot(room));
  const digest = createHash('sha256');
  for (const item of [...sources].sort((a, b) => a.path.localeCompare(b.path))) digest.update(JSON.stringify([item.path, item.kind, createHash('sha256').update(item.data).digest('hex')]));
  let sourceHash = digest.digest('hex');
  const environments = { execution: () => ({ sourceHash }), status: () => ({ environment: { runtime: 'node' } }) } as unknown as EnvironmentManager;
  const app = new AppManager(store, environments, {} as IdentityStore, 5173);
  try {
    const folder = project.folderIds[0], info = app.projectInfo(room, folder);
    expect(info.scripts).toEqual(['cli', 'start']);
    expect(app.projectScript(room, folder, 'cli', 'generation')).toBe("cd '/workspace/node-app' && npm run cli");
    expect(() => app.projectScript(room, folder, 'cli;touch /tmp/unsafe', 'generation')).toThrow();
    expect(() => app.projectScript(room, 'not-a-project', 'cli', 'generation')).toThrow();
    sourceHash = 'stale';
    expect(() => app.projectScript(room, folder, 'cli', 'generation')).toThrow('Restart');
  } finally { app.shutdown(); }
});
