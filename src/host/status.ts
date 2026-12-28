import { TERMINAL, type AppState } from "@shared/types";
import { say } from "../shared/texts";

export interface BarStatus {
  text: string;
  tooltip: string;
  tasks: number;
}

/** The XBPM button of the status bar: a spinner while something runs, and the number of tasks waiting. */
export function statusOf(state: AppState): BarStatus {
  const t = say(state.settings.lang);
  const running = state.runs.filter((r) => !TERMINAL.has(r.status) && r.status !== "waiting_human");
  const tasks = state.account ? state.tasks.count : 0;
  const lines = [
    ...(tasks ? [t("bar.tasks", { count: tasks })] : []),
    ...(running.length ? [t("bar.running", { names: running.map((r) => r.name).join(", ") })] : []),
  ];
  return {
    text: `${running.length ? "$(sync~spin) " : ""}XBPM${tasks ? ` $(checklist) ${tasks}` : ""}`,
    tooltip: lines.join("\n") || "XBPM",
    tasks,
  };
}
