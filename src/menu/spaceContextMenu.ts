import * as vscode from 'vscode';

export type SpaceMenuAction = 'newTerminalInSpace' | 'openSpaceFolder' | 'renameSpace';

export const ALL_SPACE_MENU_ACTIONS: SpaceMenuAction[] = [
  'newTerminalInSpace',
  'openSpaceFolder',
  'renameSpace',
];

export const DEFAULT_MAIN_SPACE_ACTIONS: SpaceMenuAction[] = [
  'newTerminalInSpace',
  'openSpaceFolder',
];

export const SPACE_MENU_ACTION_LABELS: Record<SpaceMenuAction, string> = {
  newTerminalInSpace: 'New Terminal in Space',
  openSpaceFolder: 'Open Space Folder in New Window',
  renameSpace: 'Rename Space',
};

export const SPACE_MENU_ACTION_BADGES: Partial<Record<SpaceMenuAction, string>> = {
  openSpaceFolder: 'Folder',
};

const CONFIG_KEY = 'spaceMenu.mainActions';
const ORDER_CONFIG_KEY = 'spaceMenu.itemOrder';

export interface SpaceMenuEditorState {
  order: SpaceMenuAction[];
  mainActions: SpaceMenuAction[];
  allActions: SpaceMenuAction[];
  labels: Record<SpaceMenuAction, string>;
  badges: Partial<Record<SpaceMenuAction, string>>;
  defaultMainActions: SpaceMenuAction[];
  defaultOrder: SpaceMenuAction[];
}

export function isSpaceMenuAction(value: string): value is SpaceMenuAction {
  return ALL_SPACE_MENU_ACTIONS.includes(value as SpaceMenuAction);
}

/**
 * Normalizes and deduplicates main space menu actions.
 * Preserves an empty array when the user intentionally unchecks every item.
 */
export function normalizeMainSpaceActions(actions: readonly string[]): SpaceMenuAction[] {
  const seen = new Set<SpaceMenuAction>();
  const output: SpaceMenuAction[] = [];

  for (const entry of actions) {
    if (!isSpaceMenuAction(entry) || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    output.push(entry);
  }

  return output;
}

/**
 * Normalizes the full space item order and appends any missing actions in default order.
 */
export function normalizeSpaceItemOrder(order: readonly string[]): SpaceMenuAction[] {
  const seen = new Set<SpaceMenuAction>();
  const output: SpaceMenuAction[] = [];

  for (const entry of order) {
    if (!isSpaceMenuAction(entry) || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    output.push(entry);
  }

  for (const action of ALL_SPACE_MENU_ACTIONS) {
    if (!seen.has(action)) {
      output.push(action);
    }
  }

  return output;
}

export function loadMainSpaceActions(config: vscode.WorkspaceConfiguration): SpaceMenuAction[] {
  const stored = config.get<string[]>(CONFIG_KEY, DEFAULT_MAIN_SPACE_ACTIONS);
  return Array.isArray(stored)
    ? normalizeMainSpaceActions(stored)
    : [...DEFAULT_MAIN_SPACE_ACTIONS];
}

export async function saveMainSpaceActions(
  config: vscode.WorkspaceConfiguration,
  actions: readonly SpaceMenuAction[]
): Promise<void> {
  await config.update(
    CONFIG_KEY,
    normalizeMainSpaceActions(actions),
    vscode.ConfigurationTarget.Global
  );
}

export function loadSpaceItemOrder(config: vscode.WorkspaceConfiguration): SpaceMenuAction[] {
  const stored = config.get<string[]>(ORDER_CONFIG_KEY, ALL_SPACE_MENU_ACTIONS);
  return normalizeSpaceItemOrder(Array.isArray(stored) ? stored : ALL_SPACE_MENU_ACTIONS);
}

export async function saveSpaceItemOrder(
  config: vscode.WorkspaceConfiguration,
  order: readonly SpaceMenuAction[]
): Promise<void> {
  await config.update(
    ORDER_CONFIG_KEY,
    normalizeSpaceItemOrder(order),
    vscode.ConfigurationTarget.Global
  );
}

export function buildSpaceMenuEditorState(
  mainActions: readonly SpaceMenuAction[],
  itemOrder: readonly SpaceMenuAction[] = ALL_SPACE_MENU_ACTIONS
): SpaceMenuEditorState {
  return {
    order: normalizeSpaceItemOrder(itemOrder),
    mainActions: normalizeMainSpaceActions(mainActions),
    allActions: [...ALL_SPACE_MENU_ACTIONS],
    labels: { ...SPACE_MENU_ACTION_LABELS },
    badges: { ...SPACE_MENU_ACTION_BADGES },
    defaultMainActions: [...DEFAULT_MAIN_SPACE_ACTIONS],
    defaultOrder: [...ALL_SPACE_MENU_ACTIONS],
  };
}

export function spaceItemOrderFromEditorState(order: readonly string[]): SpaceMenuAction[] {
  return normalizeSpaceItemOrder(order);
}

export function mainSpaceActionsFromEditorState(
  order: readonly string[],
  checkedIds: readonly string[]
): SpaceMenuAction[] {
  const checkedSet = new Set(checkedIds.filter(isSpaceMenuAction));
  const output: SpaceMenuAction[] = [];
  const seen = new Set<SpaceMenuAction>();

  for (const entry of order) {
    if (!isSpaceMenuAction(entry) || !checkedSet.has(entry) || seen.has(entry)) {
      continue;
    }
    seen.add(entry);
    output.push(entry);
  }

  return output;
}
