// Docker client proxy defaults can contain operator credentials. Both forms
// must be explicitly empty, including PID 1's environment, before user code runs.
export const PROXY_VARIABLES = ['HTTP_PROXY', 'HTTPS_PROXY', 'FTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'ftp_proxy', 'all_proxy', 'no_proxy'];
export function proxyEnvironmentArgs() { return PROXY_VARIABLES.flatMap(name => ['--env', `${name}=`]); }
