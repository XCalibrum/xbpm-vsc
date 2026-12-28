import type { ActionApi } from "../shared/actions";
import type { EditorApi } from "../shared/editor";

/**
 * Messages between the webview and the extension host. The webview asks for calls of `XbpmBridge` and `EditorApi` by
 * name, the host answers only the names listed here, each with its arguments checked.
 */

type Kind = "string" | "string?" | "number" | "object" | "strings" | "boolean";

export const METHODS = {
  getState: [],
  listProcesses: [],
  start: ["object"],
  markSeen: ["string?"],
  openRun: ["string"],
  runKnowledge: ["string"],
  copy: ["string"],
  pasteBack: ["string"],
  openPanel: [],
  tryPanel: [],
  closePanel: [],
  openSettings: [],
  saveSettings: ["object"],
  setShortcut: ["string"],
  pauseShortcut: [],
  signIn: ["string"],
  cancelSignIn: [],
  signOut: [],
  bubbleClick: [],
  installUpdate: [],
  installUpdateFile: [],
  checkUpdate: [],
  history: [],
  historyRemove: ["string"],
  historyClear: [],
  openTasks: ["string?"],
  takeTaskTarget: [],
  listTasks: [],
  getTask: ["string"],
  decideTask: ["string", "object"],
  claimTask: ["string", "string?"],
  releaseTask: ["string"],
  renewTask: ["string"],
  openLink: ["string"],
  asset: ["string"],
  upload: ["object"],
  closeTasks: [],
  pickFiles: [],
  listAgents: ["string", "number"],
  openChat: ["string", "string"],
  listChats: ["object"],
  startChat: ["string"],
  getChat: ["string"],
  sendChat: ["string", "string", "strings"],
  cancelChat: ["string"],
  updateChat: ["string", "object"],
  deleteChat: ["string"],
  watchChat: ["string", "string"],
  listPilots: ["string", "number"],
  getPilot: ["string"],
  pressPilot: ["string", "string", "string"],
  pilotActivity: ["string", "string"],
} as const satisfies Record<string, readonly Kind[]>;

/** Calls answered by the editor service. */
export const EDITOR = {
  editorSources: [],
  readSource: ["string"],
  attachSource: ["string"],
  attachTab: ["string"],
  takeInsertion: [],
  takeOpening: [],
  runInfo: ["string"],
  saveRunFile: ["string", "string"],
  resultTarget: ["string", "string"],
  openResult: ["string", "string"],
  compareResult: ["string", "string"],
  insertResult: ["string", "string"],
} as const satisfies Record<keyof EditorApi, readonly Kind[]>;

/** Calls about the pinned actions. */
export const ACTIONS = {
  listActions: [],
  saveAction: ["object"],
  removeAction: ["string"],
  setCodeLens: ["boolean"],
} as const satisfies Record<keyof ActionApi, readonly Kind[]>;

export type BridgeMethod = keyof typeof METHODS;
export type EditorMethod = keyof typeof EDITOR;
export type ActionMethod = keyof typeof ACTIONS;
export type Method = BridgeMethod | EditorMethod | ActionMethod;

const ALL: Record<Method, readonly Kind[]> = { ...METHODS, ...EDITOR, ...ACTIONS };
const has = (list: object, name: string) => Object.prototype.hasOwnProperty.call(list, name);

export const isEditorMethod = (name: Method): name is EditorMethod => has(EDITOR, name);
export const isActionMethod = (name: Method): name is ActionMethod => has(ACTIONS, name);

/** Calls that return nothing at once: the webview does not wait for them. */
export const ONE_WAY = ["openPanel", "tryPanel", "closePanel", "openSettings", "bubbleClick", "openTasks", "closeTasks", "openChat", "watchChat"] as const satisfies readonly BridgeMethod[];

export interface Call {
  type: "call";
  id: number;
  method: Method;
  args: unknown[];
}

export type FromHost =
  | { type: "result"; id: number; value?: unknown }
  | { type: "failure"; id: number; message: string }
  | { type: "event"; name: "state" | "chat" | "showTask" | "showRun" | "go" | "insert" | "form"; payload: unknown };

function fits(kind: Kind, value: unknown): boolean {
  switch (kind) {
    case "string":
      return typeof value === "string";
    case "string?":
      return value === undefined || value === null || typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "boolean":
      return typeof value === "boolean";
    case "strings":
      return Array.isArray(value) && value.every((x) => typeof x === "string");
  }
}

/** A message of the webview as a call, or null when it is not one the host answers. */
export function parseCall(raw: unknown): Call | null {
  const m = raw as Partial<Call> | null;
  if (!m || m.type !== "call" || typeof m.id !== "number" || typeof m.method !== "string" || !Array.isArray(m.args)) return null;
  if (!has(ALL, m.method)) return null;
  const kinds: readonly Kind[] = ALL[m.method as Method];
  if (m.args.length > kinds.length || !kinds.every((k, i) => fits(k, m.args![i]))) return null;
  return { type: "call", id: m.id, method: m.method as Method, args: kinds.map((_, i) => m.args![i] ?? undefined) };
}
