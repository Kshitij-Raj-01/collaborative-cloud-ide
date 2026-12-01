import { spawnSync } from 'node:child_process';
const result = spawnSync(process.platform === 'win32' ? 'docker.exe' : 'docker', ['pull', 'node:24-alpine'], { stdio: 'inherit', windowsHide: true, shell: false });
if (result.error) console.error('Start Docker Desktop and install the Docker CLI before retrying.');
process.exit(result.status ?? 1);
