export interface Page {
  /** `webview.cspSource`. */
  source: string;
  script: string;
  style: string;
  nonce: string;
  /** Where the page is shown, its colours follow that place. */
  surface: "sidebar" | "editor";
  lang: string;
}

/** Only the two files of the extension run. The page talks to no address: the network is in the extension host. */
export function policy(source: string, nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src ${source} 'unsafe-inline'`,
    `img-src ${source} data: blob:`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

export function html(p: Page): string {
  return `<!doctype html>
<html lang="${p.lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(p.source, p.nonce)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${p.style}">
<title>XBPM</title>
</head>
<body data-surface="${p.surface}">
<div id="root"></div>
<script nonce="${p.nonce}" src="${p.script}"></script>
</body>
</html>`;
}
