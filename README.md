# XBPM for VS Code

[XBPM](https://github.com/XCalibrum/abpm) next to your chats in VS Code: send code to a process, read the result and
put it back.
The panel looks and works like [XBPM Desktop](https://github.com/XCalibrum/xbpm-desktop).

Polski opis: [README.pl.md](README.pl.md).

**Requires VS Code 1.106 or newer and XBPM 0.5.9 or newer.**

## Install

In VS Code open **Extensions**, search for **XBPM** by **calibrum** and click **Install**, or start from the
[Marketplace](https://marketplace.visualstudio.com/items?itemName=calibrum.xbpm-vsc). Without access to the Marketplace take the VSIX from the
[releases](https://github.com/XCalibrum/xbpm-vsc/releases/latest) and choose **Install from VSIX**.

## Use

1. Click the **XBPM** tab in the right side bar (you can drag it elsewhere), or the **XBPM** button on the status bar.
2. Click **Open settings**, type the address of your XBPM and click **Sign in**. Your browser asks you to sign in and
   agree, then you come back to VS Code.
3. Type a text or take it from the editor, choose a process, look at what goes out and click **Run**.

![The form of a process with a method taken from the editor and the summary of what goes to XBPM](docs/en-form.png)

**Text from the editor.** Every text field has **From the editor**: the selection, the method or the class under the
cursor, the whole file, a name, the path or the list of open tabs. Files and tabs also go as attachments. The same is in
the menu of the editor, the explorer and the tabs (**XBPM**), in the command palette, and under `Ctrl+K X` (`Cmd+K X`).
Methods and classes need an extension that knows the language, the selection and the whole file always work.

**The result.** Copy it, open it in a tab, compare it with the text you sent or insert it in its place. When the result
has exactly one block of code, only the code is compared and inserted. Below it are the files and the steps of the run.

![The result of a run compared with the text that was sent](docs/en-result.png)

**The rest of XBPM Desktop.** Tasks, chats with agents, remotes of the Pilot add-on and the history. The status bar shows
how many tasks wait for you and whether something runs. A new task is announced once, however many windows you have open.

**Pinned actions.** In the settings of the panel, on the **Actions** tab, pin a process together with what it takes from
the editor and the file types. The action shows in the light bulb (`Ctrl+.`) and under **XBPM: Run a pinned action**, and
if you turn it on, above classes and methods.

Processes are the ones made available in the desktop app. The setting **XBPM: Open In** chooses where the **XBPM: Open**
command shows the panel: the side bar, an editor tab beside, or the first, second or third column.

## Security

- Nothing goes out by itself. Before a start with anything taken from the editor you see the address, the texts and the
  files with their sizes. Attachments stay on your computer until you click **Run** or **Send**.
- A text over the limit of XBPM is never cut. You can shorten it or attach it as a file.
- Files such as `.env` or private keys, and texts with something that looks like a token, ask before they are used. It is
  a check of names and known patterns, it does not find every secret.
- **Insert** works only when the document has not changed since the start.
- The sign in is OAuth 2.0 with PKCE and a one time address on `127.0.0.1`. The refresh token is in the VS Code secret
  storage, kept apart for each server.
- The server address and the lines above classes are user settings, and pinned actions are kept by the extension. A
  repository you open cannot change any of them.
- The windows are drawn in a webview that connects to no address. All calls go from the extension host. When you are
  signed in, it asks your XBPM about new tasks every minute (you can turn it off in the settings of the panel).
- With remote development (SSH, WSL, containers) the extension runs on your computer.
- Settings, pinned actions and the history of runs (typed texts and results) are plain files in the storage folder of the
  extension.

## Build

Clone [xbpm-desktop](https://github.com/XCalibrum/xbpm-desktop) next to this repository (the commit is pinned in
`desktop.json`), or point `XBPM_DESKTOP_DIR` at it. No install is needed there.

```sh
npm ci
npm test
npm run lint
npm run package   # dist/xbpm-vsc.vsix
code --install-extension dist/xbpm-vsc.vsix
```

## Release

Set the version in `package.json` and `CHANGELOG.md`, then push the tag `vX.Y.Z`. GitHub Actions tests, builds and
publishes the VSIX with its SHA-256 sum and build provenance. Publishing in the Marketplace uses Trusted Publishing (no
stored token) and starts only when the repository variable `MARKETPLACE_PUBLISH` is `true`.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
