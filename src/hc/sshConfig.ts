import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

export interface SshHostEntry {
  alias: string;
  aliases: string[];
  hostname: string | null;
  user: string | null;
  port: string | null;
}

export interface ParseSshConfigOptions {
  homeDir?: string;
  readFile?: (filePath: string) => Promise<string | null>;
  expandPattern?: (pattern: string) => Promise<string[]>;
  maxDepth?: number;
}

const INTERACTIVE_ERROR_KINDS = new Set([
  'hc_missing',
  'incompatible',
  'login_needed',
  'auth_failed',
  'host_key',
]);

const INTERACTIVE_ERROR_RE =
  /password|passphrase|host key|permission denied|login|hc_missing|incompatible|not found.*hc|herdr-core/i;

export function shellQuoteArg(target: string): string {
  return /^[a-z0-9_@%+=:,./-]+$/i.test(target)
    ? target
    : `'${target.replace(/'/g, "'\\''")}'`;
}

export function needsInteractiveMachineAdd(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' && INTERACTIVE_ERROR_RE.test(err);
  }
  const kind = 'kind' in err && typeof err.kind === 'string' ? err.kind : undefined;
  if (kind && INTERACTIVE_ERROR_KINDS.has(kind)) {
    return true;
  }
  const message =
    'message' in err && typeof err.message === 'string' ? err.message : String(err);
  return INTERACTIVE_ERROR_RE.test(message);
}

export function buildMachineAddCommand(params: {
  target?: string;
  name?: string;
  via?: string;
  session?: string;
}): string {
  const parts = ['hc', 'machine', 'add'];
  if (params.via?.trim()) {
    parts.push('--via', shellQuoteArg(params.via.trim()));
  }
  if (params.name?.trim()) {
    parts.push('--name', shellQuoteArg(params.name.trim()));
  }
  if (params.session?.trim()) {
    parts.push('--session', shellQuoteArg(params.session.trim()));
  }
  if (params.target?.trim()) {
    parts.push(shellQuoteArg(params.target.trim()));
  }
  return parts.join(' ');
}

function globSegmentToRegex(segment: string): RegExp {
  let out = '^';
  let inClass = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (inClass) {
      if (ch === ']') {
        inClass = false;
        out += ']';
      } else if (ch === '\\') {
        out += '\\\\';
      } else {
        out += ch;
      }
      continue;
    }
    if (ch === '*') {
      out += '.*';
    } else if (ch === '?') {
      out += '.';
    } else if (ch === '[') {
      inClass = true;
      out += '[';
    } else if (/[.+^${}()|\\]/.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  out += '$';
  return new RegExp(out);
}

async function defaultExpandGlob(pattern: string): Promise<string[]> {
  const normalized = pattern.replace(/\\/g, '/');
  const isAbsUnix = normalized.startsWith('/');
  const winDriveMatch = normalized.match(/^([a-zA-Z]:)\/(.*)$/);

  let root = '';
  let rest = normalized;
  if (winDriveMatch) {
    root = `${winDriveMatch[1]}/`;
    rest = winDriveMatch[2];
  } else if (isAbsUnix) {
    root = '/';
    rest = normalized.slice(1);
  }

  const segments = rest.split('/').filter(Boolean);
  let candidates = [root || '.'];

  for (const seg of segments) {
    const next: string[] = [];
    const hasGlob = /[*?[]/.test(seg);
    const regex = hasGlob ? globSegmentToRegex(seg) : null;

    for (const base of candidates) {
      if (!hasGlob) {
        next.push(path.join(base, seg));
        continue;
      }
      try {
        const entries = await fs.readdir(base);
        entries.sort();
        for (const entry of entries) {
          if (entry.startsWith('.') && !seg.startsWith('.')) {
            continue;
          }
          if (regex!.test(entry)) {
            next.push(path.join(base, entry));
          }
        }
      } catch {
        // Directory does not exist or cannot be read.
      }
    }
    candidates = next;
    if (candidates.length === 0) {
      break;
    }
  }

  const files: string[] = [];
  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) {
        files.push(candidate);
      }
    } catch {
      // Ignore unreadable or missing files.
    }
  }
  return files;
}

async function defaultReadFile(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function resolveIncludeFiles(
  value: string,
  homeDir: string,
  expandPattern: (pattern: string) => Promise<string[]>
): Promise<string[]> {
  const tokens = value.match(/"[^"]*"|\S+/g) ?? [];
  const paths = tokens
    .map((token) => token.replace(/^"|"$/g, ''))
    .filter(Boolean)
    .map((p) => {
      if (p.startsWith('~/') || p.startsWith('~\\')) {
        return path.join(homeDir, p.slice(2));
      }
      if (p.startsWith('/') || /^[a-z]:[\\/]/i.test(p)) {
        return p;
      }
      return path.join(homeDir, '.ssh', p);
    });

  const files: string[] = [];
  for (const p of paths) {
    if (!/[*?[]/.test(p)) {
      files.push(p);
      continue;
    }
    const matched = await expandPattern(p);
    files.push(...matched);
  }
  return files;
}

export async function parseSshConfigText(
  text: string | null | undefined,
  options: ParseSshConfigOptions = {},
  hosts: SshHostEntry[] = [],
  depth = 0
): Promise<SshHostEntry[]> {
  const homeDir = options.homeDir ?? os.homedir();
  const readFile = options.readFile ?? defaultReadFile;
  const expandPattern = options.expandPattern ?? defaultExpandGlob;
  const maxDepth = options.maxDepth ?? 16;

  let current: SshHostEntry | null = null;
  for (const rawLine of (text ?? '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const match = trimmed.match(/^([^\s#=]+)\s*=?\s*(.*)$/);
    if (!match) {
      continue;
    }
    const key = match[1].toLowerCase();
    const value = match[2].trim();

    if (key === 'host' || key === 'match') {
      const names =
        key === 'host'
          ? value
              .split(/\s+/)
              .filter(
                (h) =>
                  Boolean(h) &&
                  !/[*?!]/.test(h) &&
                  !hosts.some((existing) => existing.alias === h || existing.aliases.includes(h))
              )
          : [];
      current = names.length
        ? { alias: names[0], aliases: names.slice(1), hostname: null, user: null, port: null }
        : null;
      if (current) {
        hosts.push(current);
      }
    } else if (key === 'include' && depth < maxDepth) {
      const included = await resolveIncludeFiles(value, homeDir, expandPattern);
      for (const filePath of included) {
        const content = await readFile(filePath);
        if (content !== null) {
          await parseSshConfigText(content, options, hosts, depth + 1);
        }
      }
    } else if (current && key === 'hostname') {
      current.hostname = value || null;
    } else if (current && key === 'user') {
      current.user = value || null;
    } else if (current && key === 'port') {
      current.port = value || null;
    }
  }
  return hosts;
}

export async function loadSshConfigHosts(configPath?: string): Promise<SshHostEntry[]> {
  const homeDir = os.homedir();
  const targetPath = configPath ?? path.join(homeDir, '.ssh', 'config');
  const content = await defaultReadFile(targetPath);
  if (content === null) {
    return [];
  }
  return parseSshConfigText(content, { homeDir });
}
