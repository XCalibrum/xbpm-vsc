import { createHash } from "node:crypto";
import type { Say } from "../shared/texts";
import { findKeys, isSensitiveName } from "./secrets";

export const digest = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

export interface Ask {
  /** A modal question with one button besides "Cancel". */
  confirm(message: string, yes: string): Promise<boolean>;
  say(): Say;
  /** The address the text would go to. */
  server(): string;
}

/** Asks before a file or a text that looks like a secret goes out. A yes counts for the same content until the window closes. */
export class Consent {
  private readonly agreed = new Set<string>();

  constructor(private readonly ask: Ask) {}

  private async question(key: "secret.file" | "secret.text", params: Record<string, string>): Promise<boolean> {
    const t = this.ask.say();
    return this.ask.confirm(t(key, { ...params, server: this.ask.server() }), t("secret.send"));
  }

  /** The keys written in a text. */
  async text(text: string): Promise<boolean> {
    const found = findKeys(text).filter((k) => !this.agreed.has(digest(k.value)));
    if (!found.length) return true;
    if (!(await this.question("secret.text", { what: [...new Set(found.map((k) => k.what))].join(", ") }))) return false;
    found.forEach((k) => this.agreed.add(digest(k.value)));
    return true;
  }

  /** A file, or a part of it: its name first, then what is inside. `name` is the name of the whole file. */
  async file(name: string, data: string | Uint8Array): Promise<boolean> {
    const id = digest(data);
    if (this.agreed.has(id)) return true;
    // keys are looked for in every file, a binary one simply has none
    const text = typeof data === "string" ? data : new TextDecoder("latin1").decode(data);
    if (isSensitiveName(name)) {
      if (!(await this.question("secret.file", { name }))) return false;
      findKeys(text).forEach((k) => this.agreed.add(digest(k.value)));
    } else if (!(await this.text(text))) return false;
    this.agreed.add(id);
    return true;
  }
}
