import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const forwarded = process.argv.slice(2);
function run(args) {
  const result = spawnSync(process.execPath, [cli, 'test', ...args], { stdio: 'inherit', windowsHide: true, shell: false });
  if (result.error) console.error(result.error.message);
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
if (forwarded.some(arg => arg === '--shard' || arg.startsWith('--shard='))) {
  run(forwarded);
} else {
  let output = 'work/editor-browser-results'; const args = [];
  for (let i = 0; i < forwarded.length; i++) {
    const arg = forwarded[i];
    if (arg === '--output') {
      if (!forwarded[i + 1] || forwarded[i + 1].startsWith('--')) throw new Error('--output requires a directory.');
      output = forwarded[++i];
    } else if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length); if (!output) throw new Error('--output requires a directory.');
    } else args.push(arg);
  }
  // Each invocation starts fresh isolated services/data via playwright.config.ts.
  // Keep the real 32-workspace cap and preserve artifacts from both invocations.
  for (const index of [1, 2]) {
    console.log(`Editor browser shard ${index}/2`);
    run([...args, `--shard=${index}/2`, `--output=${resolve(output, `editor-shard-${index}`)}`]);
  }
}
