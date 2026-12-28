import postcss from "postcss";

/**
 * The desktop windows choose their light or dark colours with `prefers-color-scheme` (the system). Inside VS Code the
 * colours follow the VS Code theme, which it tells with a class on `<body>`. This rewrites those media blocks into
 * rules under the body class. `:where()` adds no specificity, so the cascade of the original sheet stays as it was.
 */
const BODY = {
  light: "body:where(.vscode-light, .vscode-high-contrast-light)",
  dark: "body:where(.vscode-dark, .vscode-high-contrast:not(.vscode-high-contrast-light))",
};

export function scopeSelector(selector, scheme) {
  const body = BODY[scheme];
  const s = selector.trim();
  if (s === ":root" || s === "html") return body;
  if (/^body(?![\w-])/.test(s)) return body + s.slice("body".length);
  return `:where(${body}) ${s}`;
}

export function followVsCodeTheme(css) {
  const root = postcss.parse(css);
  root.walkAtRules("media", (at) => {
    const scheme = /^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/.exec(at.params.trim())?.[1];
    if (!scheme) return;
    at.walkRules((rule) => {
      rule.selectors = rule.selectors.map((s) => scopeSelector(s, scheme));
    });
    at.replaceWith(...at.nodes);
  });
  return root.toString();
}
