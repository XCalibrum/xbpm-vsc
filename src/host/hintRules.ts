import { fitsFile, type PinnedAction } from "../shared/actions";
import { enclosing, type CodeSymbol, type Pos, type Span } from "./sources";

/** Where the pinned actions are offered, without VS Code itself. */

export interface Hint {
  action: PinnedAction;
  /** A place in the class or method, null for the selection and the whole file. */
  at: Pos | null;
}

const lineOf = (s: CodeSymbol) => s.line ?? s.span.start.line;

/**
 * The light bulb. By itself it shows only at a selection and at the line with the name of a class or method, asked for
 * (Ctrl+.) also inside of them and for the whole file. Otherwise the bulb would follow the cursor everywhere.
 */
export function bulbHints(actions: PinnedAction[], path: string, selection: Span, symbols: CodeSymbol[], asked: boolean): Hint[] {
  const { start, end } = selection;
  const selected = start.line !== end.line || start.character !== end.character;
  return actions
    .filter((a) => fitsFile(a.files, path))
    .flatMap((action): Hint[] => {
      if (action.source === "selection") return selected ? [{ action, at: null }] : [];
      if (action.source === "file") return asked ? [{ action, at: null }] : [];
      const type = action.source;
      const named = symbols.find((s) => s.type === type && lineOf(s) === start.line);
      const found = named ?? (asked ? enclosing(symbols, start, type) : null);
      return found ? [{ action, at: { line: lineOf(found), character: found.column ?? found.span.start.character } }] : [];
    });
}

/** The lines above classes and methods. */
export function lensHints(actions: PinnedAction[], path: string, symbols: CodeSymbol[]): (Hint & { at: Pos })[] {
  const fitting = actions.filter((a) => fitsFile(a.files, path));
  return symbols.flatMap((s) =>
    fitting.filter((a) => a.source === s.type).map((action) => ({ action, at: { line: lineOf(s), character: s.column ?? s.span.start.character } })),
  );
}
