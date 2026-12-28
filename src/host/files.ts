import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEntry } from "@desktop/main/historyEntry";
import { writeAtomic } from "@desktop/main/store";
import { defaults, sanitize } from "@shared/settings";
import type { Account, HistoryEntry, Lang, Settings } from "@shared/types";

/**
 * Settings, history and the signed in person, as files of the extension. Every call reads the file again, so several
 * VS Code windows do not overwrite each other with what they remember.
 */

function read(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function write(file: string, value: unknown): void {
  try {
    writeAtomic(file, JSON.stringify(value));
  } catch {
    // a full disk or a file held by another window must not break a running process
  }
}

export class SharedSettings {
  private readonly file: string;

  constructor(
    dir: string,
    private readonly lang: Lang,
    /** The address comes from the VS Code settings, not from the file. */
    private readonly server: () => string,
  ) {
    this.file = join(dir, "settings.json");
  }

  get(): Settings {
    return { ...sanitize(read(this.file), defaults(this.lang)), server: this.server() };
  }

  update(patch: Partial<Settings>): Settings {
    const current = this.get();
    write(this.file, sanitize({ ...current, ...patch }, current));
    return this.get();
  }

  used(processId: string): Settings {
    return this.update({ recent: [processId, ...this.get().recent.filter((id) => id !== processId)] });
  }
}

export class SharedHistory {
  private readonly file: string;

  constructor(
    dir: string,
    private readonly limit: () => number,
  ) {
    this.file = join(dir, "history.json");
  }

  list(): HistoryEntry[] {
    const raw = read(this.file);
    return Array.isArray(raw) ? raw.map(cleanEntry).filter((e): e is HistoryEntry => e !== null) : [];
  }

  private keep(entries: HistoryEntry[]): void {
    write(this.file, entries.slice(0, Math.max(0, this.limit())));
  }

  save(entry: HistoryEntry): void {
    if (this.limit() <= 0) return;
    const entries = this.list();
    const at = entries.findIndex((e) => e.id === entry.id);
    if (at >= 0) entries[at] = entry;
    else entries.unshift(entry);
    this.keep(entries);
  }

  remove(id: string): void {
    this.keep(this.list().filter((e) => e.id !== id));
  }

  clear(): void {
    write(this.file, []);
  }

  trim(): void {
    this.keep(this.list());
  }
}

export class AccountFile {
  private readonly file: string;

  constructor(dir: string) {
    this.file = join(dir, "account.json");
  }

  load(): Account | null {
    const raw = read(this.file) as Partial<Account> | null;
    return raw && typeof raw.username === "string" ? (raw as Account) : null;
  }

  save(account: Account | null): void {
    write(this.file, account);
  }
}
