import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setExtras } from "@desktop/renderer/src/extras";
import "@desktop/renderer/src/styles.css";
import "./vscode.css";
import type { FromHost } from "../host/protocol";
import { Chrome } from "./Chrome";
import { createClient } from "./client";
import { piecesIn, remember, setClient, toFiles } from "./editorStore";
import { ActionsTab } from "./ActionsTab";
import { say } from "../shared/texts";
import { RunDetails, RunTools } from "./Result";
import { Summary } from "./Summary";
import { TextTools } from "./TextTools";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const api = acquireVsCodeApi();
const client = createClient(
  {
    postMessage: (message) => api.postMessage(message),
    listen: (cb) => window.addEventListener("message", (e) => cb(e.data as FromHost)),
  },
  ({ processId, source, files }) => {
    if (source) remember(source);
    return { text: source?.text ?? "", fromSelection: false, processId, files: toFiles(files ?? []) };
  },
);
window.xbpm = client.bridge;
setClient(client);
setExtras({
  TextTools,
  Summary,
  RunTools,
  RunDetails,
  tabs: [{ id: "actions", label: (lang) => say(lang === "en" ? "en" : "pl")("act.title"), icon: "M13 3L5 14h6l-1 7 8-11h-6z", Body: ActionsTab }],
  // a typed command starts at once like on the desktop, anything taken from the editor is shown first
  review: ({ process, text, files }) => files > 0 || piecesIn(text).length > 0 || process.inputs.some((f) => f.key !== process.input_key),
});

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <Chrome client={client} />
  </StrictMode>,
);
