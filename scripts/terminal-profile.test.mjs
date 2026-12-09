import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/terminal/profile.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  external: ['vscode'],
});
const load = new Function('module', 'require', 'process', result.outputFiles[0].text);

const require = createRequire(import.meta.url);

function setup({
  platform = 'darwin', current = 'zsh', choice, closeBehavior, keepAgents, coreInstalled = true,
  remoteName, host = 'localhost', values = new Map(),
} = {}) {
  const state = {
    get: (key) => values.get(key),
    update: async (key, value) => { values.set(key, value); },
  };
  const writes = [];
  const prompts = [];
  const created = [];
  let installOffers = 0;
  const global = Symbol('global configuration target');
  const vscode = {
    env: { remoteName },
    ConfigurationTarget: { Global: global },
    TerminalLocation: { Editor: 2 },
    TerminalProfile: class { constructor(options) { this.options = options; } },
    workspace: {
      getConfiguration(section) {
        if (section === 'herdrBridge') {
          const settings = { profileCloseBehavior: closeBehavior, profileKeepAgentSessions: keepAgents };
          return { get: (key, fallback) => settings[key] ?? fallback };
        }
        assert.equal(section, 'terminal.integrated');
        return {
          get: () => current,
          inspect: () => ({ globalValue: current }),
          update: async (...args) => { writes.push(args); },
        };
      },
    },
    window: {
      registerTerminalProfileProvider: (_id, provider) => provider,
      createTerminal: (options) => ({ show: () => created.push(options) }),
      showInformationMessage: async (...args) => {
        prompts.push(args);
        return choice;
      },
    },
  };
  const module = { exports: {} };
  load(module, (id) => {
    if (id === 'vscode') return vscode;
    if (id === 'node:os') return { ...require(id), hostname: () => host };
    if (id === 'node:fs') return {
      constants: { X_OK: 1 },
      statSync: () => ({ isFile: () => coreInstalled }),
      accessSync() {},
    };
    return require(id);
  }, { platform, env: {} });
  return {
    offer: () => module.exports.offerHerdrAsDefaultProfile(state),
    profile: () => module.exports.registerHerdrTerminalProfile(async () => { installOffers++; }).provideTerminalProfile().options,
    openInEditor: () => module.exports.openHerdrTerminalInEditor(async () => { installOffers++; }),
    get installOffers() { return installOffers; },
    created,
    prompts,
    writes,
    global,
  };
}

test('new Herdr terminals end the session by default and can opt into detaching', () => {
  const end = setup().profile();
  assert.equal(end.name, 'herdr');
  assert.deepEqual(end.shellArgs.slice(3, 5), ['endSession', 'true']);
  assert.equal(end.isTransient, true);

  const strictEnd = setup({ keepAgents: false }).profile();
  assert.deepEqual(strictEnd.shellArgs.slice(3, 5), ['endSession', 'false']);

  const detach = setup({ closeBehavior: 'keepRunning' }).profile();
  assert.deepEqual(detach.shellArgs.slice(3, 5), ['keepRunning', 'true']);
  assert.equal(detach.isTransient, false);
});

test('the profile forwards the integrated terminal’s CLI hook and PATH into hc', (t) => {
  if (process.platform === 'win32' || spawnSync('uv', ['--version']).error) {
    t.skip('the profile launcher requires Bash and uv');
    return;
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'herdr-profile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hc = path.join(dir, 'mock-hc');
  const helper = path.join(dir, 'mock-hc.cjs');
  const requestFile = path.join(dir, 'request.json');
  writeFileSync(hc, '#!/bin/bash\nexec "$TEST_NODE" "$TEST_HC_SCRIPT" "$@"\n', { mode: 0o700 });
  writeFileSync(helper, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    if (args[0] === 'connect') {
      assert.deepEqual(args, ['connect']);
      fs.writeFileSync(process.env.TEST_REQUEST, fs.readFileSync(0));
      console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { address: 't1' } }));
    } else {
      assert.deepEqual(args, ['attach', 't1']);
    }
  `);
  const options = setup({ closeBehavior: 'keepRunning' }).profile();
  const terminalPath = `/vscode/server/bin/remote-cli:${process.env.PATH}`;
  const hook = '/tmp/vscode-ipc-current-window.sock';
  for (const cliHook of [hook, undefined]) {
    const env = {
      ...process.env, PATH: terminalPath, HERDR_BRIDGE_CLI: hc,
      TEST_NODE: process.execPath, TEST_HC_SCRIPT: helper, TEST_REQUEST: requestFile,
    };
    if (cliHook) env.VSCODE_IPC_HOOK_CLI = cliHook;
    else delete env.VSCODE_IPC_HOOK_CLI;
    const result = spawnSync(options.shellPath, options.shellArgs, { cwd: dir, env, encoding: 'utf8', timeout: 15_000 });
    assert.equal(result.status, 0, result.stderr);
    const request = JSON.parse(readFileSync(requestFile, 'utf8'));
    assert.equal(request.method, 'terminal.run');
    assert.equal(request.params.cwd, realpathSync(dir));
    assert.equal(request.params.no_parent, true);
    assert.equal(request.params.rm, true);
    assert.deepEqual(request.params.env, cliHook ? {
      VSCODE_IPC_HOOK_CLI: hook, PATH: `${terminalPath}:${process.env.HOME}/.local/bin`,
    } : undefined);
  }
});

test('contributed profile leaves placement to VS Code; the direct command opens in the editor', async () => {
  const available = setup();
  assert.equal(available.profile().location, undefined);
  await available.openInEditor();
  assert.equal(available.created[0].location, 2);

  const missing = setup({ coreInstalled: false });
  await missing.openInEditor();
  assert.equal(missing.installOffers, 1);
  assert.deepEqual(missing.created, []);
});

test('opening a profile with no core offers installation instead of starting a session', () => {
  const missing = setup({ coreInstalled: false });
  const options = missing.profile();
  assert.equal(missing.installOffers, 1);
  assert.equal(options.isTransient, true);
  assert.match(options.shellArgs[1], /Install herdr-core/);
});

test('sets the platform-specific user default only after accepting', async () => {
  for (const [platform, setting] of [['darwin', 'osx'], ['linux', 'linux']]) {
    const { offer, prompts, writes, global } = setup({ platform, choice: 'Set as Default' });
    await offer();
    await offer();
    assert.equal(prompts.length, 1);
    assert.deepEqual(writes, [[`defaultProfile.${setting}`, 'herdr', global]]);
  }
});

test('declining keeps the default; dismissing allows the offer on next activation', async () => {
  for (const [choice, promptCount] of [['Keep Current', 1], [undefined, 2]]) {
    const { offer, prompts, writes } = setup({ choice });
    await offer();
    await offer();
    assert.equal(prompts.length, promptCount);
    assert.deepEqual(writes, []);
  }
});

test('an old Linux prompt or a choice on another SSH host does not suppress the prompt on yak', async () => {
  const values = new Map([['herdrBridge.defaultProfilePromptShown.linux', true]]);
  const options = { platform: 'linux', remoteName: 'ssh-remote', choice: 'Keep Current', values };
  const first = setup({ ...options, host: 'germany' });
  await first.offer();
  assert.equal(first.prompts.length, 1);
  const yak = setup({ ...options, host: 'doehyun-dev' });
  await yak.offer();
  await yak.offer();
  assert.equal(yak.prompts.length, 1);
  assert.deepEqual(yak.writes, []);
});

test('clearing the macOS default lets setup prompt again unless the user declined', async () => {
  const key = 'herdrBridge.defaultProfilePromptShown.osx';
  for (const [previous, promptCount] of [[true, 1], ['accepted', 1], ['declined', 0]]) {
    const { offer, prompts } = setup({ current: null, values: new Map([[key, previous]]) });
    await offer();
    assert.equal(prompts.length, promptCount);
  }
});

test('migrates the former Herdr user default without prompting', async () => {
  const { offer, prompts, writes, global } = setup({ current: 'Herdr' });
  await offer();
  assert.deepEqual(prompts, []);
  assert.deepEqual(writes, [['defaultProfile.osx', 'herdr', global]]);
});

test('skips the prompt when herdr is already default or the platform is unsupported', async () => {
  for (const options of [{ current: 'herdr' }, { platform: 'win32' }]) {
    const { offer, prompts, writes } = setup(options);
    await offer();
    assert.deepEqual(prompts, []);
    assert.deepEqual(writes, []);
  }
});
