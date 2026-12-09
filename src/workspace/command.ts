export const TERMINAL_TIMEOUT_MS = 10 * 60 * 1000;
export const TERMINAL_IDLE_TIMEOUT_MS = 2 * 60 * 1000;
export const DEBUG_TIMEOUT_MS = 300000;
export const TERMINAL_INPUT_BYTES = 64 * 1024;
export const TERMINAL_MESSAGE_BYTES = 2048;
export const TERMINAL_INPUT_MESSAGES = 4096;
export const COMMAND_TIMEOUT_MS = 10000;
export const COMMAND_OUTPUT_BYTES = 64 * 1024;
export const PACKAGE_SCRIPT_TIMEOUT_MS = 2 * 60 * 1000;
export const PACKAGE_SCRIPT_OUTPUT_BYTES = 256 * 1024;
export const TERMINAL_OUTPUT_BYTES = 512 * 1024;
export type CommandStatus = 'preparing' | 'running' | 'stopping' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'output_limit' | 'interrupted';
export type CommandView = { interactive?: boolean; debug?: boolean; script?: boolean; inputBytes?: number; columns?: number; rows?: number; writable?: boolean; id: string; room: string; generation: string; sourceHash: string; command: string; status: CommandStatus; createdAt: string; finishedAt: string | null; exitCode: number | null; stdout: string; stderr: string; error: string };
// History polling omits captured output; load an older result only when selected.
export type CommandSummary = Omit<CommandView, 'stdout' | 'stderr' | 'error'>;
export const commandActive = (status: CommandStatus) => ['preparing', 'running', 'stopping'].includes(status);
