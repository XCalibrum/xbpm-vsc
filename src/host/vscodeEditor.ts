import * as vscode from "vscode";
import type { OpenTab } from "../shared/editor";
import { say } from "../shared/texts";
import type { Lang } from "@shared/types";
import type { EditorHost } from "./editorService";
import type { CodeSymbol, DocView, Pos, Span } from "./sources";

/** `EditorHost` made of VS Code. */

const SCHEME = "xbpm-result";
/** Panels of VS Code that count as text editors but are not documents of the person. */
const NOT_DOCUMENTS = new Set(["output", "debug", "comment", "vscode-scm", "vscode-interactive-input", "chat-editing-text-model"]);
const SYMBOLS_MS = 4_000;

const K = vscode.SymbolKind;
const CLASSES = new Set([K.Class, K.Interface, K.Struct, K.Enum]);
const METHODS = new Set([K.Method, K.Function, K.Constructor]);
const typeOf = (kind: vscode.SymbolKind): CodeSymbol["type"] => (CLASSES.has(kind) ? "class" : METHODS.has(kind) ? "method" : "other");

export const toSpan = (r: vscode.Range): Span => ({ start: { line: r.start.line, character: r.start.character }, end: { line: r.end.line, character: r.end.character } });
export const toRange = (s: Span): vscode.Range => new vscode.Range(s.start.line, s.start.character, s.end.line, s.end.character);

const nameOf = (uri: vscode.Uri) => uri.path.slice(uri.path.lastIndexOf("/") + 1);
export const pathOf = (uri: vscode.Uri) => (vscode.workspace.getWorkspaceFolder(uri) ? vscode.workspace.asRelativePath(uri) : nameOf(uri));
export const isDocument = (doc: vscode.TextDocument) => !NOT_DOCUMENTS.has(doc.uri.scheme) && doc.uri.scheme !== SCHEME;

type AnySymbol = vscode.DocumentSymbol | vscode.SymbolInformation;

function flat(list: AnySymbol[], out: CodeSymbol[] = []): CodeSymbol[] {
  for (const s of list) {
    const range = "location" in s ? s.location.range : s.range;
    // TypeScript lists functions passed as arguments too, nobody means those by "method". Some extensions add the
    // arguments to the name.
    if (!/\) callback$|^<function>$/.test(s.name)) out.push({ name: s.name.replace(/\(.*$/s, "").trim() || s.name, type: typeOf(s.kind), span: toSpan(range), ...("selectionRange" in s ? { line: s.selectionRange.start.line, column: s.selectionRange.start.character } : {}) });
    if ("children" in s) flat(s.children, out);
  }
  return out;
}

const cache = new Map<string, { version: number; symbols: Promise<CodeSymbol[]> }>();

/** Classes and methods of a document, asked again only after a change. */
export function symbolsOf(doc: vscode.TextDocument): Promise<CodeSymbol[]> {
  const key = doc.uri.toString();
  const known = cache.get(key);
  if (known?.version === doc.version) return known.symbols;
  const asked = Promise.resolve(vscode.commands.executeCommand<AnySymbol[] | undefined>("vscode.executeDocumentSymbolProvider", doc.uri)).then(
    (list) => flat(list ?? []),
    () => [],
  );
  const symbols = Promise.race([asked, new Promise<CodeSymbol[]>((r) => setTimeout(() => r([]), SYMBOLS_MS))]);
  cache.set(key, { version: doc.version, symbols });
  // a language that is still starting answers with nothing: that is not worth remembering
  void symbols.then((list) => !list.length && cache.get(key)?.symbols === symbols && cache.delete(key));
  if (cache.size > 40) cache.delete(cache.keys().next().value as string);
  return symbols;
}

function view(doc: vscode.TextDocument, selection: Span): DocView {
  const plain = (text: string) => text.replace(/\r\n/g, "\n");
  return {
    uri: doc.uri.toString(),
    name: nameOf(doc.uri),
    path: pathOf(doc.uri),
    language: doc.languageId,
    selection,
    text: (span) => plain(doc.getText(span && toRange(span))),
    lastLine: () => {
      const end = doc.lineAt(doc.lineCount - 1).range.end;
      return { line: end.line, character: end.character };
    },
    symbols: () => symbolsOf(doc),
  };
}

export class VsCodeEditor implements EditorHost, vscode.TextDocumentContentProvider, vscode.Disposable {
  /** The panel in an editor tab takes `activeTextEditor` away, so the last one is remembered. */
  private last: vscode.TextEditor | undefined;
  private readonly texts = new Map<string, string>();
  private readonly own: vscode.Disposable[];
  private serial = 0;

  constructor(private readonly lang: () => Lang) {
    const keep = (e: vscode.TextEditor | undefined) => {
      if (e && isDocument(e.document)) this.last = e;
    };
    keep(vscode.window.activeTextEditor);
    this.own = [
      vscode.window.onDidChangeActiveTextEditor(keep),
      vscode.workspace.onDidCloseTextDocument((doc) => {
        cache.delete(doc.uri.toString());
        if (this.last?.document === doc) this.last = undefined;
      }),
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this),
    ];
  }

  dispose(): void {
    this.own.forEach((d) => d.dispose());
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.query) ?? say(this.lang())("run.expired");
  }

  private virtual(name: string, text: string): vscode.Uri {
    const id = String(++this.serial);
    this.texts.set(id, text);
    if (this.texts.size > 40) this.texts.delete(this.texts.keys().next().value as string);
    return vscode.Uri.from({ scheme: SCHEME, path: `/${name}`, query: id });
  }

  current(): DocView | null {
    const active = vscode.window.activeTextEditor;
    const editor = active && isDocument(active.document) ? active : this.last;
    if (!editor || editor.document.isClosed) return null;
    return view(editor.document, toSpan(editor.selection));
  }

  async docAt(uri: string, at?: Pos): Promise<DocView | null> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri, true));
      const p = at ?? { line: 0, character: 0 };
      return view(doc, { start: p, end: p });
    } catch {
      return null;
    }
  }

  tabs(): OpenTab[] {
    const out = new Map<string, OpenTab>();
    for (const tab of vscode.window.tabGroups.all.flatMap((g) => g.tabs)) {
      const input = tab.input;
      const uri =
        input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook
          ? input.uri
          : input instanceof vscode.TabInputTextDiff
            ? input.modified
            : null;
      if (!uri || uri.scheme === SCHEME || NOT_DOCUMENTS.has(uri.scheme)) continue;
      out.set(uri.toString(), { uri: uri.toString(), name: nameOf(uri), path: pathOf(uri) });
    }
    return [...out.values()];
  }

  async file(raw: string) {
    const uri = vscode.Uri.parse(raw, true);
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (open && (open.isDirty || open.isUntitled)) {
      const data = new TextEncoder().encode(open.getText());
      return { name: nameOf(uri), size: data.length, read: async () => data };
    }
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      if (stat.type & vscode.FileType.Directory) return null;
      return { name: nameOf(uri), size: stat.size, read: async () => new Uint8Array(await vscode.workspace.fs.readFile(uri)) };
    } catch {
      return null;
    }
  }

  async saveAs(name: string) {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const uri = await vscode.window.showSaveDialog({ defaultUri: folder ? vscode.Uri.joinPath(folder, name) : vscode.Uri.file(name) });
    return uri ? async (data: Uint8Array) => void (await vscode.workspace.fs.writeFile(uri, data)) : null;
  }

  async show(name: string, text: string): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(this.virtual(name, text));
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: this.last?.viewColumn ?? vscode.ViewColumn.Active });
  }

  async diff(left: { name: string; text: string }, right: { name: string; text: string }, title: string): Promise<void> {
    await vscode.commands.executeCommand("vscode.diff", this.virtual(left.name, left.text), this.virtual(right.name, right.text), title, { viewColumn: this.last?.viewColumn ?? vscode.ViewColumn.Active });
  }

  async replace(raw: string, span: Span, text: string): Promise<boolean> {
    const uri = vscode.Uri.parse(raw, true);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, toRange(span), text);
    if (!(await vscode.workspace.applyEdit(edit))) return false;
    const column = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === raw)?.viewColumn ?? this.last?.viewColumn;
    const editor = await vscode.window.showTextDocument(uri, { viewColumn: column, preserveFocus: false });
    editor.revealRange(toRange(span), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    return true;
  }
}
