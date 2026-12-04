import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { HcTerminal } from '../hc/types';

export interface SessionCandidate {
  provider: string;
  id: string;
  title: string;
  projectPath: string;
  summary?: string;
  updatedAt?: number;
}

export type DynamicBindingSource =
  | 'live-tty'
  | 'live-pid'
  | 'live-fd'
  | 'dynamic-new'
  | 'label'
  | 'argv';

export interface ResolvedTerminalSession {
  provider: string;
  sessionId: string;
  session?: SessionCandidate;
  source: DynamicBindingSource;
}

export interface DynamicTrackerOptions {
  ompHome?: string;
  claudeHome?: string;
  agyHome?: string;
  piHome?: string;
  codexHome?: string;
  now?: () => number;
  normalizePath?: (dir?: string) => string;
  ttyOfPids?: (pids: number[]) => Map<number, string>;
  openFilesOfPids?: (pids: number[]) => Map<number, string[]>;
  statMtimeMs?: (filePath: string) => number;
}

interface LiveProbeHit {
  provider: string;
  sessionId: string;
  source: 'live-tty' | 'live-pid' | 'live-fd';
}

interface TerminalTrackState {
  provider?: string;
  cwd: string;
  epochMs: number;
  pendingNew: boolean;
  baselineIds: Set<string>;
  dynamicSessionId?: string;
  lastStaticLabel?: string;
  lastTermTitle?: string;
  lastStatusMs?: number;
  initialized: boolean;
}

const SHELL_NAMES = new Set(['zsh', 'bash', 'sh', 'fish', 'nu', 'nushell', 'pwsh', 'powershell', 'cmd']);
const OMP_SESSION_FILE_RE = /^[^_]+_(.+)\.jsonl$/;
const AGY_CONV_DB_RE = /\/conversations\/([0-9a-f-]{8,})\.db(?:-wal|-shm)?$/i;
const AGY_PRESENCE_LOCK_RE = /\/presence\/([0-9a-f-]{8,})\.lock$/i;
const PI_SESSION_FILE_RE = /\/sessions\/.+\/[^/_]+_([^/]+)\.jsonl$/;
const CODEX_ROLLOUT_RE = /\/sessions\/.+\/rollout-[^/]*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const NEW_SESSION_CMD_RE = /^\/(new|clear)(?:\s|$)/i;

export function normalizeProviderAlias(raw: string): string | undefined {
  const norm = raw.trim().toLowerCase();
  if (!norm) {
    return undefined;
  }
  if (norm.includes('claude')) return 'claude';
  if (norm.includes('codex')) return 'codex';
  if (norm === 'omp' || norm.startsWith('omp ')) return 'omp';
  if (norm === 'pi' || norm.startsWith('pi ')) return 'pi';
  if (norm === 'agy' || norm.includes('antigravity')) return 'agy';
  if (norm.includes('opencode')) return 'opencode';
  if (norm.includes('grok')) return 'grok';
  if (norm.includes('cursor')) return 'cursor';
  if (norm.includes('prime')) return 'prime';
  return undefined;
}

export function cleanTerminalTitleForMatch(title?: string): string {
  if (!title) {
    return '';
  }
  let cleaned = title.replace(/[\u{e000}-\u{f8ff}]/gu, ' ');
  cleaned = cleaned.replace(/^(?:π\s*(?:[>»\-•·⏳⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*)*)/u, '');
  cleaned = cleaned.replace(/^(?:PASS|FAIL|DONE|WAIT):\s*/i, '');
  return cleaned.replace(/\s+/g, ' ').trim();
}

export function detectTerminalProvider(term: HcTerminal): string | undefined {
  const fgName = term.foreground?.name ? path.basename(term.foreground.name) : '';
  const fgArgv = term.foreground?.argv ?? [];
  const fgIsShell = fgName ? SHELL_NAMES.has(fgName.toLowerCase()) : false;

  // Prefer live foreground / status app over static label so switching agents in a PTY works.
  if (term.status?.app) {
    const p = normalizeProviderAlias(term.status.app);
    if (p) return p;
  }
  if (fgName && !fgIsShell) {
    const p = normalizeProviderAlias(fgName);
    if (p) return p;
  }
  if (!fgIsShell) {
    for (const arg of fgArgv) {
      const p = normalizeProviderAlias(path.basename(arg));
      if (p) return p;
    }
  }
  if (term.template) {
    const p = normalizeProviderAlias(term.template);
    if (p) return p;
  }
  const alma = term.labels?.['alma.session']?.trim();
  if (alma) {
    const p = normalizeProviderAlias(alma.split(':')[0] ?? '');
    if (p) return p;
  }
  for (let i = (term.argv?.length ?? 0) - 1; i >= 0; i--) {
    const p = normalizeProviderAlias(path.basename(term.argv[i]));
    if (p) return p;
  }
  return undefined;
}

export function extractStaticSessionRef(
  term: HcTerminal
): { provider: string; id: string; source: 'label' | 'argv' } | undefined {
  const alma = term.labels?.['alma.session']?.trim();
  if (alma) {
    const parts = alma.split(':');
    const provider = normalizeProviderAlias(parts[0] ?? '');
    const id =
      parts.length >= 3 && parts[1] === 'id'
        ? parts.slice(2).join(':').trim()
        : parts[1]?.trim();
    if (provider && id) {
      return { provider, id, source: 'label' };
    }
  }

  if (term.labels?.['alma.session.unlinked']) {
    return undefined;
  }

  const provider = detectTerminalProvider(term);
  if (!provider) {
    return undefined;
  }

  const argv = [...(term.foreground?.argv ?? []), ...(term.argv ?? [])];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (
      (arg === '--resume' || arg === '-r' || arg === '--session' || arg === '--conversation') &&
      argv[i + 1] &&
      !argv[i + 1].startsWith('-')
    ) {
      return { provider, id: argv[i + 1], source: 'argv' };
    }
    for (const prefix of ['--resume=', '--session=', '--conversation=']) {
      if (arg.startsWith(prefix)) {
        const val = arg.slice(prefix.length).trim();
        if (val) {
          return { provider, id: val, source: 'argv' };
        }
      }
    }
    if (arg === 'resume' && provider === 'codex') {
      for (let j = i + 1; j < argv.length; j++) {
        const next = argv[j];
        if (next === '--cd' || next === '-C') {
          j++;
          continue;
        }
        if (!next.startsWith('-')) {
          return { provider: 'codex', id: next, source: 'argv' };
        }
      }
    }
  }

  return undefined;
}

function defaultNormalizePath(dir?: string): string {
  if (!dir) {
    return '';
  }
  const trimmed = dir.trim();
  if (!trimmed) {
    return '';
  }
  try {
    return fs.realpathSync(trimmed);
  } catch {
    return path.resolve(trimmed);
  }
}

export function defaultTtyOfPids(pids: number[]): Map<number, string> {
  const result = new Map<number, string>();
  if (pids.length === 0 || process.platform === 'win32') {
    return result;
  }
  try {
    const out = execFileSync('ps', ['-o', 'pid=,tty=', '-p', pids.join(',')], {
      encoding: 'utf8',
      timeout: 2000,
    });
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+(\S+)/.exec(line);
      if (m && m[2] !== '??' && m[2] !== '?') {
        result.set(Number.parseInt(m[1], 10), m[2]);
      }
    }
  } catch {
    // ps failed or pids exited
  }
  return result;
}

export function defaultOpenFilesOfPids(pids: number[]): Map<number, string[]> {
  const result = new Map<number, string[]>();
  if (pids.length === 0 || process.platform === 'win32') {
    return result;
  }
  try {
    const out = execFileSync('lsof', ['-n', '-P', '-F', 'pn', '-p', pids.join(',')], {
      encoding: 'utf8',
      timeout: 2500,
      maxBuffer: 4 * 1024 * 1024,
    });
    let currentPid: number | undefined;
    for (const line of out.split('\n')) {
      if (!line) continue;
      if (line[0] === 'p') {
        const parsed = Number.parseInt(line.slice(1), 10);
        currentPid = Number.isFinite(parsed) ? parsed : undefined;
        if (currentPid !== undefined && !result.has(currentPid)) {
          result.set(currentPid, []);
        }
      } else if (line[0] === 'n' && currentPid !== undefined) {
        const filePath = line.slice(1);
        if (filePath.startsWith('/')) {
          result.get(currentPid)!.push(filePath);
        }
      }
    }
  } catch {
    // lsof unavailable or pids exited
  }
  return result;
}

function defaultStatMtimeMs(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

export function readOmpTtyRecord(
  ompHome: string,
  tty: string
): { cwd: string; sessionId: string } | undefined {
  if (!tty) {
    return undefined;
  }
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(ompHome, 'terminal-sessions', tty), 'utf8');
  } catch {
    return undefined;
  }
  const [cwd = '', sessionFile = ''] = raw.split('\n');
  const sessionId = OMP_SESSION_FILE_RE.exec(path.basename(sessionFile.trim()))?.[1]?.trim();
  if (!sessionId) {
    return undefined;
  }
  return { cwd: cwd.trim(), sessionId };
}

export function readClaudePidSession(
  claudeHome: string,
  pid: number
): { cwd?: string; sessionId: string } | undefined {
  if (!Number.isFinite(pid) || pid <= 0) {
    return undefined;
  }
  try {
    const raw = fs.readFileSync(path.join(claudeHome, 'sessions', `${pid}.json`), 'utf8');
    const parsed = JSON.parse(raw) as { sessionId?: unknown; cwd?: unknown };
    const sessionId = typeof parsed.sessionId === 'string' ? parsed.sessionId.trim() : '';
    if (!sessionId) {
      return undefined;
    }
    const cwd = typeof parsed.cwd === 'string' ? parsed.cwd.trim() : undefined;
    return { cwd, sessionId };
  } catch {
    return undefined;
  }
}

export function extractSessionIdFromOpenFiles(
  provider: string,
  files: string[],
  homes: { agyHome: string; piHome: string; codexHome: string },
  statMtimeMs: (filePath: string) => number = defaultStatMtimeMs
): string | undefined {
  if (files.length === 0) {
    return undefined;
  }

  const candidates = new Map<string, number>();
  const record = (id: string, filePath: string): void => {
    const mtime = statMtimeMs(filePath);
    const prev = candidates.get(id);
    if (prev === undefined || mtime > prev) {
      candidates.set(id, mtime);
    }
  };

  for (const file of files) {
    if (provider === 'agy') {
      if (homes.agyHome && !file.startsWith(homes.agyHome)) {
        continue;
      }
      const dbMatch = AGY_CONV_DB_RE.exec(file);
      if (dbMatch?.[1]) {
        record(dbMatch[1], file);
        continue;
      }
      const lockMatch = AGY_PRESENCE_LOCK_RE.exec(file);
      if (lockMatch?.[1]) {
        record(lockMatch[1], file);
      }
    } else if (provider === 'pi') {
      if (homes.piHome && !file.startsWith(homes.piHome)) {
        continue;
      }
      const piMatch = PI_SESSION_FILE_RE.exec(file);
      if (piMatch?.[1]) {
        record(piMatch[1], file);
      }
    } else if (provider === 'codex') {
      if (homes.codexHome && !file.startsWith(homes.codexHome)) {
        continue;
      }
      const codexMatch = CODEX_ROLLOUT_RE.exec(file);
      if (codexMatch?.[1]) {
        record(codexMatch[1], file);
      }
    }
  }

  let bestId: string | undefined;
  let bestMtime = -1;
  for (const [id, mtime] of candidates) {
    if (bestId === undefined || mtime > bestMtime) {
      bestId = id;
      bestMtime = mtime;
    }
  }
  return bestId;
}

/**
 * Lightweight line parser for PTY user input that detects `/new` or `/clear` submissions.
 * Ignores ANSI escape sequences and handles backspace / Ctrl-C / Ctrl-U / bracketed paste.
 */
export class TerminalInputCommandDetector {
  private readonly buffers = new Map<string, string>();

  feed(terminalId: string, data: string): boolean {
    if (!data) {
      return false;
    }
    // Strip bracketed paste wrappers and ANSI CSI/OSC/SS3 escape sequences
    const cleaned = data
      .replace(/\x1b\[200~|\x1b\[201~/g, '')
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\x1bO./g, '');

    let buf = this.buffers.get(terminalId) ?? '';
    let triggered = false;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (ch === '\r' || ch === '\n') {
        const line = buf.trim();
        buf = '';
        if (NEW_SESSION_CMD_RE.test(line)) {
          triggered = true;
        }
      } else if (ch === '\x03' || ch === '\x15' || ch === '\x1b') {
        // Ctrl-C, Ctrl-U, bare Escape clears current prompt line
        buf = '';
      } else if (ch === '\x7f' || ch === '\b') {
        buf = buf.slice(0, -1);
      } else if (ch >= ' ' && buf.length < 128) {
        buf += ch;
      }
    }

    if (buf) {
      this.buffers.set(terminalId, buf);
    } else {
      this.buffers.delete(terminalId);
    }
    return triggered;
  }

  clear(terminalId: string): void {
    this.buffers.delete(terminalId);
  }
}

export class DynamicSessionTracker {
  private readonly ompHome: string;
  private readonly claudeHome: string;
  private readonly agyHome: string;
  private readonly piHome: string;
  private readonly codexHome: string;
  private readonly now: () => number;
  private readonly normalizePathFn: (dir?: string) => string;
  private readonly ttyOfPids: (pids: number[]) => Map<number, string>;
  private readonly openFilesOfPids: (pids: number[]) => Map<number, string[]>;
  private readonly statMtimeMs: (filePath: string) => number;

  private readonly normCache = new Map<string, string>();
  private readonly ttyCache = new Map<string, string | undefined>();
  private readonly trackStates = new Map<string, TerminalTrackState>();
  private readonly resolved = new Map<string, ResolvedTerminalSession>();

  private lastTerminals: HcTerminal[] = [];
  private lastSessions: SessionCandidate[] = [];

  constructor(options: DynamicTrackerOptions = {}) {
    const home = os.homedir();
    this.ompHome = options.ompHome ?? path.join(home, '.omp', 'agent');
    this.claudeHome = options.claudeHome ?? path.join(home, '.claude');
    this.agyHome = options.agyHome ?? path.join(home, '.gemini', 'antigravity-cli');
    this.piHome = options.piHome ?? path.join(home, '.pi', 'agent');
    this.codexHome = options.codexHome ?? path.join(home, '.codex');
    this.now = options.now ?? (() => Date.now());
    this.normalizePathFn = options.normalizePath ?? defaultNormalizePath;
    this.ttyOfPids = options.ttyOfPids ?? defaultTtyOfPids;
    this.openFilesOfPids = options.openFilesOfPids ?? defaultOpenFilesOfPids;
    this.statMtimeMs = options.statMtimeMs ?? defaultStatMtimeMs;
  }

  private normPath(dir?: string): string {
    if (!dir) {
      return '';
    }
    const cached = this.normCache.get(dir);
    if (cached !== undefined) {
      return cached;
    }
    const normalized = this.normalizePathFn(dir);
    if (this.normCache.size > 512) {
      this.normCache.clear();
    }
    this.normCache.set(dir, normalized);
    return normalized;
  }

  private terminalCwd(term: HcTerminal): string {
    return this.normPath(term.foreground?.cwd || term.cwd || term.labels?.workspace);
  }

  private terminalPids(term: HcTerminal): number[] {
    const out: number[] = [];
    if (typeof term.foreground?.pid === 'number' && term.foreground.pid > 0) {
      out.push(term.foreground.pid);
    }
    if (typeof term.pid === 'number' && term.pid > 0 && !out.includes(term.pid)) {
      out.push(term.pid);
    }
    return out;
  }

  private isLocalLive(term: HcTerminal): boolean {
    return term.state === 'live' && !term.address.includes('/');
  }

  /**
   * Call when user submits `/new` or `/clear` inside a terminal.
   * Immediately unbinds the previous session and snapshots current sessions as baseline
   * so the newly created session is claimed as soon as it appears.
   */
  notifyNewSessionCommand(address: string): boolean {
    const term = this.lastTerminals.find((t) => t.address === address);
    const provider = term ? detectTerminalProvider(term) : this.trackStates.get(address)?.provider;
    const cwd = term ? this.terminalCwd(term) : (this.trackStates.get(address)?.cwd ?? '');
    const nowMs = this.now();

    const baselineIds = new Set<string>();
    if (provider && cwd) {
      for (const s of this.lastSessions) {
        if (s.provider === provider && this.pathsMatch(cwd, s.projectPath)) {
          baselineIds.add(s.id);
        }
      }
    }
    const prevResolved = this.resolved.get(address);
    if (prevResolved?.sessionId) {
      baselineIds.add(prevResolved.sessionId);
    }

    const existing = this.trackStates.get(address);
    this.trackStates.set(address, {
      provider,
      cwd,
      epochMs: nowMs,
      pendingNew: true,
      baselineIds,
      dynamicSessionId: undefined,
      lastStaticLabel: term?.labels?.['alma.session']?.trim() ?? existing?.lastStaticLabel,
      lastTermTitle: term ? cleanTerminalTitleForMatch(term.status?.title || term.title) : undefined,
      lastStatusMs: term?.status_ms ?? term?.created_ms,
      initialized: true,
    });

    const hadBinding = this.resolved.delete(address);
    return hadBinding || Boolean(existing?.dynamicSessionId);
  }

  /** Returns whether there are live terminals that benefit from periodic FD/baseline polling. */
  needsPeriodicProbe(): boolean {
    for (const term of this.lastTerminals) {
      if (!this.isLocalLive(term)) {
        continue;
      }
      const provider = detectTerminalProvider(term);
      if (!provider) {
        continue;
      }
      if (provider === 'agy' || provider === 'pi' || provider === 'codex') {
        return true;
      }
      const state = this.trackStates.get(term.address);
      if (state?.pendingNew) {
        return true;
      }
    }
    return false;
  }

  getResolved(address: string): ResolvedTerminalSession | undefined {
    return this.resolved.get(address);
  }

  /**
   * Reconciles all terminals against the latest ARP sessions and live process probes.
   * Returns true if any terminal's resolved session or title changed.
   */
  reconcile(terminals: HcTerminal[], sessions: SessionCandidate[]): boolean {
    this.lastTerminals = terminals;
    this.lastSessions = sessions;

    const prevSnapshot = new Map<string, string>();
    for (const [addr, res] of this.resolved) {
      prevSnapshot.set(addr, `${res.provider}|${res.sessionId}|${res.session?.title ?? ''}|${res.source}`);
    }

    // Prune vanished terminals
    const activeAddresses = new Set(terminals.map((t) => t.address));
    for (const addr of this.trackStates.keys()) {
      if (!activeAddresses.has(addr)) {
        this.trackStates.delete(addr);
      }
    }

    // Index ARP sessions by provider:id
    const sessionByKey = new Map<string, SessionCandidate>();
    for (const s of sessions) {
      sessionByKey.set(`${s.provider}:${s.id}`, s);
    }

    // Batch OS probes for local live terminals
    const liveHits = this.probeLiveTerminals(terminals);

    // Update per-terminal tracking state
    for (const term of terminals) {
      this.syncTrackState(term, sessions);
    }

    // First pass: resolve Layer 1 (exact live probes) & Layer 3 (static label/argv)
    const nextResolved = new Map<string, ResolvedTerminalSession>();
    const claimedKeys = new Set<string>();
    const dynamicCandidates: HcTerminal[] = [];

    for (const term of terminals) {
      const state = this.trackStates.get(term.address)!;
      const liveHit = liveHits.get(term.address);

      if (liveHit) {
        // Live probe is authoritative: if it returned a brand-new id after /new, clear pendingNew.
        if (state.pendingNew && state.baselineIds.has(liveHit.sessionId)) {
          // Process still hasn't updated its session file after /new; stay unbound for now.
          continue;
        }
        state.pendingNew = false;
        state.dynamicSessionId = liveHit.sessionId;
        const session = sessionByKey.get(`${liveHit.provider}:${liveHit.sessionId}`);
        nextResolved.set(term.address, {
          provider: liveHit.provider,
          sessionId: liveHit.sessionId,
          session,
          source: liveHit.source,
        });
        claimedKeys.add(`${liveHit.provider}:${liveHit.sessionId}`);
        continue;
      }

      // If we already dynamically claimed a session for this terminal (and not pending /new), keep it
      if (!state.pendingNew && state.dynamicSessionId && state.provider) {
        const key = `${state.provider}:${state.dynamicSessionId}`;
        const session = sessionByKey.get(key);
        if (session) {
          nextResolved.set(term.address, {
            provider: state.provider,
            sessionId: state.dynamicSessionId,
            session,
            source: 'dynamic-new',
          });
          claimedKeys.add(key);
          // Still allow external-/new re-evaluation in pass 2
          if (term.state === 'live') {
            dynamicCandidates.push(term);
          }
          continue;
        }
      }

      if (term.state === 'live' && state.provider) {
        dynamicCandidates.push(term);
      }

      // Static fallback when not pending a /new session
      if (!state.pendingNew) {
        const staticRef = extractStaticSessionRef(term);
        if (staticRef) {
          const key = `${staticRef.provider}:${staticRef.id}`;
          nextResolved.set(term.address, {
            provider: staticRef.provider,
            sessionId: staticRef.id,
            session: sessionByKey.get(key),
            source: staticRef.source,
          });
          claimedKeys.add(key);
        }
      }
    }

    // Second pass: Layer 2 incremental baseline & /new dynamic claiming
    // Sort newest/most-active terminals first so newly created / recently /new'd terminals claim first.
    dynamicCandidates.sort((a, b) => {
      const sa = this.trackStates.get(a.address)!;
      const sb = this.trackStates.get(b.address)!;
      if (sa.pendingNew !== sb.pendingNew) {
        return sa.pendingNew ? -1 : 1;
      }
      return (b.status_ms ?? b.created_ms) - (a.status_ms ?? a.created_ms);
    });

    for (const term of dynamicCandidates) {
      const state = this.trackStates.get(term.address)!;
      if (!state.provider || !state.cwd) {
        continue;
      }
      const existingRes = nextResolved.get(term.address);

      // Find new unclaimed sessions in the same provider + cwd that are not in baseline
      const pool = sessions.filter((s) => {
        if (s.provider !== state.provider) return false;
        if (!this.pathsMatch(state.cwd, s.projectPath)) return false;
        if (state.baselineIds.has(s.id)) return false;
        if (claimedKeys.has(`${s.provider}:${s.id}`)) return false;
        if (s.updatedAt !== undefined && s.updatedAt < state.epochMs - 5000) return false;
        return true;
      });

      if (pool.length === 0) {
        continue;
      }

      // If this terminal already has a binding, only switch when it looks like an external /new:
      // either it's the sole live terminal of this provider in this cwd, or its title matches the new session.
      const peersInSameCwd = terminals.filter(
        (other) =>
          other.address !== term.address &&
          other.state === 'live' &&
          detectTerminalProvider(other) === state.provider &&
          this.terminalCwd(other) === state.cwd
      );

      const picked = this.pickBestCandidate(term, pool, peersInSameCwd.length === 0);
      if (!picked) {
        continue;
      }

      if (existingRes) {
        const titleMatched = this.titleMatchesSession(term, picked);
        const isSolePeer = peersInSameCwd.length === 0;
        if (!titleMatched && !isSolePeer) {
          continue;
        }
        // Record previous session into baseline so we don't bounce back to it
        state.baselineIds.add(existingRes.sessionId);
        claimedKeys.delete(`${existingRes.provider}:${existingRes.sessionId}`);
      }

      state.dynamicSessionId = picked.id;
      state.pendingNew = false;
      nextResolved.set(term.address, {
        provider: state.provider,
        sessionId: picked.id,
        session: picked,
        source: 'dynamic-new',
      });
      claimedKeys.add(`${state.provider}:${picked.id}`);
    }

    // Commit and diff
    this.resolved.clear();
    for (const [addr, res] of nextResolved) {
      this.resolved.set(addr, res);
    }

    if (prevSnapshot.size !== this.resolved.size) {
      return true;
    }
    for (const [addr, res] of this.resolved) {
      const nextSig = `${res.provider}|${res.sessionId}|${res.session?.title ?? ''}|${res.source}`;
      if (prevSnapshot.get(addr) !== nextSig) {
        return true;
      }
    }
    return false;
  }

  private probeLiveTerminals(terminals: HcTerminal[]): Map<string, LiveProbeHit> {
    const hits = new Map<string, LiveProbeHit>();

    const ompTerms: { term: HcTerminal; pids: number[] }[] = [];
    const fdTerms: { term: HcTerminal; provider: string; pids: number[] }[] = [];
    const pidsForTty = new Set<number>();
    const pidsForLsof = new Set<number>();

    for (const term of terminals) {
      if (!this.isLocalLive(term)) {
        continue;
      }
      const provider = detectTerminalProvider(term);
      if (!provider) {
        continue;
      }
      const pids = this.terminalPids(term);
      if (pids.length === 0) {
        continue;
      }

      if (provider === 'claude') {
        const termCwd = this.terminalCwd(term);
        for (const pid of pids) {
          const rec = readClaudePidSession(this.claudeHome, pid);
          if (rec && (!rec.cwd || !termCwd || this.normPath(rec.cwd) === termCwd)) {
            hits.set(term.address, {
              provider: 'claude',
              sessionId: rec.sessionId,
              source: 'live-pid',
            });
            break;
          }
        }
        continue;
      }

      if (provider === 'omp') {
        ompTerms.push({ term, pids });
        const cacheKey = `${term.address}|${term.state}|${term.pid ?? ''}|${term.foreground?.pid ?? ''}`;
        if (!this.ttyCache.has(cacheKey)) {
          for (const pid of pids) {
            pidsForTty.add(pid);
          }
        }
        continue;
      }

      if (provider === 'agy' || provider === 'pi' || provider === 'codex') {
        fdTerms.push({ term, provider, pids });
        for (const pid of pids) {
          pidsForLsof.add(pid);
        }
      }
    }

    // Batch `ps` for omp tty lookups
    if (pidsForTty.size > 0) {
      const ttyMap = this.ttyOfPids([...pidsForTty]);
      for (const { term, pids } of ompTerms) {
        const cacheKey = `${term.address}|${term.state}|${term.pid ?? ''}|${term.foreground?.pid ?? ''}`;
        if (!this.ttyCache.has(cacheKey)) {
          const found = pids.map((p) => ttyMap.get(p)).find(Boolean);
          this.ttyCache.set(cacheKey, found);
        }
      }
    }

    for (const { term } of ompTerms) {
      const cacheKey = `${term.address}|${term.state}|${term.pid ?? ''}|${term.foreground?.pid ?? ''}`;
      const tty = this.ttyCache.get(cacheKey);
      if (!tty) continue;
      const rec = readOmpTtyRecord(this.ompHome, tty);
      if (!rec) continue;
      const termCwd = this.terminalCwd(term);
      if (termCwd && rec.cwd && this.normPath(rec.cwd) !== termCwd) {
        continue;
      }
      hits.set(term.address, {
        provider: 'omp',
        sessionId: rec.sessionId,
        source: 'live-tty',
      });
    }

    // Batch `lsof` for agy / pi / codex open session files
    if (pidsForLsof.size > 0) {
      const fdMap = this.openFilesOfPids([...pidsForLsof]);
      const homes = {
        agyHome: this.agyHome,
        piHome: this.piHome,
        codexHome: this.codexHome,
      };
      for (const { term, provider, pids } of fdTerms) {
        const files: string[] = [];
        for (const pid of pids) {
          const list = fdMap.get(pid);
          if (list) {
            files.push(...list);
          }
        }
        const sessionId = extractSessionIdFromOpenFiles(provider, files, homes, this.statMtimeMs);
        if (sessionId) {
          hits.set(term.address, {
            provider,
            sessionId,
            source: 'live-fd',
          });
        }
      }
    }

    return hits;
  }

  private syncTrackState(term: HcTerminal, sessions: SessionCandidate[]): void {
    const provider = detectTerminalProvider(term);
    const cwd = this.terminalCwd(term);
    const currentLabel = term.labels?.['alma.session']?.trim();
    const currentTitle = cleanTerminalTitleForMatch(term.status?.title || term.title);
    const existing = this.trackStates.get(term.address);

    if (!existing) {
      // Snapshot pre-existing sessions (strictly older than terminal creation) into baseline
      const baselineIds = new Set<string>();
      const createdMs = term.created_ms || this.now();
      if (provider && cwd) {
        for (const s of sessions) {
          if (
            s.provider === provider &&
            this.pathsMatch(cwd, s.projectPath) &&
            (s.updatedAt === undefined || s.updatedAt < createdMs - 2000)
          ) {
            baselineIds.add(s.id);
          }
        }
      }
      this.trackStates.set(term.address, {
        provider,
        cwd,
        epochMs: createdMs,
        pendingNew: false,
        baselineIds,
        lastStaticLabel: currentLabel,
        lastTermTitle: currentTitle,
        lastStatusMs: term.status_ms ?? term.created_ms,
        initialized: true,
      });
      return;
    }

    // If user explicitly linked a new alma.session label (or provider changed in the same shell), reset dynamic override
    if (currentLabel && currentLabel !== existing.lastStaticLabel) {
      existing.lastStaticLabel = currentLabel;
      existing.pendingNew = false;
      existing.dynamicSessionId = undefined;
    } else if (!currentLabel && existing.lastStaticLabel) {
      existing.lastStaticLabel = undefined;
    }

    if (provider && existing.provider && provider !== existing.provider) {
      // Switched to a different agent CLI inside the same shell terminal
      existing.provider = provider;
      existing.cwd = cwd;
      existing.epochMs = this.now();
      existing.pendingNew = false;
      existing.dynamicSessionId = undefined;
      existing.baselineIds = new Set(
        sessions
          .filter((s) => s.provider === provider && this.pathsMatch(cwd, s.projectPath))
          .map((s) => s.id)
      );
    } else {
      if (provider && !existing.provider) {
        // Plain shell just launched an agent CLI for the first time
        existing.provider = provider;
        existing.epochMs = this.now();
        existing.baselineIds = new Set(
          sessions
            .filter(
              (s) =>
                s.provider === provider &&
                this.pathsMatch(cwd, s.projectPath) &&
                (s.updatedAt === undefined || s.updatedAt < existing.epochMs - 2000)
            )
            .map((s) => s.id)
        );
      }
      existing.cwd = cwd;
    }

    existing.lastTermTitle = currentTitle;
    existing.lastStatusMs = term.status_ms ?? term.created_ms;
  }

  private pathsMatch(termCwd: string, sessionPath?: string): boolean {
    if (!termCwd || !sessionPath) {
      return false;
    }
    const normSession = this.normPath(sessionPath);
    if (!normSession) {
      return false;
    }
    return normSession === termCwd;
  }

  private titleMatchesSession(term: HcTerminal, session: SessionCandidate): boolean {
    const termTitle = cleanTerminalTitleForMatch(term.status?.title || term.title).toLowerCase();
    const sessionTitle = session.title.trim().toLowerCase();
    if (termTitle.length < 4 || sessionTitle.length < 4) {
      return false;
    }
    return termTitle.includes(sessionTitle) || sessionTitle.includes(termTitle);
  }

  private pickBestCandidate(
    term: HcTerminal,
    pool: SessionCandidate[],
    isSolePeer: boolean
  ): SessionCandidate | undefined {
    if (pool.length === 1) {
      return pool[0];
    }
    // Disambiguate by terminal title overlap first
    const titleMatched = pool.filter((s) => this.titleMatchesSession(term, s));
    if (titleMatched.length === 1) {
      return titleMatched[0];
    }
    // If this is the only live terminal of that provider in this directory, take the newest session
    if (isSolePeer) {
      return [...pool].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
    }
    return undefined;
  }
}
