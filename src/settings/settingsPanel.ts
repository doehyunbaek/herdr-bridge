import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  buildMachineAddCommand,
  loadSshConfigHosts,
  needsInteractiveMachineAdd,
  shellQuoteArg,
  type SshHostEntry,
} from '../hc/sshConfig';
import type { HcMachineView } from '../hc/types';
import type { ConnectionState, HerdrHub } from '../hub/herdrHub';
import { applySettingsPatch, loadSettingsSnapshot } from './settingsIO';
import type { SettingsSectionId } from './settingsSchema';

const WEBVIEW_ASSET_VERSION = '2';
const DOC_URL = 'https://github.com/doehyunbaek/herdr-bridge#readme';
const ISSUES_URL = 'https://github.com/doehyunbaek/herdr-bridge/issues';

export interface SettingsPanelDeps {
  context: vscode.ExtensionContext;
  hub: HerdrHub;
  onDidSave?: () => void;
}

interface IncomingSettingsMessage {
  type?: string;
  patch?: Record<string, unknown>;
  action?: string;
  href?: string;
  target?: string;
  name?: string;
  via?: string;
  session?: string;
  machine?: string;
  command?: string;
  title?: string;
}

interface MachineActionStateDto {
  status: 'adding' | 'error' | 'interactive';
  message?: string;
  command?: string;
}

interface RemoteMacInfoDto {
  name: string;
  core: string;
  opened?: boolean;
}

interface MachinesPayloadDto {
  daemonRunning: boolean;
  machines: HcMachineView[];
  sshHosts: SshHostEntry[] | null;
  states: Record<string, MachineActionStateDto>;
  macInfo: Record<string, RemoteMacInfoDto>;
}

interface ConnectionStatusDto {
  state: ConnectionState;
  hcCli: {
    installed: boolean;
    path?: string;
    version?: string;
  };
  daemon: {
    running: boolean;
    socketPath: string;
    version?: string;
    pid?: number;
    error?: string;
  };
  herdrApp: {
    installed: boolean;
    path?: string;
  };
}

export class SettingsPanelController implements vscode.Disposable {
  public static readonly viewType = 'herdrBridge.settings';

  private panel?: vscode.WebviewPanel;
  private pendingActiveSection?: SettingsSectionId;
  private isSaving = false;
  private sshHosts: SshHostEntry[] | null = null;
  private machineStates: Record<string, MachineActionStateDto> = {};
  private pendingTargets = new Set<string>();
  private macInfo: Record<string, RemoteMacInfoDto> = {};
  private pendingPollTimer?: NodeJS.Timeout;
  private pollingInFlight = false;

  constructor(private readonly deps: SettingsPanelDeps) {}

  dispose(): void {
    this.stopPendingPoll();
    this.panel?.dispose();
    this.panel = undefined;
    this.pendingActiveSection = undefined;
  }

  async open(section?: SettingsSectionId): Promise<void> {
    if (section) {
      this.pendingActiveSection = section;
    }

    const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;
    if (this.panel) {
      this.panel.reveal(column);
      await this.sendInit();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      SettingsPanelController.viewType,
      'Herdr Bridge Settings',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.deps.context.extensionUri, 'media')],
      }
    );

    await this.attachPanel(panel);
  }

  async restore(panel: vscode.WebviewPanel): Promise<void> {
    if (this.panel) {
      panel.dispose();
      return;
    }

    panel.title = 'Herdr Bridge Settings';
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.deps.context.extensionUri, 'media')],
    };
    await this.attachPanel(panel);
  }

  async refreshFromExternalConfigChange(): Promise<void> {
    if (!this.panel || this.isSaving) {
      return;
    }
    await this.sendInit();
  }

  postConnectionStatus(): void {
    if (!this.panel) {
      return;
    }
    void this.panel.webview.postMessage({
      type: 'connectionStatus',
      connection: this.buildConnectionStatus(),
    });
  }

  postMachinesState(): void {
    if (!this.panel) {
      return;
    }
    this.reconcilePendingTargets();
    void this.panel.webview.postMessage({
      type: 'machinesState',
      machines: this.buildMachinesPayload(),
    });
  }

  private async attachPanel(panel: vscode.WebviewPanel): Promise<void> {
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(
      this.deps.context.extensionUri,
      'resources',
      'activity-icon.svg'
    );
    panel.webview.html = this.buildHtml(panel.webview);

    panel.webview.onDidReceiveMessage((message: IncomingSettingsMessage) => {
      void this.handleMessage(message);
    });

    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.stopPendingPoll();
        this.panel = undefined;
        this.pendingActiveSection = undefined;
      }
    });
  }

  private async handleMessage(message: IncomingSettingsMessage): Promise<void> {
    if (!message || typeof message !== 'object' || !this.panel) {
      return;
    }

    switch (message.type) {
      case 'ready':
        await this.sendInit();
        return;

      case 'save':
        if (!message.patch || typeof message.patch !== 'object') {
          return;
        }
        this.isSaving = true;
        try {
          await applySettingsPatch(message.patch);
          this.deps.onDidSave?.();
          await this.sendInit();
          await this.panel?.webview.postMessage({ type: 'saved' });
        } catch (err) {
          await this.panel?.webview.postMessage({
            type: 'saveError',
            error: err instanceof Error ? err.message : String(err),
          });
        } finally {
          this.isSaving = false;
        }
        return;

      case 'connectionAction':
        await this.handleConnectionAction(message.action);
        return;

      case 'openVsCodeSettings':
        await vscode.commands.executeCommand(
          'workbench.action.openSettings',
          `@ext:${this.deps.context.extension.id}`
        );
        return;

      case 'openExternal':
        if (typeof message.href === 'string' && message.href.startsWith('https://')) {
          await vscode.env.openExternal(vscode.Uri.parse(message.href));
        }
        return;

      case 'loadMachines':
        await this.refreshMachinesAndSshHosts();
        return;

      case 'addMachine':
        await this.handleAddMachine({
          target: typeof message.target === 'string' ? message.target.trim() : undefined,
          name: typeof message.name === 'string' ? message.name.trim() : undefined,
          via: typeof message.via === 'string' ? message.via.trim() : undefined,
          session: typeof message.session === 'string' ? message.session.trim() : undefined,
        });
        return;

      case 'runMachineCommand':
        if (typeof message.command === 'string' && message.command.trim()) {
          const term = vscode.window.createTerminal({
            name: typeof message.title === 'string' && message.title.trim() ? message.title.trim() : 'Herdr Machine',
          });
          term.show();
          term.sendText(message.command.trim());
        }
        return;

      case 'copyCommand':
        if (typeof message.command === 'string' && message.command.trim()) {
          await vscode.env.clipboard.writeText(message.command.trim());
          void vscode.window.showInformationMessage(`Copied command: ${message.command.trim()}`);
        }
        return;

      case 'connectMachine':
        if (typeof message.machine === 'string' && message.machine.trim()) {
          await this.handleConnectMachine(message.machine.trim());
        }
        return;

      case 'renameMachine':
        if (typeof message.machine === 'string' && message.machine.trim()) {
          await this.handleRenameMachine(message.machine.trim());
        }
        return;

      case 'removeMachine':
        if (typeof message.machine === 'string' && message.machine.trim()) {
          await this.handleRemoveMachine(message.machine.trim());
        }
        return;

      case 'newTerminalOnMachine':
        if (typeof message.machine === 'string' && message.machine.trim()) {
          await vscode.commands.executeCommand(
            'herdrBridge.newTerminalOnMachine',
            message.machine.trim()
          );
        }
        return;

      case 'openRemoteMacPrivacy':
        if (typeof message.machine === 'string' && message.machine.trim()) {
          await this.handleOpenRemoteMacPrivacy(message.machine.trim());
        }
        return;
    }
  }

  private async handleConnectionAction(action?: string): Promise<void> {
    switch (action) {
      case 'refresh':
        await vscode.commands.executeCommand('herdrBridge.refresh');
        break;
      case 'startDaemon':
        await vscode.commands.executeCommand('herdrBridge.startDaemon');
        break;
      case 'installCore':
        await vscode.commands.executeCommand('herdrBridge.installCore');
        break;
      case 'copySocket': {
        const socketPath =
          this.deps.hub.getEnvStatus()?.daemon.socketPath ??
          this.deps.hub.client.getSocketPath();
        if (socketPath) {
          await vscode.env.clipboard.writeText(socketPath);
          void vscode.window.showInformationMessage(`Copied socket path: ${socketPath}`);
        }
        break;
      }
      default:
        return;
    }
    this.postConnectionStatus();
  }

  private async sendInit(): Promise<void> {
    if (!this.panel) {
      return;
    }
    const snapshot = loadSettingsSnapshot();
    const activeSection = this.pendingActiveSection;
    this.pendingActiveSection = undefined;

    await this.panel.webview.postMessage({
      type: 'init',
      sections: snapshot.sections,
      values: snapshot.values,
      terminalMenu: snapshot.terminalMenu,
      spaceMenu: snapshot.spaceMenu,
      connection: this.buildConnectionStatus(),
      machines: this.buildMachinesPayload(),
      activeSection,
      docLinks: {
        documentation: DOC_URL,
        reportIssue: ISSUES_URL,
      },
    });

    if (this.sshHosts === null) {
      void this.loadSshHostsOnly();
    }
  }

  private async loadSshHostsOnly(): Promise<void> {
    try {
      this.sshHosts = await loadSshConfigHosts();
    } catch {
      this.sshHosts = [];
    }
    this.postMachinesState();
  }

  private async refreshMachinesAndSshHosts(): Promise<void> {
    const [hosts] = await Promise.all([
      loadSshConfigHosts().catch(() => [] as SshHostEntry[]),
      this.deps.hub.refresh().catch(() => undefined),
    ]);
    this.sshHosts = hosts;
    this.postMachinesState();
  }

  private isMachineAdded(key: string): boolean {
    const machines = this.deps.hub.getMachines(false);
    return machines.some((m) => m.target === key || m.name === key || m.host === key);
  }

  private reconcilePendingTargets(): void {
    const resolved: string[] = [];
    for (const key of this.pendingTargets) {
      if (this.isMachineAdded(key)) {
        resolved.push(key);
      }
    }
    for (const key of resolved) {
      this.pendingTargets.delete(key);
      delete this.machineStates[key];
      void this.checkRemoteMac(key);
    }
    if (this.pendingTargets.size === 0) {
      this.stopPendingPoll();
    }
  }

  private ensurePendingPoll(): void {
    if (this.pendingPollTimer || !this.panel) {
      return;
    }
    this.pendingPollTimer = setInterval(() => {
      if (this.pendingTargets.size === 0 || !this.panel) {
        this.stopPendingPoll();
        return;
      }
      if (this.pollingInFlight) {
        return;
      }
      this.pollingInFlight = true;
      void this.deps.hub
        .refresh()
        .catch(() => undefined)
        .finally(() => {
          this.pollingInFlight = false;
          this.postMachinesState();
        });
    }, 3000);
  }

  private stopPendingPoll(): void {
    if (this.pendingPollTimer) {
      clearInterval(this.pendingPollTimer);
      this.pendingPollTimer = undefined;
    }
  }

  private async checkRemoteMac(targetOrName: string): Promise<void> {
    const machine = this.deps.hub
      .getMachines(false)
      .find((m) => m.name === targetOrName || m.target === targetOrName || m.host === targetOrName);
    if (!machine) {
      return;
    }
    try {
      const res = await this.deps.hub.client.execOnMachine({
        on: machine.name,
        argv: ['sh', '-c', 'uname; command -v herdr-core || echo "$HOME/.local/bin/herdr-core"'],
      });
      const [osName, corePath] = res.stdout.trim().split(/\r?\n/);
      if (osName === 'Darwin') {
        this.macInfo[machine.name] = {
          name: machine.name,
          core: corePath?.trim() || '~/.local/bin/herdr-core',
        };
        this.postMachinesState();
      }
    } catch {
      // Non-critical check; ignore if remote exec is unavailable.
    }
  }

  private async handleAddMachine(params: {
    target?: string;
    name?: string;
    via?: string;
    session?: string;
  }): Promise<void> {
    const stateKey = params.target || params.name || params.via || '';
    if (!stateKey) {
      return;
    }
    if (this.machineStates[stateKey]?.status === 'adding') {
      return;
    }

    this.pendingTargets.delete(stateKey);
    this.machineStates[stateKey] = { status: 'adding' };
    this.postMachinesState();

    try {
      const added = await this.deps.hub.client.addMachine(params);
      delete this.machineStates[stateKey];
      await this.deps.hub.refresh();
      this.postMachinesState();
      void this.checkRemoteMac(added.name);
      await this.panel?.webview.postMessage({
        type: 'machineAdded',
        target: stateKey,
        machine: added,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (needsInteractiveMachineAdd(err)) {
        const command = buildMachineAddCommand(params);
        this.pendingTargets.add(stateKey);
        this.machineStates[stateKey] = {
          status: 'interactive',
          message: `Couldn't add ${stateKey} directly: it needs an interactive answer (password, new host key, or installing herdr-core there). Run \`${command}\` in a terminal.`,
          command,
        };
        this.ensurePendingPoll();
      } else {
        this.machineStates[stateKey] = {
          status: 'error',
          message: message || `Failed to add ${stateKey}.`,
        };
      }
      await this.deps.hub.refresh().catch(() => undefined);
      this.postMachinesState();
    }
  }

  private async handleConnectMachine(machine: string): Promise<void> {
    try {
      await this.deps.hub.client.connectMachine(machine);
      await this.deps.hub.refresh();
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Failed to connect to ${machine}: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      this.postMachinesState();
    }
  }

  private async handleRenameMachine(machine: string): Promise<void> {
    const nextName = await vscode.window.showInputBox({
      prompt: `New name for machine "${machine}" (existing addresses with the old name stop working)`,
      value: machine,
      validateInput: (val) => (val.trim() ? undefined : 'Machine name cannot be empty'),
    });
    if (!nextName || nextName.trim() === machine) {
      return;
    }
    try {
      await this.deps.hub.client.renameMachine(machine, nextName.trim());
      if (this.macInfo[machine]) {
        const prev = this.macInfo[machine];
        delete this.macInfo[machine];
        this.macInfo[nextName.trim()] = { ...prev, name: nextName.trim() };
      }
      await this.deps.hub.refresh();
      this.postMachinesState();
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Failed to rename ${machine}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async handleRemoveMachine(machine: string): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
      `Forget machine "${machine}"? Its terminals keep running there.`,
      { modal: true },
      'Forget'
    );
    if (choice !== 'Forget') {
      return;
    }
    try {
      await this.deps.hub.client.removeMachine(machine);
      delete this.macInfo[machine];
      await this.deps.hub.refresh();
      this.postMachinesState();
    } catch (err) {
      void vscode.window.showErrorMessage(
        `Failed to remove ${machine}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async handleOpenRemoteMacPrivacy(machine: string): Promise<void> {
    try {
      await this.deps.hub.client.execOnMachine({
        on: machine,
        argv: ['open', 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'],
      });
      if (this.macInfo[machine]) {
        this.macInfo[machine] = { ...this.macInfo[machine], opened: true };
        this.postMachinesState();
      }
    } catch (err) {
      void vscode.window.showWarningMessage(
        `Could not open System Settings on ${machine}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private buildMachinesPayload(): MachinesPayloadDto {
    const machines = this.deps.hub.getMachines(false);
    return {
      daemonRunning: Boolean(this.deps.hub.getEnvStatus()?.daemon.running),
      machines: machines.map((m) => ({
        ...m,
        // Pre-format linger command via shellQuoteArg on the host side? Keep raw fields for webview.
        logout_linger_user: m.logout_linger_user ? shellQuoteArg(m.logout_linger_user) : null,
      })),
      sshHosts: this.sshHosts,
      states: { ...this.machineStates },
      macInfo: { ...this.macInfo },
    };
  }

  private buildConnectionStatus(): ConnectionStatusDto {
    const env = this.deps.hub.getEnvStatus();
    return {
      state: this.deps.hub.getConnectionState(),
      hcCli: env?.hcCli ?? { installed: false },
      daemon: env?.daemon ?? {
        running: false,
        socketPath: this.deps.hub.client.getSocketPath(),
      },
      herdrApp: env?.herdrApp ?? { installed: false },
    };
  }

  private buildHtml(webview: vscode.Webview): string {
    const extensionUri = this.deps.context.extensionUri;
    const htmlPath = path.join(extensionUri.fsPath, 'media', 'settings.html');
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extensionUri, 'media', 'settings.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extensionUri, 'media', 'settings.js')
    );
    const nonce = crypto.randomBytes(16).toString('base64url');
    return fs
      .readFileSync(htmlPath, 'utf8')
      .replaceAll('{{cspSource}}', webview.cspSource)
      .replaceAll('{{nonce}}', nonce)
      .replaceAll('{{styleUri}}', `${styleUri.toString()}?v=${WEBVIEW_ASSET_VERSION}`)
      .replaceAll('{{scriptUri}}', `${scriptUri.toString()}?v=${WEBVIEW_ASSET_VERSION}`);
  }
}
