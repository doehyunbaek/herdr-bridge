#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const rootDir = path.join(import.meta.dirname, '..');
const sidebarSource = fs.readFileSync(path.join(rootDir, 'media', 'sidebarPanel.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(rootDir, 'media', 'settings.js'), 'utf8');

function createClassList(el) {
  const set = new Set();
  return {
    add(...tokens) {
      for (const token of tokens) {
        if (token) set.add(token);
      }
      el._className = [...set].join(' ');
    },
    remove(...tokens) {
      for (const token of tokens) set.delete(token);
      el._className = [...set].join(' ');
    },
    toggle(token, force) {
      const next = force === undefined ? !set.has(token) : Boolean(force);
      if (next) set.add(token);
      else set.delete(token);
      el._className = [...set].join(' ');
      return next;
    },
    contains(token) {
      return set.has(token);
    },
    _syncFrom(value) {
      set.clear();
      for (const part of String(value || '').split(/\s+/).filter(Boolean)) {
        set.add(part);
      }
    },
  };
}

function createFakeElement(tagName, id = '') {
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    _className: '',
    children: [],
    childNodes: [],
    dataset: {},
    style: { setProperty(name, value) { this[name] = value; } },
    attributes: {},
    textContent: '',
    _innerHTML: '',
    title: '',
    type: '',
    value: '',
    checked: false,
    disabled: false,
    draggable: false,
    isConnected: true,
    set className(val) {
      this._className = String(val || '');
      this.classList._syncFrom(this._className);
    },
    get className() {
      return this._className;
    },
    set innerHTML(val) {
      this._innerHTML = String(val || '');
      if (this._innerHTML === '') {
        this.children = [];
        this.childNodes = [];
      }
    },
    get innerHTML() {
      return this._innerHTML;
    },
    appendChild(child) {
      this.children.push(child);
      this.childNodes.push(child);
      child.parentNode = this;
      return child;
    },
    setAttribute(name, val) {
      this.attributes[name] = String(val);
    },
    getAttribute(name) {
      return this.attributes[name];
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, event = {}) {
      const ev = {
        type,
        target: this,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of listeners.get(type) || []) {
        fn(ev);
      }
    },
    setPointerCapture() {},
    getBoundingClientRect() {
      return { left: 20, top: 20, right: 200, bottom: 44, width: 180, height: 24 };
    },
    contains(node) {
      if (node === this) return true;
      return this.children.some((c) => c.contains && c.contains(node));
    },
    querySelectorAll(selector) {
      const classes = selector
        .split('.')
        .map((s) => s.trim())
        .filter(Boolean);
      const matches = [];
      const visit = (node) => {
        for (const child of node.children || []) {
          if (classes.every((c) => child.classList && child.classList.contains(c))) {
            matches.push(child);
          }
          visit(child);
        }
      };
      visit(this);
      return matches;
    },
  };
  el.classList = createClassList(el);
  return el;
}

function createHarness(scriptSource, filename, elementDefs, { stacked = false, initialState = {} } = {}) {
  const elements = new Map();
  for (const [id, tag, hidden] of elementDefs) {
    const el = createFakeElement(tag, id);
    if (hidden) {
      el.classList.add('hidden');
    }
    elements.set(id, el);
  }

  const postedMessages = [];
  const docListeners = new Map();
  const winListeners = new Map();
  let webState = initialState;

  const document = {
    getElementById(id) {
      return elements.get(id) || null;
    },
    createElement(tag) {
      return createFakeElement(tag);
    },
    createElementNS(_ns, tag) {
      return createFakeElement(tag);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(type, event = {}) {
      const ev = {
        type,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of docListeners.get(type) || []) {
        fn(ev);
      }
    },
  };

  const windowObj = {
    innerWidth: 320,
    innerHeight: 800,
    matchMedia: () => ({ matches: stacked, addEventListener() {} }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchMessage(data) {
      for (const fn of winListeners.get('message') || []) {
        fn({ data });
      }
    },
  };

  const context = {
    window: windowObj,
    document,
    acquireVsCodeApi() {
      return {
        getState: () => webState,
        setState: (next) => {
          webState = next;
        },
        postMessage: (msg) => {
          postedMessages.push(JSON.parse(JSON.stringify(msg)));
        },
      };
    },
    setTimeout,
    clearTimeout,
    Date,
    Set,
    Array,
    Object,
    String,
    Boolean,
    Number,
  };

  vm.runInNewContext(scriptSource, context, { filename });

  return {
    elements,
    document,
    postedMessages,
    getState: () => webState,
    sendMessage(msg) {
      windowObj.dispatchMessage(msg);
    },
  };
}

function createSidebarHarness(options) {
  return createHarness(sidebarSource, 'sidebarPanel.js', [
    ['toolbar-row', 'div', false],
    ['pane-grid', 'main', false],
    ['pane-divider', 'div', false],
    ['tree-root', 'div', false],
    ['sessions-root', 'div', false],
    ['sessions-badge', 'span', true],
    ['connection-strip', 'footer', false],
    ['context-menu', 'div', true],
    ['context-submenu', 'div', true],
    ['hover-tooltip', 'div', true],
  ], options);
}

function createSettingsHarness() {
  return createHarness(settingsSource, 'settings.js', [
    ['settings-nav-list', 'nav', false],
    ['section-title', 'h1', false],
    ['section-description', 'p', false],
    ['settings-fields', 'section', false],
    ['connection-status-section', 'section', true],
    ['terminal-menu-actions', 'section', true],
    ['terminal-menu-list', 'div', false],
    ['reset-terminal-menu', 'button', false],
    ['space-menu-actions', 'section', true],
    ['space-menu-list', 'div', false],
    ['reset-space-menu', 'button', false],
    ['status-banner', 'div', true],
    ['save-settings', 'button', false],
    ['settings-link-vscode', 'button', false],
    ['settings-link-documentation', 'button', false],
    ['settings-link-report-issue', 'button', false],
  ]);
}

const TERMINAL_ORDER = [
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

const TERMINAL_DEFAULT_MAIN = [
  'openTerminalNative',
  'openTerminalWebview',
  'adoptTerminalToSpace',
  'interruptTerminal',
  'killTerminal',
];

const TERMINAL_LABELS = {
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

const TERMINAL_BADGES = {
  adoptTerminalToSpace: 'Unassigned',
  previewInArp: 'ARP',
  openNoteInArp: 'ARP',
  setGtdInArp: 'ARP',
  linkToArpSession: 'ARP',
  unlinkFromArpSession: 'ARP · Linked',
};

const SPACE_ORDER = ['newTerminalInSpace', 'openSpaceFolder', 'renameSpace'];
const SPACE_DEFAULT_MAIN = ['newTerminalInSpace', 'openSpaceFolder'];
const SPACE_LABELS = {
  newTerminalInSpace: 'New Terminal in Space',
  openSpaceFolder: 'Open Space Folder in New Window',
  renameSpace: 'Rename Space',
};
const SPACE_BADGES = {
  openSpaceFolder: 'Folder',
};

function makeSidebarState({
  arpAvailable = true,
  terminalMainActions = TERMINAL_DEFAULT_MAIN,
  terminalItemOrder = TERMINAL_ORDER,
  spaceMainActions = SPACE_DEFAULT_MAIN,
  spaceItemOrder = SPACE_ORDER,
  spaces = [],
  unassignedTerminals = [],
} = {}) {
  return {
    type: 'state',
    arpAvailable,
    providerIcons: {},
    menuConfig: {
      terminal: {
        mainActions: terminalMainActions,
        itemOrder: terminalItemOrder,
        labels: TERMINAL_LABELS,
      },
      space: {
        mainActions: spaceMainActions,
        itemOrder: spaceItemOrder,
        labels: SPACE_LABELS,
      },
    },
    connection: {
      state: 'connected',
      expanded: false,
      preferredMode: 'native',
      modeLabel: 'Native Terminal (Mode A)',
      hcCli: { installed: true, version: '0.5.0' },
      daemon: { running: true, socketPath: '/tmp/hc.sock', version: '0.5.0', pid: 1234 },
      herdrApp: { installed: true },
    },
    spacesPane: {
      spaces,
      unassigned: {
        count: unassignedTerminals.length,
        expanded: true,
        terminals: unassignedTerminals,
      },
    },
    sessionsPane: {
      summary: { needsYou: 0, working: 0, total: 0 },
      buckets: [],
    },
  };
}

function makeTerminal(overrides = {}) {
  return {
    address: 't1',
    label: 'Session T1',
    description: 'done',
    tooltip: 't1',
    statusKind: 'done',
    isAgent: true,
    isLive: true,
    unassigned: false,
    hasArpLink: true,
    arpSynced: true,
    ...overrides,
  };
}

function makeSpace(overrides = {}) {
  return {
    id: 'sp1',
    name: 'GitHub',
    folder: '/tmp/github',
    folderLabel: '',
    terminalCount: 1,
    expanded: true,
    tooltip: 'GitHub',
    terminals: [makeTerminal()],
    ...overrides,
  };
}

function findRowByLabel(treeRoot, labelText) {
  return treeRoot.querySelectorAll('.tree-row').find((row) => {
    const labelEl = row.querySelectorAll('.row-label')[0];
    return labelEl && labelEl.textContent === labelText;
  });
}

function menuButtonLabels(menuEl) {
  return menuEl.children
    .filter((child) => child.classList.contains('menu-item'))
    .map((child) => {
      const labelEl = child.children.find((c) => c.classList.contains('menu-item-label'));
      const hasArrow = child.children.some((c) => c.classList.contains('menu-item-arrow'));
      return { el: child, label: labelEl ? labelEl.textContent : '', hasArrow };
    });
}

function rowHoverButtonLabels(row) {
  return row.querySelectorAll('.row-action-btn').map((btn) => btn.getAttribute('aria-label'));
}

// The divider drags in either orientation, persists the split, and resets.
for (const stacked of [false, true]) {
  const h = createSidebarHarness({ stacked, initialState: { paneRatio: 40 } });
  const divider = h.elements.get('pane-divider');
  const grid = h.elements.get('pane-grid');
  grid.getBoundingClientRect = () => ({ width: 507, height: 407 });
  divider.getBoundingClientRect = () => stacked
    ? { width: 507, height: 7 }
    : { width: 7, height: 407 };
  assert.equal(divider.getAttribute('aria-orientation'), stacked ? 'horizontal' : 'vertical');
  assert.equal(grid.style['--spaces-size'], '40fr');
  divider.dispatchEvent('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
  divider.dispatchEvent('pointermove', { pointerId: 1, clientX: 200, clientY: 180 });
  divider.dispatchEvent('pointerup', { pointerId: 1 });
  assert.equal(grid.style['--spaces-size'], '60fr');
  assert.equal(grid.style['--sessions-size'], '40fr');
  assert.equal(h.getState().paneRatio, 60);
  divider.dispatchEvent('keydown', { key: stacked ? 'ArrowUp' : 'ArrowLeft' });
  assert.equal(h.getState().paneRatio, 55);
  divider.dispatchEvent('dblclick');
  assert.equal(divider.getAttribute('aria-valuenow'), '50');
  assert.equal(h.getState().paneRatio, 50);
}

// Both panes render from the same state and can be used without switching tabs.
{
  const h = createSidebarHarness();
  const state = makeSidebarState({ spaces: [makeSpace()] });
  state.sessionsPane = {
    summary: { needsYou: 1, working: 0, total: 1 },
    buckets: [{
      bucket: 'needsYou', label: 'Needs You', expanded: true, count: 1,
      items: [makeTerminal({ address: 't2', label: 'Needs attention' })],
    }],
  };
  h.sendMessage(state);
  const spaces = h.elements.get('tree-root');
  const sessions = h.elements.get('sessions-root');
  const badge = h.elements.get('sessions-badge');
  assert.ok(findRowByLabel(spaces, 'GitHub'));
  assert.ok(findRowByLabel(sessions, 'Needs attention'));
  assert.equal(badge.textContent, '1');
  assert.ok(badge.classList.contains('attention'));
  findRowByLabel(sessions, 'Needs You').dispatchEvent('click');
  assert.equal(h.postedMessages.at(-1).type, 'toggleBucket');
  assert.ok(findRowByLabel(spaces, 'GitHub'));
}

// 1. Default terminal menu folds ARP items into Show More and appends Customize Terminal Menu
{
  const h = createSidebarHarness();
  h.sendMessage(
    makeSidebarState({
      arpAvailable: true,
      spaces: [makeSpace({ terminals: [makeTerminal({ unassigned: false, hasArpLink: true })] })],
    })
  );

  const tree = h.elements.get('tree-root');
  const termRow = findRowByLabel(tree, 'Session T1');
  assert.ok(termRow, 'terminal row should render');

  assert.deepEqual(rowHoverButtonLabels(termRow), [
    'Open in Native Terminal (Mode A)',
    'Open in XTerm Webview (Mode B)',
    'Interrupt (Ctrl+C)',
    'Kill Terminal',
    'More actions',
  ]);

  termRow.dispatchEvent('contextmenu', { clientX: 40, clientY: 40 });
  const menu = h.elements.get('context-menu');
  const submenu = h.elements.get('context-submenu');
  const items = menuButtonLabels(menu);

  assert.deepEqual(
    items.map((i) => i.label),
    [
      'Open in Native Terminal (Mode A)',
      'Open in XTerm Webview (Mode B)',
      'Interrupt (Ctrl+C)',
      'Kill Terminal',
      'Show More',
      'Customize Terminal Menu',
    ]
  );
  assert.ok(!menu.children[0].classList.contains('menu-sep'), 'no leading separator');

  const showMoreEntry = items.find((i) => i.label === 'Show More');
  assert.ok(showMoreEntry.hasArrow, 'Show More should have submenu arrow');
  showMoreEntry.el.dispatchEvent('mouseenter');
  assert.equal(submenu.classList.contains('hidden'), false, 'submenu should open');
  assert.deepEqual(
    menuButtonLabels(submenu).map((i) => i.label),
    [
      'Preview Transcript in Agent Resume',
      'Open Session Note in Agent Resume',
      'Set GTD Status in Agent Resume',
      'Link Terminal to Agent Resume Session…',
      'Unlink Terminal from Agent Resume Session',
    ]
  );

  items.find((i) => i.label === 'Customize Terminal Menu').el.dispatchEvent('click');
  const customMsg = h.postedMessages.find(
    (m) => m.type === 'terminalAction' && m.action === 'configureTerminalMenu'
  );
  assert.deepEqual(customMsg, { type: 'terminalAction', action: 'configureTerminalMenu' });
}

// 2. Custom reordered terminal menu promotes previewInArp and folds killTerminal
{
  const h = createSidebarHarness();
  const customOrder = [
    'previewInArp',
    'openTerminalNative',
    'openTerminalWebview',
    'adoptTerminalToSpace',
    'interruptTerminal',
    'killTerminal',
    'openNoteInArp',
    'setGtdInArp',
    'linkToArpSession',
    'unlinkFromArpSession',
  ];
  h.sendMessage(
    makeSidebarState({
      arpAvailable: true,
      terminalItemOrder: customOrder,
      terminalMainActions: ['previewInArp', 'openTerminalNative'],
      spaces: [makeSpace({ terminals: [makeTerminal({ hasArpLink: false })] })],
    })
  );

  const termRow = findRowByLabel(h.elements.get('tree-root'), 'Session T1');
  assert.deepEqual(rowHoverButtonLabels(termRow), [
    'Preview Transcript in Agent Resume',
    'Open in Native Terminal (Mode A)',
    'More actions',
  ]);

  termRow.dispatchEvent('contextmenu', { clientX: 40, clientY: 40 });
  const menu = h.elements.get('context-menu');
  const submenu = h.elements.get('context-submenu');
  const items = menuButtonLabels(menu);
  assert.deepEqual(
    items.map((i) => i.label),
    [
      'Preview Transcript in Agent Resume',
      'Open in Native Terminal (Mode A)',
      'Show More',
      'Customize Terminal Menu',
    ]
  );

  items.find((i) => i.label === 'Show More').el.dispatchEvent('mouseenter');
  assert.deepEqual(
    menuButtonLabels(submenu).map((i) => i.label),
    [
      'Open in XTerm Webview (Mode B)',
      'Interrupt (Ctrl+C)',
      'Kill Terminal',
      'Open Session Note in Agent Resume',
      'Set GTD Status in Agent Resume',
      'Link Terminal to Agent Resume Session…',
    ],
    'hasArpLink=false should hide unlinkFromArpSession and keep killTerminal in Show More'
  );
}

// 3. Unchecking all terminal main actions avoids leading separator and keeps Show More + Customize
{
  const h = createSidebarHarness();
  h.sendMessage(
    makeSidebarState({
      arpAvailable: false,
      terminalMainActions: [],
      unassignedTerminals: [makeTerminal({ address: 't-un', label: 'Unassigned T', unassigned: true })],
    })
  );

  const termRow = findRowByLabel(h.elements.get('tree-root'), 'Unassigned T');
  assert.deepEqual(rowHoverButtonLabels(termRow), ['More actions']);

  termRow.dispatchEvent('contextmenu', { clientX: 40, clientY: 40 });
  const menu = h.elements.get('context-menu');
  const submenu = h.elements.get('context-submenu');
  assert.ok(!menu.children[0].classList.contains('menu-sep'), 'must not start with separator');
  const items = menuButtonLabels(menu);
  assert.deepEqual(
    items.map((i) => i.label),
    ['Show More', 'Customize Terminal Menu']
  );

  items[0].el.dispatchEvent('mouseenter');
  assert.deepEqual(
    menuButtonLabels(submenu).map((i) => i.label),
    [
      'Open in Native Terminal (Mode A)',
      'Open in XTerm Webview (Mode B)',
      'Adopt into Space…',
      'Interrupt (Ctrl+C)',
      'Kill Terminal',
    ]
  );
}

// 4. Default terminal menu with arpAvailable=false omits empty Show More
{
  const h = createSidebarHarness();
  h.sendMessage(
    makeSidebarState({
      arpAvailable: false,
      spaces: [makeSpace({ terminals: [makeTerminal()] })],
    })
  );

  const termRow = findRowByLabel(h.elements.get('tree-root'), 'Session T1');
  termRow.dispatchEvent('contextmenu', { clientX: 40, clientY: 40 });
  const items = menuButtonLabels(h.elements.get('context-menu'));
  assert.deepEqual(
    items.map((i) => i.label),
    [
      'Open in Native Terminal (Mode A)',
      'Open in XTerm Webview (Mode B)',
      'Interrupt (Ctrl+C)',
      'Kill Terminal',
      'Customize Terminal Menu',
    ]
  );
}

// 5. Space menu & hover actions + Customize Space Menu + folderless space
{
  const h = createSidebarHarness();
  h.sendMessage(
    makeSidebarState({
      spaces: [
        makeSpace({ id: 'sp1', name: 'WithFolder', folder: '/tmp/repo' }),
        makeSpace({ id: 'sp2', name: 'NoFolder', folder: '', terminals: [] }),
      ],
    })
  );

  const tree = h.elements.get('tree-root');
  const withFolderRow = findRowByLabel(tree, 'WithFolder');
  assert.deepEqual(rowHoverButtonLabels(withFolderRow), [
    'New Terminal in Space',
    'Open Space Folder in New Window',
    'More actions',
  ]);

  withFolderRow.dispatchEvent('contextmenu', { clientX: 40, clientY: 40 });
  const menu = h.elements.get('context-menu');
  const submenu = h.elements.get('context-submenu');
  const items = menuButtonLabels(menu);
  assert.deepEqual(
    items.map((i) => i.label),
    [
      'New Terminal in Space',
      'Open Space Folder in New Window',
      'Show More',
      'Customize Space Menu',
    ]
  );

  items.find((i) => i.label === 'Show More').el.dispatchEvent('mouseenter');
  assert.deepEqual(
    menuButtonLabels(submenu).map((i) => i.label),
    ['Rename Space']
  );

  items.find((i) => i.label === 'Customize Space Menu').el.dispatchEvent('click');
  const spaceCustomMsg = h.postedMessages.find(
    (m) => m.type === 'spaceAction' && m.action === 'configureSpaceMenu'
  );
  assert.deepEqual(spaceCustomMsg, { type: 'spaceAction', action: 'configureSpaceMenu' });

  const noFolderRow = findRowByLabel(tree, 'NoFolder');
  assert.deepEqual(rowHoverButtonLabels(noFolderRow), ['New Terminal in Space', 'More actions']);
}

// 6. Toolbar Extension Settings button posts openSettings
{
  const h = createSidebarHarness();
  h.sendMessage(makeSidebarState());
  const toolbar = h.elements.get('toolbar-row');
  const settingsBtn = toolbar
    .querySelectorAll('.icon-btn')
    .find((btn) => btn.getAttribute('aria-label') === 'Extension Settings');
  assert.ok(settingsBtn, 'settings button should exist on toolbar');
  settingsBtn.dispatchEvent('click');
  assert.ok(
    h.postedMessages.some((m) => m.type === 'toolbarAction' && m.action === 'openSettings'),
    'clicking settings button should post openSettings'
  );
}

// 7. Settings Webview: Terminal Menu customization, drag reorder, Reset, connectionStatus, fields & Save
{
  const h = createSettingsHarness();
  assert.deepEqual(h.postedMessages[0], { type: 'ready' });

  const sectionsPayload = [
    {
      id: 'general',
      title: 'General',
      description: 'Sidebar layout and agent session notifications.',
      fields: [
        {
          key: 'sidebarViewMode',
          label: 'Sidebar View Mode',
          description: 'Sidebar mode',
          type: 'enum',
          default: 'webview',
          enum: ['webview', 'tree', 'both'],
          enumLabels: { webview: 'Unified', tree: 'Tree', both: 'Both' },
        },
        {
          key: 'notifications',
          label: 'Session Notifications',
          description: 'Notifications',
          type: 'enum',
          default: 'all',
          enum: ['all', 'attentionOnly', 'off'],
        },
      ],
    },
    {
      id: 'terminal',
      title: 'Terminal',
      description: 'Terminal mode',
      fields: [
        {
          key: 'terminalMode',
          label: 'Default Terminal Mode',
          description: 'Mode',
          type: 'enum',
          default: 'native',
          enum: ['native', 'webview'],
        },
        {
          key: 'historyLines',
          label: 'Scrollback History Lines',
          description: 'Lines',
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
      description: 'Daemon settings',
      fields: [
        {
          key: 'socketPath',
          label: 'Custom Socket Path',
          description: 'Socket',
          type: 'string',
          default: '',
        },
        {
          key: 'autoStartDaemon',
          label: 'Auto-Start Daemon',
          description: 'Auto start',
          type: 'boolean',
          default: true,
        },
      ],
    },
  ];

  h.sendMessage({
    type: 'init',
    activeSection: 'terminalMenu',
    sections: sectionsPayload,
    values: {
      sidebarViewMode: 'webview',
      notifications: 'all',
      terminalMode: 'native',
      historyLines: 1000,
      socketPath: '',
      autoStartDaemon: true,
    },
    terminalMenu: {
      order: TERMINAL_ORDER,
      mainActions: TERMINAL_DEFAULT_MAIN,
      allActions: TERMINAL_ORDER,
      labels: TERMINAL_LABELS,
      badges: TERMINAL_BADGES,
      defaultMainActions: TERMINAL_DEFAULT_MAIN,
      defaultOrder: TERMINAL_ORDER,
    },
    spaceMenu: {
      order: SPACE_ORDER,
      mainActions: SPACE_DEFAULT_MAIN,
      allActions: SPACE_ORDER,
      labels: SPACE_LABELS,
      badges: SPACE_BADGES,
      defaultMainActions: SPACE_DEFAULT_MAIN,
      defaultOrder: SPACE_ORDER,
    },
    connection: {
      state: 'connected',
      hcCli: { installed: true, version: '0.5.0' },
      daemon: { running: true, socketPath: '/tmp/hc.sock', version: '0.5.0', pid: 42 },
      herdrApp: { installed: true },
    },
    docLinks: {
      documentation: 'https://github.com/doehyunbaek/herdr-bridge#readme',
      reportIssue: 'https://github.com/doehyunbaek/herdr-bridge/issues',
    },
  });

  const navButtons = h.elements.get('settings-nav-list').children;
  const activeNav = navButtons.find((btn) => btn.classList.contains('active'));
  assert.equal(activeNav?.dataset.section, 'terminalMenu');
  assert.equal(
    h.elements.get('terminal-menu-actions').classList.contains('hidden'),
    false,
    'terminal menu editor should be visible'
  );

  const terminalRows = h.elements.get('terminal-menu-list').querySelectorAll('.menu-editor-row');
  assert.equal(terminalRows.length, 10, 'all 10 terminal actions should render');

  const previewRowBefore = terminalRows[5];
  assert.equal(previewRowBefore.dataset.action, 'previewInArp');
  assert.equal(
    previewRowBefore.querySelectorAll('.menu-editor-badge')[0]?.textContent,
    'ARP',
    'ARP badge should render on previewInArp row'
  );

  // Uncheck killTerminal (index 4)
  const killRow = terminalRows[4];
  const killCheckbox = killRow.children[1].children[0];
  killCheckbox.checked = false;
  killCheckbox.dispatchEvent('change');

  // Drag previewInArp (index 5) onto index 0 (openTerminalNative)
  const dragData = new Map();
  const previewHandle = previewRowBefore.children[0];
  previewHandle.dispatchEvent('dragstart', {
    dataTransfer: {
      effectAllowed: '',
      setData(k, v) {
        dragData.set(k, v);
      },
    },
  });
  terminalRows[0].dispatchEvent('dragover', { dataTransfer: { dropEffect: '' } });
  terminalRows[0].dispatchEvent('drop', {
    dataTransfer: {
      getData(k) {
        return dragData.get(k) || '';
      },
    },
  });
  previewHandle.dispatchEvent('dragend');

  // Check previewInArp (now at index 0)
  const updatedRows = h.elements.get('terminal-menu-list').querySelectorAll('.menu-editor-row');
  assert.equal(updatedRows[0].dataset.action, 'previewInArp');
  const previewCheckbox = updatedRows[0].children[1].children[0];
  previewCheckbox.checked = true;
  previewCheckbox.dispatchEvent('change');

  // Connection status push must NOT wipe dirty terminalMenu edits
  h.sendMessage({
    type: 'connectionStatus',
    connection: {
      state: 'disconnected',
      hcCli: { installed: true, version: '0.5.0' },
      daemon: { running: false, socketPath: '/tmp/hc.sock' },
      herdrApp: { installed: true },
    },
  });

  // Switch sections and modify general/terminal/connection settings
  navButtons.find((b) => b.dataset.section === 'general').dispatchEvent('click');
  const sidebarSelect = h.elements
    .get('settings-fields')
    .querySelectorAll('.settings-select')
    .find((s) => s.dataset.key === 'sidebarViewMode');
  sidebarSelect.value = 'both';
  sidebarSelect.dispatchEvent('change');

  navButtons.find((b) => b.dataset.section === 'terminal').dispatchEvent('click');
  const historyInput = h.elements
    .get('settings-fields')
    .querySelectorAll('.settings-input')
    .find((i) => i.dataset.key === 'historyLines');
  historyInput.value = '2500';
  historyInput.dispatchEvent('input');

  navButtons.find((b) => b.dataset.section === 'connection').dispatchEvent('click');
  const socketInput = h.elements
    .get('settings-fields')
    .querySelectorAll('.settings-input')
    .find((i) => i.dataset.key === 'socketPath');
  socketInput.value = '/tmp/custom.sock';
  socketInput.dispatchEvent('input');
  const autoStartCheckbox = h.elements
    .get('settings-fields')
    .querySelectorAll('.settings-checkbox-row')[0].children[0];
  autoStartCheckbox.checked = false;
  autoStartCheckbox.dispatchEvent('change');

  // Click Save and verify patch
  h.elements.get('save-settings').dispatchEvent('click');
  const saveMsg = [...h.postedMessages].reverse().find((m) => m.type === 'save');
  assert.ok(saveMsg, 'save message should be posted');
  assert.equal(saveMsg.patch.sidebarViewMode, 'both');
  assert.equal(saveMsg.patch.historyLines, 2500);
  assert.equal(saveMsg.patch.socketPath, '/tmp/custom.sock');
  assert.equal(saveMsg.patch.autoStartDaemon, false);
  assert.deepEqual(saveMsg.patch['terminalMenu.mainActions'], {
    order: [
      'previewInArp',
      'openTerminalNative',
      'openTerminalWebview',
      'adoptTerminalToSpace',
      'interruptTerminal',
      'killTerminal',
      'openNoteInArp',
      'setGtdInArp',
      'linkToArpSession',
      'unlinkFromArpSession',
    ],
    checked: [
      'openTerminalNative',
      'openTerminalWebview',
      'adoptTerminalToSpace',
      'interruptTerminal',
      'previewInArp',
    ],
  });

  // Notify saved, then test Reset to Defaults + Cmd+S save
  h.sendMessage({ type: 'saved' });
  assert.equal(h.elements.get('status-banner').classList.contains('hidden'), false);

  navButtons.find((b) => b.dataset.section === 'terminalMenu').dispatchEvent('click');
  h.elements.get('reset-terminal-menu').dispatchEvent('click');
  h.document.dispatchEvent('keydown', { metaKey: true, key: 's' });

  const resetSaveMsg = [...h.postedMessages].reverse().find((m) => m.type === 'save');
  assert.deepEqual(resetSaveMsg.patch['terminalMenu.mainActions'], {
    order: TERMINAL_ORDER,
    checked: TERMINAL_DEFAULT_MAIN,
  });
}

console.log('All sidebar-menu-and-settings tests passed.');
