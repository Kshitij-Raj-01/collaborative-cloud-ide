import { spawnSync } from 'node:child_process';
import { RUNTIME_IMAGE, PYTHON_RUNTIME_IMAGE } from '../src/workspace/run.ts';
for (const image of [RUNTIME_IMAGE, PYTHON_RUNTIME_IMAGE]) {
  console.log(`Preparing ${image}`);
  const result = spawnSync(process.platform === 'win32' ? 'docker.exe' : 'docker', ['pull', image], { stdio: 'inherit', windowsHide: true, shell: false });
  if (result.error) console.error('Start Docker Desktop and install the Docker CLI before retrying.');
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
