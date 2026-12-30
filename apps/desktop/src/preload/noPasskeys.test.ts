import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noPasskeys } from './noPasskeys.ts';

// Chromium's side, which leaves a request it can't answer waiting: here it says it got it.
class CredentialsContainer {
  get(_options?: unknown): Promise<string> {
    return Promise.resolve('chromium');
  }
  create(_options?: unknown): Promise<string> {
    return Promise.resolve('chromium');
  }
}
class PublicKeyCredential {
  static isConditionalMediationAvailable = () => Promise.resolve(true);
  static getClientCapabilities = () => Promise.resolve({ conditionalCreate: true, conditionalGet: true, hybridTransport: true, immediateGet: true, passkeyPlatformAuthenticator: true, relatedOrigins: true, userVerifyingPlatformAuthenticator: true });
}
let credentials: CredentialsContainer;

beforeEach(() => {
  class Container extends CredentialsContainer {}
  Object.defineProperties(Container.prototype, Object.getOwnPropertyDescriptors(CredentialsContainer.prototype));
  vi.stubGlobal('CredentialsContainer', Container);
  vi.stubGlobal('PublicKeyCredential', class extends PublicKeyCredential {});
  // In the page it runs as source: nothing from its module may be needed.
  new Function(`(${noPasskeys.toString()})()`)();
  credentials = new Container();
});
afterEach(() => vi.unstubAllGlobals());

const key = (...transports: string[]) => ({ id: new Uint8Array(1), type: 'public-key', transports });
const refused = { name: 'NotAllowedError' };

it('refuses at once a sign-in only a passkey, a phone or this computer could answer', async () => {
  await expect(credentials.get({ publicKey: {} })).rejects.toMatchObject(refused);
  await expect(credentials.get({ publicKey: { allowCredentials: [], userVerification: 'required' } })).rejects.toMatchObject(refused);
  await expect(credentials.get({ publicKey: { allowCredentials: [key('internal'), key('hybrid', 'internal')] } })).rejects.toMatchObject(refused);
  await expect(credentials.get({ publicKey: { allowCredentials: [key('nfc', 'ble'), key('cable'), key('smart-card')] } })).rejects.toMatchObject(refused);
  await expect(credentials.get({ mediation: 'conditional', publicKey: { allowCredentials: [key('usb')] } })).rejects.toMatchObject(refused);
  await expect(credentials.create({ publicKey: { authenticatorSelection: { authenticatorAttachment: 'platform' } } })).rejects.toMatchObject(refused);
  await expect(credentials.create({ mediation: 'conditional', publicKey: {} })).rejects.toMatchObject(refused);
});

it('leaves what a USB security key can answer to Chromium', async () => {
  for (const allowCredentials of [[key('usb')], [key('internal'), key('nfc', 'usb')], [key()], [{ id: new Uint8Array(1), type: 'public-key' }]]) {
    await expect(credentials.get({ publicKey: { allowCredentials } })).resolves.toBe('chromium');
  }
  await expect(credentials.create({ publicKey: { authenticatorSelection: { authenticatorAttachment: 'cross-platform' } } })).resolves.toBe('chromium');
  await expect(credentials.create({ publicKey: {} })).resolves.toBe('chromium');
});

it('leaves other credentials, and requests that make no sense, to Chromium', async () => {
  for (const options of [undefined, null, {}, { password: true }, { publicKey: { allowCredentials: 1 } }, { publicKey: { allowCredentials: [null] } }]) await expect(credentials.get(options)).resolves.toBe('chromium');
  await expect(credentials.create({ password: { id: 'a', password: 'b' } })).resolves.toBe('chromium');
});

it('leaves a request that was cancelled already to Chromium, which gives its reason', async () => {
  await expect(credentials.get({ signal: AbortSignal.abort(), publicKey: {} })).resolves.toBe('chromium');
  await expect(credentials.create({ signal: AbortSignal.abort(), mediation: 'conditional', publicKey: {} })).resolves.toBe('chromium');
  await expect(credentials.get({ signal: new AbortController().signal, publicKey: {} })).rejects.toMatchObject(refused);
});

it('says there are no passkeys, keeps the other abilities, and still looks native', async () => {
  const page = globalThis as unknown as { PublicKeyCredential: typeof PublicKeyCredential };
  expect(await page.PublicKeyCredential.isConditionalMediationAvailable()).toBe(false);
  expect(await page.PublicKeyCredential.getClientCapabilities()).toEqual({ conditionalCreate: false, conditionalGet: false, hybridTransport: false, immediateGet: false, passkeyPlatformAuthenticator: false, relatedOrigins: true, userVerifyingPlatformAuthenticator: false });
  expect(Function.prototype.toString.call(credentials.get)).toContain('[native code]');
});

it('does nothing on a page without a secure address', () => {
  vi.unstubAllGlobals();
  expect(() => noPasskeys()).not.toThrow();
});
