import { randomBytes, randomUUID } from "node:crypto";
import * as vscode from "vscode";
import type { PickableFile } from "@desktop/main/remoteBridge";
import { systemLang, translate } from "@shared/i18n";
import type { AppState, Lang } from "@shared/types";
import { chars, MAX_TEXT, type Insertion } from "../shared/editor";
import { say } from "../shared/texts";
import { VsCodeBridge, type VsHost } from "./bridge";
import type { Services } from "./dispatch";
import { EditorService, tooLong } from "./editorService";
import { html } from "./html";
import { LastWindow } from "./once";
import { statusOf } from "./status";
import { Surfaces, type Surface } from "./surfaces";
import { VsCodeEditor } from "./vscodeEditor";

const VIEW = "xbpm.panel";
/** Longer than the time between two questions about tasks, so the window used last always has its turn first. */
const OTHERS_WAIT_MS = 65_000;

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };

async function pickFiles(): Promise<PickableFile[]> {
  const uris = (await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false })) ?? [];
  return Promise.all(
    uris.map(async (uri) => {
      const name = uri.path.slice(uri.path.lastIndexOf("/") + 1);
      return {
        name,
        type: IMAGE_TYPES[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "",
        size: (await vscode.workspace.fs.stat(uri)).size,
        arrayBuffer: async () => new Uint8Array(await vscode.workspace.fs.readFile(uri)).buffer as ArrayBuffer,
      };
    }),
  );
}

/**
 * VS Code encodes a `Uri` again when it opens it and turns a `+` of the query into a literal plus, which would break
 * the list of scopes of the sign in. A space written as `%20` survives.
 */
function openExternal(url: string): Thenable<boolean> {
  return vscode.env.openExternal(vscode.Uri.parse(url.replace(/\+/g, "%20"), true));
}

/**
 * Everything VS Code asks for is registered before the first wait. The view may be on screen before the extension
 * starts, and a slow secret storage must not leave it empty: the page is drawn at once and its questions wait.
 */
export function activate(context: vscode.ExtensionContext): void {
  const surfaces = new Surfaces();
  const config = () => vscode.workspace.getConfiguration("xbpm");
  let bridge: VsCodeBridge | null = null;
  const lang = (): Lang => bridge?.lang() ?? systemLang(vscode.env.language);
  let panel: vscode.WebviewPanel | null = null;
  let view: vscode.WebviewView | null = null;
  const lastWindow = new LastWindow(context.globalStorageUri.fsPath, randomUUID());
  if (vscode.window.state.focused) lastWindow.used();

  const vs: VsHost = {
    version: String(context.extension.packageJSON.version),
    language: vscode.env.language,
    fetchFn: (input, init) => fetch(input, init),
    secrets: context.secrets,
    storageDir: context.globalStorageUri.fsPath,
    // only the value of the user: a repository must not point the extension at another server
    server: () => config().inspect<string>("server")?.globalValue ?? "",
    setServer: (server) => config().update("server", server, vscode.ConfigurationTarget.Global),
    openExternal,
    go: (hash) => surfaces.go(hash),
    focused: () => vscode.window.state.focused && surfaces.visible,
    copy: (text) => vscode.env.clipboard.writeText(text),
    pickFiles,
    turn: () => (lastWindow.isOwn() ? 0 : OTHERS_WAIT_MS),
    confirm: async (message, yes) => (await vscode.window.showWarningMessage(message, { modal: true }, yes)) === yes,
    notify: (title, onClick) => {
      const show = translate(lang(), "vsc.show");
      void vscode.window.showInformationMessage(`XBPM: ${title}`, show).then((picked) => {
        if (picked !== show) return;
        if (!surfaces.reveal()) void open();
        onClick();
      });
    },
  };

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  status.text = "XBPM";
  status.command = "xbpm.open";
  status.name = "XBPM";
  status.show();

  /** What waits for the person and what runs, seen with the panel closed. */
  function showStatus(state: AppState): void {
    const now = statusOf(state);
    status.text = now.text;
    status.tooltip = now.tooltip;
    if (view) view.badge = now.tasks ? { value: now.tasks, tooltip: now.tooltip } : undefined;
  }

  const documents = new VsCodeEditor(lang);
  const start = async (): Promise<Services & { bridge: VsCodeBridge; editor: EditorService }> => {
    const made = await VsCodeBridge.create(vs);
    const editor = new EditorService(documents, made, made.consent, lang);
    made.onStarted = (runId, texts, files) => editor.started(runId, texts, files);
    bridge = made;
    surfaces.follow(made);
    made.onState(showStatus);
    showStatus(made.now());
    made.boot();
    return { bridge: made, editor };
  };
  const services = start();

  const dist = vscode.Uri.joinPath(context.extensionUri, "dist");
  const attach = (webview: vscode.Webview, surface: Omit<Surface, "post">, kind: "sidebar" | "editor"): (() => void) => {
    webview.options = { enableScripts: true, localResourceRoots: [dist] };
    const own: Surface = { ...surface, post: (message) => void webview.postMessage(message) };
    const remove = surfaces.add(own);
    const listening = webview.onDidReceiveMessage((raw) => void surfaces.receive(services, own, raw));
    webview.html = html({
      source: webview.cspSource,
      script: webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.js")).toString(),
      style: webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.css")).toString(),
      nonce: randomBytes(16).toString("base64"),
      surface: kind,
      lang: lang(),
    });
    return () => {
      listening.dispose();
      remove();
    };
  };

  const openPanel = (column: vscode.ViewColumn) => {
    if (panel) {
      panel.reveal(column === vscode.ViewColumn.Beside ? undefined : column);
      return;
    }
    const created = vscode.window.createWebviewPanel("xbpm.editor", "XBPM", column, { retainContextWhenHidden: true });
    created.iconPath = vscode.Uri.joinPath(context.extensionUri, "media", "icon.png");
    const detach = attach(created.webview, { visible: () => created.visible, reveal: () => created.reveal() }, "editor");
    created.onDidDispose(() => {
      detach();
      panel = null;
    });
    panel = created;
  };

  const COLUMNS: Record<string, vscode.ViewColumn> = {
    beside: vscode.ViewColumn.Beside,
    column1: vscode.ViewColumn.One,
    column2: vscode.ViewColumn.Two,
    column3: vscode.ViewColumn.Three,
  };

  async function open(): Promise<void> {
    const column = COLUMNS[config().get<string>("openIn", "sidebar")];
    if (column === undefined) await vscode.commands.executeCommand(`${VIEW}.focus`);
    else openPanel(column);
  }

  /** Shows the panel and hands it something to take. */
  async function hand(what: "insert" | "form"): Promise<void> {
    if (surfaces.visible) surfaces.reveal();
    else await open();
    surfaces.nudge(what);
  }

  async function insert(value: Insertion): Promise<void> {
    (await services).editor.send(value);
    await hand("insert");
  }

  const refuse = (message: string) => void (message && vscode.window.showWarningMessage(`XBPM: ${message}`));

  /** Puts a text of the editor in the field in use. The first kind that is there wins. */
  async function sendText(kinds: string[], uri?: vscode.Uri): Promise<void> {
    const { editor } = await services;
    const doc = uri ? await documents.docAt(uri.toString()) : documents.current();
    if (!doc) return refuse(uri ? say(lang())("src.unreadable", { name: vscode.workspace.asRelativePath(uri) }) : say(lang())("src.noEditor"));
    let last = "";
    for (const kind of kinds) {
      const taken = await editor.take(kind, doc);
      if (!taken.ok) {
        last = taken.message;
        if (!last) return; // the person said no
        continue;
      }
      if (!tooLong(taken.value.text)) return insert({ source: taken.value });
      const t = say(lang());
      const yes = t("src.asFile");
      const long = t("src.tooLong", { count: chars(taken.value.text), max: MAX_TEXT });
      if ((await vscode.window.showWarningMessage(`XBPM: ${long}`, yes)) !== yes) return;
      const file = await editor.takeFile(kind, doc);
      return file.ok ? insert({ files: file.value }) : refuse(file.message);
    }
    refuse(last);
  }

  /** Files of the explorer, of a tab, or the file of the editor. */
  async function sendFiles(uri?: vscode.Uri, all?: vscode.Uri[]): Promise<void> {
    const { editor } = await services;
    const chosen = Array.isArray(all) && all.length ? all : uri ? [uri] : [];
    const uris = chosen.filter((u) => u instanceof vscode.Uri).map((u) => u.toString());
    const now = documents.current();
    const files = await editor.takeFiles(uris.length ? uris : now ? [now.uri] : []);
    return files.ok ? insert({ files: files.value }) : refuse(files.message);
  }

  const command = (id: string, run: (...args: never[]) => unknown) => vscode.commands.registerCommand(id, run);
  const only = (uri: unknown) => (uri instanceof vscode.Uri ? uri : undefined);

  context.subscriptions.push(
    status,
    documents,
    { dispose: () => bridge?.dispose() },
    { dispose: () => lastWindow.closed() },
    vscode.window.onDidChangeWindowState((s) => s.focused && lastWindow.used()),
    command("xbpm.open", open),
    command("xbpm.openInEditor", () => openPanel(COLUMNS[config().get<string>("openIn", "sidebar")] ?? vscode.ViewColumn.Active)),
    command("xbpm.tasks", async () => {
      const made = (await services).bridge;
      if (!surfaces.reveal()) await open();
      made.openTasks();
    }),
    command("xbpm.send", () => sendText(["selection", "method", "class"])),
    command("xbpm.sendSelection", () => sendText(["selection"])),
    command("xbpm.sendMethod", () => sendText(["method"])),
    command("xbpm.sendClass", () => sendText(["class"])),
    command("xbpm.sendFile", (uri: unknown) => sendText(["file"], only(uri))),
    command("xbpm.sendPath", (uri: unknown) => {
      const from = only(uri);
      if (!from) return sendText(["path"]);
      // a picture or a folder has a path too, so the file is not opened
      const path = vscode.workspace.asRelativePath(from);
      return insert({ source: { id: randomUUID(), kind: "path", text: path, path, detail: path, language: "", lines: null } });
    }),
    command("xbpm.sendTabs", () => sendText(["tabs"])),
    command("xbpm.attach", (uri: unknown, all: unknown) => sendFiles(only(uri), all as vscode.Uri[])),
    vscode.window.registerWebviewViewProvider(
      VIEW,
      {
        resolveWebviewView(shown) {
          const detach = attach(shown.webview, { visible: () => shown.visible, reveal: () => shown.show() }, "sidebar");
          view = shown;
          if (bridge) showStatus(bridge.now());
          shown.onDidDispose(() => {
            detach();
            if (view === shown) view = null;
          });
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    context.secrets.onDidChange((e) => {
      if (e.key.startsWith("xbpm.token:")) void bridge?.storageChanged();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("xbpm.server")) void bridge?.serverChanged();
    }),
  );
}

export function deactivate(): void {}
