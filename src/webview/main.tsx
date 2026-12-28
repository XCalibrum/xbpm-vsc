import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@desktop/renderer/src/styles.css";
import "./vscode.css";
import { Chrome } from "./Chrome";
import { createClient } from "./client";
import type { FromHost } from "../host/protocol";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const api = acquireVsCodeApi();
const client = createClient({
  postMessage: (message) => api.postMessage(message),
  listen: (cb) => window.addEventListener("message", (e) => cb(e.data as FromHost)),
});
window.xbpm = client.bridge;

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <Chrome client={client} />
  </StrictMode>,
);
