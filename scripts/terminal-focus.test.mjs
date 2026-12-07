import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/terminal/manager.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  external: ['vscode'],
});
const require = createRequire(import.meta.url);
const load = new Function('module', 'require', result.outputFiles[0].text);

function setup() {
  const created = [];
  const seen = [];
  let preferredMode = 'native';
  const disposable = { dispose() {} };
  const vscode = {
    EventEmitter: class {
      event = () => disposable;
    },
    ThemeIcon: class {},
    TerminalLocation: { Editor: 2 },
    workspace: {
      getConfiguration: () => ({ get: (key, fallback) => key === 'terminalMode' ? preferredMode : fallback }),
    },
    window: {
      registerTerminalLinkProvider: () => disposable,
      onDidChangeActiveTerminal: () => disposable,
      createTerminal: (options) => {
        const terminal = { options, shows: [], show(preserveFocus) { this.shows.push(preserveFocus); } };
        created.push(terminal);
        return terminal;
      },
    },
  };
  const module = { exports: {} };
  load(module, (id) => id === 'vscode' ? vscode : require(id));
  const term = { address: 't1', argv: ['pi'], cwd: '/tmp' };
  const manager = new module.exports.TerminalManager(undefined, {
    getTerminalById: () => undefined,
    client: { getTerminal: async () => term },
    markTerminalSeen: (id) => seen.push(id),
  });
  return { manager, created, seen, setPreferredMode: (mode) => { preferredMode = mode; } };
}

test('clicking an open agent terminal focuses it even if the preferred mode has changed', async () => {
  const { manager, created, seen, setPreferredMode } = setup();
  const first = await manager.openTerminal('t1', undefined, { preserveFocus: true });
  setPreferredMode('webview');
  assert.equal(await manager.openTerminal('t1'), first);
  assert.equal(created.length, 1);
  assert.equal(created[0].options.location, 2);
  assert.deepEqual(created[0].shows, [true, false]);
  assert.deepEqual(seen, ['t1']);
});

test('overlapping clicks reuse one editor terminal even when terminal info is not cached', async () => {
  const { manager, created } = setup();
  const [first, second] = await Promise.all([manager.openTerminal('t1'), manager.openTerminal('t1')]);
  assert.equal(first, second);
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].shows, [false, false]);
});
