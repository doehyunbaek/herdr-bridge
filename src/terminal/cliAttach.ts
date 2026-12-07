import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Terminal } from 'vscode';

export function isHcAttachCommand(cmdline: string, address: string): boolean {
  const args = cmdline.split('\0');
  if (args.at(-1) === '') {
    args.pop();
  }
  const executable = basename(args[0] ?? '');
  return (executable === 'hc' || executable === 'herdr-core') &&
    args.length === 3 && args[1] === 'attach' && args[2] === address;
}

/** The Linux Herdr Core terminal profile execs hc attach in the terminal's shell PID. */
export async function findCliAttachTerminal(
  terminals: readonly Terminal[],
  address: string
): Promise<Terminal | undefined> {
  if (process.platform !== 'linux') {
    return undefined;
  }
  const matches = await Promise.all(terminals.map(async (terminal) => {
    if ('pty' in terminal.creationOptions) {
      return undefined;
    }
    try {
      const pid = await terminal.processId;
      if (!pid) {
        return undefined;
      }
      const cmdline = await readFile(`/proc/${pid}/cmdline`, 'utf8');
      return isHcAttachCommand(cmdline, address) ? terminal : undefined;
    } catch {
      // A terminal can close between listing it and reading its command line.
      return undefined;
    }
  }));
  return matches.find((terminal) => terminal !== undefined);
}
