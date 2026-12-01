import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { extractArpSessionRef, isArpInstalled, type ArpSessionInfo } from '../commands/arpBridge';
import type { HcTerminal, HerdrSpace } from '../hc/types';
import type { ConnectionState, HerdrHub } from '../hub/herdrHub';
import {
  classifySessionBucket,
  detectAgentProgram,
  formatRelativeTime,
  type SessionBucket,
  type SessionSummary,
} from '../hub/sessionMonitor';
import type { TerminalManager } from '../terminal/manager';
import { formatTerminalDisplayName, type TerminalMode } from '../terminal/types';
import {
  loadMainSpaceActions,
  loadSpaceItemOrder,
  SPACE_MENU_ACTION_LABELS,
} from '../menu/spaceContextMenu';
import {
  loadMainTerminalActions,
  loadTerminalItemOrder,
  TERMINAL_MENU_ACTION_LABELS,
} from '../menu/terminalContextMenu';
import { buildWebviewAgentIconMap } from './agentIcons';

export type SidebarTabId = 'spaces' | 'sessions';
export type SidebarStatusKind = 'needsYou' | 'working' | 'done' | 'idle';

const ACTIVE_TAB_KEY = 'herdrBridge.sidebar.activeTab';
const SPACE_EXPANSION_KEY = 'herdrBridge.sidebar.spaceExpansion';
const BUCKET_EXPANSION_KEY = 'herdrBridge.sidebar.bucketExpansion';
const CONNECTION_EXPANDED_KEY = 'herdrBridge.sidebar.connectionExpanded';
const WEBVIEW_ASSET_VERSION = '2';

const BUCKET_ORDER: readonly SessionBucket[] = ['needsYou', 'working', 'done', 'idle'];

const BUCKET_LABELS: Record<SessionBucket, string> = {
  needsYou: 'Needs You',
  working: 'Working',
  done: 'Done',
  idle: 'Idle',
};

export interface SidebarDeps {
  context: vscode.ExtensionContext;
  hub: HerdrHub;
  terminals: TerminalManager;
  resolveArpSession: (term: HcTerminal) => ArpSessionInfo | undefined;
}

interface SidebarTerminalDto {
  address: string;
  label: string;
  description: string;
  tooltip: string;
  statusKind: SidebarStatusKind;
  agentIconKey?: string;
  isAgent: boolean;
  isLive: boolean;
  unassigned: boolean;
  hasArpLink: boolean;
  arpSynced: boolean;
}

interface SidebarSpaceDto {
  id: string;
  name: string;
  folder: string;
  folderLabel: string;
  terminalCount: number;
  statusKind?: 'needsYou' | 'working';
  expanded: boolean;
  tooltip: string;
  terminals: SidebarTerminalDto[];
}

interface SidebarBucketDto {
  bucket: SessionBucket;
  label: string;
  count: number;
  expanded: boolean;
  items: SidebarTerminalDto[];
}

interface SidebarConnectionDto {
  state: ConnectionState;
  expanded: boolean;
  preferredMode: TerminalMode;
  modeLabel: string;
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

interface WebviewIncomingMessage {
  type?: string;
  tab?: string;
  spaceId?: string;
  bucket?: string;
  expanded?: boolean;
  action?: string;
  address?: string;
}

export class SidebarWebviewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewId = 'herdrBridge.panel';

  private view?: vscode.WebviewView;
  private activeTab: SidebarTabId;
  private spaceExpansion: Record<string, boolean>;
  private bucketExpansion: Record<string, boolean>;
  private connectionExpanded: boolean;
  private pendingPostTimer: ReturnType<typeof setTimeout> | undefined;
  private badge: vscode.ViewBadge | undefined;
  private descriptionText: string | undefined;

  constructor(private readonly deps: SidebarDeps) {
    const savedTab = deps.context.workspaceState.get<string>(ACTIVE_TAB_KEY, 'spaces');
    this.activeTab = savedTab === 'sessions' ? 'sessions' : 'spaces';
    this.spaceExpansion = {
      ...deps.context.workspaceState.get<Record<string, boolean>>(SPACE_EXPANSION_KEY, {}),
    };
    this.bucketExpansion = {
      ...deps.context.workspaceState.get<Record<string, boolean>>(BUCKET_EXPANSION_KEY, {}),
    };
    this.connectionExpanded = deps.context.workspaceState.get<boolean>(
      CONNECTION_EXPANDED_KEY,
      false
    );
  }

  dispose(): void {
    if (this.pendingPostTimer) {
      clearTimeout(this.pendingPostTimer);
      this.pendingPostTimer = undefined;
    }
  }

  setBadge(badge: vscode.ViewBadge | undefined): void {
    this.badge = badge;
    if (this.view) {
      this.view.badge = badge;
    }
  }

  setDescription(description: string | undefined): void {
    this.descriptionText = description;
    if (this.view) {
      this.view.description = description;
    }
  }

  scheduleRefresh(delayMs = 50): void {
    if (!this.view) {
      return;
    }
    if (this.pendingPostTimer) {
      clearTimeout(this.pendingPostTimer);
    }
    this.pendingPostTimer = setTimeout(() => {
      this.pendingPostTimer = undefined;
      void this.postState();
    }, delayMs);
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.badge = this.badge;
    webviewView.description = this.descriptionText;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.deps.context.extensionUri, 'media'),
        vscode.Uri.joinPath(this.deps.context.extensionUri, 'resources', 'agents'),
      ],
    };
    webviewView.webview.html = this.buildHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((message: WebviewIncomingMessage) => {
      void this.handleMessage(message);
    });
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.scheduleRefresh(10);
      }
    });
    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = undefined;
      }
    });
  }

  private buildHtml(webview: vscode.Webview): string {
    const extensionUri = this.deps.context.extensionUri;
    const htmlPath = path.join(extensionUri.fsPath, 'media', 'sidebarPanel.html');
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extensionUri, 'media', 'sidebarPanel.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(extensionUri, 'media', 'sidebarPanel.js')
    );
    const nonce = crypto.randomBytes(16).toString('base64url');
    return fs
      .readFileSync(htmlPath, 'utf8')
      .replaceAll('{{cspSource}}', webview.cspSource)
      .replaceAll('{{nonce}}', nonce)
      .replaceAll('{{styleUri}}', `${styleUri.toString()}?v=${WEBVIEW_ASSET_VERSION}`)
      .replaceAll('{{scriptUri}}', `${scriptUri.toString()}?v=${WEBVIEW_ASSET_VERSION}`);
  }

  private async handleMessage(message: WebviewIncomingMessage): Promise<void> {
    if (!message || typeof message !== 'object') {
      return;
    }

    switch (message.type) {
      case 'ready':
        await this.postState();
        return;

      case 'setTab':
        if (message.tab === 'spaces' || message.tab === 'sessions') {
          this.activeTab = message.tab;
          await this.deps.context.workspaceState.update(ACTIVE_TAB_KEY, message.tab);
        }
        return;

      case 'toggleSpace': {
        if (typeof message.spaceId !== 'string' || !message.spaceId) {
          return;
        }
        this.spaceExpansion[message.spaceId] = Boolean(message.expanded);
        await this.deps.context.workspaceState.update(SPACE_EXPANSION_KEY, this.spaceExpansion);
        await this.postState();
        return;
      }

      case 'toggleBucket': {
        if (!isSessionBucket(message.bucket)) {
          return;
        }
        this.bucketExpansion[message.bucket] = Boolean(message.expanded);
        await this.deps.context.workspaceState.update(BUCKET_EXPANSION_KEY, this.bucketExpansion);
        await this.postState();
        return;
      }

      case 'toggleConnection':
        this.connectionExpanded = Boolean(message.expanded);
        await this.deps.context.workspaceState.update(
          CONNECTION_EXPANDED_KEY,
          this.connectionExpanded
        );
        await this.postState();
        return;

      case 'collapseAll':
        await this.handleCollapseAll();
        return;

      case 'toolbarAction':
        await this.handleToolbarAction(message.action);
        return;

      case 'connectionAction':
        await this.handleConnectionAction(message.action);
        return;

      case 'spaceAction':
        await this.handleSpaceAction(message.action, message.spaceId);
        return;

      case 'terminalAction':
        await this.handleTerminalAction(message.action, message.address);
        return;
    }
  }

  private async handleCollapseAll(): Promise<void> {
    if (this.activeTab === 'spaces') {
      for (const sp of this.deps.hub.getSpaces()) {
        this.spaceExpansion[sp.id] = false;
      }
      this.spaceExpansion.__unassigned__ = false;
      await this.deps.context.workspaceState.update(SPACE_EXPANSION_KEY, this.spaceExpansion);
    } else {
      for (const bucket of BUCKET_ORDER) {
        this.bucketExpansion[bucket] = false;
      }
      await this.deps.context.workspaceState.update(BUCKET_EXPANSION_KEY, this.bucketExpansion);
    }
    await this.postState();
  }

  private async handleToolbarAction(action?: string): Promise<void> {
    switch (action) {
      case 'newSpace':
        await vscode.commands.executeCommand('herdrBridge.newSpace');
        return;
      case 'newTerminal':
        await vscode.commands.executeCommand('herdrBridge.newTerminal');
        return;
      case 'switchMode':
        await vscode.commands.executeCommand('herdrBridge.switchMode');
        return;
      case 'refresh':
        await vscode.commands.executeCommand('herdrBridge.refresh');
        return;
      case 'openSettings':
        await vscode.commands.executeCommand('herdrBridge.openSettings');
        return;
    }
  }

  private async handleConnectionAction(action?: string): Promise<void> {
    switch (action) {
      case 'installCore':
        await vscode.commands.executeCommand('herdrBridge.installCore');
        return;
      case 'startDaemon':
        await vscode.commands.executeCommand('herdrBridge.startDaemon');
        return;
      case 'refresh':
        await vscode.commands.executeCommand('herdrBridge.refresh');
        return;
      case 'switchMode':
        await vscode.commands.executeCommand('herdrBridge.switchMode');
        return;
      case 'copySocket': {
        const socketPath = this.deps.hub.getEnvStatus()?.daemon.socketPath;
        if (socketPath) {
          await vscode.env.clipboard.writeText(socketPath);
          void vscode.window.showInformationMessage(`Copied socket path: ${socketPath}`);
        }
        return;
      }
    }
  }

  private async handleSpaceAction(action?: string, spaceId?: string): Promise<void> {
    if (action === 'configureSpaceMenu') {
      await vscode.commands.executeCommand('herdrBridge.configureSpaceMenu');
      return;
    }
    if (!action || !spaceId) {
      return;
    }
    const space = this.deps.hub.getSpaces().find((sp) => sp.id === spaceId);
    if (!space) {
      return;
    }
    const cmdMap: Record<string, string> = {
      newTerminalInSpace: 'herdrBridge.newTerminalInSpace',
      openSpaceFolder: 'herdrBridge.openSpaceFolder',
      renameSpace: 'herdrBridge.renameSpace',
    };
    const cmd = cmdMap[action];
    if (cmd) {
      await vscode.commands.executeCommand(cmd, { space });
    }
  }

  private async handleTerminalAction(action?: string, address?: string): Promise<void> {
    if (action === 'configureTerminalMenu') {
      await vscode.commands.executeCommand('herdrBridge.configureTerminalMenu');
      return;
    }
    if (!action || !address) {
      return;
    }
    const term = this.deps.hub.getTerminalById(address);
    const arg = term ? { terminal: term } : address;
    const cmdMap: Record<string, string> = {
      openTerminal: 'herdrBridge.openTerminal',
      openTerminalNative: 'herdrBridge.openTerminalNative',
      openTerminalWebview: 'herdrBridge.openTerminalWebview',
      adoptTerminalToSpace: 'herdrBridge.adoptTerminalToSpace',
      interruptTerminal: 'herdrBridge.interruptTerminal',
      killTerminal: 'herdrBridge.killTerminal',
      previewInArp: 'herdrBridge.previewInArp',
      openNoteInArp: 'herdrBridge.openNoteInArp',
      setGtdInArp: 'herdrBridge.setGtdInArp',
      linkToArpSession: 'herdrBridge.linkToArpSession',
      unlinkFromArpSession: 'herdrBridge.unlinkFromArpSession',
    };
    const cmd = cmdMap[action];
    if (cmd) {
      await vscode.commands.executeCommand(cmd, arg);
    }
  }

  private serializeTerminalForSpace(
    term: HcTerminal,
    spaceFolder?: string
  ): SidebarTerminalDto {
    const syncedSession = this.deps.resolveArpSession(term);
    const prog = detectAgentProgram(term);
    const status = term.status?.state || term.state;
    const effectiveCwd = term.foreground?.cwd || term.cwd;
    const folder = effectiveCwd ? path.basename(effectiveCwd) : '';
    const spaceBase = spaceFolder ? path.basename(spaceFolder) : '';
    const folderLabel = folder && folder !== spaceBase ? folder : !spaceBase ? folder : '';
    const description = [status, folderLabel].filter(Boolean).join(' · ');

    const tooltipLines = [
      `Address: ${term.address}`,
      syncedSession
        ? `Session: [${syncedSession.provider}] ${syncedSession.title} (${syncedSession.id})`
        : '',
      `State: ${term.state} (${term.status?.state ?? 'idle'})`,
      term.foreground?.name ? `Process: ${term.foreground.name}` : '',
      effectiveCwd ? `CWD: ${effectiveCwd}` : '',
      term.status?.msg ? `Message: ${term.status.msg}` : '',
      `Size: ${term.cols}×${term.rows}`,
    ].filter(Boolean);

    return {
      address: term.address,
      label: formatTerminalDisplayName(term, syncedSession?.title),
      description,
      tooltip: tooltipLines.join('\n'),
      statusKind: classifyStatusKind(term),
      agentIconKey: prog.iconKey,
      isAgent: prog.isAgent,
      isLive: term.state === 'live',
      unassigned: !term.labels?.['herdr.space'],
      hasArpLink: Boolean(extractArpSessionRef(term)?.id),
      arpSynced: Boolean(syncedSession),
    };
  }

  private serializeTerminalForSession(term: HcTerminal): SidebarTerminalDto {
    const syncedSession = this.deps.resolveArpSession(term);
    const prog = detectAgentProgram(term);
    const spaceName = this.deps.hub.getSpaceNameForTerminal(term);
    const rawTitle =
      syncedSession?.title || term.status?.title || term.title || term.name || '';
    const effectiveCwd = term.foreground?.cwd || term.cwd;
    const displayTitle =
      rawTitle.trim() ||
      spaceName ||
      (term.cwd ? path.basename(term.cwd) : term.address);

    const progress =
      typeof term.status?.progress === 'number' ? `${term.status.progress}%` : '';
    const msgSnippet = term.status?.msg?.trim() ? term.status.msg.trim().slice(0, 48) : '';
    const age = formatRelativeTime(term.status_ms || term.created_ms);
    const location = spaceName || (effectiveCwd ? path.basename(effectiveCwd) : term.address);
    const description = [location, progress || msgSnippet, age].filter(Boolean).join(' · ');

    const sessionId = term.labels?.['alma.session'] || syncedSession?.id;
    const tooltipLines = [
      `${prog.label} (${term.address})`,
      syncedSession ? `Session Title: ${syncedSession.title}` : '',
      `Status: ${term.status?.state ?? 'idle'}${term.status?.kind ? ` (${term.status.kind})` : ''}`,
      term.status?.msg ? `Message: ${term.status.msg}` : '',
      spaceName ? `Space: ${spaceName}` : '',
      effectiveCwd ? `CWD: ${effectiveCwd}` : '',
      sessionId ? `Session: ${sessionId}` : '',
      age ? `Updated: ${age}` : '',
    ].filter(Boolean);

    return {
      address: term.address,
      label: prog.iconKey ? displayTitle : `[${prog.label}] ${displayTitle}`,
      description,
      tooltip: tooltipLines.join('\n'),
      statusKind: classifyStatusKind(term),
      agentIconKey: prog.iconKey,
      isAgent: prog.isAgent,
      isLive: term.state === 'live',
      unassigned: !term.labels?.['herdr.space'],
      hasArpLink: Boolean(extractArpSessionRef(term)?.id),
      arpSynced: Boolean(syncedSession),
    };
  }

  private buildSpacesTab() {
    const spaces: SidebarSpaceDto[] = this.deps.hub.getSpaces().map((sp) => {
      const folderName = sp.folder ? path.basename(sp.folder) : '';
      const folderLabel = folderName && folderName !== sp.name ? folderName : '';
      const expanded =
        sp.id in this.spaceExpansion
          ? Boolean(this.spaceExpansion[sp.id])
          : sp.terminals.length > 0;
      const tooltip = [
        `Space: ${sp.name}`,
        `ID: ${sp.id}`,
        sp.folder ? `Folder: ${sp.folder}` : '',
        `Terminals: ${sp.terminals.length}`,
      ]
        .filter(Boolean)
        .join('\n');

      return {
        id: sp.id,
        name: sp.name,
        folder: sp.folder,
        folderLabel,
        terminalCount: sp.terminals.length,
        statusKind: classifySpaceStatusKind(sp),
        expanded,
        tooltip,
        terminals: expanded
          ? sp.terminals.map((t) => this.serializeTerminalForSpace(t, sp.folder))
          : [],
      };
    });

    const unassignedTerms = this.deps.hub.getUnassignedTerminals();
    const unassignedExpanded =
      '__unassigned__' in this.spaceExpansion
        ? Boolean(this.spaceExpansion.__unassigned__)
        : true;

    return {
      spaces,
      unassigned: {
        count: unassignedTerms.length,
        expanded: unassignedExpanded,
        terminals: unassignedExpanded
          ? unassignedTerms.map((t) => this.serializeTerminalForSpace(t))
          : [],
      },
    };
  }

  private buildSessionsTab(): { summary: SessionSummary; buckets: SidebarBucketDto[] } {
    const grouped: Record<SessionBucket, HcTerminal[]> = {
      needsYou: [],
      working: [],
      done: [],
      idle: [],
    };
    for (const term of this.deps.hub.getTerminals()) {
      const bucket = classifySessionBucket(term);
      if (bucket) {
        grouped[bucket].push(term);
      }
    }

    const buckets: SidebarBucketDto[] = [];
    for (const bucket of BUCKET_ORDER) {
      if (grouped[bucket].length === 0) {
        continue;
      }
      grouped[bucket].sort(
        (a, b) => (b.status_ms ?? b.created_ms) - (a.status_ms ?? a.created_ms)
      );
      const expanded =
        bucket in this.bucketExpansion
          ? Boolean(this.bucketExpansion[bucket])
          : bucket !== 'idle';
      buckets.push({
        bucket,
        label: BUCKET_LABELS[bucket],
        count: grouped[bucket].length,
        expanded,
        items: expanded ? grouped[bucket].map((t) => this.serializeTerminalForSession(t)) : [],
      });
    }

    return {
      summary: this.deps.hub.getSessionSummary(),
      buckets,
    };
  }

  private buildConnectionDto(): SidebarConnectionDto {
    const env = this.deps.hub.getEnvStatus();
    const preferredMode = this.deps.terminals.getPreferredMode();
    return {
      state: this.deps.hub.getConnectionState(),
      expanded: this.connectionExpanded,
      preferredMode,
      modeLabel: preferredMode === 'webview' ? 'XTerm Webview (Mode B)' : 'Native Terminal (Mode A)',
      hcCli: env?.hcCli ?? { installed: false },
      daemon: env?.daemon ?? {
        running: false,
        socketPath: this.deps.hub.client.getSocketPath(),
      },
      herdrApp: env?.herdrApp ?? { installed: false },
    };
  }

  private buildMenuConfig() {
    const config = vscode.workspace.getConfiguration('herdrBridge');
    return {
      terminal: {
        mainActions: loadMainTerminalActions(config),
        itemOrder: loadTerminalItemOrder(config),
        labels: { ...TERMINAL_MENU_ACTION_LABELS },
      },
      space: {
        mainActions: loadMainSpaceActions(config),
        itemOrder: loadSpaceItemOrder(config),
        labels: { ...SPACE_MENU_ACTION_LABELS },
      },
    };
  }

  private async postState(): Promise<void> {
    if (!this.view) {
      return;
    }

    await this.view.webview.postMessage({
      type: 'state',
      activeTab: this.activeTab,
      arpAvailable: isArpInstalled(),
      providerIcons: buildWebviewAgentIconMap(this.view.webview, this.deps.context.extensionUri),
      menuConfig: this.buildMenuConfig(),
      connection: this.buildConnectionDto(),
      spacesTab: this.buildSpacesTab(),
      sessionsTab: this.buildSessionsTab(),
    });
  }
}

function classifyStatusKind(term: HcTerminal): SidebarStatusKind {
  const state = term.status?.state;
  if (state === 'blocked' || state === 'error') {
    return 'needsYou';
  }
  if (state === 'working') {
    return 'working';
  }
  if (state === 'done') {
    return 'done';
  }
  return 'idle';
}

function classifySpaceStatusKind(space: HerdrSpace): 'needsYou' | 'working' | undefined {
  if (space.terminals.some((t) => t.status?.state === 'blocked' || t.status?.state === 'error')) {
    return 'needsYou';
  }
  if (space.terminals.some((t) => t.status?.state === 'working')) {
    return 'working';
  }
  return undefined;
}

function isSessionBucket(value: unknown): value is SessionBucket {
  return value === 'needsYou' || value === 'working' || value === 'done' || value === 'idle';
}
