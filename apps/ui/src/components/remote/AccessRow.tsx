import { useRef, useState } from 'react';
import { ChevronDown, KeyRound } from 'lucide-react';
import { COMPUTER_ACCESS, type ComputerAccess, type Contract, type RpcClient } from '@seshboard/protocol/client';
import { Menu, useMenu } from '../Menu.tsx';
import { Button } from '../ui/Button.tsx';
import { Switch } from '../ui/Toggle.tsx';
import { ConfirmStrip } from './RemoteRows.tsx';
import { sawPageText } from './remoteText.ts';

const LABEL: Record<ComputerAccess, string> = { sessions: 'Sessions', full: 'Full access' };
const HINT: Record<ComputerAccess, string> = { sessions: 'Follow and steer sessions here', full: 'Also terminals, dev servers, files and git here' };

/**
 * What a paired computer may do here (#551), a line under its row in Settings › Remote with a menu, and what it lets
 * this one do there (`gives`). Full access lets it run anything here as you, so picking it asks first; going back to
 * Sessions doesn't. Under Full access, a switch of its own shows it the pages agents open here, which can show what you
 * are signed in to: that asks first too (`showsPages`: that computer does it for this one). `device`: the paired device it is here, null when it doesn't reach this computer.
 * One question per row: `otherAsks` says the row asks another one (Revoke, Remove), `onAsk` closes that when this opens.
 */
export function AccessRow({ device, name, gives = null, showsPages = false, client, otherAsks, onAsk, onError }: { device: { id: string; access?: ComputerAccess | undefined; browser?: boolean | undefined; sawPage?: number | 'now' | null | undefined } | null; name: string; gives?: ComputerAccess | null | undefined; showsPages?: boolean | undefined; client: RpcClient<Contract> | null; otherAsks: boolean; onAsk(): void; onError(message: string): void }) {
  const menu = useMenu();
  const button = useRef<HTMLButtonElement>(null);
  const pages = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<'access' | 'pages' | null>(null);
  const access = device?.access;
  // The question goes with what it asks about: a computer that no longer reaches this one, or isn't a row here, drops it.
  if (asking && (!access || otherAsks || (asking === 'pages' && access !== 'full'))) setAsking(null);
  if (menu.at && !access) menu.close();
  if (!access && !gives) return null;
  const set = (next: ComputerAccess) => device && void client?.call('remote.setAccess', { deviceId: device.id, access: next }).catch((e: Error) => onError(e.message));
  const setPages = (on: boolean) => device && void client?.call('remote.setBrowser', { deviceId: device.id, on }).catch((e: Error) => onError(e.message));
  const ask = (question: 'access' | 'pages') => {
    setAsking(question);
    onAsk();
  };
  const pick = (next: ComputerAccess) => {
    if (next === access) return;
    if (next !== 'full') return set(next);
    ask('access');
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-4 pb-1 pl-11 text-meta text-muted">
        {access && (
          <>
            <span className="w-40 shrink-0 text-text/85 @max-[640px]:w-auto">{`You on ${name} here`}</span>
            <Button
              ref={button}
              size="sm"
              variant="quiet"
              icon={<KeyRound size={13} aria-hidden />}
              aria-haspopup="menu"
              aria-expanded={!!menu.at}
              aria-label={`What ${name} may do here: ${LABEL[access]}`}
              data-tooltip={`What ${name} may do on this computer`}
              onClick={(event) => (menu.at ? menu.close() : menu.openBelow(event.currentTarget))}
              data-remote-access={access}
            >
              {LABEL[access]}
              <ChevronDown size={11} aria-hidden className="text-faint" />
            </Button>
          </>
        )}
        {gives && <span data-computer-gives={gives}>{`${name} gives this computer: ${LABEL[gives]}${showsPages ? ", with its agents' pages" : ''}`}</span>}
      </div>
      {access === 'full' && (
        <label className="flex cursor-pointer items-center gap-2 px-4 pb-1.5 pl-11 text-meta text-muted">
          <Switch ref={pages} checked={device?.browser === true} onChange={(on) => (on ? ask('pages') : setPages(false))} dataAttrs={{ 'data-remote-agent-pages': true }} />
          <span>{`Let ${name} see and use the pages agents open here`}</span>
        </label>
      )}
      {/* Also once the switch is off: it says what was seen before. */}
      {device?.sawPage && (
        <p className="px-4 pb-1.5 pl-11 text-meta text-muted" data-remote-saw-page>
          {sawPageText(name, device.sawPage)}
        </p>
      )}
      {asking === 'pages' && access === 'full' && (
        <ConfirmStrip
          question={`Let ${name} see and use the pages agents open here? This browser has your logins, so anyone who uses it can see and do what you can on those sites.`}
          action="Allow"
          returnTo={pages}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            setPages(true);
          }}
        />
      )}
      {asking === 'access' && access && (
        <ConfirmStrip
          question={`Give ${name} full access? Anyone who uses it can run anything on this computer as you, and read and change your files.`}
          action="Give full access"
          returnTo={button}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            set('full');
          }}
        />
      )}
      {access && menu.at && (
        <Menu
          x={menu.at.x}
          y={menu.at.y}
          width={280}
          label={`What ${name} may do here`}
          anchor={button}
          onClose={menu.close}
          entries={COMPUTER_ACCESS.map((value) => ({ label: LABEL[value], detail: HINT[value], checked: access === value, onSelect: () => pick(value), data: { 'data-remote-access-option': value } }))}
        />
      )}
    </>
  );
}
