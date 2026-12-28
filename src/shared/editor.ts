import type { PickedFile } from "@shared/bridge";
import type { Result, RunArtifact, RunStatus, RunStep } from "@shared/types";

/** What the panel asks the editor for. Types and small rules shared by the extension host and the webview. */

/** Longest text XBPM takes as the input of a run, and as a message to an agent. */
export const MAX_TEXT = 20_000;
export const MAX_MESSAGE = 100_000;

export const SOURCES = ["selection", "method", "class", "file", "symbolName", "fileName", "path", "tabs"] as const;
export type SourceKind = (typeof SOURCES)[number];
/** Sources with the content of a file, the only ones that make sense as an attachment. */
export const CONTENT: readonly SourceKind[] = ["selection", "method", "class", "file"];

export const isSource = (v: unknown): v is SourceKind => SOURCES.includes(v as SourceKind);

/** Length the way XBPM counts it (characters, not UTF-16 units). */
export function chars(text: string): number {
  // a pair of surrogates is one character
  return text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
}

export interface SourceInfo {
  kind: SourceKind;
  /** What it is exactly: the name of the class, the name of the file, the lines of the selection. */
  detail: string;
  chars: number;
}

export interface OpenTab {
  uri: string;
  name: string;
  path: string;
}

export interface SourceList {
  /** The file of the editor used last, null when no text file is open. */
  file: string | null;
  sources: SourceInfo[];
  tabs: OpenTab[];
}

/** A text taken from the editor, with where it came from. */
export interface SourceText {
  id: string;
  kind: SourceKind;
  text: string;
  /** Empty for a list of tabs. */
  path: string;
  detail: string;
  language: string;
  /** First and last line, counted from 1 (only for `CONTENT`). */
  lines: [number, number] | null;
}

/** Something a command of VS Code sends to the field in use. */
export interface Insertion {
  source?: SourceText;
  files?: PickedFile[];
}

/** A pinned action opens the form of its process with this. */
export interface Opening extends Insertion {
  processId: string;
}

/** The answer of the host: `message` is ready to show, empty when the person said no. */
export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string };

export interface RunInfo {
  status: RunStatus;
  steps: RunStep[] | null;
  artifacts: RunArtifact[];
}

/** Where the text of a run came from and what "Insert" would put there. */
export interface ResultTarget {
  path: string;
  lines: [number, number];
  /** The result carries one block of code: only the code goes to the editor. */
  code: boolean;
}

export interface EditorApi {
  editorSources(): Promise<SourceList>;
  readSource(kind: string): Promise<Outcome<SourceText>>;
  attachSource(kind: string): Promise<Outcome<PickedFile[]>>;
  attachTab(uri: string): Promise<Outcome<PickedFile[]>>;
  takeInsertion(): Promise<Insertion | null>;
  takeOpening(): Promise<Opening | null>;
  runInfo(runId: string): Promise<Result<RunInfo>>;
  saveRunFile(runId: string, artifactId: string): Promise<Outcome<boolean>>;
  resultTarget(runId: string, result: string): Promise<ResultTarget | null>;
  openResult(name: string, result: string): Promise<Outcome<null>>;
  compareResult(runId: string, result: string): Promise<Outcome<null>>;
  insertResult(runId: string, result: string): Promise<Outcome<null>>;
}

const FENCE = /^(`{3,}|~{3,})[^\n`]*\n([\s\S]*?)\n?^\1[ \t]*$/gm;

/** The code of a result with exactly one fenced block, otherwise the result as it is. */
export function codeOf(result: string): { text: string; code: boolean } {
  const blocks = [...result.replace(/\r\n/g, "\n").matchAll(FENCE)];
  return blocks.length === 1 ? { text: blocks[0]![2]!, code: true } : { text: result, code: false };
}

/** A piece of a file as an agent reads it best: where it is from and a block of code around it. */
export function forMessage(s: SourceText): string {
  if (!s.lines) return s.text;
  const longest = Math.max(0, ...[...s.text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${s.path}:${s.lines[0]}-${s.lines[1]}\n${fence}${s.language}\n${s.text}\n${fence}`;
}

/**
 * A text field with a new piece of the editor: in place of a piece that was all there was, otherwise below what the
 * person wrote. The same piece is not added twice.
 */
export function withPiece(value: string, piece: string, known: string[]): string {
  if (!value.trim() || known.includes(value)) return piece;
  return value.includes(piece) ? value : `${value.replace(/\n+$/, "")}\n\n${piece}`;
}
