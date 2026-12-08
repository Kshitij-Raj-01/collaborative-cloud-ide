import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const forwarded = process.argv.slice(2);
function run(args) {
  const result = spawnSync(process.execPath, [cli, 'test', '--config', 'playwright.auth.config.ts', ...args], { stdio: 'inherit', windowsHide: true, shell: false });
  if (result.error) console.error(result.error.message);
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}

if (forwarded.some(arg => arg === '--shard' || arg.startsWith('--shard='))) run(forwarded);
else {
  let output = 'work/auth-browser-results'; const args = [];
  for (let index = 0; index < forwarded.length; index++) {
    const arg = forwarded[index];
    if (arg === '--output') {
      if (!forwarded[index + 1] || forwarded[index + 1].startsWith('--')) throw new Error('--output requires a directory.');
      output = forwarded[++index];
    } else if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length); if (!output) throw new Error('--output requires a directory.');
    } else args.push(arg);
  }
  // Every invocation gets new isolated services and auth storage. This keeps
  // real local sign-in throttling enabled while tests create many accounts.
  for (const index of [1, 2, 3]) {
    console.log(`Auth browser shard ${index}/3`);
    run([...args, `--shard=${index}/3`, `--output=${resolve(output, `auth-shard-${index}`)}`]);
  }
}
