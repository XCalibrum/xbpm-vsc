import { sizeLabel } from "@desktop/renderer/src/Attachments";
import { useAppState } from "@desktop/renderer/src/bridge";
import type { SummaryProps } from "@desktop/renderer/src/extras";
import { chars, MAX_TEXT } from "../shared/editor";
import { useSay } from "./ui";

/** What leaves the computer when "Run" is clicked: names and sizes, and what is too long to go. */
export function Summary({ texts, files }: SummaryProps) {
  const t = useSay();
  const server = useAppState()?.settings.server ?? "";
  const filled = texts.map((x) => ({ label: x.label, count: chars(x.text) })).filter((x) => x.count > 0);
  const going = files.filter((f) => f.status !== "error");
  return (
    <section className="sum" aria-label={t("sum.title")}>
      <h3>{t("sum.title")}</h3>
      <p className="muted">{t("sum.server", { server })}</p>
      {!filled.length && !going.length && <p className="muted">{t("sum.nothing")}</p>}
      <ul>
        {filled.map((x) => (
          <li key={x.label} className={x.count > MAX_TEXT ? "error" : undefined}>
            {t(x.count > MAX_TEXT ? "sum.tooLong" : "sum.text", { label: x.label, count: x.count, max: MAX_TEXT })}
          </li>
        ))}
        {going.map((f) => (
          <li key={f.key}>
            {f.name} ({sizeLabel(f.size)})
          </li>
        ))}
      </ul>
    </section>
  );
}
