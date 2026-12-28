import { describe, expect, it } from "vitest";
import type { Result, RunArtifact } from "@shared/types";
import { VsCodeBridge } from "../src/host/bridge";
import { Consent } from "../src/host/consent";
import { EditorService, partName, safeName, type EditorHost } from "../src/host/editorService";
import { findKeys, isSensitiveName } from "../src/host/secrets";
import { linesOf, type CodeSymbol, type DocView, type Pos, type Span } from "../src/host/sources";
import { chars, codeOf, forMessage, withPiece, type RunInfo, type SourceText } from "../src/shared/editor";
import { say, TEXTS } from "../src/shared/texts";
import { FakeSecretStorage, FakeXbpm, fakeHost, SERVER, tempDir } from "./fakes";

const CODE = `import x

  class Invoice {
    total() {
      return 1
    }
  }
class Other {}
`;
const span = (a: number, b: number, c: number, d: number): Span => ({ start: { line: a, character: b }, end: { line: c, character: d } });
const SYMBOLS: CodeSymbol[] = [
  { name: "Invoice", type: "class", span: span(2, 2, 6, 3) },
  { name: "total", type: "method", span: span(3, 4, 5, 5) },
  { name: "Other", type: "class", span: span(7, 0, 7, 14) },
];
/** Put together here, so no scanner of repositories takes the test for a leak. */
const KEY = ["ghp", "a1B2".repeat(10)].join("_");

class Doc {
  constructor(
    public content = CODE,
    public name = "invoice.ts",
    public selection = span(4, 6, 4, 6),
    public symbols = SYMBOLS,
  ) {}

  private at(p: Pos): number {
    return this.content.split("\n").slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  }

  replace(s: Span, text: string): void {
    this.content = this.content.slice(0, this.at(s.start)) + text + this.content.slice(this.at(s.end));
  }

  view = (at?: Pos): DocView => ({
    uri: `file:///repo/src/${this.name}`,
    name: this.name,
    path: `src/${this.name}`,
    language: "typescript",
    selection: at ? { start: at, end: at } : this.selection,
    text: (s) => (s ? this.content.slice(this.at(s.start), this.at(s.end)) : this.content),
    lastLine: () => ({ line: this.content.split("\n").length - 1, character: 0 }),
    symbols: async () => this.symbols,
  });
}

function setup(doc: Doc | null = new Doc()) {
  const seen = { asked: [] as string[], shown: [] as string[], diffs: [] as string[][], saved: [] as [string, string][] };
  const answer = { agree: true, writable: true };
  const files: Record<string, string> = { "file:///repo/.env": "PASSWORD=x", "file:///repo/a.png": "png" };
  const host: EditorHost = {
    current: () => doc?.view() ?? null,
    docAt: async (_uri, at) => doc?.view(at) ?? null,
    tabs: () => Object.keys(files).map((uri) => ({ uri, name: uri.slice(uri.lastIndexOf("/") + 1), path: uri.slice("file:///repo/".length) })),
    file: async (uri) => {
      const text = files[uri];
      return text === undefined ? null : { name: uri.slice(uri.lastIndexOf("/") + 1), size: text.length, read: async () => new TextEncoder().encode(text) };
    },
    saveAs: async (name) => async (data) => void seen.saved.push([name, new TextDecoder().decode(data)]),
    show: async (_name, text) => void seen.shown.push(text),
    diff: async (left, right) => void seen.diffs.push([left.text, right.text]),
    replace: async (_uri, s, text) => {
      if (answer.writable) doc?.replace(s, text);
      return answer.writable;
    },
  };
  const info: RunInfo = { status: "succeeded", steps: [], artifacts: [{ id: "a1", name: "../../evil?.txt", kind: "file", size: 3 }] satisfies RunArtifact[] };
  const consent = new Consent({
    confirm: async (m) => {
      seen.asked.push(m);
      return answer.agree;
    },
    say: () => say("pl"),
    server: () => SERVER,
  });
  const xbpm = { runInfo: async (): Promise<Result<RunInfo>> => ({ ok: true, value: info }), runFile: async () => new TextEncoder().encode("abc") };
  return { doc, seen, answer, service: new EditorService(host, xbpm, consent, () => "pl") };
}

const text = async (s: EditorService, kind: string): Promise<SourceText> => {
  const r = await s.readSource(kind);
  if (!r.ok) throw new Error(r.message);
  return r.value;
};

describe("text taken from the editor", () => {
  it("offers the method and class around the cursor, the file, names and tabs", async () => {
    const { service } = setup();
    const list = await service.editorSources();
    expect(list.file).toBe("src/invoice.ts");
    expect(list.sources.map((s) => [s.kind, s.detail])).toEqual([
      ["method", "total"],
      ["class", "Invoice"],
      ["file", "invoice.ts"],
      ["symbolName", "total"],
      ["fileName", "invoice.ts"],
      ["path", "src/invoice.ts"],
      ["tabs", "2"],
    ]);
    // the first line keeps its indent like the others
    expect(await text(service, "method")).toMatchObject({ text: "    total() {\n      return 1\n    }", lines: [4, 6], path: "src/invoice.ts" });
    expect((await text(service, "tabs")).text).toBe(".env\na.png");
  });

  it("without an extension of the language leaves the selection and the whole file", async () => {
    const { service } = setup(new Doc(CODE, "x.unknown", span(0, 0, 1, 0), []));
    expect((await service.editorSources()).sources.map((s) => s.kind)).toEqual(["selection", "file", "fileName", "path", "tabs"]);
    expect(await service.readSource("class")).toMatchObject({ ok: false, message: expect.stringContaining("Pod kursorem nie ma") });
    expect((await text(service, "selection")).lines).toEqual([1, 1]);
  });

  it("asks before a file with secrets and gives nothing after a no", async () => {
    const { service, seen, answer } = setup(new Doc("PASSWORD=abc", ".env.local"));
    answer.agree = false;
    expect(await service.readSource("file")).toEqual({ ok: false, message: "" });
    expect(await service.attachTab("file:///repo/.env")).toEqual({ ok: false, message: "" });
    expect(seen.asked).toHaveLength(2);
    // a name alone gives nothing away
    expect((await text(service, "fileName")).text).toBe(".env.local");
    answer.agree = true;
    expect((await service.attachTab("file:///repo/.env")).ok).toBe(true);
  });

  it("reads only files that are open in a tab", async () => {
    const { service } = setup();
    expect((await service.attachTab("file:///c:/users/me/private.txt")).ok).toBe(false);
  });

  it("attaches a part under its own name", async () => {
    const { service } = setup();
    const r = await service.attachSource("class");
    expect(r.ok && r.value[0]!.name).toBe("invoice.Invoice.ts");
    expect(partName(".env", "1-2")).toBe(".env.1-2");
  });

  it("hands a command over once", async () => {
    const { service } = setup();
    service.send({ source: await text(service, "path") });
    expect((await service.takeInsertion())?.source?.text).toBe("src/invoice.ts");
    expect(await service.takeInsertion()).toBeNull();
  });
});

describe("a result next to the code", () => {
  async function ran(doc = new Doc()) {
    const all = setup(doc);
    const cls = await text(all.service, "class");
    all.service.started("r1", [`Popraw to:\r\n${cls.text}`], []);
    return all;
  }
  const RESULT = "Oto kod:\n\n```ts\n  class Invoice {}\n```\nGotowe.";

  it("replaces the piece the run was started with, only the code of the result", async () => {
    const { service, doc } = await ran();
    expect(await service.resultTarget("r1", RESULT)).toEqual({ path: "src/invoice.ts", lines: [3, 7], code: true });
    expect(await service.insertResult("r1", RESULT)).toEqual({ ok: true, value: null });
    expect(doc!.content).toBe("import x\n\n  class Invoice {}\nclass Other {}\n");
  });

  it("does not touch a document changed meanwhile, but still compares", async () => {
    const { service, doc, seen } = await ran();
    doc!.content = `// new line\n${doc!.content}`;
    const before = doc!.content;
    expect(await service.insertResult("r1", RESULT)).toMatchObject({ ok: false, message: expect.stringContaining("zmienił się") });
    expect(doc!.content).toBe(before);
    await service.compareResult("r1", RESULT);
    expect(seen.diffs).toEqual([[expect.stringContaining("total()"), "  class Invoice {}"]]);
  });

  it("says when the file cannot be changed, and offers nothing for a typed text", async () => {
    const { service, answer } = await ran();
    answer.writable = false;
    expect((await service.insertResult("r1", RESULT)).ok).toBe(false);
    service.started("r2", ["wpisane ręcznie"], []);
    expect(await service.resultTarget("r2", RESULT)).toBeNull();
  });

  it("keeps whole lines whole", async () => {
    const doc = new Doc("a\nb\nc\n", "x.txt", span(1, 0, 2, 0), []);
    const { service } = setup(doc);
    await service.started("r1", [(await text(service, "selection")).text], []);
    await service.insertResult("r1", "B");
    expect(doc.content).toBe("a\nB\nc\n");
  });

  it("finds the piece also when it went as an attachment", async () => {
    const xbpm = new FakeXbpm();
    xbpm.features.files = true;
    const bridge = await VsCodeBridge.create(fakeHost(xbpm, new FakeSecretStorage().window(), tempDir()));
    await bridge.signIn(SERVER);
    await bridge.listProcesses();
    const { service } = setup();
    bridge.onStarted = (...a) => service.started(...a);
    const file = await service.attachSource("class");
    if (!file.ok) throw new Error();
    const ref = await bridge.upload({ name: file.value[0]!.name, type: "", data: file.value[0]!.data! });
    // nothing goes out before the start
    expect(xbpm.uploaded).toEqual([]);
    if (!ref.ok) throw new Error();
    await bridge.start({ processId: "p1", text: "", values: {}, canPaste: false, files: [ref.value.id] });
    expect(xbpm.uploaded).toEqual(["invoice.Invoice.ts"]);
    expect(xbpm.started).toEqual([{ process_id: "p1", text: "", values: {}, files: ["f1"] }]);
    expect(await service.resultTarget("run1", "x")).toMatchObject({ lines: [3, 7] });
    bridge.dispose();
  });

  it("saves a file of the result under a safe name", async () => {
    const { service, seen } = setup();
    expect(await service.saveRunFile("r1", "a1")).toEqual({ ok: true, value: true });
    expect(seen.saved).toEqual([["evil_.txt", "abc"]]);
    expect((await service.saveRunFile("r1", "other")).ok).toBe(false);
    expect(safeName("..")).toBe("xbpm");
  });
});

describe("the last check before sending", () => {
  async function signed() {
    const xbpm = new FakeXbpm();
    const host = fakeHost(xbpm, new FakeSecretStorage().window(), tempDir());
    const bridge = await VsCodeBridge.create(host);
    await bridge.signIn(SERVER);
    await bridge.listProcesses();
    return { xbpm, host, bridge };
  }

  it("does not cut and does not send a text that is too long", async () => {
    const { xbpm, bridge } = await signed();
    const long = await bridge.start({ processId: "p1", text: "ą".repeat(20_001), values: {}, canPaste: false });
    expect(long).toMatchObject({ ok: false, error: { params: { message: expect.stringContaining("20001") } } });
    expect((await bridge.start({ processId: "p1", text: "", values: { uwagi: "x".repeat(20_001) }, canPaste: false })).ok).toBe(false);
    expect(xbpm.started).toEqual([]);
    bridge.dispose();
  });

  it("asks once about a key in a typed text", async () => {
    const { xbpm, host, bridge } = await signed();
    const req = { processId: "p1", text: `token ${KEY}`, values: {}, canPaste: false };
    host.agree = false;
    expect((await bridge.start(req)).ok).toBe(false);
    expect(xbpm.started).toEqual([]);
    host.agree = true;
    expect((await bridge.start(req)).ok).toBe(true);
    expect((await bridge.start(req)).ok).toBe(true);
    expect(host.asked).toHaveLength(2);
    expect(host.asked[0]).not.toContain(KEY);
    bridge.dispose();
  });

  it("opens also when the secret storage does not work", async () => {
    const broken = { get: () => Promise.reject(new Error("keyring")), store: async () => undefined, delete: async () => undefined };
    const bridge = await VsCodeBridge.create(fakeHost(new FakeXbpm(), broken, tempDir(), SERVER));
    expect((await bridge.getState()).account).toBeNull();
  });
});

describe("small rules", () => {
  it("knows names of files with secrets", () => {
    for (const n of [".env", ".env.production", "prod.env", "server.pem", "id_rsa", ".npmrc", "credentials.json", "secrets.yaml", "terraform.tfstate"]) expect(isSensitiveName(n), n).toBe(true);
    for (const n of [".env.example", "environment.ts", "keyboard.ts", "secrets.py", "Token.java", "public.crt"]) expect(isSensitiveName(n), n).toBe(false);
  });

  it("knows keys and leaves code alone", () => {
    expect(findKeys(`a ${KEY} b`)).toEqual([{ what: "GitHub", value: KEY }]);
    expect(findKeys("const token = getToken(); const password = process.env.PASSWORD")).toEqual([]);
  });

  it("counts characters like XBPM", () => expect([chars("ab🐙"), chars("ąć"), chars("")]).toEqual([3, 2, 0]));

  it("takes code only from a result with one block", () => {
    expect(codeOf("```\na\n```\ntekst\n```\nb\n```").code).toBe(false);
    expect(codeOf("zwykły tekst")).toEqual({ text: "zwykły tekst", code: false });
    expect(codeOf("````md\n```js\nx\n```\n````")).toEqual({ text: "```js\nx\n```", code: true });
  });

  it("puts a piece in a field without losing what was written and without doubling it", () => {
    expect(withPiece("", "A", [])).toBe("A");
    expect(withPiece("A", "B", ["A"])).toBe("B");
    expect(withPiece("Check this:\n", "A", [])).toBe("Check this:\n\nA");
    expect(withPiece("Check this:\n\nA", "B", ["A"])).toBe("Check this:\n\nA\n\nB");
    expect(withPiece("Check this:\n\nA", "A", ["A"])).toBe("Check this:\n\nA");
  });

  it("writes a piece for an agent with a fence longer than any inside", () => {
    const s = { id: "1", kind: "file", text: "a ``` b", path: "a.md", detail: "a.md", language: "markdown", lines: [1, 1] } satisfies SourceText;
    expect(forMessage(s)).toBe("a.md:1-1\n````markdown\na ``` b\n````");
    expect(linesOf(span(1, 0, 3, 0))).toEqual([2, 3]);
  });

  it("has no long dash and no semicolon in its texts", () => {
    for (const table of Object.values(TEXTS)) for (const t of Object.values(table)) expect(t).not.toMatch(/[—;]/);
  });
});
