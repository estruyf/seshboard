import { describe, expect, it } from 'vitest';
import { remoteLinkFragment } from '@seshboard/protocol/remote-client';
import { appStart, pastedInApp } from './appStart.ts';
import type { Paired } from './link.ts';

const key = (fill: number) => new Uint8Array(32).fill(fill);
const app = { id: 'coach-app-id', name: 'Coach', body: 'robot', color: 'violet' };
const appLink = (of = app, address = 'https://one.example.com') => remoteLinkFragment({ kind: 'app', enginePublicKey: key(1), secret: new Uint8Array(16).fill(9), address, app: of });
const connect = (engine: number) => remoteLinkFragment({ kind: 'connect', enginePublicKey: key(engine), address: 'https://two.example.com' });
const paired: Paired = { deviceSecret: key(5), enginePublicKey: key(1), address: 'https://one.example.com', deviceId: 'd', name: 'iPhone', pairedAt: 1, app };
const phone = { ios: false, standalone: false };
const safari = { ios: true, standalone: false };
const home = { ios: true, standalone: true };

describe('opening a companion’s app', () => {
  it('on an iPhone adds in Safari and pairs from the Home Screen', () => {
    expect(appStart(`#${appLink()}`, null, safari).kind).toBe('add');
    expect(appStart(`#${appLink()}`, null, home).kind).toBe('pair');
  });

  it('on the Home Screen goes on with its pairing, whatever link it was added with', () => {
    expect(appStart(`#${appLink()}`, paired, home)).toEqual({ kind: 'chat', paired });
  });

  it('elsewhere pairs in the browser, and again from a new link', () => {
    expect(appStart(`#${appLink()}`, null, phone).kind).toBe('pair');
    expect(appStart(`#${appLink()}`, paired, phone).kind).toBe('pair');
    expect(appStart('', paired, phone)).toEqual({ kind: 'chat', paired });
  });

  it('never opens one app in another’s place', () => {
    expect(appStart(`#${appLink({ ...app, id: 'other-app-id' })}`, paired, phone).kind).toBe('elsewhere');
  });

  it('takes its computer’s new address, and no pairing link for all of Seshboard', () => {
    expect(appStart(`#${connect(1)}`, paired, home)).toMatchObject({ kind: 'chat', paired: { address: 'https://two.example.com' } });
    expect(appStart(`#${connect(2)}`, paired, home)).toEqual({ kind: 'chat', paired });
    const full = remoteLinkFragment({ kind: 'pair', enginePublicKey: key(1), secret: new Uint8Array(16).fill(9), address: 'https://one.example.com' });
    expect(appStart(`#${full}`, null, home)).toMatchObject({ kind: 'link', problem: expect.any(String) });
    expect(pastedInApp(full, app, paired).kind).toBe('refused');
  });

  it('checks a pasted link', () => {
    expect(pastedInApp(appLink(), app, paired).kind).toBe('pair');
    expect(pastedInApp(appLink({ ...app, id: 'other-app-id' }), app, paired).kind).toBe('refused');
    expect(pastedInApp(connect(1), app, paired)).toMatchObject({ kind: 'move' });
    expect(pastedInApp(connect(2), app, paired).kind).toBe('refused');
    expect(pastedInApp('nonsense', null, null).kind).toBe('refused');
  });
});
