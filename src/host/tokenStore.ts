import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { TokenVault } from "@desktop/main/client";
import { writeAtomic } from "@desktop/main/store";
import { withFileLock, type LockOptions } from "./lock";

/** The part of VS Code `SecretStorage` in use. */
export interface Secrets {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

export interface SharedTokenOptions extends LockOptions {
  /** How long to wait for the token another window has just written to show up here. */
  syncMs?: number;
}

/** A mark older than this no longer says anything (the secret storage was reset by hand, for example). */
const MARK_MS = 60_000;

const hash = (value: string | null) => (value ? createHash("sha256").update(value).digest("hex") : "");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The refresh token shared by every VS Code window. XBPM rotates it and takes away the grant when an old one is used
 * again, so a renewal runs under a lock between windows and reads the latest token first.
 *
 * `SecretStorage` reaches other windows with a delay. Whoever changes the token under the lock also writes the hash
 * of the new one to a mark file, and the next holder waits until its own storage shows that token.
 */
export class SharedToken implements TokenVault {
  private value: string | null = null;
  private version = 0;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly secrets: Secrets,
    /** The XBPM in use (the token of one server never goes to another), null when none. */
    private readonly server: () => string | null,
    private readonly dir: string,
    private readonly opts: SharedTokenOptions = {},
  ) {}

  private key(server: string): string {
    return `xbpm.token:${server}`;
  }

  private file(kind: "lock" | "mark"): string {
    return join(this.dir, `token-${hash(this.server()).slice(0, 16) || "none"}.${kind}`);
  }

  load(): string | null {
    return this.value;
  }

  save(token: string | null): void {
    const server = this.server();
    this.value = token;
    this.version++;
    if (!server) return;
    this.writes = this.writes
      .then(() => (token ? this.secrets.store(this.key(server), token) : this.secrets.delete(this.key(server))))
      // a failed write must not stop the next ones, the token stays in memory for this window
      .catch(() => undefined);
  }

  /** Reads the token from the secret storage (at the start, after a change in another window, under the lock). */
  async reload(): Promise<string | null> {
    await this.writes;
    const server = this.server();
    const before = this.version;
    const stored = server ? ((await this.secrets.get(this.key(server))) ?? null) : null;
    // a save made while reading is newer than what was read
    if (before === this.version) this.value = stored;
    return this.value;
  }

  private mark(): { hash: string; at: number } | null {
    try {
      const raw = JSON.parse(readFileSync(this.file("mark"), "utf8")) as { hash?: unknown; at?: unknown };
      return typeof raw.hash === "string" && typeof raw.at === "number" ? { hash: raw.hash, at: raw.at } : null;
    } catch {
      return null;
    }
  }

  private async catchUp(): Promise<void> {
    const until = Date.now() + (this.opts.syncMs ?? 10_000);
    for (;;) {
      await this.reload();
      const mark = this.mark();
      if (!mark || mark.hash === hash(this.value) || Date.now() - mark.at > MARK_MS || Date.now() > until) return;
      await sleep(50);
    }
  }

  /** Runs a job that changes the token while no other window does, with the latest token read. */
  exclusive = <T>(job: () => Promise<T>): Promise<T> =>
    withFileLock(
      this.file("lock"),
      async () => {
        await this.catchUp();
        const before = this.value;
        try {
          return await job();
        } finally {
          await this.writes;
          if (this.value !== before) writeAtomic(this.file("mark"), JSON.stringify({ hash: hash(this.value), at: Date.now() }));
        }
      },
      this.opts,
    );
}
