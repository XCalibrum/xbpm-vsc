import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { XbpmBridge } from "@shared/bridge";
import { followVsCodeTheme } from "../scripts/theme.mjs";
import { createClient } from "../src/webview/client";
import { dispatch } from "../src/host/dispatch";
import { html } from "../src/host/html";
import { withFileLock } from "../src/host/lock";
import { parseCall, type FromHost } from "../src/host/protocol";
import { Surfaces, type Surface } from "../src/host/surfaces";
import type { ActionApi } from "../src/shared/actions";
import type { EditorApi } from "../src/shared/editor";
import { tempDir } from "./fakes";

const call = (method: string, ...args: unknown[]) => ({ type: "call", id: 1, method, args });

describe("messages of the webview", () => {
  it("answers only the listed calls with fitting arguments", () => {
    expect(parseCall(call("getTask", "t1"))).not.toBeNull();
    expect(parseCall(call("getTask", 5))).toBeNull();
    expect(parseCall(call("getTask", "t1", "extra"))).toBeNull();
    expect(parseCall(call("constructor"))).toBeNull();
    expect(parseCall(call("dispose"))).toBeNull();
    expect(parseCall(call("__proto__"))).toBeNull();
    expect(parseCall({ type: "other" })).toBeNull();
    expect(parseCall(null)).toBeNull();
  });

  it("passes on only the settings the windows may change here", async () => {
    const saveSettings = vi.fn(async () => ({ ok: true }));
    await dispatch({ bridge: { saveSettings } as unknown as XbpmBridge, editor: {} as EditorApi, actions: {} as ActionApi }, call("saveSettings", { lang: "en", server: "https://evil.example.com", autostart: true }));
    expect(saveSettings).toHaveBeenCalledWith({ lang: "en" });
  });

  it("goes from the webview to the bridge and back, with events and the change of screen", async () => {
    const surfaces = new Surfaces();
    let emit: (s: unknown) => void = () => undefined;
    const bridge = {
      onState: (cb: (s: unknown) => void) => ((emit = cb), () => undefined),
      onChatEvent: () => () => undefined,
      onShowTask: () => () => undefined,
      onShowRun: () => () => undefined,
      getTask: async (id: string) => ({ ok: true, value: id }),
      openSettings: () => surfaces.go("settings"),
    } as unknown as XbpmBridge;
    const editor = { readSource: async (kind: string) => ({ ok: false, message: kind }) } as unknown as EditorApi;
    surfaces.follow(bridge);

    let deliver: (m: FromHost) => void = () => undefined;
    const surface: Surface = { post: (m) => deliver(structuredClone(m)), visible: () => true, reveal: () => undefined };
    surfaces.add(surface);
    const client = createClient({
      postMessage: (m) => void surfaces.receive({ bridge, editor, actions: {} as ActionApi }, surface, structuredClone(m)),
      listen: (cb) => (deliver = cb),
    });
    const states: unknown[] = [];
    const screens: string[] = [];
    client.bridge.onState((s) => states.push(s));
    client.onGo((hash) => screens.push(hash));

    expect(await client.bridge.getTask("t9")).toEqual({ ok: true, value: "t9" });
    expect(await client.editor.readSource("file")).toEqual({ ok: false, message: "file" });
    client.bridge.openSettings();
    emit({ version: "0.1.0" });
    await vi.waitFor(() => expect(screens).toEqual(["settings"]));
    expect(states).toEqual([{ version: "0.1.0" }]);
    expect(client.bridge.platform).toBe("vscode");
  });
});

it("serves a page that runs only its own script and connects nowhere", () => {
  const page = html({ source: "vscode-resource:", script: "s.js", style: "s.css", nonce: "abc", surface: "sidebar", lang: "pl" });
  expect(page).toContain("default-src 'none'; script-src 'nonce-abc'; style-src vscode-resource: 'unsafe-inline'");
  expect(page).not.toContain("connect-src");
  expect(page).toContain('<script nonce="abc" src="s.js">');
});

it("lets the colours follow the VS Code theme, not the system", () => {
  const css = followVsCodeTheme(`.a { color: red } @media (prefers-color-scheme: dark) { body[data-view="x"] { color: white } .b, .c { color: white } } @media (max-width: 1px) { .d {} }`);
  expect(css).not.toContain("prefers-color-scheme");
  expect(css).toContain('body:where(.vscode-dark, .vscode-high-contrast:not(.vscode-high-contrast-light))[data-view="x"]');
  expect(css).toContain(":where(body:where(.vscode-dark, .vscode-high-contrast:not(.vscode-high-contrast-light))) .b");
  expect(css).toContain("max-width: 1px");
});

it("takes over a lock left by a closed window", async () => {
  const dir = tempDir();
  const file = join(dir, "x.lock");
  writeFileSync(file, "dead window");
  const old = new Date(Date.now() - 60_000);
  utimesSync(file, old, old);
  await expect(withFileLock(file, async () => 7, { staleMs: 1_000, waitMs: 5_000 })).resolves.toBe(7);
});
