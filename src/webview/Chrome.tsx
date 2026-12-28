import { useEffect, useState } from "react";
import { App } from "@desktop/renderer/src/App";
import { useAppState, useT } from "@desktop/renderer/src/bridge";
import type { Client } from "./client";

/**
 * The windows of XBPM Desktop in one webview: the screens that are separate windows there (settings, tasks, chat)
 * replace the panel and get a way back.
 */
export function Chrome({ client }: { client: Client }) {
  const [view, setView] = useState("");
  const t = useT(useAppState()?.settings.lang);
  useEffect(() => client.onGo(setView), [client]);
  return (
    <>
      {view !== "" && (
        <button type="button" className="vsc-back" onClick={() => setView("")}>
          ← {t("web.back")}
        </button>
      )}
      <App key={view} view={view} />
    </>
  );
}
