import * as vscode from 'vscode';

export type TerminalMenuAction =
  | 'openTerminalNative'
  | 'openTerminalWebview'
  | 'adoptTerminalToSpace'
  | 'interruptTerminal'
  | 'killTerminal'
  | 'previewInArp'
  | 'openNoteInArp'
  | 'setGtdInArp'
  | 'linkToArpSession'
  | 'unlinkFromArpSession';

export const ALL_TERMINAL_MENU_ACTIONS: TerminalMenuAction[] = [
  'openTerminalNative',
  'openTerminalWebview',
  'adoptTerminalToSpace',
  'interruptTerminal',
  'killTerminal',
  'previewInArp',
  'openNoteInArp',
  'setGtdInArp',
  'linkToArpSession',
  'unlinkFromArpSession',
];

export const DEFAULT_MAIN_TERMINAL_ACTIONS: TerminalMenuAction[] = [
  'openTerminalNative',
  'openTerminalWebview',
  'adoptTerminalToSpace',
  'interruptTerminal',
  'killTerminal',
];

export const TERMINAL_MENU_ACTION_LABELS: Record<TerminalMenuAction, string> = {
  openTerminalNative: 'Open in Native Terminal (Mode A)',
  openTerminalWebview: 'Open in XTerm Webview (Mode B)',
  adoptTerminalToSpace: 'Adopt into Space…',
  interruptTerminal: 'Interrupt (Ctrl+C)',
  killTerminal: 'Kill Terminal',
  previewInArp: 'Preview Transcript in Agent Resume',
  openNoteInArp: 'Open Session Note in Agent Resume',
  setGtdInArp: 'Set GTD Status in Agent Resume',
  linkToArpSession: 'Link Terminal to Agent Resume Session…',
  unlinkFromArpSession: 'Unlink Terminal from Agent Resume Session',
};

export const TERMINAL_MENU_ACTION_BADGES: Partial<Record<TerminalMenuAction, string>> = {
  adoptTerminalToSpace: 'Unassigned',
  previewInArp: 'ARP',
  openNoteInArp: 'ARP',
  setGtdInArp: 'ARP',
  linkToArpSession: 'ARP',
  unlinkFromArpSession: 'ARP · Linked',
};

const CONFIG_KEY = 'terminalMenu.mainActions';
const ORDER_CONFIG_KEY = 'terminalMenu.itemOrder';

export interface TerminalMenuEditorState {
  order: TerminalMenuAction[];
  mainActions: TerminalMenuAction[];
  allActions: TerminalMenuAction[];
  labels: Record<TerminalMenuAction, string>;
  badges: Partial<Record<TerminalMenuAction, string>>;
  defaultMainActions: TerminalMenuAction[];
  defaultOrder: TerminalMenuAction[];
}

export function isTerminalMenuAction(value: string): value is TerminalMenuAction {
  return ALL_TERMINAL_MENU_ACTIONS.includes(value as TerminalMenuAction);
}

/**
 * Normalizes and deduplicates main terminal menu actions.
 * Preserves an empty array when the user intentionally unchecks every item.
 */
export function normalizeMainTerminalActions(actions: readonly string[]): TerminalMenuAction[] {
  const seen = new Set<TerminalMenuAction>();
  const output: TerminalMenuAction[] = [];

  for (const entry of actions) {
    if (!isTerminalMenuAction(entry) || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    output.push(entry);
  }

  return output;
}

/**
 * Normalizes the full terminal item order and appends any missing actions in default order.
 */
export function normalizeTerminalItemOrder(order: readonly string[]): TerminalMenuAction[] {
  const seen = new Set<TerminalMenuAction>();
  const output: TerminalMenuAction[] = [];

  for (const entry of order) {
    if (!isTerminalMenuAction(entry) || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    output.push(entry);
  }

  for (const action of ALL_TERMINAL_MENU_ACTIONS) {
    if (!seen.has(action)) {
      output.push(action);
    }
  }

  return output;
}

export function loadMainTerminalActions(config: vscode.WorkspaceConfiguration): TerminalMenuAction[] {
  const stored = config.get<string[]>(CONFIG_KEY, DEFAULT_MAIN_TERMINAL_ACTIONS);
  return Array.isArray(stored)
    ? normalizeMainTerminalActions(stored)
    : [...DEFAULT_MAIN_TERMINAL_ACTIONS];
}

export async function saveMainTerminalActions(
  config: vscode.WorkspaceConfiguration,
  actions: readonly TerminalMenuAction[]
): Promise<void> {
  await config.update(
    CONFIG_KEY,
    normalizeMainTerminalActions(actions),
    vscode.ConfigurationTarget.Global
  );
}

export function loadTerminalItemOrder(config: vscode.WorkspaceConfiguration): TerminalMenuAction[] {
  const stored = config.get<string[]>(ORDER_CONFIG_KEY, ALL_TERMINAL_MENU_ACTIONS);
  return normalizeTerminalItemOrder(Array.isArray(stored) ? stored : ALL_TERMINAL_MENU_ACTIONS);
}

export async function saveTerminalItemOrder(
  config: vscode.WorkspaceConfiguration,
  order: readonly TerminalMenuAction[]
): Promise<void> {
  await config.update(
    ORDER_CONFIG_KEY,
    normalizeTerminalItemOrder(order),
    vscode.ConfigurationTarget.Global
  );
}

export function buildTerminalMenuEditorState(
  mainActions: readonly TerminalMenuAction[],
  itemOrder: readonly TerminalMenuAction[] = ALL_TERMINAL_MENU_ACTIONS
): TerminalMenuEditorState {
  return {
    order: normalizeTerminalItemOrder(itemOrder),
    mainActions: normalizeMainTerminalActions(mainActions),
    allActions: [...ALL_TERMINAL_MENU_ACTIONS],
    labels: { ...TERMINAL_MENU_ACTION_LABELS },
    badges: { ...TERMINAL_MENU_ACTION_BADGES },
    defaultMainActions: [...DEFAULT_MAIN_TERMINAL_ACTIONS],
    defaultOrder: [...ALL_TERMINAL_MENU_ACTIONS],
  };
}

export function terminalItemOrderFromEditorState(order: readonly string[]): TerminalMenuAction[] {
  return normalizeTerminalItemOrder(order);
}

export function mainTerminalActionsFromEditorState(
  order: readonly string[],
  checkedIds: readonly string[]
): TerminalMenuAction[] {
  const checkedSet = new Set(checkedIds.filter(isTerminalMenuAction));
  const output: TerminalMenuAction[] = [];
  const seen = new Set<TerminalMenuAction>();

  for (const entry of order) {
    if (!isTerminalMenuAction(entry) || !checkedSet.has(entry) || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    output.push(entry);
  }

  return output;
}
