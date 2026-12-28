import { useEffect, useMemo, useState } from "react";
import { bridge, errorText, useAppState, useT } from "@desktop/renderer/src/bridge";
import type { ChannelProcess } from "@shared/types";
import { ACTION_SOURCES, patternsOf, type ActionList, type PinnedAction } from "../shared/actions";
import { actions } from "./editorStore";
import { useSay } from "./ui";

const PAGE = 8;

type Draft = Omit<PinnedAction, "files"> & { files: string };
type Screen = { view: "list" } | { view: "form"; draft: Draft } | { view: "process"; draft: Draft };

const EMPTY: Draft = { id: "", name: "", processId: "", processName: "", source: "selection", as: "text", files: "" };
const toDraft = (a: PinnedAction): Draft => ({ ...a, files: a.files.join(", ") });

function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="muted">
      <span className="spinner" aria-hidden /> {label}
    </p>
  );
}

/** The tab of the settings with the pinned actions: the list, the form of one and the choice of its process. */
export function ActionsTab() {
  const t = useSay();
  const [list, setList] = useState<ActionList | null>(null);
  const [screen, setScreen] = useState<Screen>({ view: "list" });
  useEffect(() => void actions().listActions().then(setList), []);

  if (!list) return <section><Loading label={t("act.loading")} /></section>;
  if (screen.view === "process")
    return (
      <ProcessPicker
        back={() => setScreen({ view: "form", draft: screen.draft })}
        pick={(p) => {
          const { draft } = screen;
          // a name that was only the name of the process follows the new one
          const name = !draft.name || draft.name === draft.processName ? p.name : draft.name;
          setScreen({ view: "form", draft: { ...draft, name, processId: p.id, processName: p.name } });
        }}
      />
    );
  if (screen.view === "form")
    return (
      <Form
        draft={screen.draft}
        change={(draft) => setScreen({ view: "form", draft })}
        choose={() => setScreen({ view: "process", draft: screen.draft })}
        close={(next) => {
          if (next) setList(next);
          setScreen({ view: "list" });
        }}
      />
    );
  return (
    <>
      <section aria-label={t("act.title")}>
        <h2>{t("act.title")}</h2>
        {!list.actions.length && <p className="muted">{t("act.empty")}</p>}
        <ul className="act-list">
          {list.actions.map((a) => (
            <li key={a.id}>
              <button type="button" className="run-link" aria-label={t("act.edit", { name: a.name })} onClick={() => setScreen({ view: "form", draft: toDraft(a) })}>
                <span className="name">{a.name}</span>
                <span className="muted">
                  {[a.processName !== a.name && a.processName, t(`src.${a.source}`), a.files.join(", ") || t("act.anyFile")].filter(Boolean).join(" · ")}
                </span>
              </button>
              <button type="button" className="icon" aria-label={t("act.remove", { name: a.name })} title={t("act.remove", { name: a.name })} onClick={() => void actions().removeAction(a.id).then(setList)}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="primary" onClick={() => setScreen({ view: "form", draft: EMPTY })}>
          {t("act.add")}
        </button>
      </section>
      <section>
        <label className="check">
          <input type="checkbox" checked={list.codeLens} onChange={(e) => {
              // shown at once, the settings of VS Code answer after a moment
              setList({ ...list, codeLens: e.target.checked });
              void actions().setCodeLens(e.target.checked).then(setList);
            }} />
          {t("act.lens")}
        </label>
      </section>
    </>
  );
}

function Form({ draft, change, choose, close }: { draft: Draft; change(d: Draft): void; choose(): void; close(next?: ActionList): void }) {
  const t = useSay();
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!draft.processId) return setProblem(t("act.process"));
    setSaving(true);
    const r = await actions().saveAction({ ...draft, files: patternsOf(draft.files) });
    setSaving(false);
    if (r.ok) close(r.value);
    else setProblem(r.message);
  };
  return (
    <section aria-label={draft.name || t("act.add")}>
      <button type="button" className="link" onClick={() => close()}>
        ← {t("act.back")}
      </button>
      <h2>{draft.id ? draft.name : t("act.add")}</h2>
      <form
        className="act-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="field">
          <span className="label">{t("act.processLabel")}</span>
          <button type="button" className="act-process" onClick={choose}>
            {draft.processName || t("act.choose")}
          </button>
        </div>
        <div className="field">
          <label htmlFor="act-name">{t("act.name")}</label>
          <input id="act-name" type="text" maxLength={80} value={draft.name} onChange={(e) => change({ ...draft, name: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="act-source">{t("act.source")}</label>
          <select id="act-source" value={draft.source} onChange={(e) => change({ ...draft, source: e.target.value as Draft["source"] })}>
            {ACTION_SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`src.${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="act-as">{t("act.as")}</label>
          <select id="act-as" value={draft.as} onChange={(e) => change({ ...draft, as: e.target.value as Draft["as"] })}>
            <option value="text">{t("act.asText")}</option>
            <option value="file">{t("act.asFile")}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="act-files">{t("act.files")}</label>
          <input id="act-files" type="text" maxLength={500} spellCheck={false} value={draft.files} aria-describedby="act-files-help" onChange={(e) => change({ ...draft, files: e.target.value })} />
          <small id="act-files-help">{t("act.filesHelp")}</small>
        </div>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <div className="row">
          <button type="submit" className="primary" disabled={saving}>
            {t("act.save")}
          </button>
          <button type="button" onClick={() => close()}>
            {t("act.cancel")}
          </button>
        </div>
      </form>
    </section>
  );
}

function ProcessPicker({ pick, back }: { pick(p: ChannelProcess): void; back(): void }) {
  const t = useSay();
  const desktop = useT(useAppState()?.settings.lang);
  const [items, setItems] = useState<ChannelProcess[] | null>(null);
  const [problem, setProblem] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    let alive = true;
    void bridge()
      .listProcesses()
      .then((r) => {
        if (!alive) return;
        if (r.ok) setItems([...r.value].sort((a, b) => a.name.localeCompare(b.name)));
        else setProblem(errorText(desktop, r.error));
      });
    return () => {
      alive = false;
    };
    // asked once, a change of the language is no reason to ask again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (items ?? []).filter((p) => words.every((w) => `${p.name} ${p.description}`.toLowerCase().includes(w)));
  }, [items, query]);
  const shown = found.slice(page * PAGE, (page + 1) * PAGE);
  return (
    <section aria-label={t("act.choose")}>
      <button type="button" className="link" onClick={back}>
        ← {t("act.backToForm")}
      </button>
      <h2>{t("act.choose")}</h2>
      <div className="field">
        <input
          type="text"
          aria-label={t("act.search")}
          placeholder={t("act.search")}
          value={query}
          autoFocus
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      </div>
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : !items ? (
        <Loading label={t("act.loading")} />
      ) : !found.length ? (
        <p className="muted">{t("act.nothing")}</p>
      ) : (
        <ul className="act-list">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" className="run-link" onClick={() => pick(p)}>
                <span className="name">{p.name}</span>
                <span className="muted">{p.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length > PAGE && (
        <div className="row">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t("act.prev")}
          </button>
          <span className="muted">{t("act.page", { from: page * PAGE + 1, to: page * PAGE + shown.length, total: found.length })}</span>
          <button type="button" disabled={(page + 1) * PAGE >= found.length} onClick={() => setPage(page + 1)}>
            {t("act.next")}
          </button>
        </div>
      )}
    </section>
  );
}
