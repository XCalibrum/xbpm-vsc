import { toBridge } from "@desktop/main/errors";
import type { SettingsPatch, XbpmBridge } from "@shared/bridge";
import type { ActionApi } from "../shared/actions";
import type { EditorApi } from "../shared/editor";
import { isActionMethod, isEditorMethod, parseCall, type FromHost } from "./protocol";

/** The settings the windows may change here (the rest belong to the desktop app or to the VS Code settings). */
const PATCHABLE = ["lang", "langAuto", "historyLimit", "taskNotify", "seasonEffects"] as const;

function patch(raw: unknown): SettingsPatch {
  const o = raw as Record<string, unknown>;
  return Object.fromEntries(PATCHABLE.filter((k) => k in o).map((k) => [k, o[k]])) as SettingsPatch;
}

/** What answers the webview: XBPM, the editor and the pinned actions. */
export interface Services {
  bridge: XbpmBridge;
  editor: EditorApi;
  actions: ActionApi;
}

/** Runs one message of the webview. Returns the answer, null when the message is not a call. */
export async function dispatch({ bridge, editor, actions }: Services, raw: unknown): Promise<FromHost | null> {
  const call = parseCall(raw);
  if (!call) return null;
  const args = call.method === "saveSettings" ? [patch(call.args[0])] : call.args;
  try {
    const fn = (isEditorMethod(call.method) ? editor[call.method] : isActionMethod(call.method) ? actions[call.method] : bridge[call.method]) as (...a: unknown[]) => unknown;
    return { type: "result", id: call.id, value: await fn(...args) };
  } catch (err) {
    return { type: "failure", id: call.id, message: toBridge(err).params?.message ?? toBridge(err).code };
  }
}
