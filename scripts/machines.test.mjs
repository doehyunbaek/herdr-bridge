#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import * as esbuild from 'esbuild';

const rootDir = path.join(import.meta.dirname, '..');

// ---------------------------------------------------------------------------
// 1. Unit tests for src/hc/sshConfig.ts (transpiled in-memory via esbuild)
// ---------------------------------------------------------------------------
async function loadSshConfigModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, 'src', 'hc', 'sshConfig.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node20',
  });
  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

async function testSshConfigParser() {
  const {
    parseSshConfigText,
    loadSshConfigHosts,
    shellQuoteArg,
    buildMachineAddCommand,
    needsInteractiveMachineAdd,
  } = await loadSshConfigModule();

  // Basic parsing, multi-alias, wildcard filtering, duplicates, and recursive Include
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-ssh-test-'));
  try {
    const sshDir = path.join(tmpRoot, '.ssh');
    const confD = path.join(sshDir, 'config.d');
    fs.mkdirSync(confD, { recursive: true });

    fs.writeFileSync(
      path.join(confD, '01-prod.conf'),
      `
# Comment line
Host prod-box prod-alias
  HostName 10.0.0.8
  User deploy
  Port 2222

Host *.internal
  User ignored
`
    );
    fs.writeFileSync(
      path.join(confD, '02-mac.conf'),
      `
Host mac-mini
  HostName 192.168.1.50
  User lucas
`
    );
    const mainConfig = path.join(sshDir, 'config');
    fs.writeFileSync(
      mainConfig,
      `
Include config.d/*.conf

Host vps
  HostName 203.0.113.10
  User ubuntu

Host *
  ServerAliveInterval 60

Host vps
  HostName duplicate-ignored
`
    );

    const hosts = await parseSshConfigText(fs.readFileSync(mainConfig, 'utf8'), {
      homeDir: tmpRoot,
    });

    assert.deepEqual(
      hosts.map((h) => h.alias),
      ['prod-box', 'mac-mini', 'vps']
    );
    assert.deepEqual(hosts[0], {
      alias: 'prod-box',
      aliases: ['prod-alias'],
      hostname: '10.0.0.8',
      user: 'deploy',
      port: '2222',
    });
    assert.deepEqual(hosts[1], {
      alias: 'mac-mini',
      aliases: [],
      hostname: '192.168.1.50',
      user: 'lucas',
      port: null,
    });
    assert.deepEqual(hosts[2], {
      alias: 'vps',
      aliases: [],
      hostname: '203.0.113.10',
      user: 'ubuntu',
      port: null,
    });

    // Missing config returns []
    assert.deepEqual(await loadSshConfigHosts(path.join(tmpRoot, 'does-not-exist')), []);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Shell quoting and command builder
  assert.equal(shellQuoteArg('vps'), 'vps');
  assert.equal(shellQuoteArg('can@10.0.0.7:2222'), 'can@10.0.0.7:2222');
  assert.equal(shellQuoteArg("my box's"), "'my box'\\''s'");
  assert.equal(buildMachineAddCommand({ target: 'vps' }), 'hc machine add vps');
  assert.equal(
    buildMachineAddCommand({
      via: 'fly ssh console -a app --pty=false -C',
      name: 'flyapp',
    }),
    "hc machine add --via 'fly ssh console -a app --pty=false -C' --name flyapp"
  );

  // Interactive error classification
  assert.equal(needsInteractiveMachineAdd({ kind: 'hc_missing', message: 'missing' }), true);
  assert.equal(needsInteractiveMachineAdd({ kind: 'incompatible', message: 'old' }), true);
  assert.equal(needsInteractiveMachineAdd({ kind: 'auth_failed', message: 'nope' }), true);
  assert.equal(needsInteractiveMachineAdd(new Error('Permission denied (publickey)')), true);
  assert.equal(needsInteractiveMachineAdd(new Error('Host key verification failed')), true);
  assert.equal(needsInteractiveMachineAdd({ kind: 'name_taken', message: 'name taken' }), false);
}

// ---------------------------------------------------------------------------
// Minimal DOM mock for settings.js & sidebarPanel.js tests
// ---------------------------------------------------------------------------
function createClassList(el) {
  const set = new Set();
  return {
    add(...tokens) {
      for (const t of tokens) if (t) set.add(t);
      el._className = [...set].join(' ');
    },
    remove(...tokens) {
      for (const t of tokens) set.delete(t);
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
      for (const part of String(value || '').split(/\s+/).filter(Boolean)) set.add(part);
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
    dataset: {},
    style: {},
    attributes: {},
    textContent: '',
    _innerHTML: '',
    title: '',
    type: '',
    value: '',
    placeholder: '',
    checked: false,
    disabled: false,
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
      if (this._innerHTML === '') this.children = [];
    },
    get innerHTML() {
      return this._innerHTML;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, event = {}) {
      const ev = {
        type,
        target: el,
        preventDefault() {},
        stopPropagation() {},
        ...event,
      };
      for (const fn of listeners.get(type) || []) fn(ev);
      return ev;
    },
    querySelectorAll(selector) {
      const results = [];
      const matches = (node) => {
        if (selector.startsWith('.')) return node.classList.contains(selector.slice(1));
        if (selector.startsWith('#')) return node.id === selector.slice(1);
        return node.tagName.toLowerCase() === selector.toLowerCase();
      };
      const walk = (node) => {
        for (const child of node.children || []) {
          if (matches(child)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    },
  };
  el.classList = createClassList(el);
  return el;
}

// ---------------------------------------------------------------------------
// 2. Settings > Machines UI tests
// ---------------------------------------------------------------------------
function testSettingsMachinesUi() {
  const settingsSource = fs.readFileSync(path.join(rootDir, 'media', 'settings.js'), 'utf8');
  const ids = [
    'settings-nav-list',
    'section-title',
    'section-description',
    'settings-fields',
    'connection-status-section',
    'machines-section',
    'terminal-menu-actions',
    'terminal-menu-list',
    'reset-terminal-menu',
    'space-menu-actions',
    'space-menu-list',
    'reset-space-menu',
    'status-banner',
    'save-settings',
    'settings-link-vscode',
    'settings-link-documentation',
    'settings-link-report-issue',
  ];
  const elements = new Map(ids.map((id) => [id, createFakeElement('div', id)]));
  const windowListeners = new Map();
  const docListeners = new Map();
  const postedMessages = [];

  const context = {
    console,
    setTimeout,
    clearTimeout,
    acquireVsCodeApi: () => ({
      postMessage(msg) {
        postedMessages.push(JSON.parse(JSON.stringify(msg)));
      },
    }),
    window: {
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(fn);
      },
    },
    document: {
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => createFakeElement(tag),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    },
  };

  vm.runInNewContext(settingsSource, context);

  const sendMessage = (data) => {
    for (const fn of windowListeners.get('message') || []) fn({ data });
  };

  sendMessage({
    type: 'init',
    activeSection: 'machines',
    sections: [
      { id: 'general', title: 'General', fields: [] },
      { id: 'connection', title: 'Connection', fields: [] },
    ],
    values: {},
    connection: { state: 'connected', daemon: { running: true } },
    machines: {
      daemonRunning: true,
      machines: [
        {
          id: 'm1',
          name: 'prod-box',
          host: 'prod-box',
          target: 'prod-box',
          version: '0.1.22',
          state: 'connected',
          keeps_running_after_logout: false,
          logout_linger_user: 'deploy',
        },
        {
          id: 'm2',
          name: 'office-mac',
          host: 'office-mac',
          target: 'office-mac',
          version: '0.1.22',
          state: 'needs_login',
        },
      ],
      sshHosts: [
        { alias: 'prod-box', aliases: [], hostname: '10.0.0.8', user: 'deploy', port: '2222' },
        { alias: 'vps', aliases: [], hostname: '203.0.113.10', user: 'ubuntu', port: null },
      ],
      states: {},
      macInfo: {
        'office-mac': { name: 'office-mac', core: '/Users/lucas/.local/bin/herdr-core' },
      },
    },
  });

  // Save button should be hidden on Machines tab
  assert.equal(elements.get('save-settings').classList.contains('hidden'), true);
  const machinesEl = elements.get('machines-section');
  assert.equal(machinesEl.classList.contains('hidden'), false);

  // Only non-added SSH host ('vps') should appear in SSH list
  const sshRows = machinesEl.querySelectorAll('.machine-row-wrap').filter((r) => r.dataset.sshHost);
  assert.deepEqual(
    sshRows.map((r) => r.dataset.sshHost),
    ['vps']
  );

  // Click Add on 'vps'
  const vpsAddBtn = sshRows[0].querySelectorAll('button').find((b) => b.textContent === 'Add');
  assert.ok(vpsAddBtn, 'Add button for vps should exist');
  vpsAddBtn.dispatchEvent('click');
  assert.deepEqual(postedMessages[postedMessages.length - 1], {
    type: 'addMachine',
    target: 'vps',
  });

  // Verify Linux linger notice & macOS Full Disk Access notice rendered
  const noticeTitles = machinesEl
    .querySelectorAll('.machine-notice-title')
    .map((el) => el.textContent);
  assert.ok(noticeTitles.some((t) => t.includes('stop when you disconnect')));
  assert.ok(noticeTitles.some((t) => t.includes('is a Mac: allow its folders once')));

  // Click Login in Terminal on needs_login machine
  const loginBtn = machinesEl
    .querySelectorAll('button')
    .find((b) => b.textContent === 'Login in Terminal');
  assert.ok(loginBtn, 'Login in Terminal button should exist for needs_login machine');
  loginBtn.dispatchEvent('click');
  assert.equal(postedMessages[postedMessages.length - 1].type, 'runMachineCommand');
  assert.equal(postedMessages[postedMessages.length - 1].command, 'hc machine login office-mac');

  // Simulate interactive error state on 'vps' and verify Run in Terminal + Copy buttons
  sendMessage({
    type: 'machinesState',
    machines: {
      daemonRunning: true,
      machines: [],
      sshHosts: [{ alias: 'vps', aliases: [], hostname: '203.0.113.10', user: 'ubuntu', port: null }],
      states: {
        vps: {
          status: 'interactive',
          message: 'Needs password or hc install',
          command: 'hc machine add vps',
        },
      },
      macInfo: {},
    },
  });

  const runInTermBtn = machinesEl
    .querySelectorAll('button')
    .find((b) => b.textContent === 'Run in Terminal');
  assert.ok(runInTermBtn, 'Run in Terminal button should render on interactive state');
  runInTermBtn.dispatchEvent('click');
  assert.equal(postedMessages[postedMessages.length - 1].type, 'runMachineCommand');
  assert.equal(postedMessages[postedMessages.length - 1].command, 'hc machine add vps');

  // Manual target submit
  const targetInput = machinesEl
    .querySelectorAll('input')
    .find((i) => i.dataset.machineInput === 'target');
  assert.ok(targetInput, 'manual target input should exist');
  targetInput.value = 'alice@10.0.0.9:2222';
  targetInput.dispatchEvent('input');
  targetInput.dispatchEvent('keydown', { key: 'Enter' });
  const manualMsg = postedMessages[postedMessages.length - 1];
  assert.equal(manualMsg.type, 'addMachine');
  assert.equal(manualMsg.target, 'alice@10.0.0.9:2222');
}

// ---------------------------------------------------------------------------
// 3. Sidebar remote Space badge & + Machine button tests
// ---------------------------------------------------------------------------
function testSidebarMachinesUi() {
  const sidebarSource = fs.readFileSync(path.join(rootDir, 'media', 'sidebarPanel.js'), 'utf8');
  const ids = [
    'sessions-badge',
    'sessions-root',
    'pane-grid',
    'pane-divider',
    'toolbar-row',
    'tree-root',
    'connection-strip',
    'context-menu',
    'context-submenu',
    'hover-tooltip',
  ];
  const elements = new Map(ids.map((id) => [id, createFakeElement('div', id)]));
  const windowListeners = new Map();
  const postedMessages = [];

  const context = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    acquireVsCodeApi: () => ({
      getState: () => undefined,
      postMessage(msg) {
        postedMessages.push(JSON.parse(JSON.stringify(msg)));
      },
    }),
    window: {
      innerWidth: 320,
      innerHeight: 600,
      matchMedia: () => ({ matches: true, addEventListener() {} }),
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(fn);
      },
    },
    document: {
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => createFakeElement(tag),
      createElementNS: (_ns, tag) => createFakeElement(tag),
      addEventListener() {},
    },
  };

  vm.runInNewContext(sidebarSource, context);
  const sendMessage = (data) => {
    for (const fn of windowListeners.get('message') || []) fn({ data });
  };

  sendMessage({
    type: 'state',
    arpAvailable: false,
    providerIcons: {},
    menuConfig: {
      terminal: { mainActions: [], itemOrder: [], labels: {} },
      space: { mainActions: [], itemOrder: [], labels: {} },
    },
    connection: {
      state: 'connected',
      expanded: true,
      preferredMode: 'native',
      modeLabel: 'Native Terminal (Mode A)',
      hcCli: { installed: true, version: '0.1.22' },
      daemon: { running: true, socketPath: '/tmp/default.sock', version: '0.1.22' },
      herdrApp: { installed: true },
      machines: [{ name: 'vps', state: 'connected' }],
    },
    spacesPane: {
      spaces: [
        {
          id: 'sp1',
          name: 'Backend',
          folder: '/srv/backend',
          folderLabel: 'srv-backend',
          machine: 'vps',
          terminalCount: 1,
          expanded: false,
          tooltip: 'Space: Backend',
          terminals: [],
        },
      ],
      unassigned: { count: 0, expanded: false, terminals: [] },
    },
    sessionsPane: {
      summary: { total: 0, needsYou: 0, working: 0, done: 0, idle: 0 },
      buckets: [],
    },
  });

  // Remote Space should display @vps in its description
  const descs = elements.get('tree-root').querySelectorAll('.row-desc').map((el) => el.textContent);
  assert.ok(
    descs.some((text) => text.includes('@vps')),
    `Expected @vps in space description, got: ${JSON.stringify(descs)}`
  );

  // Connection strip should have '+ Machine' quick button and 'Machines' detail row
  const strip = elements.get('connection-strip');
  const addMachineBtn = strip.querySelectorAll('button').find((b) => b.textContent === '+ Machine');
  assert.ok(addMachineBtn, '+ Machine quick button should render when connected');
  addMachineBtn.dispatchEvent('click');
  assert.deepEqual(postedMessages[postedMessages.length - 1], {
    type: 'connectionAction',
    action: 'addMachine',
  });

  const detailValues = strip.querySelectorAll('.conn-detail-val').map((el) => el.textContent);
  assert.ok(
    detailValues.some((v) => v.includes('1/1 connected')),
    `Expected machine summary in connection details, got: ${JSON.stringify(detailValues)}`
  );

  // Remote machines appear in Spaces & Terminals even when local spaces/terminals are empty
  sendMessage({
    type: 'state',
    arpAvailable: false,
    providerIcons: {},
    menuConfig: {
      terminal: { mainActions: [], itemOrder: [], labels: {} },
      space: { mainActions: [], itemOrder: [], labels: {} },
    },
    connection: {
      state: 'connected',
      expanded: false,
      preferredMode: 'webview',
      modeLabel: 'XTerm Webview (Mode B)',
      hcCli: { installed: true, version: '0.1.23' },
      daemon: { running: true, socketPath: '/tmp/default.sock', version: '0.1.23' },
      herdrApp: { installed: true },
      machines: [
        { name: 'myserver', state: 'connected' },
        { name: 'office-mac', state: 'needs_login' },
      ],
    },
    spacesPane: {
      spaces: [],
      unassigned: { count: 0, expanded: true, terminals: [] },
      machines: [
        {
          name: 'myserver',
          target: 'myserver',
          state: 'connected',
          version: '0.1.23',
          expanded: true,
          terminalCount: 1,
          tooltip: 'Machine: myserver',
          spaces: [],
          unassignedTerminals: [
            {
              address: 'myserver/t1',
              label: 'zsh',
              description: 'idle',
              tooltip: 'myserver/t1',
              statusKind: 'idle',
              isAgent: false,
              isLive: true,
              unassigned: true,
              hasArpLink: false,
              arpSynced: false,
            },
          ],
        },
        {
          name: 'office-mac',
          target: 'office-mac',
          state: 'needs_login',
          version: '0.1.23',
          expanded: false,
          terminalCount: 0,
          tooltip: 'Machine: office-mac',
          spaces: [],
          unassignedTerminals: [],
        },
      ],
    },
    sessionsPane: {
      summary: { total: 0, needsYou: 0, working: 0, done: 0, idle: 0 },
      buckets: [],
    },
  });

  const treeRoot = elements.get('tree-root');
  assert.equal(
    treeRoot.querySelectorAll('.empty-state').length,
    0,
    'Empty state should not render when remote machines are present'
  );
  const machineRows = treeRoot.querySelectorAll('.machine-row');
  assert.deepEqual(
    machineRows.map((r) => r.dataset.machine),
    ['myserver', 'office-mac']
  );

  // Clicking '+' on connected machine row posts newTerminalOnMachine
  const myserverActions = machineRows[0].querySelectorAll('.row-action-btn');
  assert.ok(myserverActions.length >= 1, 'myserver row should have inline action buttons');
  myserverActions[0].dispatchEvent('click');
  assert.deepEqual(postedMessages[postedMessages.length - 1], {
    type: 'machineAction',
    action: 'newTerminalOnMachine',
    machine: 'myserver',
  });

  // Clicking first action on needs_login machine row posts loginMachine
  const macActions = machineRows[1].querySelectorAll('.row-action-btn');
  macActions[0].dispatchEvent('click');
  assert.deepEqual(postedMessages[postedMessages.length - 1], {
    type: 'machineAction',
    action: 'loginMachine',
    machine: 'office-mac',
  });

  // Remote unassigned terminal under expanded myserver should render
  const renderedLabels = treeRoot.querySelectorAll('.row-label').map((el) => el.textContent);
  assert.ok(
    renderedLabels.includes('zsh'),
    `Expected remote terminal 'zsh' under myserver, got: ${JSON.stringify(renderedLabels)}`
  );
}

await testSshConfigParser();
testSettingsMachinesUi();
testSidebarMachinesUi();
console.log('All machines tests passed.');
