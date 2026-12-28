import type { XbpmBridge } from "@shared/bridge";
import type { Capture } from "@shared/types";
import { ACTIONS, EDITOR, METHODS, ONE_WAY, type Call, type FromHost, type Method } from "../host/protocol";
import type { ActionApi } from "../shared/actions";
import type { EditorApi, Opening } from "../shared/editor";

/** `window.xbpm` of the webview: every call becomes a message to the extension host. */

export interface Port {
  postMessage(message: unknown): void;
  /** Messages of the extension host. */
  listen(cb: (message: FromHost) => void): void;
}

type Events = Extract<FromHost, { type: "event" }>["name"];

export interface Client {
  bridge: XbpmBridge;
  editor: EditorApi;
  actions: ActionApi;
  /** A command of VS Code left a text or files to take with `takeInsertion`. */
  onInsert(cb: () => void): () => void;
  /** The host asks for another screen (`tasks`, `settings`, `chat?agent=…`, empty for the panel). */
  onGo(cb: (hash: string) => void): () => void;
}

export function createClient(port: Port, asCapture: (o: Opening) => Capture = () => ({ text: "", fromSelection: false })): Client {
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Map<Events, Set<(payload: never) => void>>();
  let serial = 0;
  /** A run to show while another screen is on: the panel takes it when it comes back. */
  let runToShow: string | null = null;

  port.listen((message) => {
    if (message.type === "event") {
      if (message.name === "showRun" && !listeners.get("showRun")?.size) runToShow = String(message.payload);
      listeners.get(message.name)?.forEach((cb) => cb(message.payload as never));
      return;
    }
    const call = waiting.get(message.id);
    if (!call) return;
    waiting.delete(message.id);
    if (message.type === "result") call.resolve(message.value);
    else call.reject(new Error(message.message));
  });

  const on = <T>(name: Events, cb: (payload: T) => void): (() => void) => {
    const set = listeners.get(name) ?? new Set();
    listeners.set(name, set);
    set.add(cb as (payload: never) => void);
    return () => void set.delete(cb as (payload: never) => void);
  };

  const oneWay = new Set<Method>(ONE_WAY);
  const calls = Object.fromEntries(
    ([...Object.keys(METHODS), ...Object.keys(EDITOR), ...Object.keys(ACTIONS)] as Method[]).map((method) => [
      method,
      (...args: unknown[]) => {
        const id = ++serial;
        const message: Call = { type: "call", id, method, args };
        if (oneWay.has(method)) return void port.postMessage(message);
        return new Promise((resolve, reject) => {
          waiting.set(id, { resolve, reject });
          port.postMessage(message);
        });
      },
    ]),
  );

  const editor = calls as unknown as EditorApi;
  const bridge = {
    ...calls,
    platform: "vscode",
    onState: (cb: never) => on("state", cb),
    onChatEvent: (cb: never) => on("chat", cb),
    onShowTask: (cb: never) => on("showTask", cb),
    onShowRun: (cb: (id: string) => void) => {
      const off = on("showRun", cb);
      // React subscribes twice while developing: only a listener that stayed takes the run
      queueMicrotask(() => {
        if (runToShow === null || !listeners.get("showRun")?.has(cb as never)) return;
        cb(runToShow);
        runToShow = null;
      });
      return off;
    },
    // the form of a pinned action opens the panel the way a selection does on the desktop
    onCapture: (cb: (c: Capture) => void) => {
      const take = () => void editor.takeOpening().then((o) => o && cb(asCapture(o)));
      take();
      return on("form", take);
    },
    dragStart: () => undefined,
    drag: () => undefined,
    dragEnd: () => undefined,
    resize: () => undefined,
    pinPanel: () => undefined,
  } as unknown as XbpmBridge;

  return { bridge, editor, actions: calls as unknown as ActionApi, onInsert: (cb) => on("insert", cb), onGo: (cb) => on("go", cb) };
}
