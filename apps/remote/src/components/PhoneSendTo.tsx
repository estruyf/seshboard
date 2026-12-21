/**
 * Above the box in a job's own chat (board 16): where it sends, the session or its companion, as a segmented control.
 */
export function PhoneSendTo({ name, value, onChange }: { name: string; value: 'session' | 'companion'; onChange: (value: 'session' | 'companion') => void }) {
  return (
    <div role="radiogroup" aria-label="Send to" className="mx-4 mt-3 mb-1.5 inline-flex self-start rounded-lg bg-text/6 p-0.5" data-job-thread-send-to={value}>
      {(['session', 'companion'] as const).map((target) => (
        <button
          key={target}
          type="button"
          role="radio"
          aria-checked={value === target}
          onClick={() => onChange(target)}
          className={`min-h-9 rounded-md px-3 text-ui pointer-fine:min-h-7 ${value === target ? 'bg-card font-medium text-text shadow-sm' : 'text-muted'}`}
          data-job-thread-target={target}
        >
          {target === 'session' ? 'The session' : `Ask ${name} instead`}
        </button>
      ))}
    </div>
  );
}
