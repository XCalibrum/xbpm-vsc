import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * A lock between processes (each VS Code window has its own extension host) made of a file created exclusively. The
 * holder touches it while it works, so a lock left by a closed window is taken over after `staleMs`.
 */
export interface LockOptions {
  staleMs?: number;
  waitMs?: number;
  beatMs?: number;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function create(file: string, content: string): Promise<boolean> {
  try {
    await writeFile(file, content, { flag: "wx" });
    return true;
  } catch (err) {
    // Windows answers EPERM or EACCES while a just removed file is still being closed
    if (["EEXIST", "EPERM", "EACCES"].includes((err as NodeJS.ErrnoException).code ?? "")) return false;
    throw err;
  }
}

async function age(file: string): Promise<number | null> {
  try {
    return Date.now() - (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

/** Removes a stale lock. Only one window does it at a time, so a fresh lock of another one is never removed. */
async function steal(file: string, staleMs: number): Promise<void> {
  const guard = `${file}.steal`;
  if (!(await create(guard, ""))) {
    if (((await age(guard)) ?? 0) > staleMs) await rm(guard, { force: true });
    return;
  }
  try {
    if (((await age(file)) ?? 0) > staleMs) await rm(file, { force: true });
  } finally {
    await rm(guard, { force: true });
  }
}

export async function withFileLock<T>(file: string, job: () => Promise<T>, opts: LockOptions = {}): Promise<T> {
  const { staleMs = 30_000, waitMs = 60_000, beatMs = 5_000 } = opts;
  const own = randomUUID();
  await mkdir(dirname(file), { recursive: true });
  const until = Date.now() + waitMs;
  while (!(await create(file, own))) {
    if (((await age(file)) ?? 0) > staleMs) await steal(file, staleMs);
    if (Date.now() > until) throw new Error("lock timeout");
    await sleep(40 + Math.random() * 60);
  }
  const beat = setInterval(() => {
    const now = new Date();
    void utimes(file, now, now).catch(() => undefined);
  }, beatMs);
  try {
    return await job();
  } finally {
    clearInterval(beat);
    const holder = await readFile(file, "utf8").catch(() => "");
    if (holder === own) await rm(file, { force: true });
  }
}
