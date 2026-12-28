import { useEffect, useState } from "react";
import { sizeLabel } from "@desktop/renderer/src/Attachments";
import { bridge, errorText, useAppState, useT } from "@desktop/renderer/src/bridge";
import { TERMINAL, type BridgeError, type RunStep } from "@shared/types";
import type { Outcome, ResultTarget, RunInfo } from "../shared/editor";
import { editor } from "./editorStore";
import { Ico, useSay } from "./ui";

/** Buttons of a result that only an editor can have. */
export function RunTools({ runId, name, result }: { runId: string; name: string; result: string }) {
  const t = useSay();
  const [target, setTarget] = useState<ResultTarget | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void editor()
      .resultTarget(runId, result)
      .then((x) => alive && setTarget(x));
    return () => {
      alive = false;
    };
  }, [runId, result]);

  const act = async (job: Promise<Outcome<null>>, done = "") => {
    const r = await job;
    setNote(r.ok ? (done ? { ok: true, text: done } : null) : { ok: false, text: r.message });
  };
  const button = (icon: "tab" | "compare" | "insert", label: string, run: () => Promise<void>) => (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={() => void run()}>
      <Ico name={icon} />
    </button>
  );
  const file = target ? `${target.path}:${target.lines[0]}-${target.lines[1]}` : "";
  return (
    <>
      {button("tab", t("run.open"), () => act(editor().openResult(name, result)))}
      {target && button("compare", t("run.compare", { file }), () => act(editor().compareResult(runId, result)))}
      {target && button("insert", t(target.code ? "run.insertCode" : "run.insert", { file }), () => act(editor().insertResult(runId, result), t("run.inserted")))}
      {note && (
        <p className={note.ok ? "muted run-note" : "error run-note"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}
    </>
  );
}

const POLL_MS = 3_000;
const DOTS: Record<string, string> = { done: "succeeded", error: "failed", waiting: "waiting_human" };

function duration(ms: number | null): string {
  if (ms === null || ms === undefined) return "";
  return ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

function Step({ s }: { s: RunStep }) {
  const t = useSay();
  const line = [s.branch, s.agent, duration(s.duration_ms), s.voided ? t("run.voided") : ""].filter(Boolean).join(" · ");
  const head = (
    <>
      <span className={`dot ${DOTS[s.status] ?? s.status}`} aria-hidden /> {s.title} <span className="muted">{line}</span>
    </>
  );
  if (!s.output && !s.note) return <li className="step">{head}</li>;
  return (
    <li>
      <details className="step">
        <summary>{head}</summary>
        {s.output && <div className="step-text">{s.output}</div>}
        {s.note && (
          <>
            <p className="muted">{t("run.note")}</p>
            <div className="step-text">{s.note}</div>
          </>
        )}
      </details>
    </li>
  );
}

/** What happened in the run and the files it left. Asked again while the run goes on. */
export function RunDetails({ runId, status }: { runId: string; status: string }) {
  const t = useSay();
  const words = useT(useAppState()?.settings.lang);
  const [info, setInfo] = useState<RunInfo | null>(null);
  const [problem, setProblem] = useState<BridgeError | null>(null);
  const [saved, setSaved] = useState<Record<string, { ok: boolean; text: string }>>({});
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const ask = async () => {
      const r = await editor().runInfo(runId);
      if (!alive) return;
      if (r.ok) setInfo(r.value);
      setProblem(r.ok ? null : r.error);
      if (!TERMINAL.has(status) && status !== "interrupted") timer = window.setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [runId, status]);

  const save = async (id: string) => {
    const r = await editor().saveRunFile(runId, id);
    setSaved((old) => ({ ...old, [id]: r.ok ? { ok: true, text: r.value ? t("run.saved") : "" } : { ok: false, text: r.message } }));
  };

  if (!info && !problem)
    return (
      <p className="working" role="status">
        <span className="spinner" aria-hidden />
        {t("run.loading")}
      </p>
    );
  if (!info) return <p className="muted">{errorText(words, problem!)}</p>;
  return (
    <>
      {info.artifacts.length > 0 && (
        <details className="run-part" open>
          <summary>{t("run.files")}</summary>
          <ul>
            {info.artifacts.map((a, i) => (
              <li key={a.id ?? i} className="run-file">
                {a.url ? (
                  <button type="button" className="link" onClick={() => void bridge().openLink(a.url!)}>
                    {a.name}
                  </button>
                ) : (
                  <span className="name">{a.name}</span>
                )}
                {a.kind === "file" && <span className="muted">{sizeLabel(a.size)}</span>}
                {a.kind === "file" && a.id && (
                  <button type="button" className="icon" aria-label={t("run.save", { name: a.name })} title={t("run.save", { name: a.name })} onClick={() => void save(a.id!)}>
                    <Ico name="save" />
                  </button>
                )}
                {a.id && saved[a.id]?.text && (
                  <span className={saved[a.id]!.ok ? "muted" : "error"} role="status">
                    {saved[a.id]!.text}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {info.steps && (
        <details className="run-part">
          <summary>{`${t("run.details")} (${info.steps.length})`}</summary>
          {info.steps.length === 0 && <p className="muted">{t("run.noSteps")}</p>}
          <ul>
            {info.steps.map((s) => (
              <Step key={s.id} s={s} />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
