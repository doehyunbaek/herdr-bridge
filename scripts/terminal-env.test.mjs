import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

const result = await build({
  entryPoints: [path.join(import.meta.dirname, '..', 'src', 'hc', 'client.ts')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const { HcClient } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);

const cliDir = path.resolve('vscode-server', 'bin', 'remote-cli');
const binDir = path.resolve('bin');
const hostPath = [cliDir, binDir].join(path.delimiter);
const hook = '/tmp/vscode-ipc-test.sock';

async function runPayload(params, { envPath = hostPath, ipc = hook } = {}) {
  const savedPath = process.env.PATH;
  const savedHook = process.env.VSCODE_IPC_HOOK_CLI;
  process.env.PATH = envPath;
  if (ipc === null) delete process.env.VSCODE_IPC_HOOK_CLI;
  else process.env.VSCODE_IPC_HOOK_CLI = ipc;
  try {
    const client = new HcClient('/unused.sock');
    let payload;
    client.call = async (method, body) => {
      assert.equal(method, 'terminal.run');
      payload = body;
      return { address: 't1' };
    };
    await client.runTerminal(params);
    return payload;
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedHook === undefined) delete process.env.VSCODE_IPC_HOOK_CLI;
    else process.env.VSCODE_IPC_HOOK_CLI = savedHook;
  }
}

test('forwards the VS Code CLI environment to locally spawned terminals', async () => {
  assert.deepEqual((await runPayload({})).env, { PATH: hostPath, VSCODE_IPC_HOOK_CLI: hook });
});

test('preserves caller environment and adds the CLI directory to a custom PATH', async () => {
  const env = { PATH: binDir, OTHER: 'value', VSCODE_IPC_HOOK_CLI: '/tmp/explicit.sock' };
  assert.deepEqual((await runPayload({ env })).env, { ...env, PATH: hostPath });
  assert.equal(env.PATH, binDir);
});

test('does not inject the CLI environment for other hc machines or incomplete VS Code environments', async () => {
  const env = { OTHER: 'value' };
  assert.deepEqual((await runPayload({ on: 'worker', env })).env, env);
  assert.equal((await runPayload({}, { ipc: null })).env, undefined);
  assert.equal((await runPayload({}, { envPath: binDir })).env, undefined);
});
