import * as vscode from 'vscode';
import { createHerdrBridgeApi, type HerdrBridgeApi } from './api';
import {
  ArpSessionResolver,
  invokeArpActionForTerminal,
  linkTerminalToArpSession,
  syncArpContext,
  unlinkTerminalFromArpSession,
} from './commands/arpBridge';
import { sendSelectionToActiveTerminal } from './commands/editorRefs';
import { findHcBinary } from './hc/detector';
import { createCoreInstallPrompt, openCoreInstallerTerminal } from './hc/installPrompt';
import type { HcTerminal, HerdrSpace } from './hc/types';
import { HerdrHub } from './hub/herdrHub';
import {
  getEffectiveAgentState,
  SessionTransitionWatcher,
  type NotificationLevel,
} from './hub/sessionMonitor';
import { SettingsPanelController } from './settings/settingsPanel';
import { findCliAttachTerminal } from './terminal/cliAttach';
import { TerminalManager } from './terminal/manager';
import { offerHerdrAsDefaultProfile, openHerdrTerminalInEditor, registerHerdrTerminalProfile } from './terminal/profile';
import { formatTerminalDisplayName, type TerminalMode } from './terminal/types';
import { SessionsTreeProvider } from './views/sessionsTreeProvider';
import { SidebarWebviewProvider } from './views/sidebarWebviewProvider';
import { HerdrStatusBar } from './views/statusBar';
import { StatusTreeProvider } from './views/statusTreeProvider';
import {
  SpaceTreeItem,
  TerminalsTreeProvider,
  type TerminalTreeItem,
} from './views/terminalsTreeProvider';

function getConfiguredSocketPath(): string {
  return vscode.workspace.getConfiguration('herdrBridge').get<string>('socketPath', '').trim();
}

function getAutoStartConfig(): boolean {
  return vscode.workspace.getConfiguration('herdrBridge').get<boolean>('autoStartDaemon', true);
}

type SidebarViewMode = 'webview' | 'tree' | 'both';

function getSidebarViewMode(): SidebarViewMode {
  const raw = vscode.workspace
    .getConfiguration('herdrBridge')
    .get<string>('sidebarViewMode', 'webview');
  return raw === 'tree' || raw === 'both' ? raw : 'webview';
}

function resolveSpaceFromArg(hub: HerdrHub, arg: unknown): HerdrSpace | undefined {
  if (arg instanceof SpaceTreeItem) {
    return arg.space;
  }
  if (arg && typeof arg === 'object' && 'space' in arg) {
    return (arg as { space?: HerdrSpace }).space;
  }
  if (typeof arg === 'string' && arg) {
    return hub.getSpaces().find((s) => s.id === arg);
  }
  return undefined;
}

function resolveTerminalIdArg(arg: unknown): string | undefined {
  if (typeof arg === 'string' && arg) {
    return arg;
  }
  if (arg && typeof arg === 'object' && 'terminal' in arg) {
    const item = arg as TerminalTreeItem;
    return item.terminal?.address;
  }
  return undefined;
}

function resolveTerminalFromArg(hub: HerdrHub, arg: unknown): HcTerminal | undefined {
  if (arg && typeof arg === 'object' && 'terminal' in arg) {
    const item = arg as TerminalTreeItem;
    return item.terminal;
  }
  const id = resolveTerminalIdArg(arg);
  return id ? hub.getTerminalById(id) : undefined;
}

export async function activate(context: vscode.ExtensionContext): Promise<HerdrBridgeApi> {
  const hub = new HerdrHub(getConfiguredSocketPath());
  const offerCoreInstall = createCoreInstallPrompt();
  const promptToInstallCore = () => offerCoreInstall().catch((err) => {
    void vscode.window.showErrorMessage(
      `Could not launch the herdr-core installer: ${err instanceof Error ? err.message : String(err)}`
    );
  });
  let defaultProfileChecked = false;
  const checkDefaultProfile = (): void => {
    if (defaultProfileChecked) {
      return;
    }
    defaultProfileChecked = true;
    void offerHerdrAsDefaultProfile(context.globalState).catch((err) => {
      void vscode.window.showErrorMessage(
        `Herdr terminal profile setup failed: ${err instanceof Error ? err.message : String(err)}`
      );
    });
  };
  const arpResolver = new ArpSessionResolver();
  arpResolver.setTerminalSource(() => hub.getTerminals());
  const arpLabelTarget = {
    getTerminal: (address: string) => hub.client.getTerminal(address).catch(() => undefined),
    refresh: () => hub.refresh(),
  };
  const terminalManager = new TerminalManager(
    context.extensionUri,
    hub,
    context.workspaceState,
    (t) => formatTerminalDisplayName(t, arpResolver.resolveForTerminal(t)?.title),
    (address, data) => arpResolver.handleTerminalInput(address, data),
    (address) => arpResolver.clearTerminalInput(address)
  );
  let hubInitPromise: Promise<void> | undefined;
  const statusProvider = new StatusTreeProvider(hub, terminalManager);
  const sessionsProvider = new SessionsTreeProvider(hub, (t) => arpResolver.resolveForTerminal(t));
  const terminalsProvider = new TerminalsTreeProvider(hub, (t) => arpResolver.resolveForTerminal(t));
  const sidebarProvider = new SidebarWebviewProvider({
    context,
    hub,
    terminals: terminalManager,
    resolveArpSession: (t) => arpResolver.resolveForTerminal(t),
  });
  const statusBar = new HerdrStatusBar(hub, terminalManager);
  const settingsPanel = new SettingsPanelController({
    context,
    hub,
    onDidSave: () => {
      statusProvider.refresh();
      statusBar.update();
      sidebarProvider.scheduleRefresh();
    },
  });

  const sessionsTreeView = vscode.window.createTreeView('herdrBridge.sessionsView', {
    treeDataProvider: sessionsProvider,
    showCollapseAll: true,
  });

  const watcher = new SessionTransitionWatcher(
    () =>
      vscode.workspace
        .getConfiguration('herdrBridge')
        .get<NotificationLevel>('notifications', 'all'),
    (term) => hub.getSpaceNameForTerminal(term),
    (address) => {
      void terminalManager.openTerminal(address);
    }
  );

  const updateMonitoring = (): void => {
    terminalManager.markFocusedTerminalSeen();
    arpResolver.syncNow(false);
    const badge = sessionsProvider.getBadge();
    if (getSidebarViewMode() === 'tree') {
      sessionsTreeView.badge = badge;
      sidebarProvider.setBadge(undefined);
    } else {
      sidebarProvider.setBadge(badge);
      sessionsTreeView.badge = undefined;
    }
    watcher.process(hub.getTerminals());
    terminalManager.refreshDisplayNames();
    sidebarProvider.scheduleRefresh();
  };

  context.subscriptions.push(
    registerHerdrTerminalProfile(promptToInstallCore),
    hub,
    arpResolver,
    terminalManager,
    statusProvider,
    sessionsProvider,
    sessionsTreeView,
    terminalsProvider,
    sidebarProvider,
    settingsPanel,
    statusBar,
    vscode.window.registerWebviewViewProvider(SidebarWebviewProvider.viewId, sidebarProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    hub.onDidChange(updateMonitoring),
    hub.onDidChange(() => {
      if (hub.getEnvStatus()?.hcCli.installed) {
        checkDefaultProfile();
      }
      settingsPanel.postConnectionStatus();
      settingsPanel.postMachinesState();
    }),
    arpResolver.onDidChange(() => {
      sessionsProvider.refresh();
      terminalsProvider.refresh();
      terminalManager.refreshDisplayNames();
      sidebarProvider.scheduleRefresh();
    }),
    vscode.extensions.onDidChange(() => {
      void syncArpContext().then(() => sidebarProvider.scheduleRefresh());
      void arpResolver.ensureConnected();
    }),
    vscode.window.registerTreeDataProvider('herdrBridge.statusView', statusProvider),
    vscode.window.registerTreeDataProvider('herdrBridge.terminalsView', terminalsProvider),
    vscode.window.registerWebviewPanelSerializer('herdrBridge.xtermTerminal', {
      async deserializeWebviewPanel(panel, state) {
        await hubInitPromise?.catch(() => undefined);
        await terminalManager.reviveWebviewPanel(panel, state);
      },
    }),
    vscode.window.registerWebviewPanelSerializer(SettingsPanelController.viewType, {
      async deserializeWebviewPanel(panel) {
        await settingsPanel.restore(panel);
      },
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('herdrBridge.socketPath')) {
        hub.setSocketPath(getConfiguredSocketPath());
      }
      if (e.affectsConfiguration('herdrBridge.terminalMode')) {
        statusProvider.refresh();
        statusBar.update();
        sidebarProvider.scheduleRefresh();
      }
      if (e.affectsConfiguration('herdrBridge.sidebarViewMode')) {
        updateMonitoring();
      }
      if (
        e.affectsConfiguration('herdrBridge.terminalMenu') ||
        e.affectsConfiguration('herdrBridge.spaceMenu')
      ) {
        sidebarProvider.scheduleRefresh();
      }
      if (e.affectsConfiguration('herdrBridge')) {
        void settingsPanel.refreshFromExternalConfigChange();
      }
    })
  );

  const pickLiveTerminalId = async (): Promise<string | undefined> => {
    const terms = hub.getTerminals();
    if (terms.length === 0) {
      void vscode.window.showInformationMessage('No active herdr-core terminals found.');
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      terms.map((t) => ({
        label: formatTerminalDisplayName(t, arpResolver.resolveForTerminal(t)?.title),
        description: `${t.address} · ${t.status ? getEffectiveAgentState(t) : t.state}`,
        detail: t.cwd,
        terminalId: t.address,
      })),
      { placeHolder: 'Select a herdr-core terminal' }
    );
    return picked?.terminalId;
  };

  const openWithMode = async (arg: unknown, mode?: TerminalMode): Promise<void> => {
    const terminalId = resolveTerminalIdArg(arg) ?? (await pickLiveTerminalId());
    if (!terminalId) {
      return;
    }
    try {
      if (!mode) {
        const existing = await findCliAttachTerminal(vscode.window.terminals, terminalId);
        if (existing && vscode.window.terminals.includes(existing)) {
          existing.show(false);
          void hub.markTerminalSeen(terminalId);
          return;
        }
      }
      await terminalManager.openTerminal(terminalId, mode);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Failed to open terminal ${terminalId}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('herdrBridge.refresh', () => hub.refresh()),

    vscode.commands.registerCommand('herdrBridge.startDaemon', async () => {
      const hcPath = findHcBinary();
      if (!hcPath) {
        await promptToInstallCore();
        return;
      }
      try {
        const started = await hub.startLocalDaemon();
        if (started) {
          void vscode.window.showInformationMessage('herdr-core daemon started.');
        } else {
          void vscode.window.showWarningMessage(
            `Ran ${hcPath} server start, but socket is still unreachable.`
          );
        }
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to start herdr-core daemon: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.installCore', async () => {
      openCoreInstallerTerminal();
      void vscode.window
        .showInformationMessage(
          'Installing herdr-core in terminal. Click Refresh once complete.',
          'Refresh'
        )
        .then((choice) => {
          if (choice === 'Refresh') {
            void hub.refresh();
          }
        });
    }),

    vscode.commands.registerCommand('herdrBridge.openProfileInEditor', () =>
      openHerdrTerminalInEditor(promptToInstallCore)
    ),

    vscode.commands.registerCommand('herdrBridge.switchMode', async () => {
      const current = terminalManager.getPreferredMode();
      const picked = await vscode.window.showQuickPick(
        [
          {
            label: 'Native Terminal (Mode A)',
            description: current === 'native' ? 'Current' : 'vscode.Pseudoterminal',
            mode: 'native' as const,
          },
          {
            label: 'XTerm Webview (Mode B)',
            description: current === 'webview' ? 'Current' : 'Embedded @xterm/xterm panel',
            mode: 'webview' as const,
          },
        ],
        { placeHolder: 'Choose default Herdr terminal mode' }
      );
      if (!picked || picked.mode === current) {
        return;
      }
      await vscode.workspace
        .getConfiguration('herdrBridge')
        .update('terminalMode', picked.mode, vscode.ConfigurationTarget.Global);
      statusProvider.refresh();
      statusBar.update();
      sidebarProvider.scheduleRefresh();
    }),

    vscode.commands.registerCommand('herdrBridge.newTerminal', async () => {
      const machines = hub.getMachines(false);
      if (machines.length > 0) {
        const picked = await vscode.window.showQuickPick(
          [
            {
              label: '$(device-desktop) This Computer',
              description: 'Local machine',
              machineName: undefined as string | undefined,
            },
            ...machines.map((m) => ({
              label: `$(server) ${m.name}`,
              description: `${m.state} · ${m.target}`,
              machineName: m.name as string | undefined,
            })),
          ],
          { placeHolder: 'Choose where to start the new terminal' }
        );
        if (!picked) {
          return;
        }
        if (picked.machineName) {
          await vscode.commands.executeCommand(
            'herdrBridge.newTerminalOnMachine',
            picked.machineName
          );
          return;
        }
      }

      const defaultCwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.env.HOME || '/';
      const cmdLine = await vscode.window.showInputBox({
        prompt: 'Command to run in new herdr-core terminal (leave empty for default shell)',
        placeHolder: 'e.g. zsh, claude, omp',
      });
      if (cmdLine === undefined) {
        return;
      }
      try {
        const created = await hub.client.runTerminal({
          cwd: defaultCwd,
          line: cmdLine.trim() || undefined,
          keep: true,
        });
        await hub.refresh();
        await terminalManager.openTerminal(created.address);
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to create terminal: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.openTerminal', (arg) => openWithMode(arg)),
    vscode.commands.registerCommand('herdrBridge.openTerminalNative', (arg) =>
      openWithMode(arg, 'native')
    ),
    vscode.commands.registerCommand('herdrBridge.openTerminalWebview', (arg) =>
      openWithMode(arg, 'webview')
    ),

    vscode.commands.registerCommand('herdrBridge.interruptTerminal', async (arg) => {
      const terminalId = resolveTerminalIdArg(arg);
      if (!terminalId) {
        return;
      }
      try {
        await hub.client.interruptTerminal(terminalId);
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to interrupt ${terminalId}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.killTerminal', async (arg) => {
      const terminalId = resolveTerminalIdArg(arg);
      if (!terminalId) {
        return;
      }
      try {
        await hub.client.killTerminal(terminalId);
        terminalManager.closeTerminal(terminalId);
        await hub.refresh();
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to kill ${terminalId}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.newSpace', async () => {
      if (!hub.herdrApp.isAvailable()) {
        void vscode.window.showWarningMessage(
          'Herdr app CLI (herdr-app) was not found. Install Herdr.app or set HERDR_APP_BIN to create Spaces.'
        );
        return;
      }
      const pickedFolder = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
        openLabel: 'Select Folder for Space',
      });
      if (!pickedFolder || pickedFolder.length === 0) {
        return;
      }
      const folder = pickedFolder[0].fsPath;
      const defaultName = folder.split('/').filter(Boolean).pop() || 'space';
      const name = await vscode.window.showInputBox({
        prompt: 'Space name',
        value: defaultName,
      });
      if (name === undefined) {
        return;
      }
      try {
        await hub.herdrApp.createSpace(name, folder);
        await hub.refresh();
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to create space: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.newTerminalInSpace', async (arg) => {
      const space = resolveSpaceFromArg(hub, arg);
      const remoteMachine = space?.machine?.trim() || undefined;
      const cwd = remoteMachine
        ? space?.folder || undefined
        : space?.folder || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.env.HOME || '/';
      const cmdLine = await vscode.window.showInputBox({
        prompt: space
          ? `Command to run in Space "${space.name}"${remoteMachine ? ` (@${remoteMachine})` : ''} (leave empty for default shell)`
          : 'Command to run in new terminal',
        placeHolder: 'e.g. zsh, claude, omp',
      });
      if (cmdLine === undefined) {
        return;
      }
      try {
        const created = await hub.client.runTerminal({
          on: remoteMachine,
          cwd,
          line: cmdLine.trim() || undefined,
          keep: true,
        });
        if (space) {
          try {
            await hub.assignTerminalToSpace(created.address, space.id, space.folder);
          } catch (assignErr) {
            void vscode.window.showWarningMessage(
              `Created terminal ${created.address}, but could not add to Space "${space.name}" in Herdr.app: ${
                assignErr instanceof Error ? assignErr.message : String(assignErr)
              }`
            );
          }
        }
        await hub.refresh();
        await terminalManager.openTerminal(created.address);
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to create terminal in space: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.renameSpace', async (arg) => {
      const space = resolveSpaceFromArg(hub, arg);
      if (!space) {
        return;
      }
      if (!hub.herdrApp.isAvailable()) {
        void vscode.window.showWarningMessage('Herdr app CLI (herdr-app) is required to rename Spaces.');
        return;
      }
      const nextName = await vscode.window.showInputBox({
        prompt: 'New Space name (leave empty to derive from folder)',
        value: space.name,
      });
      if (nextName === undefined) {
        return;
      }
      try {
        await hub.herdrApp.renameSpace(space.id, nextName.trim());
        await hub.refresh();
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to rename space: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.openSpaceFolder', async (arg) => {
      const space = resolveSpaceFromArg(hub, arg);
      if (!space?.folder) {
        return;
      }
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(space.folder), {
        forceNewWindow: true,
      });
    }),

    vscode.commands.registerCommand('herdrBridge.adoptTerminalToSpace', async (arg) => {
      const terminalId = resolveTerminalIdArg(arg);
      if (!terminalId) {
        return;
      }
      const spaces = hub.getSpaces();
      if (spaces.length === 0) {
        void vscode.window.showInformationMessage('No Herdr Spaces found. Create a Space first.');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        spaces.map((sp) => ({
          label: sp.name,
          description: `${sp.terminals.length} terminals`,
          detail: sp.folder,
          spaceId: sp.id,
        })),
        { placeHolder: `Adopt terminal ${terminalId} into which Space?` }
      );
      if (!picked) {
        return;
      }
      try {
        await hub.assignTerminalToSpace(terminalId, picked.spaceId, picked.detail);
        await hub.refresh();
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to adopt terminal: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),

    vscode.commands.registerCommand('herdrBridge.previewInArp', (arg) =>
      invokeArpActionForTerminal(resolveTerminalFromArg(hub, arg), 'preview', arpResolver)
    ),
    vscode.commands.registerCommand('herdrBridge.openNoteInArp', (arg) =>
      invokeArpActionForTerminal(resolveTerminalFromArg(hub, arg), 'note', arpResolver)
    ),
    vscode.commands.registerCommand('herdrBridge.setGtdInArp', (arg) =>
      invokeArpActionForTerminal(resolveTerminalFromArg(hub, arg), 'gtd', arpResolver)
    ),
    vscode.commands.registerCommand('herdrBridge.linkToArpSession', (arg) =>
      linkTerminalToArpSession(arpLabelTarget, resolveTerminalFromArg(hub, arg), arpResolver)
    ),
    vscode.commands.registerCommand('herdrBridge.unlinkFromArpSession', (arg) =>
      unlinkTerminalFromArpSession(arpLabelTarget, resolveTerminalFromArg(hub, arg), arpResolver)
    ),

    vscode.commands.registerCommand('herdrBridge.sendSelectionToTerminal', () =>
      sendSelectionToActiveTerminal(hub, terminalManager)
    ),
    vscode.commands.registerCommand('herdrBridge.openSettings', () => settingsPanel.open()),
    vscode.commands.registerCommand('herdrBridge.addMachine', () => settingsPanel.open('machines')),
    vscode.commands.registerCommand('herdrBridge.manageMachines', () =>
      settingsPanel.open('machines')
    ),
    vscode.commands.registerCommand('herdrBridge.newTerminalOnMachine', async (arg?: unknown) => {
      let machineName = typeof arg === 'string' && arg.trim() ? arg.trim() : undefined;
      if (!machineName) {
        const machines = hub.getMachines(false);
        if (machines.length === 0) {
          const action = await vscode.window.showInformationMessage(
            'No remote machines added yet.',
            'Add Machine'
          );
          if (action === 'Add Machine') {
            await settingsPanel.open('machines');
          }
          return;
        }
        const picked = await vscode.window.showQuickPick(
          machines.map((m) => ({
            label: m.name,
            description: `${m.state} · ${m.target}`,
            machineName: m.name,
          })),
          { placeHolder: 'Select a remote machine' }
        );
        machineName = picked?.machineName;
      }
      if (!machineName) {
        return;
      }
      const cmdLine = await vscode.window.showInputBox({
        prompt: `Command to run on "${machineName}" (leave empty for default shell)`,
        placeHolder: 'e.g. zsh, claude, omp',
      });
      if (cmdLine === undefined) {
        return;
      }
      try {
        const created = await hub.client.runTerminal({
          on: machineName,
          line: cmdLine.trim() || undefined,
          keep: true,
        });
        await hub.refresh();
        await terminalManager.openTerminal(created.address);
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to create terminal on ${machineName}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }),
    vscode.commands.registerCommand('herdrBridge.configureTerminalMenu', () =>
      settingsPanel.open('terminalMenu')
    ),
    vscode.commands.registerCommand('herdrBridge.configureSpaceMenu', () =>
      settingsPanel.open('spaceMenu')
    )
  );

  if (findHcBinary()) {
    checkDefaultProfile();
  } else {
    void promptToInstallCore();
  }
  void syncArpContext();
  void arpResolver.initialize();
  hubInitPromise = hub.initialize(getAutoStartConfig());
  void hubInitPromise.then(() => terminalManager.restoreNativeTerminals()).catch(() => undefined);
  return createHerdrBridgeApi(hub, terminalManager);
}

export function deactivate(): void {
  // All resources are registered in context.subscriptions.
}
