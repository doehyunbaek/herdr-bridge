#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';

const rootDir = path.join(import.meta.dirname, '..');

async function loadModule(relPath) {
  const result = await esbuild.build({
    entryPoints: [path.join(rootDir, relPath)],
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

async function loadDynamicTrackerModule() {
  return loadModule(path.join('src', 'hub', 'dynamicSessionTracker.ts'));
}

function makeTerm(overrides = {}) {
  return {
    address: 't1',
    name: null,
    title: '',
    argv: ['zsh'],
    cwd: '/work/app',
    state: 'live',
    created_ms: 1_000_000,
    cols: 120,
    rows: 36,
    pid: 1001,
    keep: true,
    labels: {},
    status: null,
    foreground: null,
    turn: 0,
    screen: '',
    ...overrides,
  };
}

function testInputDetector(mod) {
  const { TerminalInputCommandDetector } = mod;
  const det = new TerminalInputCommandDetector();

  // Character-by-character /new + CR
  assert.equal(det.feed('t1', '/'), false);
  assert.equal(det.feed('t1', 'n'), false);
  assert.equal(det.feed('t1', 'e'), false);
  assert.equal(det.feed('t1', 'w'), false);
  assert.equal(det.feed('t1', '\r'), true);

  // Backspace correction to /clear
  assert.equal(det.feed('t1', '/clearx\x7f\n'), true);

  // ANSI escape sequences ignored, /new with args
  assert.equal(det.feed('t1', '\x1b[200~/new topic\x1b[201~\r'), true);

  // Ctrl-C aborts current buffer
  assert.equal(det.feed('t1', '/new\x03\r'), false);

  // Similar prefix should not false-trigger
  assert.equal(det.feed('t1', '/newfile\r'), false);
  assert.equal(det.feed('t1', 'explain /new\r'), false);
}

function testOmpLiveTtyAndNew(mod) {
  const { DynamicSessionTracker } = mod;
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-omp-test-'));
  try {
    const ttyDir = path.join(tmpHome, 'terminal-sessions');
    fs.mkdirSync(ttyDir, { recursive: true });
    const fileA = path.join(tmpHome, 'sessions', '2026-12-04T01-00-00Z_omp-sess-a.jsonl');
    const fileB = path.join(tmpHome, 'sessions', '2026-12-04T02-00-00Z_omp-sess-b.jsonl');
    fs.writeFileSync(path.join(ttyDir, 'ttys010'), `/work/app\n${fileA}\n`);

    const tracker = new DynamicSessionTracker({
      ompHome: tmpHome,
      normalizePath: (p) => p || '',
      ttyOfPids: () => new Map([[2001, 'ttys010']]),
      openFilesOfPids: () => new Map(),
    });

    // Newly created omp terminal with NO alma.session label at all
    const term = makeTerm({
      address: 't10',
      pid: 2001,
      foreground: { pid: 2001, name: 'omp', argv: ['omp'], cwd: '/work/app' },
      labels: {},
    });
    const sessions = [
      { provider: 'omp', id: 'omp-sess-a', title: 'Initial OMP Task', projectPath: '/work/app', updatedAt: 1_001_000 },
      { provider: 'omp', id: 'omp-sess-b', title: 'Fresh After New', projectPath: '/work/app', updatedAt: 1_005_000 },
    ];

    assert.equal(tracker.reconcile([term], sessions), true);
    assert.equal(tracker.getResolved('t10')?.sessionId, 'omp-sess-a');
    assert.equal(tracker.getResolved('t10')?.session?.title, 'Initial OMP Task');
    assert.equal(tracker.getResolved('t10')?.source, 'live-tty');

    // User runs /new in same PTY; even if stale alma.session points to omp-sess-a, tty record wins
    term.labels = { 'alma.session': 'omp:id:omp-sess-a' };
    fs.writeFileSync(path.join(ttyDir, 'ttys010'), `/work/app\n${fileB}\n`);

    assert.equal(tracker.reconcile([term], sessions), true);
    assert.equal(tracker.getResolved('t10')?.sessionId, 'omp-sess-b');
    assert.equal(tracker.getResolved('t10')?.session?.title, 'Fresh After New');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

function testClaudePidSession(mod) {
  const { DynamicSessionTracker } = mod;
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-claude-test-'));
  try {
    const sessDir = path.join(tmpHome, 'sessions');
    fs.mkdirSync(sessDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessDir, '3001.json'),
      JSON.stringify({ pid: 3001, sessionId: 'cl-1', cwd: '/work/app' })
    );

    const tracker = new DynamicSessionTracker({
      claudeHome: tmpHome,
      normalizePath: (p) => p || '',
      ttyOfPids: () => new Map(),
      openFilesOfPids: () => new Map(),
    });

    const term = makeTerm({
      address: 't20',
      pid: 3000,
      foreground: { pid: 3001, name: 'claude', argv: ['claude'], cwd: '/work/app' },
    });
    const sessions = [
      { provider: 'claude', id: 'cl-1', title: 'Claude First', projectPath: '/work/app', updatedAt: 1_001_000 },
      { provider: 'claude', id: 'cl-2', title: 'Claude After Clear', projectPath: '/work/app', updatedAt: 1_004_000 },
    ];

    tracker.reconcile([term], sessions);
    assert.equal(tracker.getResolved('t20')?.session?.title, 'Claude First');
    assert.equal(tracker.getResolved('t20')?.source, 'live-pid');

    // /clear updates <pid>.json
    fs.writeFileSync(
      path.join(sessDir, '3001.json'),
      JSON.stringify({ pid: 3001, sessionId: 'cl-2', cwd: '/work/app' })
    );
    assert.equal(tracker.reconcile([term], sessions), true);
    assert.equal(tracker.getResolved('t20')?.session?.title, 'Claude After Clear');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

function testAgyOpenFileDetection(mod) {
  const { DynamicSessionTracker } = mod;
  const agyHome = '/fake/.gemini/antigravity-cli';
  let openFiles = [`${agyHome}/conversations/11111111-aaaa-bbbb-cccc-111111111111.db`];
  const mtimes = new Map([
    [`${agyHome}/conversations/11111111-aaaa-bbbb-cccc-111111111111.db`, 1000],
    [`${agyHome}/conversations/22222222-aaaa-bbbb-cccc-222222222222.db`, 2000],
  ]);

  const tracker = new DynamicSessionTracker({
    agyHome,
    normalizePath: (p) => p || '',
    ttyOfPids: () => new Map(),
    openFilesOfPids: () => new Map([[4001, openFiles]]),
    statMtimeMs: (p) => mtimes.get(p) ?? 0,
  });

  const term = makeTerm({
    address: 't30',
    pid: 4001,
    foreground: { pid: 4001, name: 'agy', argv: ['agy'], cwd: '/work/app' },
  });
  const sessions = [
    {
      provider: 'agy',
      id: '11111111-aaaa-bbbb-cccc-111111111111',
      title: 'Agy Conv 1',
      projectPath: '/work/app',
      updatedAt: 1_001_000,
    },
    {
      provider: 'agy',
      id: '22222222-aaaa-bbbb-cccc-222222222222',
      title: 'Agy Conv 2',
      projectPath: '/work/app',
      updatedAt: 1_005_000,
    },
  ];

  tracker.reconcile([term], sessions);
  assert.equal(tracker.getResolved('t30')?.session?.title, 'Agy Conv 1');
  assert.equal(tracker.getResolved('t30')?.source, 'live-fd');

  // After /new, agy opens a newer conversation db (even if old db fd is still open)
  openFiles = [
    `${agyHome}/conversations/11111111-aaaa-bbbb-cccc-111111111111.db`,
    `${agyHome}/conversations/22222222-aaaa-bbbb-cccc-222222222222.db`,
  ];
  assert.equal(tracker.reconcile([term], sessions), true);
  assert.equal(tracker.getResolved('t30')?.session?.title, 'Agy Conv 2');
}

function testCodexBaselineAndDynamicNew(mod) {
  const { DynamicSessionTracker } = mod;
  let clock = 2_000_000;
  const tracker = new DynamicSessionTracker({
    now: () => clock,
    normalizePath: (p) => p || '',
    ttyOfPids: () => new Map(),
    openFilesOfPids: () => new Map(),
  });

  const term = makeTerm({
    address: 't40',
    created_ms: 2_000_000,
    foreground: { pid: 5001, name: 'codex', argv: ['codex'], cwd: '/work/app' },
  });

  // Historical session existed before terminal started -> must NOT be bound
  const oldSession = {
    provider: 'codex',
    id: 'codex-old',
    title: 'Old Historical Codex',
    projectPath: '/work/app',
    updatedAt: 1_500_000,
  };
  tracker.reconcile([term], [oldSession]);
  assert.equal(tracker.getResolved('t40'), undefined);

  // User sends first prompt -> brand new session appears in ARP
  clock = 2_010_000;
  const firstNew = {
    provider: 'codex',
    id: 'codex-s1',
    title: 'Fix Login Bug',
    projectPath: '/work/app',
    updatedAt: 2_010_000,
  };
  assert.equal(tracker.reconcile([term], [oldSession, firstNew]), true);
  assert.equal(tracker.getResolved('t40')?.session?.title, 'Fix Login Bug');
  assert.equal(tracker.getResolved('t40')?.source, 'dynamic-new');

  // User types `/new` in terminal -> immediately unbinds old title
  clock = 2_020_000;
  assert.equal(tracker.notifyNewSessionCommand('t40'), true);
  assert.equal(tracker.getResolved('t40'), undefined);
  // Reconcile before new session file exists -> stays unbound (does not revert to Fix Login Bug)
  tracker.reconcile([term], [oldSession, firstNew]);
  assert.equal(tracker.getResolved('t40'), undefined);

  // User sends prompt in new session -> codex-s2 appears -> immediately bound!
  clock = 2_025_000;
  const secondNew = {
    provider: 'codex',
    id: 'codex-s2',
    title: 'Add Dark Mode',
    projectPath: '/work/app',
    updatedAt: 2_025_000,
  };
  assert.equal(tracker.reconcile([term], [oldSession, firstNew, secondNew]), true);
  assert.equal(tracker.getResolved('t40')?.session?.title, 'Add Dark Mode');
}

function testTwoTerminalsSameDirNoCrossTalk(mod) {
  const { DynamicSessionTracker } = mod;
  let clock = 3_000_000;
  const tracker = new DynamicSessionTracker({
    now: () => clock,
    normalizePath: (p) => p || '',
    ttyOfPids: () => new Map(),
    openFilesOfPids: () => new Map(),
  });

  const termA = makeTerm({
    address: 'tA',
    created_ms: 3_000_000,
    foreground: { pid: 6001, name: 'pi', argv: ['pi'], cwd: '/work/repo' },
  });
  const termB = makeTerm({
    address: 'tB',
    created_ms: 3_010_000,
    foreground: { pid: 6002, name: 'pi', argv: ['pi'], cwd: '/work/repo' },
  });

  // Term A starts and gets session A
  const sessA = {
    provider: 'pi',
    id: 'pi-a',
    title: 'Refactor Router',
    projectPath: '/work/repo',
    updatedAt: 3_002_000,
  };
  tracker.reconcile([termA], [sessA]);
  assert.equal(tracker.getResolved('tA')?.sessionId, 'pi-a');

  // Term B starts in the same repo -> must NOT steal pi-a
  clock = 3_010_000;
  tracker.reconcile([termA, termB], [sessA]);
  assert.equal(tracker.getResolved('tA')?.sessionId, 'pi-a');
  assert.equal(tracker.getResolved('tB'), undefined);

  // New session B appears -> Term B claims pi-b while Term A stays on pi-a
  clock = 3_015_000;
  const sessB = {
    provider: 'pi',
    id: 'pi-b',
    title: 'Write Unit Tests',
    projectPath: '/work/repo',
    updatedAt: 3_015_000,
  };
  tracker.reconcile([termA, termB], [sessA, sessB]);
  assert.equal(tracker.getResolved('tA')?.sessionId, 'pi-a');
  assert.equal(tracker.getResolved('tB')?.sessionId, 'pi-b');
}

function testSessionSeenState(stateMod) {
  const { getEffectiveAgentState, getSeenTurnToWrite, parseSeenTurn } = stateMod;

  // Raw 'done' without herdr.seen stays 'done' and requests writing turn
  const unseenDone = makeTerm({ status: { state: 'done' }, turn: 2, labels: {} });
  assert.equal(getEffectiveAgentState(unseenDone), 'done');
  assert.equal(getSeenTurnToWrite(unseenDone), 2);

  // Raw 'done' with herdr.seen >= turn transitions to 'idle'
  const seenDone = makeTerm({ status: { state: 'done' }, turn: 2, labels: { 'herdr.seen': '2' } });
  assert.equal(parseSeenTurn(seenDone), 2);
  assert.equal(getEffectiveAgentState(seenDone), 'idle');
  assert.equal(getSeenTurnToWrite(seenDone), undefined);

  // Raw 'done' after a newer turn (turn 3 > seen 2) becomes 'done' again
  const nextTurnDone = makeTerm({ status: { state: 'done' }, turn: 3, labels: { 'herdr.seen': '2' } });
  assert.equal(getEffectiveAgentState(nextTurnDone), 'done');
  assert.equal(getSeenTurnToWrite(nextTurnDone), 3);

  // Raw 'idle' with turn === 0 (never worked yet) is 'idle'
  const startupIdle = makeTerm({ status: { state: 'idle' }, turn: 0, labels: {} });
  assert.equal(getEffectiveAgentState(startupIdle), 'idle');
  assert.equal(getSeenTurnToWrite(startupIdle), undefined);

  // Raw 'idle' with turn > herdr.seen (agent finished while unseen, e.g. omp/pi/agy) renders as 'done'
  const unseenIdleTurn = makeTerm({ status: { state: 'idle' }, turn: 2, labels: { 'herdr.seen': '1' } });
  assert.equal(getEffectiveAgentState(unseenIdleTurn), 'done');
  assert.equal(getSeenTurnToWrite(unseenIdleTurn), 2);

  // Once marked herdr.seen=2, it becomes 'idle'
  const seenIdleTurn = makeTerm({ status: { state: 'idle' }, turn: 2, labels: { 'herdr.seen': '2' } });
  assert.equal(getEffectiveAgentState(seenIdleTurn), 'idle');
  assert.equal(getSeenTurnToWrite(seenIdleTurn), undefined);

  // Working / blocked / error are never downgraded by herdr.seen
  const working = makeTerm({ status: { state: 'working' }, turn: 2, labels: { 'herdr.seen': '2' } });
  assert.equal(getEffectiveAgentState(working), 'working');
  assert.equal(getSeenTurnToWrite(working), undefined);

  const blocked = makeTerm({ status: { state: 'blocked' }, turn: 2, labels: { 'herdr.seen': '2' } });
  assert.equal(getEffectiveAgentState(blocked), 'blocked');
  assert.equal(getSeenTurnToWrite(blocked), undefined);

  // Finished terminals are always 'idle' and never written
  const finished = makeTerm({ state: 'finished', status: { state: 'done' }, turn: 2, labels: {} });
  assert.equal(getEffectiveAgentState(finished), 'idle');
  assert.equal(getSeenTurnToWrite(finished), undefined);
}

const mod = await loadDynamicTrackerModule();
const stateMod = await loadModule(path.join('src', 'hub', 'sessionState.ts'));
testInputDetector(mod);
testOmpLiveTtyAndNew(mod);
testClaudePidSession(mod);
testAgyOpenFileDetection(mod);
testCodexBaselineAndDynamicNew(mod);
testTwoTerminalsSameDirNoCrossTalk(mod);
testSessionSeenState(stateMod);
console.log('All dynamic session tracker tests passed.');
