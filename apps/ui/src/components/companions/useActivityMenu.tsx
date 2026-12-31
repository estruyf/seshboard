import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { lookScheduleLine, lookSkipLine, type NamedCompanion } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { shortAge } from '../../lib/format.ts';
import { toast } from '../../state/toastStore.ts';
import type { MenuEntry } from '../Menu.tsx';
import { formatTokens } from '../usage/usageModel.ts';

/** Usage and the brief, reached through either companion menu without taking room from its threads. */
export function useActivityMenu(companion: NamedCompanion, open: boolean): MenuEntry[] {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [tokens, setTokens] = useState<{ today: number; week: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!client || !open) return;
    let live = true;
    const read = () => void client.call('companions.activity', { id: companion.id }).then(
      (a) => live && setTokens({ today: a.own.today + a.started.today, week: a.own.week + a.started.week }),
      (error: Error) => live && toast(error.message, { tone: 'error' }),
    );
    read();
    const timer = setInterval(read, 5 * 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [client, companion.id, companion.started.length, companion.looking, open]);
  const lookNow = async () => {
    if (!client || busy || companion.looking) return;
    setBusy(true);
    const { held } = await client.call('companions.lookNow', { id: companion.id }, { timeoutMs: Infinity }).catch((e: Error) => ({ held: e.message }));
    if (held) toast(`${companion.name} can’t write its brief now. ${held}`);
    setBusy(false);
  };
  const last = companion.looks[0];
  const working = busy || companion.looking;
  const entries: MenuEntry[] = [
    { title: tokens ? `${formatTokens(tokens.today)} tokens today · ${formatTokens(tokens.week)} this week` : 'Activity' },
    { note: `Brief: ${companion.work.mode === 'on-demand' ? 'off (on demand)' : lookScheduleLine(companion.look)}` },
  ];
  if (last) entries.push({ note: `Last brief: ${shortAge(last.at) === 'now' ? 'just now' : `${shortAge(last.at)} ago`}, ${last.error ? 'failed' : last.tokens === null ? 'tokens unknown' : `${formatTokens(last.tokens)} tokens`}` });
  if (companion.lookSkip) entries.push({ note: lookSkipLine(companion.lookSkip, (at) => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })) });
  entries.push({ label: working ? 'Writing brief…' : 'Brief now', icon: working && <LoaderCircle size={14} className="animate-spin" aria-hidden />, disabled: working || !client, keepOpen: true, onSelect: lookNow, data: { 'data-companion-look-now': true } }, 'separator');
  return entries;
}
