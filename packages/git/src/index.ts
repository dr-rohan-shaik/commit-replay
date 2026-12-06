/** @license Copyright (c) 2024 Commit Replay Authors */

// Git CLI engine — spawn wrapper with safety hardening.
// All commands run with an argument array (no shell), bounded output,
// bounded timeout, and terminal prompts disabled.

import { execa, type Options as ExecaOptions } from 'execa';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';

export interface ChangedFileInfo {
  path: string;
  /** Previous path for renames/copies. */
  oldPath?: string;
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
  additions: number;
  deletions: number;
  changes: number;
  type: FileType;
}

export type FileType = 'CODE' | 'DOC' | 'CONFIG' | 'TEST' | 'BINARY' | 'OTHER';

export interface GitCommit {
  sha: string;
  shortSha: string;
  message: string;
  authorName: string;
  authorEmail: string;
  authorDate: Date;
  committerName: string;
  committerEmail: string;
  committerDate: Date;
  parentIds: string[];
  files: ChangedFileInfo[];
}

export interface GitBranch {
  name: string;
  sha: string;
  isCurrent: boolean;
  isRemote: boolean;
}

export interface GitTag {
  name: string;
  sha: string;
}

// Record separator emitted by the log format (%x1e) — never occurs in commit data.
const RS = '\x1e';

// Hardened environment: never prompt for credentials, never refresh the index.
const GIT_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  LC_ALL: 'C',
};

/** Global auth token for git operations (set by worker for blobless clone lazy fetches). */
let _gitAuthToken: string | null = null;

export function setGitAuthToken(token: string | null): void {
  _gitAuthToken = token;
}

function buildExecArgs(args: string[]): string[] {
  const clean = args.filter((a): a is string => typeof a === 'string' && a.length > 0);
  if (_gitAuthToken && !clean.some((a) => a === '-c' && clean[clean.indexOf(a) + 1]?.startsWith('http.extraheader'))) {
    // Inject auth header for all commands when token is set
    return ['-c', `http.extraheader=Authorization: Bearer ${_gitAuthToken}`, ...clean];
  }
  return clean;
}

const DEFAULT_TIMEOUT_MS = 30_000;
// 256 MiB of stdout is far beyond any sane log/diff; guards against pathological repos.
const MAX_BUFFER = 256 * 1024 * 1024;

export class GitError extends Error {
  readonly args: string[];
  readonly exitCode: number | undefined;
  readonly stderr: string;

  constructor(message: string, args: string[], exitCode: number | undefined, stderr: string) {
    // Prefer stderr; when the process died without output (timeout, spawn
    // failure) fall back to the cause so failures are never opaque.
    const detail = stderr.trim();
    super(
      `git ${args.join(' ')} failed (exit ${exitCode ?? '?'})${
        detail ? `: ${detail.slice(0, 2000)}` : message ? `: ${message}` : ''
      }`,
    );
    this.name = 'GitError';
    this.args = args;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export const Git = {
  GitError,

  /**
   * Execute a git command with an argument array. Empty/nullish args are
   * dropped. Throws GitError on non-zero exit.
   */
  async exec(
    args: string[],
    opts: { cwd?: string; timeoutMs?: number } = {},
  ): Promise<string> {
    const clean = buildExecArgs(args);
    try {
      const res = await execa('git', clean, {
        cwd: opts.cwd,
        timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER,
        env: { ...process.env, ...GIT_ENV },
      } satisfies ExecaOptions);
      return res.stdout;
    } catch (err) {
      const e = err as {
        message?: string;
        shortMessage?: string;
        exitCode?: number;
        stderr?: string;
        timedOut?: boolean;
      };
      const cause = e.timedOut ? `timed out` : (e.shortMessage ?? e.message ?? 'git failed');
      throw new GitError(cause, clean, e.exitCode, e.stderr ?? '');
    }
  },

  /**
   * Ensure a full clone of `url` at `targetDir`. Uses a blob-less clone
   * (--filter=blob:none): history and trees are complete, file contents are
   * fetched on demand — ideal for diff-based replay.
   */
  async clone(url: string, targetDir: string): Promise<void> {
    await Git.exec(
      ['clone', '--no-checkout', '--filter=blob:none', '--config', 'core.quotePath=false', url, targetDir],
      { timeoutMs: 300_000 },
    );
  },

  /** Fetch all refs and prune. */
  async fetchAll(dir: string): Promise<void> {
    await Git.exec(['fetch', '--prune', '--tags', 'origin', '+refs/heads/*:refs/remotes/origin/*'], {
      cwd: dir,
      timeoutMs: 300_000,
    });
  },

  async checkout(dir: string, ref: string): Promise<void> {
    await Git.exec(['checkout', '-q', '-f', ref], { cwd: dir });
  },

  async revParse(dir: string, ...args: string[]): Promise<string> {
    const out = await Git.exec(['rev-parse', ...args], { cwd: dir, timeoutMs: 10_000 });
    return out.trim();
  },

  /**
   * Full commit history with per-commit file stats (numstat, rename-aware).
   * Traverses the whole graph reachable from `ref` by default.
   */
  async log(dir: string, opts: { ref?: string; maxCount?: number; skip?: number } = {}): Promise<GitCommit[]> {
    const args = [
      'log',
      `--pretty=format:%x1e%H%x1f%s%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%P`,
      '--numstat',
      '-M',
      '--no-color',
      '--encoding=UTF-8',
    ];
    if (opts.maxCount) args.push(`-n`, String(opts.maxCount));
    if (opts.skip) args.push(`--skip`, String(opts.skip));
    args.push(opts.ref ?? '--all');

    // Heaviest command: numstat over a blobless clone lazily fetches blobs
    // from the remote, so history-sized work needs a history-sized budget.
    const raw = await Git.exec(args, { cwd: dir, timeoutMs: 600_000 });
    return parseLog(raw);
  },

  /** Unified diff (0 context) between two revisions. */
  async diff(dir: string, from: string, to: string): Promise<string> {
    return Git.exec(['diff', '--unified=0', from, to], { cwd: dir, timeoutMs: 60_000 });
  },

  /** Patch introduced by a single commit (optionally limited to one path). */
  async show(dir: string, sha: string, path?: string): Promise<string> {
    const args = ['show', '--format=', '--unified=0', '-M', sha];
    if (path) args.push('--', path);
    return Git.exec(args, { cwd: dir, timeoutMs: 60_000 });
  },

  /** Local + remote branches with resolved SHAs. */
  async branchList(dir: string): Promise<GitBranch[]> {
    // for-each-ref does not support %xNN escapes; tabs never occur in refnames.
    const raw = await Git.exec(
      ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(HEAD)', 'refs/heads', 'refs/remotes'],
      { cwd: dir },
    );
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [ref = '', sha = '', head = ''] = line.split('\t');
        const isRemote = ref.startsWith('refs/remotes/');
        const name = ref.replace(/^refs\/(heads|remotes)\//, '');
        return { name, sha, isCurrent: head.trim() === '*', isRemote };
      });
  },

  /** Lightweight + annotated tags with their target SHAs. */
  async tagList(dir: string): Promise<GitTag[]> {
    const raw = await Git.exec(
      ['for-each-ref', '--format=%(refname:short)%09%(*objectname)%09%(objectname)', 'refs/tags'],
      { cwd: dir },
    );
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name = '', peeled = '', direct = ''] = line.split('\t');
        // For annotated tags, %(*objectname) is the commit; for lightweight it's empty.
        return { name, sha: peeled || direct };
      });
  },

  /** Create an isolated scratch directory for clone operations. */
  createTempClone(): string {
    return join(tmpdir(), 'cr-replay-' + randomUUID());
  },
};

interface LogFields {
  sha: string;
  message: string;
  authorName: string;
  authorEmail: string;
  authorDate: string;
  committerName: string;
  committerEmail: string;
  committerDate: string;
  parentIds: string;
}

function parseLog(raw: string): GitCommit[] {
  const commits: GitCommit[] = [];
  // First entry is preceded by the record separator; skip leading empty chunk.
  const entries = raw.split(RS).slice(1);

  for (const entry of entries) {
    const lines = entry.split('\n');
    const header = (lines.shift() ?? '').trim();
    if (!header) continue;

    const f = header.split('\x1f') as LogFields[keyof LogFields][];
    if (f.length < 9) continue;

    const files: ChangedFileInfo[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
      if (!m) continue;
      const additions = m[1] === '-' ? 0 : parseInt(m[1] ?? '0', 10) || 0;
      const deletions = m[2] === '-' ? 0 : parseInt(m[2] ?? '0', 10) || 0;
      const rawPath = m[3] ?? '';

      let path = rawPath;
      let oldPath: string | undefined;
      let status: ChangedFileInfo['status'] = 'M';

      if (rawPath.includes(' => ')) {
        // Rename/copy: `old => new` or `{prefix => suffix}` inside the path.
        status = 'R';
        const brace = /^([^{]*)\{(.*) => (.*)\}(.*)$/.exec(rawPath);
        if (brace) {
          oldPath = (brace[1] ?? '') + brace[2] + (brace[4] ?? '');
          path = (brace[1] ?? '') + brace[3] + (brace[4] ?? '');
        } else {
          const idx = rawPath.indexOf(' => ');
          oldPath = rawPath.slice(0, idx);
          path = rawPath.slice(idx + 4);
        }
      } else if (additions === 0 && deletions === 0 && rawPath.endsWith('/')) {
        status = 'M';
      }

      files.push({
        path,
        oldPath,
        status,
        additions,
        deletions,
        changes: additions + deletions,
        type: classifyFileType(path),
      });
    }

    const sha = String(f[0] ?? '');
    commits.push({
      sha,
      shortSha: sha.slice(0, 7),
      message: String(f[1] ?? ''),
      authorName: String(f[2] ?? ''),
      authorEmail: String(f[3] ?? ''),
      authorDate: new Date(String(f[4] ?? '')),
      committerName: String(f[5] ?? ''),
      committerEmail: String(f[6] ?? ''),
      committerDate: new Date(String(f[7] ?? '')),
      parentIds: String(f[8] ?? '').split(' ').filter(Boolean),
      files,
    });
  }
  return commits;
}

function classifyFileType(path: string): FileType {
  const lower = path.toLowerCase();
  if (/\.(png|jpe?g|gif|svg|ico|pdf|zip|tar|gz|woff2?|ttf|eot|mp4|webm)$/.test(lower)) return 'BINARY';
  if (/\.(md|markdown|txt|rst|adoc)$/.test(lower)) return 'DOC';
  if (/\.(json|ya?ml|toml|ini|cfg|conf|env|lock)$/.test(lower)) return 'CONFIG';
  if (/(^|\/)(test|tests|spec|specs|__tests__)\/|\.test\.[jt]sx?$|\.spec\.[jt]sx?$/.test(lower)) return 'TEST';
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|java|go|rs|rb|php|cs|kt|kts|swift|c|cc|cpp|h|hpp|sql|sh)$/.test(lower)) return 'CODE';
  return 'OTHER';
}
