import { Monitor } from 'lucide-react';
import { useState } from 'react';
import { recentOthers, type ScheduleRunsOn } from '@seshboard/protocol/client';
import { askText, oldComputers } from '../../state/schedules.ts';
import { setRunsOn, thisComputer, useSchedules } from '../../state/schedulesStore.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

/**
 * Asks once, for all of them together, where the schedules from before schedules had a computer should run, when it
 * isn't clear. Until you pick, they run on every computer, as they did. Also says which computers need the new
 * Seshboard, since an older one runs every synced schedule it doesn't get paused. Nothing shows otherwise.
 */
export function WhereNotice() {
  const schedules = useSchedules((s) => s.schedules);
  const computers = useSchedules((s) => s.computers);
  const [busy, setBusy] = useState(false);
  const asked = schedules.filter((s) => computers.ask?.ids.includes(s.id));
  const text = askText(computers, asked.map((s) => s.name));
  const old = oldComputers(schedules, computers);
  const pick = (runsOn: ScheduleRunsOn) => {
    if (busy) return;
    setBusy(true);
    void setRunsOn(asked, runsOn).finally(() => setBusy(false));
  };
  return (
    <>
      {text && asked.length > 0 && (
        <Notice
          tone="warn"
          icon={<Monitor size={14} aria-hidden />}
          data-schedules-where
        >
          <span className="font-semibold">{text.title}</span>
          {text.detail && <span className="block text-muted">{text.detail}</span>}
          {/* Under the text: beside it, they leave it no room in Upcoming's narrow column. */}
          <div className="mt-2 mb-0.5 flex flex-wrap gap-1.5">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => pick(thisComputer())} data-schedules-where-pick="this">
              This computer
            </Button>
            {recentOthers(computers).map((o) => (
              <Button key={o.id} size="sm" disabled={busy} onClick={() => pick({ kind: 'device', id: o.id, name: o.name.slice(0, 60) })} data-schedules-where-pick={o.id}>
                {o.name}
              </Button>
            ))}
            <Button size="sm" disabled={busy} onClick={() => pick({ kind: 'every' })} data-schedules-where-pick="every">
              Every computer
            </Button>
          </div>
        </Notice>
      )}
      {old.length > 0 && (
        <Notice tone="caution" icon={<Monitor size={14} aria-hidden />} data-schedules-old-computer>
          {`Update Seshboard on ${old.join(' and ')}. An older version doesn’t know where a schedule runs. It can run one twice until it syncs.`}
        </Notice>
      )}
    </>
  );
}
