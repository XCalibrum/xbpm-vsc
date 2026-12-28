import { useEffect, useRef, useState } from "react";
import type { TextToolsProps } from "@desktop/renderer/src/extras";
import { chars, CONTENT, forMessage, MAX_MESSAGE, MAX_TEXT, type Insertion, type Outcome, type SourceKind, type SourceList, type SourceText } from "../shared/editor";
import type { Text } from "../shared/texts";
import type { PickedFile } from "@shared/bridge";
import { editor, piecesIn, remember, takeFor, toFiles } from "./editorStore";
import { Ico, useSay } from "./ui";

/** The text with a new piece: in place of the piece put there before when nothing else was written, otherwise below. */
export function withPiece(value: string, piece: string, last: string): string {
  return !value.trim() || value === last ? piece : `${value.replace(/\n+$/, "")}\n\n${piece}`;
}

/** Without a piece, and without the lines left empty by it. */
export function withoutPiece(value: string, piece: string): string {
  return value.replace(piece, () => "").replace(/\n{3,}/g, "\n\n").trim();
}

/** Under a text field: take a text from the editor, see what was taken, send it as a file when it is too long. */
export function TextTools({ id, value, onChange, main, attach }: TextToolsProps) {
  const t = useSay();
  const [list, setList] = useState<SourceList | null>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<{ text: string; kind?: SourceKind }>({ text: "" });
  const last = useRef("");
  const max = main === "message" ? MAX_MESSAGE : MAX_TEXT;
  const count = chars(value);

  const put = (s: SourceText) => {
    const piece = main === "message" ? forMessage(s) : s.text;
    const next = withPiece(value, piece, last.current);
    const size = chars(next);
    if (size > max) {
      setProblem({ text: t("src.tooLong", { count: size, max }), ...(CONTENT.includes(s.kind) ? { kind: s.kind } : {}) });
      return;
    }
    remember(s);
    last.current = next;
    setProblem({ text: "" });
    setOpen(false);
    onChange(next);
  };

  const files = (r: Outcome<PickedFile[]>) => {
    if (!r.ok) return setProblem({ text: r.message });
    setProblem({ text: "" });
    setOpen(false);
    attach?.(toFiles(r.value));
  };

  const take = async (kind: SourceKind) => {
    const r = await editor().readSource(kind);
    if (r.ok) put(r.value);
    else setProblem({ text: r.message });
  };

  // what a command of VS Code sends goes to the field on screen
  const incoming = useRef<(i: Insertion) => void>(() => undefined);
  incoming.current = (i) => {
    if (i.source) put(i.source);
    if (i.files?.length) attach?.(toFiles(i.files));
  };
  useEffect(() => (main ? takeFor((i) => incoming.current(i)) : undefined), [main]);

  const toggle = () => {
    setProblem({ text: "" });
    setOpen(!open);
    if (open) return;
    setList(null);
    void editor().editorSources().then(setList);
  };

  const name = (kind: SourceKind, detail: string) => {
    if (kind === "selection") {
      const [from = "", to = ""] = detail.split("-");
      return t("src.lines", { from, to });
    }
    return detail;
  };
  const title = (s: SourceText) => `${t(`src.${s.kind}` as Text)}${s.kind === "tabs" ? "" : `: ${name(s.kind, s.detail)}`}`;

  return (
    <div className="src" data-field={id}>
      <div className="src-row">
        <button type="button" className="src-open" aria-expanded={open} onClick={toggle}>
          <Ico name="code" /> {t("src.open")}
        </button>
        {count > 0 && <span className={count > max ? "error" : "muted"}>{t("src.chars", { count })}</span>}
      </div>
      {open && (
        <div className="src-menu" role="group" aria-label={t("src.open")}>
          {!list && (
            <p className="working" role="status">
              <span className="spinner" aria-hidden />
              {t("src.loading")}
            </p>
          )}
          {list && <p className="muted src-file">{list.file ? t("src.from", { file: list.file }) : t("src.none")}</p>}
          {list && list.sources.length > 0 && (
            <ul>
              {list.sources.map((s) => {
                const label = t(`src.${s.kind}` as Text);
                return (
                  <li key={s.kind}>
                    <button type="button" className="run-link" onClick={() => void take(s.kind)}>
                      <span className="name">
                        {label} <span className="muted">{name(s.kind, s.detail)}</span>
                      </span>
                      <span className={s.chars > max ? "error" : "muted"}>{s.chars}</span>
                    </button>
                    {attach && CONTENT.includes(s.kind) && (
                      <button type="button" className="icon" aria-label={t("src.attach", { name: label })} title={t("src.attach", { name: label })} onClick={() => void editor().attachSource(s.kind).then(files)}>
                        <Ico name="attach" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {attach && list && list.tabs.length > 0 && (
            <details>
              <summary>{t("src.openTabs")}</summary>
              <ul>
                {list.tabs.map((x) => (
                  <li key={x.uri}>
                    <button type="button" className="run-link" title={x.path} aria-label={t("src.attach", { name: x.path })} onClick={() => void editor().attachTab(x.uri).then(files)}>
                      <span className="name">{x.path}</span>
                      <Ico name="attach" />
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {problem.text && (
        <p className="error" role="alert">
          {problem.text}{" "}
          {problem.kind && attach && (
            <button type="button" className="link" onClick={() => void editor().attachSource(problem.kind!).then(files)}>
              {t("src.asFile")}
            </button>
          )}
        </p>
      )}
      {piecesIn(value).length > 0 && (
        <ul className="attachments src-chips">
          {piecesIn(value).map((s) => (
            <li key={s.id} className="att" title={s.path}>
              <span className="att-name">{title(s)}</span>
              <span className="muted">{s.lines && s.path ? `${s.path}:${s.lines[0]}-${s.lines[1]}` : s.path}</span>
              <button type="button" className="att-x" aria-label={t("src.remove", { name: title(s) })} onClick={() => onChange(withoutPiece(value, main === "message" && value.includes(forMessage(s)) ? forMessage(s) : s.text))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
