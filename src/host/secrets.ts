/** Files and texts that must not leave the computer without a clear yes. */

const NAMES = [
  /^\.env(\..+)?$/,
  /\.env$/,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|p8|asc|gpg|ovpn|tfvars|tfstate)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)$/,
  /^(\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|\.htpasswd|\.pgpass|\.dockercfg|\.vault_pass)$/,
  /^(credentials|secrets?)(\.(json|ya?ml|toml|ini|txt|properties|xml|env))?$/,
  /^(service[-_]?account|client[-_]secret).*\.json$/,
];
/** Templates that are kept in repositories on purpose. */
const TEMPLATES = /\.(example|sample|template|dist)$/;

export function isSensitiveName(name: string): boolean {
  const n = name.toLowerCase();
  return !TEMPLATES.test(n) && NAMES.some((re) => re.test(n));
}

/** Only shapes that are hardly ever anything else: a warning shown too often is clicked away without reading. */
const KEYS: [string, RegExp][] = [
  ["PRIVATE KEY", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,80}/g],
  ["AWS", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["GitHub", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ["GitLab", /\bglpat-[A-Za-z0-9_-]{20,}/g],
  ["Slack", /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g],
  ["Google", /\bAIza[A-Za-z0-9_-]{35}/g],
  ["Stripe", /\b[sr]k_live_[A-Za-z0-9]{16,}/g],
  ["sk-", /\bsk-[A-Za-z0-9_-]{24,}/g],
  ["npm", /\bnpm_[A-Za-z0-9]{36}\b/g],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
];

export interface FoundKey {
  what: string;
  value: string;
}

export function findKeys(text: string): FoundKey[] {
  return KEYS.flatMap(([what, re]) => [...text.matchAll(re)].map((m) => ({ what, value: m[0] })));
}
