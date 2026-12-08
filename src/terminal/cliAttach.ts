import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Terminal } from 'vscode';

export const herdrProfileShellName = 'herdr-bridge-profile';

export function isHcAttachCommand(cmdline: string, address: string): boolean {
  const args = cmdline.split('\0');
  if (args.at(-1) === '') {
    args.pop();
  }
  const executable = basename(args[0] ?? '');
  return (executable === 'hc' || executable === 'herdr-core') &&
    args.length === 3 && args[1] === 'attach' && args[2] === address;
}

/** A profile either execs hc attach or supervises it as a direct Bash child. */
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
      if (isHcAttachCommand(cmdline, address)) {
        return terminal;
      }
      const [executable, flag, , shellName] = cmdline.split('\0');
      if (basename(executable ?? '') !== 'bash' || flag !== '-c' || shellName !== herdrProfileShellName) {
        return undefined;
      }
      const children = await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8');
      for (const child of children.trim().split(/\s+/).filter(Boolean)) {
        const childCmdline = await readFile(`/proc/${child}/cmdline`, 'utf8').catch(() => '');
        if (isHcAttachCommand(childCmdline, address)) {
          return terminal;
        }
      }
      return undefined;
    } catch {
      // A terminal can close between listing it and reading its command line.
      return undefined;
    }
  }));
  return matches.find((terminal) => terminal !== undefined);
}
