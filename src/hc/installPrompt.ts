import * as vscode from 'vscode';
import { findHcBinary } from './detector';

export function createCoreInstallPrompt(): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return async () => {
    if (findHcBinary()) {
      return;
    }
    pending ??= (async () => {
      const remote = vscode.env.remoteName;
      const host = remote === 'ssh-remote' ? 'the Remote - SSH host' : 'this machine';
      const install = 'Install herdr-core';
      const choice = await vscode.window.showWarningMessage(
        `herdr-core (hc) was not found on ${host}. Install it to use Herdr terminals?`,
        install,
        'Not Now'
      );
      if (choice === install) {
        await vscode.commands.executeCommand('herdrBridge.installCore');
      }
    })().finally(() => { pending = undefined; });
    await pending;
  };
}

export function openCoreInstallerTerminal(): void {
  const windows = process.platform === 'win32';
  // Use an ordinary shell even when Herdr is the user's default profile.
  const terminal = vscode.window.createTerminal({
    name: 'Install herdr-core',
    shellPath: windows ? 'powershell.exe' : '/bin/bash',
  });
  terminal.show();
  terminal.sendText(windows
    ? 'irm https://releases.herdr.dev/core/install.ps1 | iex; hc server start'
    : '(set -o pipefail; export PATH="$HOME/.local/bin:$PATH"; curl -fsSL https://releases.herdr.dev/core/install.sh | sh && hc server start)');
}
