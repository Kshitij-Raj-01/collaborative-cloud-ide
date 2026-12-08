import { validateName } from './files';
import { nodeCheckCommand, reactCheckCommand } from './project-check';

export type DiagnosticLocation = { requestId: string; fileId: string; line: number; column: number };
export type ProjectDiagnostic = { projectId: string; path: string; line: number; column: number; code: string; message: string };

export function reactDiagnostics(command: string, output: string, projects: { id: string; name: string }[]): ProjectDiagnostic[] {
  const project = projects.find(item => command === reactCheckCommand(item.name));
  if (!project) return [];
  const found: ProjectDiagnostic[] = [];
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

export function nodeDiagnostics(command: string, output: string, projects: { id: string; name: string }[]): ProjectDiagnostic[] {
  const rows = output.split(/\r?\n/);
  const found: ProjectDiagnostic[] = [];
  for (let index = 0; index < rows.length && found.length < 20; index++) {
    const match = /^\/workspace\/([^\r\n]+):([1-9]\d*)$/.exec(rows[index]);
    if (!match || match[1].length > 300) continue;
    const project = projects.find(item => match[1].startsWith(`${item.name}/`));
    if (!project) continue;
    const path = match[1].slice(project.name.length + 1);
    const parts = path.split('/');
    try { if (parts.some(part => validateName(part) !== part)) continue; }
    catch { continue; }
    if (command !== nodeCheckCommand(project.name, path)) continue;
    const line = Number(match[2]);
    if (!Number.isSafeInteger(line)) continue;
    const caret = rows.slice(index + 1, index + 5).find(row => /^\s*\^\s*$/.test(row));
    const message = rows.slice(index + 1, index + 8).find(row => /^SyntaxError: .+/.test(row));
    if (!caret || !message) continue;
    const column = caret.indexOf('^') + 1;
    if (column < 1 || column > 10000) continue;
    found.push({ projectId: project.id, path, line, column, code: 'SyntaxError', message: message.slice('SyntaxError: '.length, 'SyntaxError: '.length + 240) });
  }
  return found;
}
