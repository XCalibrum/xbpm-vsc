import type { Outcome, SourceKind } from "./editor";

/** Pinned actions: a process that takes a chosen part of the open file, offered in the editor. */

export const ACTION_SOURCES = ["selection", "method", "class", "file"] as const satisfies readonly SourceKind[];
export type ActionSource = (typeof ACTION_SOURCES)[number];

export interface PinnedAction {
  /** Empty for a new one. */
  id: string;
  name: string;
  processId: string;
  processName: string;
  source: ActionSource;
  as: "text" | "file";
  /** File patterns such as `*.ts`, empty for every file. */
  files: string[];
}

export interface ActionList {
  actions: PinnedAction[];
  /** Whether the actions are also shown above classes and methods. */
  codeLens: boolean;
}

export interface ActionApi {
  listActions(): Promise<ActionList>;
  saveAction(action: unknown): Promise<Outcome<ActionList>>;
  removeAction(id: string): Promise<ActionList>;
  setCodeLens(on: boolean): Promise<ActionList>;
}

const MAX_PATTERNS = 20;

/** `ts, .py src/**\/*.java` as patterns: an extension alone means every file with it. */
export function patternsOf(raw: string): string[] {
  const all = raw
    .split(/[\s,;]+/)
    .map((p) => p.trim().replace(/\\/g, "/").replace(/^\.\//, "").slice(0, 100))
    .filter(Boolean)
    .map((p) => (/^\.?[a-z0-9]+$/i.test(p) ? `*.${p.replace(/^\./, "")}` : p));
  return [...new Set(all)].slice(0, MAX_PATTERNS);
}

/** Whether `text` fits a pattern with `*` (not over `/`), `**` and `?`. Steps are bounded, whatever the pattern. */
function fits(pattern: string, text: string): boolean {
  const parts = pattern.replace(/\*{2,}\/?/g, "\u0000").split("");
  // the places of the text reached so far, moved by one part of the pattern at a time
  let at = new Set([0]);
  for (const part of parts) {
    const next = new Set<number>();
    for (const i of at) {
      if (part === "*" || part === "\u0000") {
        for (let j = i; j <= text.length; j++) {
          next.add(j);
          if (part === "*" && text[j] === "/") break;
        }
      } else if (i < text.length && (part === "?" ? text[i] !== "/" : text[i] === part)) next.add(i + 1);
    }
    at = next;
  }
  return at.has(text.length);
}

/** An action without patterns fits every file. A pattern without `/` looks at the name alone. */
export function fitsFile(patterns: string[], path: string): boolean {
  if (!patterns.length) return true;
  const full = path.replace(/\\/g, "/").toLowerCase();
  const name = full.slice(full.lastIndexOf("/") + 1);
  return patterns.some((p) => fits(p.toLowerCase(), p.includes("/") ? full : name));
}
