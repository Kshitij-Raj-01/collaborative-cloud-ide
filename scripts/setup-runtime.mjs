import { spawnSync } from 'node:child_process';
import { RUNTIME_IMAGE, PYTHON_RUNTIME_IMAGE, REACT_RUNTIME_IMAGE } from '../src/workspace/run.ts';

const usage = 'Usage: npm run runtime:setup -- [--node | --python | --react | --all] [--refresh]\nDefault: prepare Node only. React builds a fixed dependency image only when selected.';
let selected = 'node', explicit = false, refresh = false;
for (const arg of process.argv.slice(2)) {
  if (arg === '--help') { console.log(usage); process.exit(0); }
  if (arg === '--refresh' && !refresh) { refresh = true; continue; }
  if (['--node', '--python', '--react', '--all'].includes(arg) && !explicit) { selected = arg.slice(2); explicit = true; continue; }
  console.error(`Unknown or repeated option: ${arg}\n${usage}`); process.exit(2);
}

const docker = process.platform === 'win32' ? 'docker.exe' : 'docker';
const info = spawnSync(docker, ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', windowsHide: true, shell: false });
if (info.error || info.status !== 0) {
  console.error('Docker is unavailable. Start Docker Desktop and ensure the Docker CLI is installed.');
  process.exit(1);
}

const images = selected === 'all' ? [RUNTIME_IMAGE, PYTHON_RUNTIME_IMAGE] : [selected === 'python' ? PYTHON_RUNTIME_IMAGE : selected === 'react' ? REACT_RUNTIME_IMAGE : RUNTIME_IMAGE];
for (const image of images) {
  if (!refresh) {
    const local = spawnSync(docker, ['image', 'inspect', '--format', '{{.Id}}', image], { encoding: 'utf8', windowsHide: true, shell: false });
    if (local.error) { console.error('Could not inspect local Docker images.'); process.exit(1); }
    if (local.status === 0) {
      if (!/^sha256:[a-f0-9]{64}$/.test(local.stdout.trim())) { console.error(`Invalid local image ID for ${image}.`); process.exit(1); }
      console.log(`Using installed ${image}; no download needed.`);
      continue;
    }
    if (!/No such (?:image|object)/i.test(local.stderr)) {
      console.error(`Could not inspect ${image}: ${local.stderr.trim() || 'unknown Docker error'}`);
      process.exit(1);
    }
  }
  const localBuild = image === REACT_RUNTIME_IMAGE;
  console.log(`${localBuild ? 'Building' : 'Downloading'} ${image}${refresh ? ' (refresh requested)' : ''}…`);
  const result = spawnSync(docker, localBuild
    ? ['build', ...(refresh ? ['--no-cache', '--pull'] : []), '--tag', image, 'images/react']
    : ['pull', image], { stdio: 'inherit', windowsHide: true, shell: false });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
