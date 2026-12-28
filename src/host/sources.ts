import { chars, type SourceInfo, type SourceKind } from "../shared/editor";

/** The rules of taking text from an editor, without VS Code itself (tests use plain objects). */

export interface Pos {
  line: number;
  character: number;
}
export interface Span {
  start: Pos;
  end: Pos;
}

export interface CodeSymbol {
  name: string;
  type: "class" | "method" | "other";
  span: Span;
  /** Where the name is, when the language says so (a span may start with a comment or a decorator). */
  line?: number;
  column?: number;
}

/** A document with the cursor of the editor that shows it. */
export interface DocView {
  uri: string;
  name: string;
  /** Path inside the workspace, or the name of a file outside of it. */
  path: string;
  language: string;
  selection: Span;
  /** The text with line breaks as `\n`. */
  text(span?: Span): string;
  lastLine(): Pos;
  /** Classes and methods, empty when no extension knows the language. */
  symbols(): Promise<CodeSymbol[]>;
}

export interface Piece {
  kind: SourceKind;
  detail: string;
  text: string;
  /** The place in the document, null for names and lists. */
  span: Span | null;
}

const before = (a: Pos, b: Pos) => a.line < b.line || (a.line === b.line && a.character <= b.character);
const holds = (s: Span, p: Pos) => before(s.start, p) && before(p, s.end);
const isEmpty = (s: Span) => s.start.line === s.end.line && s.start.character === s.end.character;
const size = (s: Span) => (s.end.line - s.start.line) * 100_000 + s.end.character - s.start.character;

/** The smallest class or method around the cursor. */
export function enclosing(symbols: CodeSymbol[], at: Pos, type: "class" | "method"): CodeSymbol | null {
  const around = symbols.filter((s) => s.type === type && holds(s.span, at));
  return around.sort((a, b) => size(a.span) - size(b.span))[0] ?? null;
}

/** From the start of the line when only spaces come before: the first line keeps its indent like the others. */
export function withIndent(doc: DocView, span: Span): Span {
  const start = { line: span.start.line, character: 0 };
  return doc.text({ start, end: span.start }).trim() ? span : { start, end: span.end };
}

/** Lines of a span counted from 1. A span that ends at the start of a line does not touch that line. */
export function linesOf(span: Span): [number, number] {
  const last = span.end.character === 0 && span.end.line > span.start.line ? span.end.line - 1 : span.end.line;
  return [span.start.line + 1, last + 1];
}

export async function pieces(doc: DocView, tabs: string[]): Promise<Piece[]> {
  const out: Piece[] = [];
  const add = (kind: SourceKind, detail: string, text: string, span: Span | null) => {
    if (text.trim()) out.push({ kind, detail, text, span });
  };
  if (!isEmpty(doc.selection)) {
    const [from, to] = linesOf(doc.selection);
    add("selection", `${from}-${to}`, doc.text(doc.selection), doc.selection);
  }
  const symbols = await doc.symbols();
  const at = doc.selection.start;
  const method = enclosing(symbols, at, "method");
  const cls = enclosing(symbols, at, "class");
  for (const s of [method, cls]) {
    if (!s) continue;
    const span = withIndent(doc, s.span);
    add(s.type as "class" | "method", s.name, doc.text(span), span);
  }
  add("file", doc.name, doc.text(), { start: { line: 0, character: 0 }, end: doc.lastLine() });
  const nearest = method ?? cls;
  if (nearest) add("symbolName", nearest.name, nearest.name, null);
  add("fileName", doc.name, doc.name, null);
  add("path", doc.path, doc.path, null);
  add("tabs", String(tabs.length), tabs.join("\n"), null);
  return out;
}

export const describe = (p: Piece): SourceInfo => ({ kind: p.kind, detail: p.detail, chars: chars(p.text) });
