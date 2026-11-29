/**
 * Text that looks like a credential: API keys and tokens by their known prefixes, private keys, and `password = …`
 * style assignments. Used before memory leaves the machine-local folder (sharing with the team, importing) and before
 * sync sends a file. It is a net for mistakes, not a scanner: a hit asks the user to look, it never blocks for good.
 *
 * Code and docs name secrets all the time without holding one (`apiKey: process.env.API_KEY`, `password: string;`,
 * `postgres://user:pass@host`), so an assignment whose value points somewhere else, or is a stand-in, is not a hit.
 */
interface Pattern {
  label: string;
  pattern: RegExp;
  /** Whether a match is a reference or a stand-in rather than a secret. */
  harmless?: (match: RegExpExecArray, text: string) => boolean;
}

/** Values people write in examples instead of a real one: `YOUR_KEY`, `sk_live_abc123`, `<token>`, `changeme`. */
const STAND_IN = /your|example|placeholder|changeme|change-me|dummy|sample|fake|redacted|xxxx|\*\*\*|•|abc123|12345|\.\.\.|dev-key|local-dev|test-key|0{8,}/i;
/** A value that is only a word for a secret, maybe numbered: `secret`, `password1`, `dbpass`, `mypassword`, `secret123`. */
const WORD_FOR_SECRET = /^(?:my|db|the)?(?:secret|password|passwd|pass|pwd|token|key|apikey)\d{0,3}$/i;

function standIn(value: string): boolean {
  return STAND_IN.test(value) || WORD_FOR_SECRET.test(value);
}

/**
 * Whether an unquoted value is code that reads the secret from elsewhere: a member or call (`process.env.KEY`,
 * `os.environ.get(`, `env.API_KEY`), a variable handed on (`SECRET,`, `secret}))`), an environment variable's name
 * (`TURNSTILE_SECRET`), or a type (`string;`).
 */
function codeReference(value: string): boolean {
  if (/^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$]|\(|\[)/.test(value)) return true;
  if (/^[A-Za-z_$][\w$]*!?[,;)}\]]/.test(value)) return true;
  if (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value)) return true;
  return /^(?:string|number|boolean|unknown|any|never|object|undefined|null|Secret\w*|Buffer|Uint8Array|ArrayBuffer|CryptoKey)\b/.test(value);
}

const PATTERNS: readonly Pattern[] = [
  { label: 'an Anthropic API key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { label: 'an OpenAI API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { label: 'a GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { label: 'an AWS access key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { label: 'a Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { label: 'a Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { label: 'a Stripe key', pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}/g },
  { label: 'an npm token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { label: 'a private key', pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g },
  { label: 'a JSON web token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  {
    label: 'a password or token',
    // Group 1: the quote the value opens with (none: code or a bare config value); group 2: the value.
    pattern: /(?:\b|(?<=_))(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*(["'`]?)(?![<{$[])([^\s"'`]{6,})/gi,
    harmless: (m, text) => {
      const [, quote, value] = m as unknown as [string, string, string];
      if (standIn(value)) return true;
      if (quote) return false;
      if (codeReference(value)) return true;
      // Prose, not a setting: `Set secret: wrangler secret put …`, `fetch-secret: unknown arg`.
      return /^[a-z]+$/.test(value) && /^ +[a-z]/.test(text.slice(m.index + m[0].length));
    },
  },
  {
    label: 'credentials in a URL',
    // Group 1: the user; group 2: the password.
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/([^\s/:@]+):([^\s/@]{3,})@/gi,
    harmless: (m) => {
      const [, user, password] = m as unknown as [string, string, string];
      return /^[$<{[]/.test(password) || /^[$<{[]/.test(user) || standIn(password);
    },
  },
];

/** One place in a text that looks like a secret. */
export interface SecretHit {
  label: string;
  /** 1-based. */
  line: number;
  /** What matched, with the secret itself cut to its first characters. */
  excerpt: string;
}

/** The match with its value hidden after a few characters, so the hit can be shown without showing the secret. */
function masked(match: string, value: string | undefined): string {
  const secret = value ?? match;
  const kept = secret.slice(0, Math.min(4, Math.floor(secret.length / 3)));
  const shown = match.replace(secret, `${kept}•••`);
  return shown.length > 80 ? `${shown.slice(0, 80)}…` : shown;
}

/** Every place in `text` that looks like a secret, in the order of the patterns. */
export function findSecretHits(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const { label, pattern, harmless } of PATTERNS) {
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
      if (harmless?.(m, text)) continue;
      const line = text.slice(0, m.index).split('\n').length;
      // The value is the last group the pattern has (the password, the token); the whole match for a keyed token.
      hits.push({ label, line, excerpt: masked(m[0], m.length > 1 ? m[m.length - 1] : undefined) });
    }
  }
  return hits;
}

/** What in `text` looks like a secret, one label per kind found (empty when nothing does). */
export function findSecrets(text: string): string[] {
  return [...new Set(findSecretHits(text).map((h) => h.label))];
}
