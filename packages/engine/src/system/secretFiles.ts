import { findSecrets } from '../memory/secrets.ts';

/**
 * Files that usually hold secrets, by their name and folder: `.env` files, private keys and what tools keep their logins
 * in. For what may leave this computer (a project's files on a phone or another computer, `remote/projectFiles.ts`):
 * git tracking one, or no git at all, doesn't make it safe. It errs on refusing; names compare without regard to case, as
 * macOS and Windows do.
 */

/** Folders of keys and logins: nothing in them leaves, whatever its name. `.git` too: its config can hold a token. */
const SECRET_FOLDERS = new Set(['.git', '.ssh', '.gnupg', '.aws', '.azure', '.gcloud', '.kube']);

/** `.env.example`, `credentials.sample.json`: what a project shares so people know what to fill in. */
const EXAMPLE = /(?:^|[.\-_])(?:example|sample|template|dist)(?:[.\-_]|$)/;

/** Environment files and credential files, unless they are an example. */
const CREDENTIALS: readonly RegExp[] = [
  // `.env`, `.env.local`, `prod.env`, direnv's `.envrc`, Wrangler's `.dev.vars`.
  /^\.env(?:$|[.\-_])/, /\.env$/, /^\.envrc(?:$|\.)/, /^\.dev\.vars(?:$|\.)/,
  // `credentials`, `.credentials.json`, `google-credentials.json`, `secrets.prod.yaml`. Only data: `credentials.ts` is code.
  /(?:credentials?|secrets?)(?![a-z])(?:[^.]*|.*\.(?:json|jsonc|ya?ml|toml|ini|xml|txt|csv|cfg|conf|config|properties|plist|enc|db|sqlite))$/,
  /^client_secret.*\.json$/, /^service[-_]?account.*\.json$/, /^auth\.json$/, /^kubeconfig(?:$|\.)/, /^wp-config\.php$/, /^local\.settings\.json$/,
  /\.tfvars(?:\.json)?$/, /\.tfstate(?:$|\.)/,
  /^\.(?:npmrc|pypirc|netrc|pgpass|my\.cnf|git-credentials|htpasswd|dockercfg|vault-token|vault[-_]pass.*|claude\.json|s3cfg|boto)$/, /^_netrc$/,
  /^\..*_history$/,
];

/** Private keys and key stores, always. The public half (`id_ed25519.pub`) is fine. */
const KEYS: readonly RegExp[] = [/^id_(?:rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)/, /\.(?:pem|key|p8|p12|pfx|jks|keystore|ppk|agekey|kdbx)$/];

/** Whether the file at `path` (with `/` or `\`) usually holds secrets, or is in a folder that does. */
export function usuallySecret(path: string): boolean {
  const parts = path.toLowerCase().split(/[\\/]/);
  // Windows opens `.env.` and `.env ` as `.env`.
  const name = (parts.pop() ?? '').replace(/[. ]+$/, '');
  if (parts.some((part) => SECRET_FOLDERS.has(part)) || SECRET_FOLDERS.has(name)) return true;
  if (name === 'config.json' && parts.at(-1) === '.docker') return true;
  return KEYS.some((key) => key.test(name)) || (CREDENTIALS.some((pattern) => pattern.test(name)) && !EXAMPLE.test(name));
}

/** Whether the start of a file holds a private key, whatever the file is called. */
export function holdsPrivateKey(start: string): boolean {
  return /-----BEGIN PGP PRIVATE KEY BLOCK-----|^PuTTY-User-Key-File-/.test(start) || findSecrets(start).includes('a private key');
}
