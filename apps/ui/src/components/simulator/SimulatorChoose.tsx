import { CircleAlert, Download, LoaderCircle, Play, RefreshCw, Smartphone, Tablet } from 'lucide-react';
import type { Simulator, SimulatorSetup } from '@seshboard/protocol/client';
import { currentPlatform } from '../../lib/platform.ts';
import { installSimulatorHelper } from '../../state/simulatorActions.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { noSimulatorsLine, setupProblems, setupRows, SIMULATOR_COVERS, type SetupRow } from './simulatorView.ts';

interface SimulatorChooseProps {
  simulators: readonly Simulator[];
  /** Null until the engine listed them once. */
  setup: SimulatorSetup | null;
  /** The list failed, in words. */
  error: string | null;
  /** Booted from this window and not answered yet. */
  starting: ReadonlySet<string>;
  onBoot(id: string): void;
  /** Shows a simulator that is booted already. */
  onShow(id: string): void;
  onRetry(): void;
}

const kindIcon = (simulator: Simulator) => (/ipad|tablet/i.test(simulator.name) ? <Tablet size={14} aria-hidden /> : <Smartphone size={14} aria-hidden />);

/**
 * The Simulator panel with nothing to show yet: the simulators on this computer with a button to boot each, and what
 * this computer is missing, with one sentence on how to fix each.
 */
export function SimulatorChoose({ simulators, setup, error, starting, onBoot, onShow, onRetry }: SimulatorChooseProps) {
  const platform = currentPlatform();
  const problems = setup ? setupProblems(setupRows(setup, platform)) : [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" data-simulator-body="choose">
      <p className="text-ui text-muted">Boot a simulator to see it here and let the agent use it. {SIMULATOR_COVERS}</p>
      {error && (
        <Notice tone="error" className="mt-3" actions={<Button size="sm" icon={<RefreshCw size={12} aria-hidden />} onClick={onRetry} data-simulator-list-retry>Try again</Button>} data-simulator-list-error>
          Couldn't list the simulators: {error}
        </Notice>
      )}
      {setup === null && !error ? (
        <p className="mt-4 flex items-center gap-2 text-ui text-muted" role="status" data-simulator-loading>
          <LoaderCircle size={14} className="animate-spin" aria-hidden />
          Looking for simulators…
        </p>
      ) : simulators.length > 0 ? (
        <ul aria-label="Simulators" className="mt-3 grid gap-0.5" data-simulator-list>
          {simulators.map((simulator) => {
            const booting = simulator.busy === 'booting' || starting.has(simulator.id);
            return (
              <li key={simulator.id} className="flex min-h-9 items-center gap-2.5 rounded-lg py-1 pr-1 pl-2.5 hover:bg-border/45" data-simulator-row={simulator.id}>
                <span className="shrink-0 text-muted">{kindIcon(simulator)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui text-text">{simulator.name}</span>
                  <span className="block truncate text-meta text-muted">{[simulator.platform === 'ios' ? 'iOS Simulator' : 'Android emulator', simulator.os && simulator.os !== simulator.name ? simulator.os : null, simulator.booted ? 'Booted' : null].filter(Boolean).join(' · ')}</span>
                </span>
                {simulator.booted && !booting ? (
                  <Button size="sm" onClick={() => onShow(simulator.id)} data-simulator-show={simulator.id}>
                    Show
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" disabled={booting} aria-busy={booting || undefined} icon={booting ? <LoaderCircle size={12} className="animate-spin" aria-hidden /> : <Play size={12} aria-hidden />} onClick={() => onBoot(simulator.id)} data-simulator-boot={simulator.id}>
                    {booting ? 'Booting…' : 'Boot'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        !error && (
          <p className="mt-4 text-ui text-muted" data-simulator-none>
            {noSimulatorsLine(platform)}
          </p>
        )
      )}
      {problems.length > 0 && (
        <section aria-label="Setup" className="mt-5 grid gap-3" data-simulator-missing>
          <h3 className="text-ui font-semibold text-text">Setup</h3>
          {problems.map((row) => (
            <Missing key={row.id} row={row} />
          ))}
        </section>
      )}
    </div>
  );
}

/** One missing piece: what it is and where it stands, how to fix it, and its button when it has one. */
function Missing({ row }: { row: SetupRow }) {
  return (
    <div className="flex items-start gap-2.5" data-simulator-problem={row.id} data-simulator-problem-state={row.state}>
      {row.busy ? <LoaderCircle size={14} className="mt-0.5 shrink-0 animate-spin text-muted" aria-hidden /> : <CircleAlert size={14} className="mt-0.5 shrink-0 text-caution" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="text-ui text-text">
          {row.label}: {row.state}
        </p>
        {row.fix && <p className="mt-0.5 text-meta text-muted select-text">{row.fix}</p>}
        {row.action && (
          <Button size="sm" className="mt-1.5" icon={row.action === 'download' ? <Download size={12} aria-hidden /> : <RefreshCw size={12} aria-hidden />} onClick={() => void installSimulatorHelper()} data-simulator-helper-action={row.action}>
            {row.action === 'download' ? 'Download now' : 'Retry'}
          </Button>
        )}
      </div>
    </div>
  );
}
