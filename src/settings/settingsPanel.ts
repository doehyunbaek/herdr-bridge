import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ConnectionState, HerdrHub } from '../hub/herdrHub';
import { applySettingsPatch, loadSettingsSnapshot } from './settingsIO';
import type { SettingsSectionId } from './settingsSchema';

const WEBVIEW_ASSET_VERSION = '1';
const DOC_URL = 'https://github.com/lucacicii/herdr-bridge#readme';
const ISSUES_URL = 'https://github.com/lucacicii/herdr-bridge/issues';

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

  constructor(private readonly deps: SettingsPanelDeps) {}

  dispose(): void {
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
          '@ext:lucacicii.herdr-core-bridge'
        );
        return;

      case 'openExternal':
        if (typeof message.href === 'string' && message.href.startsWith('https://')) {
          await vscode.env.openExternal(vscode.Uri.parse(message.href));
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
      activeSection,
      docLinks: {
        documentation: DOC_URL,
        reportIssue: ISSUES_URL,
      },
    });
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
