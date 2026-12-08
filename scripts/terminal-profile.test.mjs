import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
