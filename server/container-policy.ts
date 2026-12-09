// Docker client proxy defaults can contain operator credentials. Both forms
// must be explicitly empty, including PID 1's environment, before user code runs.
export const PROXY_VARIABLES = ['HTTP_PROXY', 'HTTPS_PROXY', 'FTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'ftp_proxy', 'all_proxy', 'no_proxy'];
export function proxyEnvironmentArgs() { return PROXY_VARIABLES.flatMap(name => ['--env', `${name}=`]); }

// A Linux worker may opt into gVisor for user code. An unknown value fails
// closed instead of silently falling back to the host's default OCI runtime.
export function sandboxRuntimeArgs(value = process.env.COLLABORATION_SANDBOX_RUNTIME): string[] {
  if (value === undefined) return [];
  if (value !== 'runsc') throw new Error('COLLABORATION_SANDBOX_RUNTIME must be runsc.');
  return ['--runtime', 'runsc'];
}
