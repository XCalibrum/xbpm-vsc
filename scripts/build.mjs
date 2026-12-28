// Builds dist/extension.js (the extension host) and dist/webview.js + webview.css (the windows of XBPM Desktop).
// The sources of the windows and of the shared logic come from ../xbpm-desktop (or XBPM_DESKTOP_DIR), nothing is
// copied into this repository.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { followVsCodeTheme } from "./theme.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const desktop = resolve(process.env.XBPM_DESKTOP_DIR ?? resolve(root, "../xbpm-desktop"));
const src = resolve(desktop, "src");

if (!existsSync(resolve(src, "main/remoteBridge.ts"))) {
  console.error(`Brak źródeł XBPM Desktop w ${desktop}. Sklonuj xbpm-desktop obok tego repozytorium.`);
  process.exit(1);
}

/** Says which XBPM Desktop goes into the build when it is not the pinned one. */
function checkPin() {
  const { commit } = JSON.parse(readFileSync(resolve(root, "desktop.json"), "utf8"));
  const git = (...args) => execFileSync("git", ["-C", desktop, ...args], { encoding: "utf8" }).trim();
  try {
    const head = git("rev-parse", "HEAD");
    const dirty = git("status", "--porcelain", "--", "src");
    if (head !== commit || dirty) console.warn(`Uwaga: xbpm-desktop to ${head.slice(0, 7)}${dirty ? " ze zmianami" : ""}, przypięty jest ${commit.slice(0, 7)} (desktop.json).`);
  } catch {
    console.warn("Uwaga: nie da się sprawdzić wersji xbpm-desktop (brak gita).");
  }
}

const alias = { "@desktop": src, "@shared": resolve(src, "shared") };

// files outside this repository use the packages installed here (one React, no install in xbpm-desktop needed)
const ownPackages = {
  name: "own-packages",
  setup(b) {
    b.onResolve({ filter: /^(react|react-dom|marked|dompurify)(\/.*)?$/ }, (args) =>
      args.pluginData === "own" ? undefined : b.resolve(args.path, { kind: args.kind, resolveDir: root, pluginData: "own" }),
    );
  },
};

const theme = {
  name: "vscode-theme",
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, (args) => ({ contents: followVsCodeTheme(readFileSync(args.path, "utf8")), loader: "css" }));
  },
};

checkPin();
rmSync(resolve(root, "dist"), { recursive: true, force: true });

const common = { bundle: true, alias, absWorkingDir: root, logLevel: "warning", legalComments: "eof", tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } } };

await build({
  ...common,
  entryPoints: ["src/host/extension.ts"],
  outfile: "dist/extension.js",
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  plugins: [ownPackages],
});

await build({
  ...common,
  entryPoints: { webview: "src/webview/main.tsx" },
  outdir: "dist",
  platform: "browser",
  format: "iife",
  target: "chrome128",
  minify: true,
  plugins: [theme, ownPackages],
  // the windows read the base address of the PWA for its icons, which VS Code never shows
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env.BASE_URL": '""', "import.meta.env.PROD": "false" },
});

console.log("Zbudowano dist/extension.js i dist/webview.js.");
