import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "@desktop/main/store";
import { ACTION_SOURCES, patternsOf, type ActionApi, type ActionList, type PinnedAction } from "../shared/actions";
import type { Outcome } from "../shared/editor";
import type { Say } from "../shared/texts";

const MAX_ACTIONS = 50;

/** One action with every field checked, null when something needed is missing. */
export function cleanAction(raw: unknown): PinnedAction | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const processId = text(o.processId, 64);
  const processName = text(o.processName, 200);
  const source = ACTION_SOURCES.find((s) => s === o.source);
  if (!processId || !source) return null;
  return {
    id: text(o.id, 64),
    name: text(o.name, 80) || processName || processId,
    processId,
    processName,
    source,
    as: o.as === "file" ? "file" : "text",
    files: patternsOf(Array.isArray(o.files) ? o.files.filter((f) => typeof f === "string").join(" ") : ""),
  };
}

export interface ActionsHost {
  storageDir: string;
  /** The XBPM in use: an action belongs to the server its process is on. */
  server(): string;
  say(): Say;
  codeLens(): boolean;
  setCodeLens(on: boolean): PromiseLike<void>;
  changed(): void;
}

/** Actions pinned by the person, kept in the folder of the extension. Nothing is read from the open folder. */
export class Actions implements ActionApi {
  private readonly file: string;

  constructor(private readonly host: ActionsHost) {
    this.file = join(host.storageDir, "actions.json");
  }

  private read(): Record<string, unknown> {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
      return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  list(): PinnedAction[] {
    const all = this.read();
    const server = this.host.server();
    const own = server && Object.prototype.hasOwnProperty.call(all, server) ? all[server] : null;
    return Array.isArray(own) ? own.map(cleanAction).filter((a): a is PinnedAction => !!a?.id).slice(0, MAX_ACTIONS) : [];
  }

  private write(actions: PinnedAction[]): void {
    writeAtomic(this.file, JSON.stringify({ ...this.read(), [this.host.server()]: actions }, null, 1));
    this.host.changed();
  }

  listActions = async (): Promise<ActionList> => ({ actions: this.list(), codeLens: this.host.codeLens() });

  saveAction = async (raw: unknown): Promise<Outcome<ActionList>> => {
    const t = this.host.say();
    const action = cleanAction(raw);
    if (!action || !this.host.server()) return { ok: false, message: t("act.process") };
    const actions = this.list();
    const at = actions.findIndex((a) => a.id === action.id);
    if (action.id && at >= 0) actions[at] = action;
    else if (actions.length >= MAX_ACTIONS) return { ok: false, message: t("act.tooMany", { max: MAX_ACTIONS }) };
    else actions.push({ ...action, id: randomUUID() });
    try {
      this.write(actions);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    return { ok: true, value: await this.listActions() };
  };

  removeAction = async (id: string): Promise<ActionList> => {
    this.write(this.list().filter((a) => a.id !== id));
    return this.listActions();
  };

  setCodeLens = async (on: boolean): Promise<ActionList> => {
    await this.host.setCodeLens(on);
    this.host.changed();
    return this.listActions();
  };
}
