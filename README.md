# XBPM for VS Code

[XBPM](https://github.com/XCalibrum/abpm) next to your chats in VS Code: sign in, run a process and read its result.
The panel looks and works like [XBPM Desktop](https://github.com/XCalibrum/xbpm-desktop).

Polski opis: [README.pl.md](README.pl.md).

**Requires VS Code 1.106 or newer and an XBPM that knows the `xbpm-vscode` client. Not released yet.**

## Use

1. Click the **XBPM** tab in the right side bar (you can drag it elsewhere), or the **XBPM** button on the status bar.
2. Click **Open settings**, type the address of your XBPM and click **Sign in**. Your browser asks you to sign in and
   agree, then you come back to VS Code.
3. Type a text, choose a process, fill in its form if it has one and read the result.

Processes are the ones made available in the desktop app. The setting **XBPM: Open In** chooses where the **XBPM: Open**
command shows the panel: the side bar, an editor tab beside, or the first, second or third column.

## Security

- The sign in is OAuth 2.0 with PKCE and a one time address on `127.0.0.1`. The refresh token is in the VS Code secret
  storage, kept apart for each server.
- The server address is a user setting. A repository you open cannot change it.
- The windows are drawn in a webview that connects to no address. All calls go from the extension host.
- With remote development (SSH, WSL, containers) the extension runs on your computer.
- Settings and the history of runs (typed texts and results) are plain files in the storage folder of the extension.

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

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
