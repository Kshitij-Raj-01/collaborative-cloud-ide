import { expect, it } from 'vitest';
import { sandboxRuntimeArgs } from './container-policy';
import { dockerCreateArgs } from './docker';
import { environmentCreateArgs } from './environment-docker';

it('selects only the configured sandbox runtime and never silently falls back', () => {
  expect(sandboxRuntimeArgs(undefined)).toEqual([]);
  expect(sandboxRuntimeArgs('runsc')).toEqual(['--runtime', 'runsc']);
  for (const value of ['', 'runc', 'runsc --privileged', 'kata']) expect(() => sandboxRuntimeArgs(value)).toThrow('COLLABORATION_SANDBOX_RUNTIME');
});

it('applies the selected runtime to file jobs and project environments', () => {
  const previous = process.env.COLLABORATION_SANDBOX_RUNTIME;
  process.env.COLLABORATION_SANDBOX_RUNTIME = 'runsc';
  try {
    const file = dockerCreateArgs('coderoom-run-11111111-1111-1111-1111-111111111111', `sha256:${'a'.repeat(64)}`, '/safe/source', 'main.js', 'instance');
    const environment = environmentCreateArgs('coderoom-env-11111111-1111-1111-1111-111111111111', `sha256:${'a'.repeat(64)}`, '/safe/source', 'instance');
    for (const args of [file, environment]) expect(args.slice(args.indexOf('--runtime'), args.indexOf('--runtime') + 2)).toEqual(['--runtime', 'runsc']);
  } finally {
    if (previous === undefined) delete process.env.COLLABORATION_SANDBOX_RUNTIME;
    else process.env.COLLABORATION_SANDBOX_RUNTIME = previous;
  }
});
