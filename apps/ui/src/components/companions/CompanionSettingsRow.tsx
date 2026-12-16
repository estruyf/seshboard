import type { ReactNode } from 'react';

/** A row of a section: its label in a 180px column, the control on the right and muted help under it. Stacked when narrow. */
export function Row({ label, htmlFor, help, children, hook }: { label: ReactNode; htmlFor?: string; help?: ReactNode; children: ReactNode; hook?: string }) {
  return (
    <div className="grid grid-cols-[180px_minmax(0,1fr)] items-start gap-x-4 gap-y-1 @max-[560px]:grid-cols-1" {...(hook ? { [`data-companion-row`]: hook } : {})}>
      {htmlFor ? (
        <label htmlFor={htmlFor} className="pt-1 text-ui text-text">
          {label}
        </label>
      ) : (
        <span className="pt-1 text-ui text-text">{label}</span>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {help && <p className="text-meta text-muted">{help}</p>}
      </div>
    </div>
  );
}
