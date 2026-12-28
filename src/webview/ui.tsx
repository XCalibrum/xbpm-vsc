import { useAppState } from "@desktop/renderer/src/bridge";
import { say, type Say } from "../shared/texts";

const PATHS = {
  tab: "M4 5h16v14H4zM4 9h16M8 5v4",
  compare: "M4 5h7v14H4zM13 5h7v14h-7M6 9h3M6 13h3M15 9h3M15 13h3",
  insert: "M4 5h16M4 19h16M12 8v8M9 13l3 3 3-3",
  save: "M12 4v10M8 10l4 4 4-4M5 19h14",
  code: "M9 7l-5 5 5 5M15 7l5 5-5 5",
  attach: "M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3l7.5-7.5",
} as const;

export function Ico({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="ico" viewBox="0 0 24 24" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function useSay(): Say {
  return say(useAppState()?.settings.lang ?? "pl");
}
