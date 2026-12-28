import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { PickableFile } from "@desktop/main/remoteBridge";
import { systemLang, translate } from "@shared/i18n";
import { VsCodeBridge, type VsHost } from "./bridge";
import { html } from "./html";
import { Surfaces, type Surface } from "./surfaces";

const VIEW = "xbpm.panel";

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

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const surfaces = new Surfaces();
  const config = () => vscode.workspace.getConfiguration("xbpm");
  const lang = () => systemLang(vscode.env.language);
  let panel: vscode.WebviewPanel | null = null;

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
    notify: (title, onClick) => {
      const show = translate(lang(), "vsc.show");
      void vscode.window.showInformationMessage(`XBPM: ${title}`, show).then((picked) => {
        if (picked !== show) return;
        if (!surfaces.reveal()) void open();
        onClick();
      });
    },
  };

  const bridge = await VsCodeBridge.create(vs);
  surfaces.follow(bridge);

  const dist = vscode.Uri.joinPath(context.extensionUri, "dist");
  const attach = (webview: vscode.Webview, surface: Omit<Surface, "post">, kind: "sidebar" | "editor"): (() => void) => {
    webview.options = { enableScripts: true, localResourceRoots: [dist] };
    const own: Surface = { ...surface, post: (message) => void webview.postMessage(message) };
    const remove = surfaces.add(own);
    const listening = webview.onDidReceiveMessage((raw) => void surfaces.receive(bridge, own, raw));
    webview.html = html({
      source: webview.cspSource,
      script: webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.js")).toString(),
      style: webview.asWebviewUri(vscode.Uri.joinPath(dist, "webview.css")).toString(),
      nonce: randomBytes(16).toString("base64"),
      surface: kind,
      lang: lang(),
    });
    bridge.boot();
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

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  status.text = "XBPM";
  status.command = "xbpm.open";
  status.name = "XBPM";
  status.show();

  context.subscriptions.push(
    status,
    { dispose: () => bridge.dispose() },
    vscode.commands.registerCommand("xbpm.open", open),
    vscode.commands.registerCommand("xbpm.openInEditor", () => {
      openPanel(COLUMNS[config().get<string>("openIn", "sidebar")] ?? vscode.ViewColumn.Active);
    }),
    vscode.window.registerWebviewViewProvider(
      VIEW,
      {
        resolveWebviewView(view) {
          const detach = attach(view.webview, { visible: () => view.visible, reveal: () => view.show() }, "sidebar");
          view.onDidDispose(detach);
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    context.secrets.onDidChange((e) => {
      if (e.key.startsWith("xbpm.token:")) void bridge.storageChanged();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("xbpm.server")) void bridge.serverChanged();
    }),
  );
}

export function deactivate(): void {}
