import type { XbpmBridge } from "@shared/bridge";
import { METHODS, ONE_WAY, type Call, type FromHost, type Method } from "../host/protocol";

/** `window.xbpm` of the webview: every call becomes a message to the extension host. */

export interface Port {
  postMessage(message: unknown): void;
  /** Messages of the extension host. */
  listen(cb: (message: FromHost) => void): void;
}

type Events = Extract<FromHost, { type: "event" }>["name"];

export interface Client {
  bridge: XbpmBridge;
  /** The host asks for another screen (`tasks`, `settings`, `chat?agent=…`, empty for the panel). */
  onGo(cb: (hash: string) => void): () => void;
}

export function createClient(port: Port): Client {
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  const listeners = new Map<Events, Set<(payload: never) => void>>();
  let serial = 0;

  port.listen((message) => {
    if (message.type === "event") {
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
    (Object.keys(METHODS) as Method[]).map((method) => [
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

  const bridge = {
    ...calls,
    platform: "vscode",
    onState: (cb: never) => on("state", cb),
    onChatEvent: (cb: never) => on("chat", cb),
    onShowTask: (cb: never) => on("showTask", cb),
    onShowRun: (cb: never) => on("showRun", cb),
    // nothing is captured from other windows here
    onCapture: () => () => undefined,
    dragStart: () => undefined,
    drag: () => undefined,
    dragEnd: () => undefined,
    resize: () => undefined,
    pinPanel: () => undefined,
  } as unknown as XbpmBridge;

  return { bridge, onGo: (cb) => on("go", cb) };
}
