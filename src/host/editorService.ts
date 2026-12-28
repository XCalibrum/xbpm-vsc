import { randomUUID } from "node:crypto";
import type { PickedFile } from "@shared/bridge";
import { MAX_ATTACHMENT_BYTES, type Result } from "@shared/types";
import { translate } from "@shared/i18n";
import type { Lang } from "@shared/types";
import { chars, codeOf, isSource, MAX_TEXT, type EditorApi, type Insertion, type Opening, type OpenTab, type Outcome, type ResultTarget, type RunInfo, type SourceKind, type SourceList, type SourceText } from "../shared/editor";
import { say, type Say, type Text } from "../shared/texts";
import { digest, type Consent } from "./consent";
import { describe, linesOf, pieces, type DocView, type Piece, type Pos, type Span } from "./sources";

/** What the service needs from VS Code. */
export interface EditorHost {
  /** The text editor used last, null when there is none. */
  current(): DocView | null;
  /** A document by its address, with the cursor put at a place. */
  docAt(uri: string, at?: Pos): Promise<DocView | null>;
  tabs(): OpenTab[];
  /** A file with its unsaved changes. Null for a folder or a file that cannot be read. */
  file(uri: string): Promise<{ name: string; size: number; read(): Promise<Uint8Array> } | null>;
  /** Asks where to save. Null when the person gave up. */
  saveAs(name: string): Promise<((data: Uint8Array) => Promise<void>) | null>;
  show(name: string, text: string): Promise<void>;
  diff(left: { name: string; text: string }, right: { name: string; text: string }, title: string): Promise<void>;
  /** False when the document cannot be changed. */
  replace(uri: string, span: Span, text: string): Promise<boolean>;
}

/** What it needs from XBPM. */
export interface RunSource {
  runInfo(runId: string): Promise<Result<RunInfo>>;
  runFile(runId: string, artifactId: string): Promise<Uint8Array>;
}

/** Where a text or an attachment came from. */
interface Origin {
  uri: string;
  path: string;
  name: string;
  span: Span;
  text: string;
  /** Digest of the whole document at that moment. */
  doc: string;
}

const KEEP = 50;
/** A text sent to the panel waits this long for a field (the person may sign in first). */
const WAIT_MS = 10 * 60_000;

const failed = (message: string): { ok: false; message: string } => ({ ok: false, message });
const done = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });

/** A name of a result file that is safe as a file name on this computer. */
export function safeName(name: string): string {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").slice(0, 150);
  return clean || "xbpm";
}

/** `invoice.ts` with a part of it: `invoice.Invoice.ts`. */
export function partName(file: string, part: string): string {
  const dot = file.lastIndexOf(".");
  const safe = part.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60);
  return dot > 0 ? `${file.slice(0, dot)}.${safe}${file.slice(dot)}` : `${file}.${safe}`;
}

function keepLast<K, V>(map: Map<K, V>): void {
  while (map.size > KEEP) map.delete(map.keys().next().value as K);
}

export class EditorService implements EditorApi {
  private readonly origins = new Map<string, Origin>();
  private readonly runs = new Map<string, Origin>();
  private insertion: { value: Insertion; at: number } | null = null;
  private opening: { value: Opening; at: number } | null = null;

  constructor(
    private readonly host: EditorHost,
    private readonly xbpm: RunSource,
    private readonly consent: Consent,
    private readonly lang: () => Lang,
  ) {}

  private get t(): Say {
    return say(this.lang());
  }

  private tabPaths(): string[] {
    return this.host.tabs().map((x) => x.path);
  }

  // --- taking from the editor -----------------------------------------------------------------------------

  editorSources = async (): Promise<SourceList> => {
    const doc = this.host.current();
    const tabs = this.host.tabs();
    if (!doc) return { file: null, sources: tabs.length ? [{ kind: "tabs", detail: String(tabs.length), chars: chars(this.tabPaths().join("\n")) }] : [], tabs };
    return { file: doc.path, sources: (await pieces(doc, this.tabPaths())).map(describe), tabs };
  };

  private missing(kind: SourceKind): Text {
    return kind === "selection" ? "src.noSelection" : ["class", "method", "symbolName"].includes(kind) ? "src.noSymbol" : "src.gone";
  }

  private async piece(kind: string, doc: DocView | null): Promise<Outcome<Piece>> {
    if (!isSource(kind)) return failed(this.t("src.gone"));
    if (!doc) {
      const list = this.tabPaths();
      if (kind === "tabs" && list.length) return done({ kind, detail: String(list.length), text: list.join("\n"), span: null });
      return failed(this.t("src.noEditor"));
    }
    const found = (await pieces(doc, this.tabPaths())).find((p) => p.kind === kind);
    return found ? done(found) : failed(this.t(this.missing(kind)));
  }

  private remember(doc: DocView, p: Piece, key: string): void {
    if (!p.span) return;
    this.origins.delete(key);
    this.origins.set(key, { uri: doc.uri, path: doc.path, name: doc.name, span: p.span, text: p.text, doc: digest(doc.text()) });
    keepLast(this.origins);
  }

  /** One text of a document, after the question about secrets. */
  async take(kind: string, doc: DocView | null = this.host.current()): Promise<Outcome<SourceText>> {
    const found = await this.piece(kind, doc);
    if (!found.ok) return found;
    const p = found.value;
    if (p.span && doc && !(await this.consent.file(doc.name, p.text))) return failed("");
    const id = randomUUID();
    if (doc) this.remember(doc, p, id);
    return done({ id, kind: p.kind, text: p.text, path: p.kind === "tabs" ? "" : (doc?.path ?? ""), detail: p.detail, language: doc?.language ?? "", lines: p.span ? linesOf(p.span) : null });
  }

  readSource = (kind: string): Promise<Outcome<SourceText>> => this.take(kind);

  /** The same as a file: the whole one with its name, a part with the name of the part. */
  async takeFile(kind: string, doc: DocView | null = this.host.current()): Promise<Outcome<PickedFile[]>> {
    const found = await this.piece(kind, doc);
    if (!found.ok) return found;
    const p = found.value;
    if (!doc || !p.span) return failed(this.t("src.gone"));
    const data = new TextEncoder().encode(p.text);
    if (data.length > MAX_ATTACHMENT_BYTES) return failed(this.tooBig());
    if (!(await this.consent.file(doc.name, data))) return failed("");
    this.remember(doc, p, digest(data));
    return done([{ name: p.kind === "file" ? doc.name : partName(doc.name, p.detail), type: "text/plain", size: data.length, data }]);
  }

  attachSource = (kind: string): Promise<Outcome<PickedFile[]>> => this.takeFile(kind);

  private tooBig(): string {
    return translate(this.lang(), "error.fileTooBig", { max: MAX_ATTACHMENT_BYTES / 1024 / 1024 });
  }

  /** Whole files, chosen in VS Code itself (the explorer, a tab). */
  async takeFiles(uris: string[]): Promise<Outcome<PickedFile[]>> {
    const out: PickedFile[] = [];
    for (const uri of uris.slice(0, 10)) {
      const f = await this.host.file(uri);
      if (!f) continue;
      if (f.size > MAX_ATTACHMENT_BYTES) {
        out.push({ name: f.name, type: "", size: f.size, data: null });
        continue;
      }
      const data = await f.read().catch(() => null);
      if (!data) return failed(this.t("src.unreadable", { name: f.name }));
      if (!(await this.consent.file(f.name, data))) continue;
      out.push({ name: f.name, type: "", size: data.length, data });
    }
    return out.length ? done(out) : failed(uris.length ? this.t("src.noFiles") : this.t("src.noEditor"));
  }

  /** Only a tab that is open: the page cannot ask for any other file. */
  attachTab = async (uri: string): Promise<Outcome<PickedFile[]>> => {
    if (!this.host.tabs().some((x) => x.uri === uri)) return failed(this.t("src.gone"));
    const f = await this.host.file(uri);
    if (!f) return failed(this.t("src.gone"));
    if (f.size > MAX_ATTACHMENT_BYTES) return failed(this.tooBig());
    const data = await f.read().catch(() => null);
    if (!data) return failed(this.t("src.unreadable", { name: f.name }));
    if (!(await this.consent.file(f.name, data))) return failed("");
    return done([{ name: f.name, type: "", size: data.length, data }]);
  };

  // --- commands of VS Code on their way to the panel --------------------------------------------------------

  send(value: Insertion): void {
    this.insertion = { value, at: Date.now() };
  }

  openForm(value: Opening): void {
    this.opening = { value, at: Date.now() };
  }

  takeInsertion = async (): Promise<Insertion | null> => {
    const held = this.insertion;
    this.insertion = null;
    return held && Date.now() - held.at < WAIT_MS ? held.value : null;
  };

  takeOpening = async (): Promise<Opening | null> => {
    const held = this.opening;
    this.opening = null;
    return held && Date.now() - held.at < WAIT_MS ? held.value : null;
  };

  // --- results --------------------------------------------------------------------------------------------

  /** Called when a run starts: finds the piece of a document it was started with. `files` are digests of the attachments. */
  started(runId: string, texts: string[], files: string[]): void {
    const all = [...this.origins.entries()].reverse();
    const plain = texts.map((x) => x.replace(/\r\n/g, "\n"));
    const from = all.find(([key, o]) => files.includes(key) || plain.some((x) => x.includes(o.text)))?.[1];
    if (!from) return;
    this.runs.set(runId, from);
    keepLast(this.runs);
  }

  runInfo = (runId: string): Promise<Result<RunInfo>> => this.xbpm.runInfo(runId);

  saveRunFile = async (runId: string, artifactId: string): Promise<Outcome<boolean>> => {
    const info = await this.xbpm.runInfo(runId);
    if (!info.ok) return failed(translate(this.lang(), `error.${info.error.code}`, info.error.params));
    const file = info.value.artifacts.find((a) => a.id === artifactId && a.kind === "file");
    if (!file) return failed(this.t("src.gone"));
    try {
      const write = await this.host.saveAs(safeName(file.name));
      if (!write) return done(false);
      await write(await this.xbpm.runFile(runId, artifactId));
      return done(true);
    } catch (err) {
      return failed(err instanceof Error ? err.message : String(err));
    }
  };

  resultTarget = async (runId: string, result: string): Promise<ResultTarget | null> => {
    const from = this.runs.get(runId);
    return from ? { path: from.path, lines: linesOf(from.span), code: codeOf(result).code } : null;
  };

  openResult = async (name: string, result: string): Promise<Outcome<null>> => {
    await this.host.show(`${safeName(name)}.md`, result);
    return done(null);
  };

  /** The result with the line break at the end as in the text it replaces. */
  private fitted(from: Origin, result: string): string {
    const text = codeOf(result).text.replace(/\r\n/g, "\n");
    if (from.text.endsWith("\n")) return text.endsWith("\n") ? text : `${text}\n`;
    return text.replace(/\n+$/, "");
  }

  compareResult = async (runId: string, result: string): Promise<Outcome<null>> => {
    const from = this.runs.get(runId);
    if (!from) return failed(this.t("run.noTarget"));
    const names = { left: this.t("run.sent"), right: this.t("run.result") };
    await this.host.diff({ name: from.name, text: from.text }, { name: from.name, text: this.fitted(from, result) }, `${from.name}: ${names.left} ↔ ${names.right}`);
    return done(null);
  };

  insertResult = async (runId: string, result: string): Promise<Outcome<null>> => {
    const from = this.runs.get(runId);
    if (!from) return failed(this.t("run.noTarget"));
    const doc = await this.host.docAt(from.uri);
    if (!doc || digest(doc.text()) !== from.doc) return failed(this.t("run.changed"));
    return (await this.host.replace(from.uri, from.span, this.fitted(from, result))) ? done(null) : failed(this.t("run.readOnly"));
  };
}

export const tooLong = (text: string): boolean => chars(text) > MAX_TEXT;
