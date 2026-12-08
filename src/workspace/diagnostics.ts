import { validateName } from './files';
import { reactCheckCommand } from './project-check';

export type DiagnosticLocation = { requestId: string; fileId: string; line: number; column: number };
export type ReactDiagnostic = { projectId: string; path: string; line: number; column: number; code: string; message: string };

export function reactDiagnostics(command: string, output: string, projects: { id: string; name: string }[]): ReactDiagnostic[] {
  const project = projects.find(item => command === reactCheckCommand(item.name));
  if (!project) return [];
  const found: ReactDiagnostic[] = [];
  for (const row of output.split(/\r?\n/)) {
    if (found.length >= 20) break;
    const match = /^(.+)\(([1-9]\d*),([1-9]\d*)\): error (TS\d{4,5}): (.+)$/.exec(row);
    if (!match || match[1].length > 300) continue;
    const line = Number(match[2]), column = Number(match[3]);
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column)) continue;
    const parts = match[1].split('/');
    try { if (parts.some(part => validateName(part) !== part)) continue; }
    catch { continue; }
    found.push({ projectId: project.id, path: match[1], line, column, code: match[4], message: match[5].slice(0, 240) });
  }
  return found;
}
