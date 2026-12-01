import * as vscode from 'vscode';
import {
  buildSpaceMenuEditorState,
  loadMainSpaceActions,
  loadSpaceItemOrder,
  mainSpaceActionsFromEditorState,
  normalizeMainSpaceActions,
  saveMainSpaceActions,
  saveSpaceItemOrder,
  spaceItemOrderFromEditorState,
  type SpaceMenuEditorState,
} from '../menu/spaceContextMenu';
import {
  buildTerminalMenuEditorState,
  loadMainTerminalActions,
  loadTerminalItemOrder,
  mainTerminalActionsFromEditorState,
  normalizeMainTerminalActions,
  saveMainTerminalActions,
  saveTerminalItemOrder,
  terminalItemOrderFromEditorState,
  type TerminalMenuEditorState,
} from '../menu/terminalContextMenu';
import {
  findSettingField,
  getAllSettingKeys,
  getSettingSections,
  type SettingField,
  type SettingSection,
} from './settingsSchema';

export interface SettingsSnapshot {
  sections: SettingSection[];
  values: Record<string, unknown>;
  terminalMenu: TerminalMenuEditorState;
  spaceMenu: SpaceMenuEditorState;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isMenuEditorPayload(value: unknown): value is { order: string[]; checked: string[] } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    isStringArray((value as { order?: unknown }).order) &&
    isStringArray((value as { checked?: unknown }).checked)
  );
}

export function loadSettingsSnapshot(): SettingsSnapshot {
  const config = vscode.workspace.getConfiguration('herdrBridge');
  const values: Record<string, unknown> = {};

  for (const key of getAllSettingKeys()) {
    const field = findSettingField(key);
    if (!field) {
      continue;
    }
    values[key] = normalizeValue(field, config.get(field.key, field.default));
  }

  return {
    sections: getSettingSections(),
    values,
    terminalMenu: buildTerminalMenuEditorState(
      loadMainTerminalActions(config),
      loadTerminalItemOrder(config)
    ),
    spaceMenu: buildSpaceMenuEditorState(
      loadMainSpaceActions(config),
      loadSpaceItemOrder(config)
    ),
  };
}

async function applyMenuConfigPatch<T extends string>(
  raw: unknown,
  invalidErrorMessage: string,
  handlers: {
    loadOrder: () => T[];
    normalizeMain: (actions: readonly string[]) => T[];
    mainFromEditor: (order: readonly string[], checked: readonly string[]) => T[];
    orderFromEditor: (order: readonly string[]) => T[];
    saveMain: (actions: readonly T[]) => Promise<void>;
    saveOrder: (order: readonly T[]) => Promise<void>;
  }
): Promise<void> {
  let nextMainActions: T[];
  let nextItemOrder: T[];

  if (isStringArray(raw)) {
    nextMainActions = handlers.normalizeMain(raw);
    nextItemOrder = handlers.loadOrder();
  } else if (isMenuEditorPayload(raw)) {
    nextMainActions = handlers.mainFromEditor(raw.order, raw.checked);
    nextItemOrder = handlers.orderFromEditor(raw.order);
  } else {
    throw new Error(invalidErrorMessage);
  }

  await handlers.saveMain(nextMainActions);
  await handlers.saveOrder(nextItemOrder);
}

export async function applySettingsPatch(patch: Record<string, unknown>): Promise<void> {
  const config = vscode.workspace.getConfiguration('herdrBridge');
  const allowedKeys = new Set(getAllSettingKeys());

  if ('terminalMenu.mainActions' in patch) {
    await applyMenuConfigPatch(
      patch['terminalMenu.mainActions'],
      'Invalid terminal menu configuration.',
      {
        loadOrder: () => loadTerminalItemOrder(config),
        normalizeMain: normalizeMainTerminalActions,
        mainFromEditor: mainTerminalActionsFromEditorState,
        orderFromEditor: terminalItemOrderFromEditorState,
        saveMain: (actions) => saveMainTerminalActions(config, actions),
        saveOrder: (order) => saveTerminalItemOrder(config, order),
      }
    );
  }

  if ('spaceMenu.mainActions' in patch) {
    await applyMenuConfigPatch(
      patch['spaceMenu.mainActions'],
      'Invalid space menu configuration.',
      {
        loadOrder: () => loadSpaceItemOrder(config),
        normalizeMain: normalizeMainSpaceActions,
        mainFromEditor: mainSpaceActionsFromEditorState,
        orderFromEditor: spaceItemOrderFromEditorState,
        saveMain: (actions) => saveMainSpaceActions(config, actions),
        saveOrder: (order) => saveSpaceItemOrder(config, order),
      }
    );
  }

  for (const [key, value] of Object.entries(patch)) {
    if (
      key === 'terminalMenu.mainActions' ||
      key === 'spaceMenu.mainActions' ||
      !allowedKeys.has(key)
    ) {
      continue;
    }

    const field = findSettingField(key);
    if (!field) {
      continue;
    }

    const normalized = normalizeValue(field, value);
    await config.update(key, normalized, vscode.ConfigurationTarget.Global);
  }
}

export function normalizeValue(field: SettingField, value: unknown): unknown {
  if (field.type === 'boolean') {
    return Boolean(value);
  }

  if (field.type === 'number') {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) {
      return field.default;
    }
    let clamped = parsed;
    if (field.minimum !== undefined) {
      clamped = Math.max(field.minimum, clamped);
    }
    if (field.maximum !== undefined) {
      clamped = Math.min(field.maximum, clamped);
    }
    return clamped;
  }

  if (field.type === 'enum' && field.enum) {
    const text = String(value ?? '').trim();
    return field.enum.includes(text) ? text : field.default;
  }

  return String(value ?? '').trim();
}
