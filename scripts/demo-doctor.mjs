import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: npm run demo:doctor -- [--python] [--tests]\nChecks local demo prerequisites without installing packages or changing project data.');
  process.exit(0);
}
if (args.some(arg => !['--python', '--tests'].includes(arg)) || new Set(args).size !== args.length) {
  console.error('Use only the optional --python and --tests flags, once each.');
  process.exit(2);
}

let failures = 0;
function report(label, ok, action) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) { failures++; console.log(`      ${action}`); }
}
function command(file, arguments_, timeout = 10_000) {
  return spawnSync(file, arguments_, { encoding: 'utf8', windowsHide: true, shell: false, timeout });
}

const major = Number(process.versions.node.split('.')[0]);
report(`Node.js ${process.versions.node}`, major === 24, 'Install Node.js 24, then reopen the terminal.');
if (major !== 24) process.exit(1);

let dependenciesReady = false;
try {
  await import('concurrently');
  dependenciesReady = true;
  report('Project packages', true);
} catch {
  report('Project packages', false, 'Run npm ci in the repository.');
}
if (args.includes('--tests') && dependenciesReady) {
  try {
    const { chromium } = await import('@playwright/test');
    report('Playwright Chromium', existsSync(chromium.executablePath()), 'Run npx playwright install chromium before automated browser tests.');
  } catch {
    report('Playwright test package', false, 'Run npm ci in the repository.');
  }
}

if (dependenciesReady) {
  const ports = command(process.execPath, ['scripts/dev.mjs', '--check']);
  report('Development ports', !ports.error && ports.status === 0, 'Close another CodeRoom process or choose free COLLABORATION_WEB_PORT and COLLABORATION_PORT values.');
}

const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const info = command(docker, ['info', '--format', '{{.ServerVersion}}']);
const dockerReady = !info.error && info.status === 0 && Boolean(info.stdout.trim());
report('Docker engine', dockerReady, 'Start Docker Desktop and check that the Docker CLI can reach its engine.');
if (dockerReady) {
  const { RUNTIME_IMAGE, REACT_RUNTIME_IMAGE, PYTHON_RUNTIME_IMAGE } = await import('../src/workspace/run.ts');
  for (const [label, image, action] of [
    ['Node runtime image', RUNTIME_IMAGE, 'Run npm run runtime:setup.'],
    ['React runtime image', REACT_RUNTIME_IMAGE, 'Run npm run runtime:setup -- --react.'],
    ...(args.includes('--python') ? [['Python runtime image', PYTHON_RUNTIME_IMAGE, 'Run npm run runtime:setup -- --python.']] : []),
  ]) {
    const inspected = command(docker, ['image', 'inspect', '--format', '{{.Id}}', image]);
    report(`${label} (${image})`, !inspected.error && inspected.status === 0 && /^sha256:[a-f0-9]{64}$/.test(inspected.stdout.trim()), action);
  }
}

console.log(failures ? `\n${failures} prerequisite${failures === 1 ? '' : 's'} need attention.` : '\nLocal demo prerequisites are ready.');
if (failures) process.exitCode = 1;
