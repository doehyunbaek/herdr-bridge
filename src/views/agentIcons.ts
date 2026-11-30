import * as vscode from 'vscode';

export type WebviewAgentIconEntry = string | { light: string; dark: string };

const COLOR_ICON_PROVIDERS = ['codex', 'claude', 'agy', 'pi', 'omp'] as const;
const THEMED_ICON_PROVIDERS = ['grok', 'opencode', 'prime', 'cursor'] as const;

/** Build webview-safe icon URIs for known agent programs. */
export function buildWebviewAgentIconMap(
  webview: vscode.Webview,
  extensionUri: vscode.Uri
): Record<string, WebviewAgentIconEntry> {
  const map: Record<string, WebviewAgentIconEntry> = {};

  for (const provider of COLOR_ICON_PROVIDERS) {
    map[provider] = webview
      .asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'agents', `${provider}.svg`))
      .toString();
  }

  for (const provider of THEMED_ICON_PROVIDERS) {
    map[provider] = {
      light: webview
        .asWebviewUri(
          vscode.Uri.joinPath(extensionUri, 'resources', 'agents', 'light', `${provider}.svg`)
        )
        .toString(),
      dark: webview
        .asWebviewUri(
          vscode.Uri.joinPath(extensionUri, 'resources', 'agents', 'dark', `${provider}.svg`)
        )
        .toString(),
    };
  }

  map.alma = webview
    .asWebviewUri(vscode.Uri.joinPath(extensionUri, 'resources', 'agents', 'alma.png'))
    .toString();

  return map;
}
