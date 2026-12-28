import { AppError } from "@desktop/main/errors";
import { login } from "@desktop/main/oauth";
import { discover, type Metadata } from "@desktop/main/oauthCore";
import { RemoteBridge, fail, ok, type BridgeHost, type PickableFile } from "@desktop/main/remoteBridge";
import { normalizeServer, serverCandidates } from "@desktop/main/server";
import { systemLang } from "@shared/i18n";
import type { Account, Lang, OpenTask, Result } from "@shared/types";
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
}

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
  }

  /** The token has to be read before the shared part asks for it. */
  static async create(vs: VsHost, lock?: SharedTokenOptions): Promise<VsCodeBridge> {
    const p = parts(vs, lock);
    await p.vault.reload();
    return new VsCodeBridge(vs, p);
  }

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
