import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Actions } from "../src/host/actions";
import { bulbHints, lensHints } from "../src/host/hintRules";
import { parseCall } from "../src/host/protocol";
import type { CodeSymbol, Span } from "../src/host/sources";
import { fitsFile, patternsOf, type PinnedAction } from "../src/shared/actions";
import { say } from "../src/shared/texts";
import { tempDir } from "./fakes";

const span = (a: number, b: number, c: number, d: number): Span => ({ start: { line: a, character: b }, end: { line: c, character: d } });
const action = (over: Partial<PinnedAction> = {}): PinnedAction => ({ id: "a", name: "Przegląd", processId: "p1", processName: "Przegląd kodu", source: "class", as: "text", files: [], ...over });

function setup(dir = tempDir()) {
  const seen = { server: "https://xbpm.example.com", lens: false, changed: 0 };
  const store = new Actions({
    storageDir: dir,
    server: () => seen.server,
    say: () => say("pl"),
    codeLens: () => seen.lens,
    setCodeLens: async (on) => void (seen.lens = on),
    changed: () => void seen.changed++,
  });
  return { dir, seen, store };
}

describe("file patterns", () => {
  it("understands extensions, names and folders", () => {
    expect(patternsOf("ts, .py  *.java;src\\**\\*.cs ./a.txt")).toEqual(["*.ts", "*.py", "*.java", "src/**/*.cs", "a.txt"]);
    expect(fitsFile([], "a/b")).toBe(true);
    expect(fitsFile(["*.ts"], "src/deep/Invoice.TS")).toBe(true);
    expect(fitsFile(["*.ts"], "src/invoice.tsx")).toBe(false);
    expect(fitsFile(["src/**/*.cs"], "src/a/b/c.cs")).toBe(true);
    expect(fitsFile(["src/**/*.cs"], "src/c.cs")).toBe(true);
    expect(fitsFile(["src/*.cs"], "src/a/c.cs")).toBe(false);
    expect(fitsFile(["file?.ts"], "file1.ts")).toBe(true);
    expect(fitsFile(["a.c"], "abc")).toBe(false);
  });

  it("answers quickly whatever the pattern", () => {
    const start = Date.now();
    expect(fitsFile(["*a".repeat(50)], `${"a".repeat(200)}b`)).toBe(false);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe("pinned actions", () => {
  it("are kept for the server they were made on", async () => {
    const { seen, store, dir } = setup();
    const saved = await store.saveAction({ ...action(), id: "", name: "  ", files: ["ts"] });
    expect(saved.ok && saved.value.actions).toEqual([{ ...action({ name: "Przegląd kodu", files: ["*.ts"] }), id: expect.stringMatching(/.{36}/) }]);
    const { id } = store.list()[0]!;
    await store.saveAction({ ...action(), id, name: "Nowa" });
    expect(store.list().map((a) => a.name)).toEqual(["Nowa"]);
    expect(setup(dir).store.list()).toHaveLength(1);
    seen.server = "https://other.example.com";
    expect(store.list()).toEqual([]);
    seen.server = "https://xbpm.example.com";
    expect((await store.removeAction(id)).actions).toEqual([]);
    expect(seen.changed).toBe(3);
  });

  it("refuse what is not complete, and a broken file is an empty list", async () => {
    const { store, dir, seen } = setup();
    expect(await store.saveAction({ name: "x" })).toEqual({ ok: false, message: "Wybierz proces." });
    expect((await store.saveAction(action({ source: "tabs" as never }))).ok).toBe(false);
    writeFileSync(join(dir, "actions.json"), JSON.stringify({ [seen.server]: [null, 5, { id: "x" }, action()] }));
    expect(store.list()).toHaveLength(1);
    writeFileSync(join(dir, "actions.json"), "{");
    expect(store.list()).toEqual([]);
    seen.server = "";
    expect((await store.saveAction(action())).ok).toBe(false);
  });

  it("turn the lines above classes on only when asked", async () => {
    const { store } = setup();
    expect((await store.listActions()).codeLens).toBe(false);
    expect((await store.setCodeLens(true)).codeLens).toBe(true);
    expect(parseCall({ type: "call", id: 1, method: "setCodeLens", args: ["yes"] })).toBeNull();
    expect(parseCall({ type: "call", id: 1, method: "setCodeLens", args: [true] })?.args).toEqual([true]);
  });
});

describe("where an action is offered", () => {
  // the class starts with a decorator, its name is one line lower
  const symbols: CodeSymbol[] = [
    { name: "Invoice", type: "class", span: span(0, 0, 9, 1), line: 1, column: 6 },
    { name: "total", type: "method", span: span(3, 2, 5, 3), line: 3, column: 2 },
  ];
  const all = [action({ id: "s", source: "selection" }), action({ id: "m", source: "method" }), action({ id: "c" }), action({ id: "f", source: "file" }), action({ id: "py", files: ["*.py"] })];
  const ids = (s: Span, asked: boolean, path = "a.ts") => bulbHints(all, path, s, symbols, asked).map((h) => h.action.id);

  it("shows the bulb by itself only at a selection and at a name", () => {
    expect(ids(span(4, 0, 4, 0), false)).toEqual([]);
    expect(ids(span(1, 8, 1, 8), false)).toEqual(["c"]);
    expect(ids(span(3, 4, 3, 4), false)).toEqual(["m"]);
    expect(ids(span(4, 0, 4, 9), false)).toEqual(["s"]);
  });

  it("offers everything that fits when asked, and nothing for other files", () => {
    expect(ids(span(4, 0, 4, 0), true)).toEqual(["m", "c", "f"]);
    expect(ids(span(20, 0, 20, 0), true)).toEqual(["f"]);
    expect(ids(span(1, 8, 1, 8), false, "a.py")).toEqual(["c", "py"]);
  });

  it("puts lines above classes and methods", () => {
    expect(lensHints(all, "a.ts", symbols).map((h) => [h.action.id, h.at.line])).toEqual([["c", 1], ["m", 3]]);
    expect(lensHints([], "a.ts", symbols)).toEqual([]);
  });
});
