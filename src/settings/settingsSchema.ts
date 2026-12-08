export type SettingFieldType = 'string' | 'number' | 'boolean' | 'enum';

export type SettingsSectionId =
  | 'general'
  | 'terminal'
  | 'connection'
  | 'machines'
  | 'terminalMenu'
  | 'spaceMenu';

export interface SettingField {
  key: string;
  label: string;
  description: string;
  type: SettingFieldType;
  default: string | number | boolean;
  enum?: string[];
  enumLabels?: Record<string, string>;
  minimum?: number;
  maximum?: number;
  placeholder?: string;
}

export interface SettingSection {
  id: SettingsSectionId;
  title: string;
  description?: string;
  fields: SettingField[];
}

export function getSettingSections(): SettingSection[] {
  return [
    {
      id: 'general',
      title: 'General',
      description: 'Sidebar layout and agent session notifications.',
      fields: [
        {
          key: 'sidebarViewMode',
          label: 'Sidebar View Mode',
          description:
            'Choose between the unified Webview panel, legacy VS Code TreeViews, or both.',
          type: 'enum',
          default: 'webview',
          enum: ['webview', 'tree', 'both'],
          enumLabels: {
            webview: 'Unified Webview Panel',
            tree: 'Legacy VS Code TreeViews',
            both: 'Show Both',
          },
        },
        {
          key: 'notifications',
          label: 'Session Notifications',
          description: 'Notification level for Herdr agent session state transitions.',
          type: 'enum',
          default: 'all',
          enum: ['all', 'attentionOnly', 'off'],
          enumLabels: {
            all: 'All (Attention & Finished)',
            attentionOnly: 'Attention Only (Blocked / Error)',
            off: 'Off',
          },
        },
      ],
    },
    {
      id: 'terminal',
      title: 'Terminal',
      description: 'Default terminal host mode, Herdr profile close behavior, and scrollback history.',
      fields: [
        {
          key: 'terminalMode',
          label: 'Default Terminal Mode',
          description: 'Default terminal host mode when opening a Herdr terminal.',
          type: 'enum',
          default: 'native',
          enum: ['native', 'webview'],
          enumLabels: {
            native: 'Mode A: VS Code Native Pseudoterminal',
            webview: 'Mode B: Embedded XTerm Webview',
          },
        },
        {
          key: 'profileCloseBehavior',
          label: 'Herdr Profile Close Behavior',
          description: 'What happens when a newly opened Herdr profile terminal closes.',
          type: 'enum',
          default: 'endSession',
          enum: ['endSession', 'keepRunning'],
          enumLabels: {
            endSession: 'End Session',
            keepRunning: 'Keep Running',
          },
        },
        {
          key: 'profileKeepAgentSessions',
          label: 'Keep Agent Sessions Running',
          description: 'Detach from detected agent sessions instead of ending them when a Herdr profile tab closes.',
          type: 'boolean',
          default: true,
        },
        {
          key: 'historyLines',
          label: 'Scrollback History Lines',
          description:
            'Number of scrollback history lines requested when attaching to a Herdr terminal (0–50000).',
          type: 'number',
          default: 1000,
          minimum: 0,
          maximum: 50000,
        },
      ],
    },
    {
      id: 'connection',
      title: 'Connection',
      description: 'Local herdr-core (hc) daemon and Unix socket settings.',
      fields: [
        {
          key: 'socketPath',
          label: 'Custom Socket Path',
          description:
            'Custom path to herdr-core (hc) Unix socket. Leave empty to use HC_SOCKET or the platform default.',
          type: 'string',
          default: '',
          placeholder: 'Platform default',
        },
        {
          key: 'autoStartDaemon',
          label: 'Auto-Start Daemon',
          description:
            'Automatically start the local hc daemon if hc is installed and the default socket is not running.',
          type: 'boolean',
          default: true,
        },
      ],
    },
  ];
}

export function findSettingField(key: string): SettingField | undefined {
  for (const section of getSettingSections()) {
    const field = section.fields.find((entry) => entry.key === key);
    if (field) {
      return field;
    }
  }
  return undefined;
}

export function getAllSettingKeys(): string[] {
  return getSettingSections().flatMap((section) => section.fields.map((field) => field.key));
}
