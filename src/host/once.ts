import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "@desktop/main/store";
import { withFileLock } from "./lock";

const KEEP_MS = 30 * 24 * 3600_000;
const KEEP = 1000;

/**
 * What was already announced, shared by the windows of VS Code. Each of them asks XBPM on its own, so the one that
 * takes a key first shows the notification and the others stay quiet.
 */
export class Announced {
  private readonly file: string;

  constructor(dir: string) {
    this.file = join(dir, "announced.json");
  }

  private read(): Record<string, number> {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number"));
    } catch {
      return {};
    }
  }

  /** Whether a key was taken within the given time. */
  recent(key: string, ms: number): boolean {
    return Date.now() - (this.read()[key] ?? 0) < ms;
  }

  /** Takes the keys nobody took yet and returns them. */
  async take(keys: string[]): Promise<string[]> {
    if (!keys.length) return [];
    return withFileLock(`${this.file}.lock`, async () => {
      const now = Date.now();
      const all = this.read();
      const fresh = keys.filter((k) => !(k in all));
      if (!fresh.length) return fresh;
      for (const k of fresh) all[k] = now;
      const kept = Object.entries(all).filter(([, at]) => now - at < KEEP_MS).sort((a, b) => b[1] - a[1]).slice(0, KEEP);
      writeAtomic(this.file, JSON.stringify(Object.fromEntries(kept)));
      return fresh;
    });
  }
}

/** The window used last. It announces first, the others only when it did not. */
export class LastWindow {
  private readonly file: string;

  constructor(
    dir: string,
    private readonly own: string,
  ) {
    this.file = join(dir, "window.json");
  }

  used(): void {
    try {
      writeAtomic(this.file, JSON.stringify(this.own));
    } catch {
      // then every window counts as the last one and `Announced` still lets one through
    }
  }

  isOwn(): boolean {
    try {
      const id = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
      return typeof id !== "string" || !id || id === this.own;
    } catch {
      return true;
    }
  }

  closed(): void {
    try {
      if (JSON.parse(readFileSync(this.file, "utf8")) === this.own) writeAtomic(this.file, '""');
    } catch {
      // nothing to give back
    }
  }
}
