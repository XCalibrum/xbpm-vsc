import { describe, expect, it, vi } from "vitest";
import { VsCodeBridge } from "../src/host/bridge";
import { SharedHistory } from "../src/host/files";
import { Announced, LastWindow } from "../src/host/once";
import { statusOf } from "../src/host/status";
import { Surfaces, type Surface } from "../src/host/surfaces";
import { createClient } from "../src/webview/client";
import type { FromHost } from "../src/host/protocol";
import type { XbpmBridge } from "@shared/bridge";
import type { ActionApi } from "../src/shared/actions";
import type { EditorApi } from "../src/shared/editor";
import { FakeSecretStorage, FakeXbpm, SERVER, fakeHost, tempDir } from "./fakes";

const task = (id: string, run = `r-${id}`) => ({ id, title: `Zadanie ${id}`, process_name: "Faktura", run_id: run, created_at: "", due_at: null, url: `${SERVER}/tasks/${id}` });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Two windows of VS Code with the same person signed in. */
async function two(xbpm = new FakeXbpm()) {
  xbpm.features = { tasks: true, files: false };
  const storage = new FakeSecretStorage();
  const dir = tempDir();
  const hosts = [fakeHost(xbpm, storage.window(), dir), fakeHost(xbpm, storage.window(), dir, SERVER)] as const;
  const a = await VsCodeBridge.create(hosts[0], { syncMs: 2_000 });
  await a.signIn(SERVER);
  hosts[1].address = SERVER;
  const b = await VsCodeBridge.create(hosts[1], { syncMs: 2_000 });
  return { xbpm, dir, hosts, a, b, both: () => [...hosts[0].notified, ...hosts[1].notified] };
}

describe("several windows", () => {
  it("announce a task once", async () => {
    const { xbpm, hosts, a, b, both } = await two();
    await wait(50);
    b.boot();
    await wait(50);
    xbpm.tasks = [task("t1"), task("t2")];
    await Promise.all([a.listTasks(), b.listTasks()]);
    await vi.waitFor(() => expect(both().length).toBeGreaterThan(0), { timeout: 5_000 });
    await wait(500);
    expect(both().filter((n) => n.includes("t1"))).toHaveLength(1);
    expect(both().filter((n) => n.includes("t2"))).toHaveLength(1);
    // a window opened later says nothing about them, and counts them
    const late = fakeHost(xbpm, hosts[1].secrets, hosts[1].storageDir, SERVER);
    const c = await VsCodeBridge.create(late, { syncMs: 2_000 });
    c.boot();
    await vi.waitFor(() => expect(c.now().tasks.count).toBe(2), { timeout: 5_000 });
    await wait(300);
    expect(late.notified).toEqual([]);
    [a, b, c].forEach((x) => x.dispose());
  });

  it("leave the turn to the window used last, and drop a task decided meanwhile", async () => {
    const { xbpm, hosts, a, b, both } = await two();
    hosts[1].turn = () => 400;
    b.boot();
    await wait(100);
    xbpm.tasks = [task("t1")];
    await b.listTasks();
    await wait(100);
    expect(both()).toEqual([]);
    await a.listTasks();
    await vi.waitFor(() => expect(hosts[0].notified).toHaveLength(1), { timeout: 5_000 });
    await wait(500);
    expect(hosts[1].notified).toEqual([]);

    hosts[0].turn = () => 300;
    xbpm.tasks = [task("t1"), task("t3")];
    await a.listTasks();
    await wait(100);
    xbpm.tasks = [task("t1")];
    await a.listTasks();
    await wait(500);
    expect(both()).toHaveLength(1);
    [a, b].forEach((x) => x.dispose());
  });

  it("treat a run that waits for a person and its task as one event", async () => {
    const { xbpm, hosts, a, b, both } = await two();
    hosts[0].focused = () => false;
    b.boot();
    await a.listProcesses();
    xbpm.run = { status: "waiting_human", result: "", artifacts: [] };
    await a.start({ processId: "p1", text: "x", values: {}, canPaste: false });
    await vi.waitFor(() => expect(both()).toHaveLength(1), { timeout: 5_000 });
    xbpm.tasks = [task("t1", "run1")];
    await Promise.all([a.listTasks(), b.listTasks()]);
    await wait(500);
    expect(both()).toHaveLength(1);
    [a, b].forEach((x) => x.dispose());
  });

  it("say nothing about a run the person sees waiting, only about its next task", async () => {
    const { xbpm, a, both } = await two();
    await a.listProcesses();
    xbpm.run = { status: "waiting_human", result: "", artifacts: [] };
    await a.start({ processId: "p1", text: "x", values: {}, canPaste: false });
    await vi.waitFor(() => expect(a.now().runs[0]!.status).toBe("waiting_human"), { timeout: 5_000 });
    xbpm.tasks = [task("t1", "run1")];
    await a.listTasks();
    await wait(300);
    expect(both()).toEqual([]);
    xbpm.tasks = [task("t2", "run1")];
    await a.listTasks();
    await vi.waitFor(() => expect(both()).toHaveLength(1), { timeout: 5_000 });
    a.dispose();
  });

  it("know which of them was used last", () => {
    const dir = tempDir();
    const [one, other] = [new LastWindow(dir, "1"), new LastWindow(dir, "2")];
    expect([one.isOwn(), other.isOwn()]).toEqual([true, true]);
    other.used();
    expect([one.isOwn(), other.isOwn()]).toEqual([false, true]);
    one.closed();
    expect(one.isOwn()).toBe(false);
    other.closed();
    expect(one.isOwn()).toBe(true);
  });

  it("take a key once also at the same moment", async () => {
    const dir = tempDir();
    const got = await Promise.all([1, 2, 3, 4].map(() => new Announced(dir).take(["a", "b"])));
    expect(got.flat().sort()).toEqual(["a", "b"]);
    expect(new Announced(dir).recent("a", 1000)).toBe(true);
    expect(new Announced(dir).recent("c", 1000)).toBe(false);
  });
});

it("finishes in the history a run left open by a closed window", async () => {
  const { a, dir } = await two();
  const entry = { processId: "p1", name: "Streszczenie", status: "running", input: "x", result: "", error: null, startedAt: 1 };
  const file = new SharedHistory(dir, () => 50);
  file.save({ ...entry, id: "run1", url: `${SERVER}/runs/run1` });
  file.save({ ...entry, id: "run2", url: "https://other.example.com/runs/run2" });
  const list = await a.history();
  expect(list.find((e) => e.id === "run1")).toMatchObject({ status: "succeeded", result: "Krótko i na temat.", input: "x" });
  expect(list.find((e) => e.id === "run2")!.status).toBe("running");
  a.dispose();
});

it("shows on the status bar what runs and what waits", async () => {
  const { a } = await two();
  const state = a.now();
  expect(statusOf(state)).toEqual({ text: "XBPM", tooltip: "XBPM", tasks: 0 });
  const run = { id: "r", name: "Opis", status: "running" } as (typeof state.runs)[number];
  expect(statusOf({ ...state, runs: [run], tasks: { ...state.tasks, count: 2 } })).toEqual({ text: "$(sync~spin) XBPM $(checklist) 2", tooltip: "Zadania dla Ciebie: 2\nW toku: Opis", tasks: 2 });
  expect(statusOf({ ...state, account: null, tasks: { ...state.tasks, count: 2 } }).tasks).toBe(0);
  a.dispose();
});

it("keeps a screen asked for by a notification until a page is there to show it", async () => {
  const surfaces = new Surfaces();
  let show: (id: string) => void = () => undefined;
  const off = () => () => undefined;
  const bridge = { onState: off, onChatEvent: off, onShowTask: off, onShowRun: (cb: typeof show) => ((show = cb), () => undefined), getState: async () => null } as unknown as XbpmBridge;
  surfaces.follow(bridge);
  surfaces.go("tasks");
  surfaces.go("");
  show("run1");

  let deliver: (m: FromHost) => void = () => undefined;
  const surface: Surface = { post: (m) => deliver(m), visible: () => true, reveal: () => undefined };
  surfaces.add(surface);
  const client = createClient({ postMessage: (m) => void surfaces.receive({ bridge, editor: {} as EditorApi, actions: {} as ActionApi }, surface, m), listen: (cb) => (deliver = cb) });
  const screens: string[] = [];
  client.onGo((h) => screens.push(h));
  await client.bridge.getState();
  await wait(0);
  expect(screens).toEqual(["tasks", ""]);
  // the panel subscribes after the screen has changed, twice under React's strict mode
  const shown: string[] = [];
  client.bridge.onShowRun((id) => shown.push(`first ${id}`))();
  client.bridge.onShowRun((id) => shown.push(id));
  await wait(0);
  expect(shown).toEqual(["run1"]);
});
