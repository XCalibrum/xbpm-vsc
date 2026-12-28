import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { VSCODE_CLIENT_ID, VsCodeBridge } from "../src/host/bridge";
import type { Result } from "@shared/types";
import { FakeSecretStorage, FakeXbpm, SERVER, fakeHost, tempDir } from "./fakes";

const KEY = `xbpm.token:${SERVER}`;

function value<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function setup(xbpm = new FakeXbpm(), storage = new FakeSecretStorage(), dir = tempDir(), address = "") {
  const host = fakeHost(xbpm, storage.window(), dir, address);
  const bridge = await VsCodeBridge.create(host, { syncMs: 2_000 });
  return { xbpm, storage, dir, host, bridge };
}

describe("bridge of the extension", () => {
  it("signs in as xbpm-vscode on the loopback address and keeps the token in the secret storage", async () => {
    const { xbpm, storage, dir, host, bridge } = await setup();
    expect((await bridge.getState()).account).toBeNull();

    value(await bridge.signIn("xbpm.example.com"));

    const asked = new URL(host.opened[0]!);
    expect(asked.searchParams.get("client_id")).toBe(VSCODE_CLIENT_ID);
    expect(asked.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(asked.searchParams.get("scope")).toContain("runs.start");
    expect(xbpm.forms[0]!.get("client_id")).toBe(VSCODE_CLIENT_ID);
    expect(host.address).toBe(SERVER);
    expect(storage.latest.get(KEY)).toBe("r1");
    const state = await bridge.getState();
    expect(state.account?.username).toBe("jkowalski");
    expect(state.settings.server).toBe(SERVER);
    // nothing on disk holds the token
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file), "utf8")).not.toMatch(/\br1\b/);
    bridge.dispose();
  });

  it("lists processes, starts one with the typed text and shows the result", async () => {
    const { xbpm, bridge } = await setup();
    value(await bridge.signIn(SERVER));
    expect(value(await bridge.listProcesses()).map((p) => p.name)).toEqual(["Streszczenie"]);

    value(await bridge.start({ processId: "p1", text: "Długi tekst", values: {}, canPaste: false }));
    expect(xbpm.started).toEqual([{ process_id: "p1", text: "Długi tekst", values: {} }]);

    await vi.waitFor(async () => expect((await bridge.getState()).runs[0]?.result).toBe("Krótko i na temat."), { timeout: 5_000 });
    expect((await bridge.history())[0]).toMatchObject({ id: "run1", input: "Długi tekst", status: "succeeded" });
    expect((await bridge.getState()).settings.recent).toEqual(["p1"]);
    bridge.dispose();
  });

  it("opens only a run of the XBPM in use and copies through VS Code", async () => {
    const { host, bridge } = await setup();
    value(await bridge.signIn(SERVER));
    value(await bridge.listProcesses());
    value(await bridge.start({ processId: "p1", text: "x", values: {}, canPaste: false }));
    host.opened.length = 0;
    await bridge.openRun("run1");
    await bridge.openLink("file:///c:/windows/notepad.exe");
    await bridge.copy("wynik");
    expect(host.opened).toEqual([`${SERVER}/runs/run1`]);
    expect(host.clipboard).toBe("wynik");
    bridge.dispose();
  });

  it("stops waiting for the browser when the person cancels", async () => {
    const { host, bridge } = await setup();
    host.openExternal = () => void bridge.cancelSignIn();
    const r = await bridge.signIn(SERVER);
    expect(r).toMatchObject({ ok: false, error: { code: "cancelled" } });
    expect((await bridge.getState()).signingIn).toBe(false);
    bridge.dispose();
  });

  it("refuses a plain http address outside the local network", async () => {
    const { host, bridge } = await setup();
    expect(await bridge.signIn("http://xbpm.example.com")).toMatchObject({ ok: false, error: { code: "server" } });
    expect(host.opened).toEqual([]);
  });

  it("signs out: revokes the latest token, even one renewed by another window", async () => {
    const first = await setup();
    value(await first.bridge.signIn(SERVER));
    const second = await setup(first.xbpm, first.storage, first.dir, SERVER);
    value(await second.bridge.listProcesses()); // renews: r2

    await first.bridge.signOut();

    expect(first.xbpm.revoked).toEqual(["r2"]);
    expect(first.storage.latest.has(KEY)).toBe(false);
    await second.bridge.storageChanged();
    await vi.waitFor(async () => expect((await second.bridge.getState()).account).toBeNull());
    first.bridge.dispose();
    second.bridge.dispose();
  });

  it("picks up a sign in of another window, and a renewal there changes nothing", async () => {
    const storage = new FakeSecretStorage();
    const xbpm = new FakeXbpm();
    const dir = tempDir();
    const idle = await setup(xbpm, storage, dir, SERVER);
    const active = await setup(xbpm, storage, dir, SERVER);
    value(await active.bridge.signIn(SERVER));
    await new Promise((r) => setTimeout(r, 20));

    await idle.bridge.storageChanged();
    expect((await idle.bridge.getState()).account?.username).toBe("jkowalski");
    const calls = xbpm.forms.length;
    await idle.bridge.storageChanged();
    await idle.bridge.storageChanged();
    expect(xbpm.forms.length).toBe(calls);
    expect(xbpm.reused).toBe(0);
    idle.bridge.dispose();
    active.bridge.dispose();
  });

  it("does not send the token of one server to another", async () => {
    const { host, storage, bridge } = await setup();
    value(await bridge.signIn(SERVER));
    host.address = "https://inny.example.org";
    await bridge.serverChanged();
    expect((await bridge.getState()).account).toBeNull();
    expect(storage.latest.get(KEY)).toBe("r1");
    expect(await bridge.listProcesses()).toMatchObject({ ok: false, error: { code: "signedOut" } });

    host.address = SERVER;
    await bridge.serverChanged();
    expect((await bridge.getState()).account?.username).toBe("jkowalski");
    bridge.dispose();
  });
});

describe("two windows", () => {
  async function pair(syncMs: number) {
    const xbpm = new FakeXbpm();
    xbpm.expiresIn = 1; // every call renews
    const storage = new FakeSecretStorage(150); // a change reaches the other window late
    const dir = tempDir();
    const host = fakeHost(xbpm, storage.window(), dir);
    const a = await VsCodeBridge.create(host, { syncMs });
    value(await a.signIn(SERVER));
    const b = await VsCodeBridge.create(fakeHost(xbpm, storage.window(), dir, SERVER), { syncMs });
    return { xbpm, storage, dir, a, b };
  }

  it("never use one refresh token twice", async () => {
    const { xbpm, dir, a, b } = await pair(3_000);
    for (let i = 0; i < 4; i++) {
      const [x, y] = await Promise.all([a.listProcesses(), b.listProcesses()]);
      value(x);
      value(y);
    }
    expect(xbpm.reused).toBe(0);
    expect(readdirSync(dir).some((f) => f.endsWith(".lock"))).toBe(false);
    a.dispose();
    b.dispose();
  });

  it("would lose the sign in without waiting for the token of the other window (the test is able to fail)", async () => {
    const { xbpm, a, b } = await pair(0);
    await a.listProcesses();
    await b.listProcesses();
    expect(xbpm.reused).toBeGreaterThan(0);
    a.dispose();
    b.dispose();
  });
});

it("opens the finished run when the notification is clicked", async () => {
  const { host, bridge } = await setup();
  const clicks: (() => void)[] = [];
  host.focused = () => false;
  host.notify = (_title, onClick) => void clicks.push(onClick);
  const shown: string[] = [];
  bridge.onShowRun((id) => shown.push(id));
  value(await bridge.signIn(SERVER));
  value(await bridge.listProcesses());
  value(await bridge.start({ processId: "p1", text: "x", values: {}, canPaste: false }));
  await vi.waitFor(() => expect(clicks).toHaveLength(1), { timeout: 5_000 });
  clicks[0]!();
  expect(host.screens).toEqual([""]);
  expect(shown).toEqual(["run1"]);
  bridge.dispose();
});

it("keeps settings and history in the folder of the extension", async () => {
  const { dir, bridge } = await setup();
  await bridge.saveSettings({ historyLimit: 50 });
  expect(existsSync(join(dir, "settings.json"))).toBe(true);
  expect((await bridge.getState()).settings.historyLimit).toBe(50);
});

it("follows the language of VS Code until the person or XBPM has one", async () => {
  const [xbpm, secrets, dir] = [new FakeXbpm(), new FakeSecretStorage(), tempDir()];
  const open = async (language: string) => {
    const host = fakeHost(xbpm, secrets.window(), dir, SERVER);
    host.language = language;
    const bridge = await VsCodeBridge.create(host);
    const { lang } = bridge.now().settings;
    return { bridge, lang };
  };
  const first = await open("en");
  await first.bridge.saveSettings({ historyLimit: 50 });
  expect(first.lang).toBe("en");
  const next = await open("pl");
  expect(next.lang).toBe("pl");
  await next.bridge.saveSettings({ lang: "en", langAuto: false });
  expect((await open("pl")).lang).toBe("en");
});
