import { useEffect, useState } from "react";
import { App } from "@desktop/renderer/src/App";
import { useAppState, useT } from "@desktop/renderer/src/bridge";
import type { Client } from "./client";
import { arrived } from "./editorStore";

/**
 * The windows of XBPM Desktop in one webview: the screens that are separate windows there (settings, tasks, chat)
 * replace the panel and get a way back.
 */
export function Chrome({ client }: { client: Client }) {
  // `n` starts the panel over from its list, where the field for a text of the editor is
  const [{ view, n }, setScreen] = useState({ view: "", n: 0 });
  const state = useAppState();
  const t = useT(state?.settings.lang);
  useEffect(() => client.onGo((next) => setScreen((s) => ({ ...s, view: next }))), [client]);
  useEffect(() => client.onInsert(() => !arrived() && setScreen((s) => ({ view: "", n: s.n + 1 }))), [client]);
  if (!state)
    return (
      <p className="vsc-loading" role="status">
        <span className="spinner" aria-hidden />
      </p>
    );
  return (
    <>
      {view !== "" && (
        <button type="button" className="vsc-back" onClick={() => setScreen((s) => ({ ...s, view: "" }))}>
          ← {t("web.back")}
        </button>
      )}
      <App key={`${n}:${view}`} view={view} />
    </>
  );
}
