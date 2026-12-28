// Exclusive per-key file lock with an ownership token and a TTL.
//
// The lock file's O_EXCL create (fs.open with 'wx') is atomic, so only one caller
// may hold a key at a time. This implementation is deliberately conservative:
//   • a stale lock (abandoned by a dead process) is NEVER removed automatically —
//     `acquire` fails closed with StaleLockError and requires explicit `reconcile`;
//   • `release` removes the lock only when the caller's token still matches, so a
//     stale owner cannot delete a newer owner's valid lock.
// Production must use transactional distributed storage; this file lock is a local
// reference with explicit, race-free recovery.

import { promises as fs } from 'node:fs';
import path from 'node:path';

export class StaleLockError extends Error {
  constructor(key: string) {
    super(`lock for "${key}" is stale; explicit reconciliation required`);
    this.name = 'StaleLockError';
  }
}

export interface LockInspection {
  token: string;
  at: number;
  stale: boolean;
}

export interface FileLockOptions {
  directory: string;
  /** How long a lock may be held before it is considered stale. */
  lockTtlMs?: number;
  /** Injectable clock (tests advance it to simulate abandonment/slowness). */
  now?: () => number;
}

export interface FileLock {
  acquire(key: string): Promise<string>;
  release(key: string, token: string): Promise<void>;
  withLock<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /** Explicitly remove an abandoned lock (operator reconciliation). */
  reconcile(key: string): Promise<void>;
  /** Inspect the current holder (for reconciliation decisions). */
  inspect(key: string): Promise<LockInspection | null>;
}

export function makeFileLock(opts: FileLockOptions): FileLock {
  const lockTtlMs = opts.lockTtlMs ?? 5000;
  const now = opts.now ?? Date.now;
  const lockFileFor = (key: string) => {
    if (!/^[a-zA-Z0-9._-]{1,256}$/.test(key)) throw new Error('invalid lock key: ' + key);
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(key)) throw new Error('invalid lock key (Windows reserved): ' + key);
    return path.join(opts.directory, key + '.lock');
  };

  async function readLock(lockFile: string): Promise<{ token: string; at: number } | null> {
    try {
      const parsed = JSON.parse(await fs.readFile(lockFile, 'utf8'));
      if (parsed && typeof parsed.token === 'string' && typeof parsed.at === 'number') return parsed;
      return null;
    } catch {
      return null;
    }
  }

  async function acquire(key: string): Promise<string> {
    await fs.mkdir(opts.directory, { recursive: true });
    const lockFile = lockFileFor(key);
    const token = Math.random().toString(36).slice(2);
    for (let i = 0; i < 200; i++) {
      try {
        const h = await fs.open(lockFile, 'wx');
        await h.writeFile(JSON.stringify({ token, at: now() }));
        await h.close();
        return token;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const holder = await readLock(lockFile);
        if (holder && now() - holder.at > lockTtlMs) {
          // Stale lock: fail closed — never auto-remove; require explicit reconciliation.
          throw new StaleLockError(key);
        }
        // Fresh lock (live holder): retry briefly.
        await new Promise((r) => setTimeout(r, 2));
      }
    }
    throw new Error('could not acquire lock for ' + key);
  }

  async function release(key: string, token: string): Promise<void> {
    const lockFile = lockFileFor(key);
    const holder = await readLock(lockFile);
    if (holder && holder.token === token) {
      await fs.rm(lockFile, { force: true }).catch(() => {});
    }
  }

  async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const token = await acquire(key);
    try {
      return await fn();
    } finally {
      await release(key, token);
    }
  }

  async function reconcile(key: string): Promise<void> {
    await fs.rm(lockFileFor(key), { force: true }).catch(() => {});
  }

  async function inspect(key: string): Promise<LockInspection | null> {
    const holder = await readLock(lockFileFor(key));
    if (!holder) return null;
    return { ...holder, stale: now() - holder.at > lockTtlMs };
  }

  return { acquire, release, withLock, reconcile, inspect };
}

