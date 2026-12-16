import { ArrowRight, Check } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import appIcon from '../../assets/app-icon.png';
import { useSetup } from '../../state/setupStore.ts';
import { AppTerminalFrame } from '../terminal/AppTerminalFrame.tsx';
import { Button } from '../ui/Button.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { AgentsStep, useAgentsStep } from './AgentsStep.tsx';
import { LookStep } from './LookStep.tsx';
import { NotifyStep } from './NotifyStep.tsx';
import { ReadyStep } from './ReadyStep.tsx';
import { SessionsStep } from './SessionsStep.tsx';
import { canJump, LAST_STEP, SETUP_STEPS, stepState, type SetupStep } from './setupSteps.ts';

/** A key press that belongs to what has focus: typing in a field, or a control Return already presses. */
function ownsReturn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return !!target.closest('input, textarea, select, [contenteditable="true"], button, a[href], [role="switch"], [role="radio"], [role="checkbox"], [role="spinbutton"]');
}

/** A dialog, menu or list is open over the setup: Escape and Return are its own. */
const overlayOpen = () => !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');

/**
 * The first launch setup (`state/setupStore.ts`): the whole window, Welcome first, then five steps with the list on the
 * left. Every choice saves at once, so leaving at any point keeps what was picked. Return goes to Continue, Escape asks
 * to leave.
 */
export function SetupWizard() {
  const step = useSetup((s) => s.step);
  const [leaving, setLeaving] = useState(false);
  const agents = useAgentsStep();
  const { next, finish } = useSetup.getState();

  /** Continue (and Return): step 1 first turns on the agents found, which Skip does too. Ready's is Open Seshboard. */
  const proceed = () => {
    if (step === 1) agents.applyDefaults();
    if (step === LAST_STEP) finish();
    else next();
  };
  const blocked = step === 1 ? agents.blocked : null;

  // The latest handlers for the window's keys.
  const keys = useRef({ proceed, blocked, step });
  keys.current = { proceed, blocked, step };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || overlayOpen()) return;
      // The terminal a Sign in opens keeps its keys for the shell.
      if (event.target instanceof HTMLElement && event.target.closest('.xterm')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setLeaving(true);
      } else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !ownsReturn(event.target)) {
        const { proceed, blocked, step } = keys.current;
        event.preventDefault();
        if (step === 0) next();
        else if (!blocked) proceed();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next]);

  return (
    <div className="relative flex h-full min-h-0 bg-bg text-text" data-setup data-setup-step={step}>
      {/* No title bar: the top of the window still moves it, as the title bar does. */}
      <div aria-hidden className="drag absolute inset-x-0 top-0 h-10" />
      {step === 0 ? <Welcome onStart={next} onSkip={finish} /> : <Steps step={step} blocked={blocked} onContinue={proceed} onSkip={proceed} />}
      {leaving && <LeaveDialog onLeave={finish} onClose={() => setLeaving(false)} />}
    </div>
  );
}

/** Escape: leave the setup, keeping what was picked. */
function LeaveDialog({ onLeave, onClose }: { onLeave(): void; onClose(): void }) {
  const leave = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      role="alertdialog"
      width="sm"
      title="Leave setup?"
      subtitle="What you picked is kept."
      onClose={onClose}
      initialFocus={leave}
      data-setup-leave
      footer={
        <>
          <Button onClick={onClose} data-setup-keep-going>
            Keep going
          </Button>
          <Button ref={leave} variant="primary" onClick={onLeave} data-setup-leave-confirm>
            Leave setup
          </Button>
        </>
      }
    />
  );
}

/** Welcome: the promise, the picture and the way in. */
function Welcome({ onStart, onSkip }: { onStart(): void; onSkip(): void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="mx-auto grid w-full max-w-[1180px] min-w-0 grid-cols-[minmax(0,1fr)] content-center items-center gap-12 overflow-y-auto px-16 pt-10 pb-14 lg:grid-cols-[minmax(0,1fr)_480px] lg:gap-18" data-setup-welcome>
      <div className="grid justify-items-start gap-6">
        <img src={appIcon} alt="" className="size-14 rounded-[14px]" />
        <p className="text-[13px] font-semibold tracking-[.06em] text-muted uppercase">Welcome to Seshboard</p>
        <h1 ref={heading} tabIndex={-1} className="max-w-[560px] text-[44px] leading-[1.12] font-bold tracking-[-.02em] outline-none">
          Run your coding agents side by side. Always know which one needs you.
        </h1>
        <p className="max-w-[520px] text-[17px] leading-relaxed text-muted">Claude Code, GitHub Copilot and OpenAI Codex sessions in one list, sorted by what needs you. Answer them without hunting through terminals.</p>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <Button variant="primary" size="lg" kbd="enter" onClick={onStart} className="h-11! px-5! text-[15px]!" data-setup-begin>
            Set up in two minutes
            <ArrowRight size={16} aria-hidden />
          </Button>
          <button type="button" onClick={onSkip} className="rounded-md px-1 text-[14px] text-muted underline underline-offset-2 hover:text-text" data-setup-myself>
            I'll set it up myself
          </button>
        </div>
        <p className="text-[13px] text-muted">Five short steps. Everything can be changed later in Settings.</p>
      </div>
      <WelcomeFigure />
    </main>
  );
}

/** A session list in miniature: one session waits for you, the others work or wait to be read. Drawn in the theme's own colours. */
function WelcomeFigure() {
  const group = 'mx-3 mt-3 mb-1 text-meta font-semibold tracking-[.06em] text-muted uppercase';
  const row = 'flex h-10 items-center gap-2.5 rounded-lg px-3 text-body';
  const tile = 'flex size-[22px] shrink-0 items-center justify-center rounded-md text-meta font-bold';
  return (
    <figure className="m-0 rounded-2xl border border-border bg-card px-2 pt-2.5 pb-3.5 shadow-[0_24px_48px_-24px_rgb(0_0_0/.3)]" data-setup-figure>
      <div aria-hidden>
        <p className={group}>Needs you</p>
        <div className={`${row} relative bg-warn/10`}>
          <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-warn" />
          <span className={`${tile} bg-warn/15 text-warn`}>i</span>
          <span className="truncate font-semibold">Fix the release workflow</span>
          <span className="ml-auto shrink-0 text-ui text-warn">Allow git push?</span>
        </div>
        <p className={group}>Working</p>
        <div className={row}>
          <span className={`${tile} bg-link/15 text-link`}>s</span>
          <span className="truncate">Fix the cart button typo</span>
          <span className="ml-auto shrink-0 text-ui text-muted">Claude Code</span>
        </div>
        <div className={row}>
          <span className={`${tile} bg-ok/15 text-ok`}>d</span>
          <span className="truncate">Release notes for the beta</span>
          <span className="ml-auto shrink-0 text-ui text-muted">Copilot</span>
        </div>
        <p className={group}>To review</p>
        <div className={row}>
          <span className={`${tile} bg-unread/15 text-unread`}>w</span>
          <span className="truncate font-semibold">Export the work log to CSV</span>
          <span className="ml-auto shrink-0 text-ui text-muted">Codex</span>
        </div>
      </div>
      <figcaption className="mx-3 mt-3 border-t border-border pt-3 text-[13px] text-muted">Three agents, one list. The one that needs you is always first.</figcaption>
    </figure>
  );
}

/** Steps 1 to 5: the list on the left, the step on the right, and Back, Skip and Continue at the bottom. */
function Steps({ step, blocked, onContinue, onSkip }: { step: Exclude<SetupStep, 0>; blocked: string | null; onContinue(): void; onSkip(): void }) {
  const visited = useSetup((s) => s.visited);
  const { back, jump } = useSetup.getState();
  const last = step === LAST_STEP;
  return (
    <>
      <nav aria-label="Setup steps" className="flex w-[300px] shrink-0 flex-col border-r border-border bg-sidebar px-5 pt-13 pb-6 forced-colors:border-r" data-setup-nav>
        <p className="mx-3 mt-3 mb-[18px] text-[13px] font-semibold tracking-[.06em] text-muted uppercase">Set up Seshboard</p>
        <ol className="grid gap-1">
          {SETUP_STEPS.map(({ step: target, label }) => {
            const state = stepState({ step, visited }, target);
            const reachable = canJump({ step, visited }, target);
            return (
              <li key={target}>
                {/* A button, not a link: Black and white underlines links, and these move within the setup. */}
                <button
                  type="button"
                  aria-current={state === 'current' ? 'step' : undefined}
                  aria-disabled={!reachable || undefined}
                  onClick={() => reachable && jump(target)}
                  className={`flex h-10 w-full items-center gap-3 rounded-[9px] px-3 text-left text-[14px] ${state === 'current' ? 'bg-bg font-semibold text-text ring-1 ring-border' : reachable ? 'text-muted hover:bg-border/45 hover:text-text' : 'cursor-default text-muted'}`}
                  data-setup-nav-step={target}
                  data-setup-nav-state={state}
                >
                  <span
                    className={`flex size-6 shrink-0 items-center justify-center rounded-full text-ui font-bold ${state === 'current' ? 'bg-text text-bg' : state === 'done' ? 'bg-ok text-bg' : 'text-muted ring-[1.5px] ring-faint ring-inset'}`}
                  >
                    {state === 'done' ? <Check size={12} strokeWidth={3.5} aria-label="Done" /> : target}
                  </span>
                  {label}
                </button>
              </li>
            );
          })}
        </ol>
        <span className="flex-1" />
        <p className="mx-3 text-[13px] leading-normal text-muted" data-setup-nav-note>
          {last ? 'Run this setup again from Settings › General.' : 'You can leave at any time. What you picked is kept, and the rest stays on its default.'}
        </p>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* A Sign in opens the window's own terminal (⌘J), docked here beside the step. */}
        <AppTerminalFrame view="home">
          <div className="min-h-0 flex-1 overflow-y-auto px-20 pt-18 pb-6" data-setup-content>
            {step === 1 ? <AgentsStep /> : step === 2 ? <SessionsStep /> : step === 3 ? <LookStep /> : step === 4 ? <NotifyStep /> : <ReadyStep />}
          </div>
          <footer className="flex h-20 shrink-0 items-center gap-3 border-t border-border px-20 forced-colors:border-t" data-setup-footer>
            <Button size="lg" onClick={back} data-setup-back>
              Back
            </Button>
            <span className="flex-1" />
            {last ? (
              <Button variant="primary" size="lg" kbd="enter" onClick={onContinue} data-setup-open>
                Open Seshboard
              </Button>
            ) : (
              <>
                {/* A dimmed Continue says why: its tooltip can't show while it is disabled. */}
                {blocked && (
                  <span className="text-ui text-muted" data-setup-blocked>
                    {blocked}
                  </span>
                )}
                <Button variant="quiet" size="lg" onClick={onSkip} data-setup-skip>
                  Skip
                </Button>
                <Button variant="primary" size="lg" kbd="enter" disabled={!!blocked} data-tooltip={blocked ?? undefined} onClick={onContinue} data-setup-continue>
                  Continue
                </Button>
              </>
            )}
          </footer>
        </AppTerminalFrame>
      </div>
    </>
  );
}

/** A step's top: "Step N of 5", its heading (which takes focus when the step opens) and a line under it. */
export function StepHeader({ step, title, children }: { step: number; title: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <header className="grid gap-2.5">
      <p className="text-[13px] font-semibold text-muted">
        Step {step} of {LAST_STEP}
      </p>
      <h1 ref={heading} tabIndex={-1} className="text-[32px] leading-tight font-bold tracking-[-.01em] outline-none" data-setup-heading>
        {title}
      </h1>
      {children && <p className="text-[16px] leading-relaxed text-muted" data-setup-intro>{children}</p>}
    </header>
  );
}
