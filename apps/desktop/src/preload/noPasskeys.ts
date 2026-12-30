/**
 * Tells a page there are no passkeys here, and refuses at once, as when you cancel in a browser, the requests that can
 * never complete (docs/browser.md, Passkeys). Electron leaves those waiting. A request a USB security key can answer
 * goes to Chromium untouched. Only what the page asks decides: whether a key is plugged in is never looked at.
 *
 * Runs in the page's own world, as source (`executeInMainWorld`): it can use nothing from outside itself, and nothing
 * of the app's may be in it. Proxies, so the functions still look native to a page that checks.
 */
export function noPasskeys(): void {
  // Neither exists on a page without a secure address.
  if (!('PublicKeyCredential' in globalThis) || !('CredentialsContainer' in globalThis)) return;

  type Request = CredentialCreationOptions & CredentialRequestOptions;
  /** How a credential says it can be reached, when that isn't a USB port: a phone, this computer, and what Chromium has no support for. */
  const outOfReach = ['internal', 'hybrid', 'ble', 'nfc'];
  const neverSignsIn = ({ publicKey, mediation }: Request): boolean => {
    if (!publicKey) return false;
    if (mediation === 'conditional') return true;
    // Without a list it is a passkey's sign-in. A key then needs its PIN or a choice of account, and nothing here asks for them.
    return (publicKey.allowCredentials ?? []).every(({ transports }) => Array.isArray(transports) && transports.length > 0 && transports.every((transport) => outOfReach.includes(transport)));
  };
  const neverCreates = ({ publicKey, mediation }: Request): boolean =>
    !!publicKey && (mediation === 'conditional' || publicKey.authenticatorSelection?.authenticatorAttachment === 'platform');

  const container = CredentialsContainer.prototype;
  const refuse = (name: 'get' | 'create', never: (request: Request) => boolean) => {
    container[name] = new Proxy(container[name], {
      apply(native, self, args) {
        try {
          if (never(args[0])) return Promise.reject(new DOMException('The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.', 'NotAllowedError'));
        } catch {
          // No options, or ones that can't be read: Chromium has the right error for them.
        }
        return Reflect.apply(native, self, args);
      },
    });
  };
  refuse('get', neverSignsIn);
  refuse('create', neverCreates);

  // `isUserVerifyingPlatformAuthenticatorAvailable` already says no: Electron has none until `app.configureWebAuthn`.
  PublicKeyCredential.isConditionalMediationAvailable = new Proxy(PublicKeyCredential.isConditionalMediationAvailable, { apply: () => Promise.resolve(false) });
  const none = ['conditionalCreate', 'conditionalGet', 'hybridTransport', 'immediateGet', 'passkeyPlatformAuthenticator', 'userVerifyingPlatformAuthenticator'];
  PublicKeyCredential.getClientCapabilities = new Proxy(PublicKeyCredential.getClientCapabilities, {
    apply: async (native, self, args) => ({ ...(await Reflect.apply(native, self, args)), ...Object.fromEntries(none.map((name) => [name, false])) }),
  });
}
