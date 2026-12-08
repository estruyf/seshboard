import { CircleAlert, CircleCheck, Download, LoaderCircle, RefreshCw } from 'lucide-react';
import { currentPlatform } from '../../lib/platform.ts';
import { installSimulatorHelper } from '../../state/simulatorActions.ts';
import { loadSimulators, useSimulatorList, useSimulators } from '../../state/simulatorStore.ts';
import { Button } from '../ui/Button.tsx';
import { setupRows, type SetupRow } from './simulatorView.ts';

/** What this computer has for simulators, as Settings › Simulator shows it: Xcode (on a Mac), the Android SDK and SimDeck. */
export function SimulatorStatus() {
  useSimulatorList();
  const setup = useSimulators((s) => s.setup);
  const error = useSimulators((s) => s.error);
  if (!setup) {
    return error ? (
      <div className="flex items-center gap-2 text-ui text-error" role="alert" data-simulator-status="error">
        Couldn't check this computer: {error}
        <Button size="sm" icon={<RefreshCw size={12} aria-hidden />} onClick={() => void loadSimulators()}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="flex items-center gap-2 text-ui text-muted" role="status" data-simulator-status="loading">
        <LoaderCircle size={14} className="animate-spin" aria-hidden />
        Checking this computer…
      </p>
    );
  }
  return (
    <ul className="grid gap-3" aria-label="Simulator setup" data-simulator-status="ready">
      {setupRows(setup, currentPlatform()).map((row) => (
        <Row key={row.id} row={row} />
      ))}
    </ul>
  );
}

function Row({ row }: { row: SetupRow }) {
  return (
    <li className="flex items-start gap-2.5" data-simulator-setup-row={row.id} data-simulator-setup-state={row.state}>
      {row.busy ? (
        <LoaderCircle size={14} className="mt-0.5 shrink-0 animate-spin text-muted" aria-hidden />
      ) : row.ok ? (
        <CircleCheck size={14} className="mt-0.5 shrink-0 text-ok" aria-hidden />
      ) : (
        <CircleAlert size={14} className="mt-0.5 shrink-0 text-caution" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-ui">
          <span className="font-medium text-text">{row.label}</span>
          <span className="min-w-0 break-all text-muted select-text">{row.state}</span>
        </p>
        {row.fix && <p className="mt-0.5 text-meta text-muted select-text">{row.fix}</p>}
      </div>
      {row.action && (
        <Button size="sm" className="shrink-0" icon={row.action === 'download' ? <Download size={12} aria-hidden /> : <RefreshCw size={12} aria-hidden />} onClick={() => void installSimulatorHelper()} data-simulator-helper-action={row.action}>
          {row.action === 'download' ? 'Download now' : 'Retry'}
        </Button>
      )}
    </li>
  );
}

/** Check again: the list and what is installed, after Xcode or the Android SDK was set up. */
export function CheckAgainButton() {
  return (
    <Button size="sm" icon={<RefreshCw size={12} aria-hidden />} onClick={() => void loadSimulators()} data-simulator-recheck>
      Check again
    </Button>
  );
}
