export const COMMAND_TIMEOUT_MS = 10000;
export const COMMAND_OUTPUT_BYTES = 64 * 1024;
export type CommandStatus = 'preparing' | 'running' | 'stopping' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out' | 'output_limit' | 'interrupted';
export type CommandView = { writable?: boolean; id: string; room: string; generation: string; sourceHash: string; command: string; status: CommandStatus; createdAt: string; finishedAt: string | null; exitCode: number | null; stdout: string; stderr: string; error: string };
// History polling omits captured output; load an older result only when selected.
export type CommandSummary = Omit<CommandView, 'stdout' | 'stderr' | 'error'>;
export const commandActive = (status: CommandStatus) => ['preparing', 'running', 'stopping'].includes(status);
