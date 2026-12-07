import * as vscode from 'vscode';
import type { HcTerminal } from '../hc/types';
import type { HerdrHub } from '../hub/herdrHub';
import { NativeTerminalHandle, registerNativeTerminalLinkProvider } from './nativeTerminal';
import { formatTerminalDisplayName, type HerdrTerminalHandle, type TerminalMode } from './types';
import { WebviewTerminalHandle } from './webviewTerminal';

const PERSISTED_NATIVE_TERMINALS_KEY = 'herdrBridge.openNativeTerminals.v1';

interface PersistedNativeTerminals {
  terminals: string[];
  activeTerminalId?: string;
}

export class TerminalManager implements vscode.Disposable {
  private readonly handles = new Map<string, HerdrTerminalHandle>();
  private readonly nativeRegistry = new WeakMap<vscode.Terminal, NativeTerminalHandle>();
  private readonly disposables: vscode.Disposable[] = [];
  private activeTerminalId: string | undefined;
  private isDisposing = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly hub: HerdrHub,
    private readonly workspaceState?: vscode.Memento,
    private readonly resolveDisplayName?: (term: HcTerminal) => string,
    private readonly onUserInput?: (terminalId: string, data: string) => void,
    private readonly onTerminalClosed?: (terminalId: string) => void
  ) {
    this.disposables.push(registerNativeTerminalLinkProvider(this.nativeRegistry));

    this.disposables.push(
      vscode.window.onDidChangeActiveTerminal((term) => {
        if (!term) {
          return;
        }
        const handle = this.nativeRegistry.get(term);
        if (handle) {
          this.activeTerminalId = handle.terminalId;
          handle.setFocused(true);
          void this.hub.markTerminalSeen(handle.terminalId);
          this.persistNativeTerminals();
        }
      })
    );
  }

  getPreferredMode(): TerminalMode {
    const mode = vscode.workspace
      .getConfiguration('herdrBridge')
      .get<string>('terminalMode', 'native');
    return mode === 'webview' ? 'webview' : 'native';
  }

  private getHistoryLines(): number {
    return vscode.workspace.getConfiguration('herdrBridge').get<number>('historyLines', 1000);
  }

  getActiveTerminalId(): string | undefined {
    if (this.activeTerminalId && this.handles.has(this.activeTerminalId)) {
      return this.activeTerminalId;
    }
    const first = this.handles.keys().next();
    return first.done ? undefined : first.value;
  }

  getOpenHandles(): HerdrTerminalHandle[] {
    return Array.from(this.handles.values());
  }

  private displayNameFor(term: HcTerminal): string {
    return this.resolveDisplayName ? this.resolveDisplayName(term) : formatTerminalDisplayName(term);
  }

  refreshDisplayNames(): void {
    for (const [terminalId, handle] of this.handles) {
      const termInfo = this.hub.getTerminalById(terminalId);
      if (!termInfo) {
        continue;
      }
      handle.updateDisplayName?.(this.displayNameFor(termInfo));
    }
  }

  markFocusedTerminalSeen(): void {
    for (const [terminalId, handle] of this.handles) {
      if (handle.isFocused?.()) {
        void this.hub.markTerminalSeen(terminalId);
      }
    }
  }

  private persistNativeTerminals(): void {
    if (!this.workspaceState || this.isDisposing) {
      return;
    }
    const terminals = Array.from(this.handles.values())
      .filter((h) => h.mode === 'native')
      .map((h) => h.terminalId);
    const active =
      this.activeTerminalId && terminals.includes(this.activeTerminalId)
        ? this.activeTerminalId
        : undefined;
    void this.workspaceState.update(PERSISTED_NATIVE_TERMINALS_KEY, {
      terminals,
      activeTerminalId: active,
    } satisfies PersistedNativeTerminals);
  }

  private revealExisting(
    terminalId: string,
    modeOverride?: TerminalMode,
    preserveFocus = false
  ): HerdrTerminalHandle | undefined {
    const existing = this.handles.get(terminalId);
    if (!existing || (modeOverride && existing.mode !== modeOverride)) {
      return undefined;
    }
    this.activeTerminalId = terminalId;
    existing.reveal(preserveFocus);
    if (!preserveFocus) {
      void this.hub.markTerminalSeen(terminalId);
    }
    this.persistNativeTerminals();
    return existing;
  }

  async openTerminal(
    terminalId: string,
    modeOverride?: TerminalMode,
    options?: { preserveFocus?: boolean }
  ): Promise<HerdrTerminalHandle> {
    const existing = this.revealExisting(terminalId, modeOverride, options?.preserveFocus);
    if (existing) {
      return existing;
    }

    let termInfo = this.hub.getTerminalById(terminalId);
    if (!termInfo) {
      termInfo = await this.hub.client.getTerminal(terminalId);
      // Another click may have opened the terminal while the lookup was pending.
      const opened = this.revealExisting(terminalId, modeOverride, options?.preserveFocus);
      if (opened) {
        return opened;
      }
    }

    // Only an explicit mode switch replaces a terminal that is already open.
    this.handles.get(terminalId)?.dispose();
    const targetMode = modeOverride ?? this.getPreferredMode();
    const historyLines = this.getHistoryLines();
    const initialDisplayName = this.displayNameFor(termInfo);
    let handle: HerdrTerminalHandle;

    if (targetMode === 'webview') {
      handle = new WebviewTerminalHandle(
        this.extensionUri,
        this.hub.client,
        termInfo,
        historyLines,
        (id) => {
          void this.openTerminal(id, 'native');
        },
        (id) => {
          this.activeTerminalId = id;
          void this.hub.markTerminalSeen(id);
        },
        undefined,
        initialDisplayName,
        (id, data) => {
          void this.hub.markTerminalSeen(id);
          this.onUserInput?.(id, data);
        }
      );
    } else {
      handle = new NativeTerminalHandle(
        this.hub.client,
        termInfo,
        historyLines,
        this.nativeRegistry,
        initialDisplayName,
        (id, data) => {
          void this.hub.markTerminalSeen(id);
          this.onUserInput?.(id, data);
        }
      );
    }

    this.handles.set(terminalId, handle);
    this.activeTerminalId = terminalId;
    this.persistNativeTerminals();

    handle.onDidDispose(() => {
      if (this.handles.get(terminalId) === handle) {
        this.handles.delete(terminalId);
      }
      if (this.activeTerminalId === terminalId) {
        this.activeTerminalId = undefined;
      }
      this.onTerminalClosed?.(terminalId);
      this.persistNativeTerminals();
    });

    handle.reveal(options?.preserveFocus);
    if (!options?.preserveFocus) {
      void this.hub.markTerminalSeen(terminalId);
    }
    return handle;
  }

  async reviveWebviewPanel(panel: vscode.WebviewPanel, state: unknown): Promise<void> {
    const rawId = (state as { terminalId?: unknown } | undefined)?.terminalId;
    const terminalId = typeof rawId === 'string' && rawId ? rawId : undefined;
    if (!terminalId || this.handles.has(terminalId)) {
      panel.dispose();
      return;
    }

    let termInfo: HcTerminal | undefined = this.hub.getTerminalById(terminalId);
    if (!termInfo) {
      termInfo = await this.hub.client.getTerminal(terminalId).catch(() => undefined);
    }
    if (!termInfo || termInfo.state !== 'live') {
      panel.dispose();
      return;
    }

    const handle = new WebviewTerminalHandle(
      this.extensionUri,
      this.hub.client,
      termInfo,
      this.getHistoryLines(),
      (id) => {
        void this.openTerminal(id, 'native');
      },
      (id) => {
        this.activeTerminalId = id;
        void this.hub.markTerminalSeen(id);
      },
      panel,
      this.displayNameFor(termInfo),
      (id, data) => {
        void this.hub.markTerminalSeen(id);
        this.onUserInput?.(id, data);
      }
    );

    this.handles.set(terminalId, handle);
    if (panel.active) {
      this.activeTerminalId = terminalId;
      void this.hub.markTerminalSeen(terminalId);
    }

    handle.onDidDispose(() => {
      if (this.handles.get(terminalId) === handle) {
        this.handles.delete(terminalId);
      }
      if (this.activeTerminalId === terminalId) {
        this.activeTerminalId = undefined;
      }
      this.onTerminalClosed?.(terminalId);
    });
  }

  async restoreNativeTerminals(): Promise<void> {
    const saved = this.workspaceState?.get<PersistedNativeTerminals>(PERSISTED_NATIVE_TERMINALS_KEY);
    if (!saved?.terminals?.length || this.isDisposing) {
      return;
    }

    const uniqueIds = Array.from(new Set(saved.terminals));
    for (const id of uniqueIds) {
      if (this.isDisposing || this.handles.has(id)) {
        continue;
      }
      const termInfo = this.hub.getTerminalById(id);
      if (!termInfo || termInfo.state !== 'live') {
        continue;
      }
      await this.openTerminal(id, 'native', {
        preserveFocus: id !== saved.activeTerminalId,
      }).catch(() => undefined);
    }

    if (saved.activeTerminalId && this.handles.has(saved.activeTerminalId)) {
      this.activeTerminalId = saved.activeTerminalId;
      this.handles.get(saved.activeTerminalId)?.reveal(false);
    }
    this.persistNativeTerminals();
  }

  async sendTextToTerminal(terminalId: string, text: string): Promise<void> {
    const openHandle = this.handles.get(terminalId);
    if (openHandle) {
      openHandle.sendText(text, true);
      openHandle.reveal();
      return;
    }
    await this.hub.client.sendText(terminalId, text);
  }

  closeTerminal(terminalId: string): void {
    const openHandle = this.handles.get(terminalId);
    if (!openHandle) {
      return;
    }
    this.handles.delete(terminalId);
    if (this.activeTerminalId === terminalId) {
      this.activeTerminalId = undefined;
    }
    this.persistNativeTerminals();
    openHandle.dispose();
  }

  dispose(): void {
    this.isDisposing = true;
    for (const handle of this.handles.values()) {
      handle.dispose();
    }
    this.handles.clear();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
