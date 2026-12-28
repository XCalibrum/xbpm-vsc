import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VsHost } from "../src/host/bridge";
import type { Secrets } from "../src/host/tokenStore";

export const SERVER = "https://xbpm.example.com";

const META = {
  issuer: SERVER,
  authorization_endpoint: `${SERVER}/oauth/authorize`,
  token_endpoint: `${SERVER}/api/ext/oauth/token`,
  revocation_endpoint: `${SERVER}/api/ext/oauth/revoke`,
  scopes_supported: ["processes.read", "runs.start", "runs.read", "tasks.read", "agents.chat"],
  code_challenge_methods_supported: ["S256"],
};

export const PROCESS = { id: "p1", name: "Streszczenie", description: "", input_key: "tekst", show_result: true, inputs: [] };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** XBPM in memory: one grant, a rotated refresh token, a reused one takes the grant away. */
export class FakeXbpm {
  refresh: string | null = null;
  private serial = 0;
  reused = 0;
  revoked: string[] = [];
  started: unknown[] = [];
  /** Names of the files that reached XBPM. */
  uploaded: string[] = [];
  features: Record<string, boolean> = { tasks: false, files: false };
  tasks: unknown[] = [];
  run: Record<string, unknown> = { status: "succeeded", result: "Krótko i na temat.", artifacts: [] };
  forms: URLSearchParams[] = [];
  /** Lifetime of an access token in seconds: under a minute means every call renews. */
  expiresIn = 900;

  private issue(): Response {
    this.serial++;
    this.refresh = `r${this.serial}`;
    return json({ access_token: `a${this.serial}`, refresh_token: this.refresh, expires_in: this.expiresIn });
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    // the loopback address of the sign in is a real server
    if (url.hostname === "127.0.0.1") return fetch(input, init);
    const path = url.pathname;
    if (path === "/.well-known/oauth-authorization-server") return json(META);
    if (path === "/api/ext/oauth/token") {
      const form = new URLSearchParams(String(init?.body));
      this.forms.push(form);
      await sleep(5);
      if (form.get("grant_type") === "authorization_code") return this.issue();
      if (form.get("refresh_token") !== this.refresh) {
        this.reused++;
        this.refresh = null;
        return json({ error: "invalid_grant" }, 400);
      }
      return this.issue();
    }
    if (path === "/api/ext/oauth/revoke") {
      this.revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? "");
      return json({});
    }
    if (path === "/api/ext/v1/me") return json({ username: "jkowalski", display_name: "Jan Kowalski", features: this.features, language: "pl" });
    if (path === "/api/ext/v1/processes") return json({ items: [PROCESS] });
    if (path === "/api/ext/v1/tasks") return json({ items: this.tasks });
    if (path === "/api/ext/v1/files") {
      const file = (init?.body as FormData).get("file") as File;
      this.uploaded.push(file.name);
      return json({ id: `f${this.uploaded.length}`, name: file.name, content_type: file.type, size: file.size }, 201);
    }
    if (path === "/api/ext/v1/runs/run1/artifacts/a1") return new Response("tre\u015b\u0107");
    if (path === "/api/ext/v1/tasks/stream") return json({}, 404);
    const brief = { id: "run1", process_id: "p1", name: "Streszczenie", status: "running", summary: null, waiting_for_human: false, error: null, created_at: "", finished_at: null, url: `${SERVER}/runs/run1` };
    if (path === "/api/ext/v1/runs") {
      this.started.push(JSON.parse(String(init?.body)));
      return json(brief, 201);
    }
    if (path === "/api/ext/v1/runs/run1") return json({ ...brief, ...this.run });
    return json({ error: { code: "not_found" } }, 404);
  };
}

/** `SecretStorage` of several windows: a change reaches the other ones only after a while. */
export class FakeSecretStorage {
  private readonly views: Map<string, string>[] = [];
  readonly latest = new Map<string, string>();

  constructor(private readonly delayMs = 0) {}

  window(): Secrets {
    const view = new Map(this.latest);
    this.views.push(view);
    const spread = (change: (m: Map<string, string>) => void) => {
      change(this.latest);
      change(view);
      for (const other of this.views) if (other !== view) setTimeout(() => change(other), this.delayMs);
    };
    return {
      get: async (key) => view.get(key),
      store: async (key, value) => spread((m) => m.set(key, value)),
      delete: async (key) => spread((m) => m.delete(key)),
    };
  }
}

export const tempDir = (): string => mkdtempSync(join(tmpdir(), "xbpm-vsc-"));

export interface FakeHost extends VsHost {
  opened: string[];
  screens: string[];
  notified: string[];
  clipboard: string;
  address: string;
  /** Questions asked, and what the person answers. */
  asked: string[];
  agree: boolean;
}

/** VS Code for the bridge. The "browser" agrees at once and comes back to the loopback address. */
export function fakeHost(xbpm: FakeXbpm, secrets: Secrets, storageDir: string, address = ""): FakeHost {
  const host: FakeHost = {
    version: "0.1.0",
    language: "pl",
    fetchFn: xbpm.fetch,
    secrets,
    storageDir,
    opened: [],
    screens: [],
    notified: [],
    clipboard: "",
    address,
    asked: [],
    agree: true,
    confirm: async (message) => {
      host.asked.push(message);
      return host.agree;
    },
    server: () => host.address,
    setServer: async (server) => void (host.address = server),
    openExternal: (url) => {
      host.opened.push(url);
      const asked = new URL(url);
      if (!asked.searchParams.has("redirect_uri")) return;
      const back = new URL(asked.searchParams.get("redirect_uri")!);
      back.search = new URLSearchParams({ code: "c1", state: asked.searchParams.get("state")! }).toString();
      void fetch(back).then((r) => r.text());
    },
    go: (hash) => void host.screens.push(hash),
    focused: () => true,
    turn: () => 0,
    copy: async (text) => void (host.clipboard = text),
    pickFiles: async () => [],
    notify: (title) => void host.notified.push(title),
  };
  return host;
}
