import { randomUUID } from "node:crypto";
import { AppError } from "@desktop/main/errors";
import { login } from "@desktop/main/oauth";
import { discover, type Metadata } from "@desktop/main/oauthCore";
import { RemoteBridge, fail, ok, type BridgeHost, type PickableFile } from "@desktop/main/remoteBridge";
import { normalizeServer, serverCandidates } from "@desktop/main/server";
import { systemLang } from "@shared/i18n";
import { MAX_ATTACHMENT_BYTES, type Account, type AttachmentRef, type Lang, type OpenTask, type Result } from "@shared/types";
import type { UploadRequest } from "@shared/bridge";
import { chars, MAX_MESSAGE, MAX_TEXT, type RunInfo } from "../shared/editor";
import { say } from "../shared/texts";
import { Consent, digest } from "./consent";
import { AccountFile, SharedHistory, SharedSettings } from "./files";
import { SharedToken, type Secrets, type SharedTokenOptions } from "./tokenStore";

/** The OAuth client of the extension (XBPM shows it as "XBPM w VS Code"). */
export const VSCODE_CLIENT_ID = "xbpm-vscode";

/** What the bridge needs from VS Code. Real objects in the extension, stand-ins in tests. */
export interface VsHost {
  version: string;
  /** Display language of VS Code. */
  language: string;
  fetchFn: typeof fetch;
  secrets: Secrets;
  /** Folder of the extension shared by all windows. */
  storageDir: string;
  /** The XBPM address from the user settings (never from a workspace). */
  server(): string;
  setServer(server: string): PromiseLike<void>;
  openExternal(url: string): PromiseLike<unknown> | void;
  go(hash: string): void;
  focused(): boolean;
  copy(text: string): PromiseLike<void>;
  pickFiles(): Promise<PickableFile[]>;
  notify(title: string, onClick: () => void): void;
  /** A modal question. */
  confirm(message: string, yes: string): Promise<boolean>;
}

/** A file added in the panel. It stays on this computer until the person sends it. */
interface Staged {
  name: string;
  type: string;
  data: Uint8Array | null;
  digest: string;
  /** Id in XBPM, once sent (a run that did not start may be tried again). */
  sent?: string;
}

const MAX_STAGED = 30;

interface Parts {
  settings: SharedSettings;
  vault: SharedToken;
  address: { server: string | null };
}

function parts(vs: VsHost, lock?: SharedTokenOptions): Parts {
  const address = { server: normalizeServer(vs.server()) };
  const lang: Lang = systemLang(vs.language);
  return {
    address,
    settings: new SharedSettings(vs.storageDir, lang, () => vs.server()),
    vault: new SharedToken(vs.secrets, () => address.server, vs.storageDir, lock),
  };
}

function bridgeHost(vs: VsHost, p: Parts): BridgeHost {
  return {
    version: vs.version,
    fetchFn: vs.fetchFn,
    clientId: VSCODE_CLIENT_ID,
    settings: p.settings,
    vault: p.vault,
    history: new SharedHistory(vs.storageDir, () => p.settings.get().historyLimit),
    account: new AccountFile(vs.storageDir),
    exclusive: p.vault.exclusive,
    go: (hash) => vs.go(hash),
    open: (url) => void vs.openExternal(url),
    hasFocus: () => vs.focused(),
    copy: async (text) => void (await vs.copy(text)),
    pickFiles: () => vs.pickFiles(),
    notify: (title, _body, onClick) => vs.notify(title, onClick),
  };
}

/** `window.xbpm` of the webview, answered in the extension host: the shared bridge with the loopback sign in. */
export class VsCodeBridge extends RemoteBridge {
  readonly platform = "vscode";
  private abort: AbortController | null = null;
  private booted = false;
  private readonly runCbs = new Set<(runId: string) => void>();
  private readonly staged = new Map<string, Staged>();
  readonly consent: Consent;
  /** A run started with these texts and attachments (digests). */
  onStarted: (runId: string, texts: string[], files: string[]) => void = () => undefined;

  private constructor(
    private readonly vs: VsHost,
    private readonly p: Parts,
  ) {
    super(bridgeHost(vs, p));
    const signOut = this.signOut;
    this.signOut = async () => {
      // the sign out revokes the latest token, and no other window renews it meanwhile
      if (this.hasToken()) await this.ensureClient().catch(() => undefined);
      await this.p.vault.exclusive(signOut);
    };
    this.consent = new Consent({ confirm: vs.confirm, say: () => say(this.lang()), server: () => this.p.address.server ?? "" });
    const { start, sendChat } = this;
    this.start = (req) =>
      this.guarded([req.text, ...Object.values(req.values).filter((v): v is string => typeof v === "string")], MAX_TEXT, req.files ?? [], async (texts, files) => {
        const r = await start({ ...req, files: await this.sendFiles(files) });
        if (r.ok) this.onStarted(r.value.id, texts, files.map((id) => this.staged.get(id)?.digest ?? ""));
        return r;
      });
    this.sendChat = (id, text, ids) => this.guarded([text], MAX_MESSAGE, ids, async (_texts, files) => sendChat(id, text, await this.sendFiles(files)));
  }

  /** The token has to be read before the shared part asks for it. */
  static async create(vs: VsHost, lock?: SharedTokenOptions): Promise<VsCodeBridge> {
    const p = parts(vs, lock);
    // without a working secret storage the panel still opens, signed out
    await p.vault.reload().catch(() => null);
    return new VsCodeBridge(vs, p);
  }

  lang(): Lang {
    return this.p.settings.get().lang;
  }

  /** The last check before anything goes out: nothing too long, no key without a yes. */
  private async guarded<T>(texts: string[], max: number, files: string[], send: (texts: string[], files: string[]) => Promise<Result<T>>): Promise<Result<T>> {
    const t = say(this.lang());
    try {
      const long = texts.map(chars).find((n) => n > max);
      if (long) throw new AppError("server.message", { message: t("src.tooLong", { count: long, max }) });
      for (const text of texts) if (!(await this.consent.text(text))) throw new AppError("server.message", { message: t("secret.refused") });
      const r = await send(texts, files);
      if (r.ok) files.forEach((id) => this.staged.delete(id));
      return r;
    } catch (err) {
      return fail(err);
    }
  }

  /** Desktop sends a file as soon as it is added. Here it waits for the start, so nothing goes out by itself. */
  override upload = async (file: UploadRequest): Promise<Result<AttachmentRef>> => {
    try {
      const name = typeof file?.name === "string" ? file.name.slice(0, 200) : "";
      const data = file?.data instanceof Uint8Array ? file.data : null;
      if (!name || !data?.length) throw new AppError("fileEmpty");
      if (data.length > MAX_ATTACHMENT_BYTES) throw new AppError("fileTooBig", { max: String(MAX_ATTACHMENT_BYTES / 1024 / 1024) });
      if (!this.features().files) throw new AppError("filesOff");
      if (!(await this.consent.file(name, data))) throw new AppError("server.message", { message: say(this.lang())("secret.refused") });
      const id = `local-${randomUUID()}`;
      const type = typeof file.type === "string" ? file.type.slice(0, 100) : "";
      this.staged.set(id, { name, type, data, digest: digest(data) });
      // the page does not tell which files were removed: the oldest ones lose their content, their names stay
      const held = [...this.staged.values()].filter((f) => f.data);
      if (held.length > MAX_STAGED) held[0]!.data = null;
      return ok({ id, name, content_type: type, size: data.length });
    } catch (err) {
      return fail(err);
    }
  };

  private async sendFiles(ids: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const id of ids) {
      const f = this.staged.get(id);
      if (f && !f.sent) {
        if (!f.data) throw new AppError("server.message", { message: say(this.lang())("file.gone", { name: f.name }) });
        f.sent = (await (await this.ensureClient()).upload({ name: f.name, type: f.type, data: f.data })).id;
      }
      if (!f?.sent) throw new AppError("fileEmpty");
      out.push(f.sent);
    }
    return out;
  }

  // --- a run with its steps and files ---------------------------------------------------------------------

  runInfo = async (runId: string): Promise<Result<RunInfo>> => {
    try {
      const run = await (await this.ensureClient()).run(runId);
      return ok({ status: run.status, steps: run.steps ?? null, artifacts: run.artifacts ?? [] });
    } catch (err) {
      return fail(err);
    }
  };

  runFile = async (runId: string, artifactId: string): Promise<Uint8Array> => (await this.ensureClient()).runFile(runId, artifactId);

  onShowRun = (cb: (runId: string) => void): (() => void) => {
    this.runCbs.add(cb);
    return () => void this.runCbs.delete(cb);
  };

  protected override showRun(runId: string): void {
    this.vs.go("");
    this.runCbs.forEach((cb) => cb(runId));
  }

  protected serverAddress(): string | null {
    return this.p.address.server;
  }

  /** Called when the panel is shown for the first time: reads the account and starts following tasks. */
  boot(): void {
    if (this.booted) return;
    this.booted = true;
    if (!this.hasToken()) return;
    void this.refreshAccount();
    this.watchTasks();
  }

  private forgetSession(): void {
    this.client = null;
    this.processes = [];
    this.featuresAt = 0;
    this.tasks.stop();
    this.chats.stopAll();
  }

  /** Another window signed in or out, or renewed the token. */
  async storageChanged(): Promise<void> {
    // the sign in of this window writes the token itself
    if (this.signing) return;
    const hadToken = this.hasToken();
    const token = await this.p.vault.reload();
    if (!token && this.account) {
      this.forgetSession();
      this.remember(null);
      this.broadcast();
    } else if (token && !hadToken && !this.account) {
      // only a sign in counts: reacting to every renewal would make two windows renew in turns without an end
      this.forgetSession();
      await this.refreshAccount();
      if (this.booted) this.watchTasks();
    }
  }

  /** The address in the VS Code settings changed. */
  async serverChanged(): Promise<void> {
    const next = normalizeServer(this.vs.server());
    if (next === this.p.address.server) return this.broadcast();
    this.abort?.abort();
    this.forgetSession();
    this.account = null;
    this.p.address.server = next;
    if (await this.p.vault.reload()) {
      await this.refreshAccount();
      if (this.booted) this.watchTasks();
    } else {
      this.remember(null);
      this.broadcast();
    }
  }

  private async discoverAny(typed: string): Promise<{ server: string; meta: Metadata }> {
    const [server, root] = serverCandidates(typed);
    try {
      return { server: server as string, meta: await discover(server as string, this.vs.fetchFn) };
    } catch (err) {
      // an address copied from an XBPM page answers with that page, so the root of the site is worth a try
      if (!root || !(err instanceof AppError) || err.code !== "notXbpm") throw err;
    }
    return { server: root, meta: await discover(root, this.vs.fetchFn) };
  }

  signIn = async (raw: string): Promise<Result<Account>> => {
    const typed = normalizeServer(raw);
    if (!typed) return fail(new AppError("server"));
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    this.signing = true;
    this.broadcast();
    try {
      const { server, meta } = await this.discoverAny(typed);
      const tokens = await login(meta, {
        openExternal: async (url) => void (await this.vs.openExternal(url)),
        lang: this.p.settings.get().lang,
        fetchFn: this.vs.fetchFn,
        signal: abort.signal,
        clientId: VSCODE_CLIENT_ID,
      });
      this.forgetSession();
      this.account = null;
      // set before the settings, so the change event of VS Code finds nothing new
      this.p.address.server = server;
      await this.vs.setServer(server);
      const account = await this.accept(meta, tokens);
      this.watchTasks();
      return ok(account);
    } catch (err) {
      return fail(err);
    } finally {
      if (this.abort === abort) {
        this.abort = null;
        this.signing = false;
      }
      this.broadcast();
    }
  };

  cancelSignIn = async (): Promise<void> => {
    this.abort?.abort();
  };

  /** Notifications about new tasks come with the tasks stage (they must show in one window only). */
  protected override tasksArrived(_tasks: OpenTask[], _first: boolean): void {}

  setShortcut = async () => ok(this.state());

  dispose(): void {
    this.abort?.abort();
    this.tracker.dispose();
    this.tasks.stop();
    this.chats.stopAll();
  }
}
