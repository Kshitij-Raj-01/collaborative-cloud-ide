import { expect, it } from 'vitest';
import { reactDiagnostics } from './diagnostics';
import { nodeCheckCommand, reactCheckCommand } from './project-check';

it('recognizes only validated React check output and quotes project names safely', () => {
  const project = { id: 'react-id', name: "react's-check" };
  const command = reactCheckCommand(project.name);
  expect(command).toContain("react'\\''s-check");
  expect(nodeCheckCommand(project.name, 'src/server.js')).toContain("react'\\''s-check/src/server.js");
  expect(reactDiagnostics(command, 'src/App.tsx(1,39): error TS2322: Type string is not assignable.\n../other.ts(1,1): error TS1234: Hidden.\n', [project])).toEqual([
    { projectId: project.id, path: 'src/App.tsx', line: 1, column: 39, code: 'TS2322', message: 'Type string is not assignable.' },
  ]);
  expect(reactDiagnostics('echo fake', 'src/App.tsx(1,39): error TS2322: Fake.', [project])).toEqual([]);
  expect(reactDiagnostics(command, 'src/App.tsx(0,1): error TS2322: Invalid.', [project])).toEqual([]);
});
