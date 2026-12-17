import { useId } from 'react';
import type { ElicitationCard, ElicitationField } from '@seshboard/protocol/client';
import { Checkbox } from '../ui/Checkbox.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { Notice } from '../ui/Notice.tsx';
import { Select } from '../ui/Select.tsx';
import type { FormValues } from './elicitationForm.ts';

/**
 * What an MCP server asks (an elicitation): its message, then its form, or the page it wants you to open with the
 * page's full host first. Everything here is the server's text: shown as text, never as markdown or HTML.
 */
export function ElicitationBody({ card, values, onChange, busy }: { card: ElicitationCard; values: FormValues; onChange(key: string, value: string | boolean): void; busy: boolean }) {
  return (
    <>
      {card.message && <p className="text-body whitespace-pre-wrap [overflow-wrap:anywhere]" data-elicitation-message>{card.message}</p>}
      {card.refused ? (
        <Notice tone="info" data-elicitation-refused>
          {card.refused}
        </Notice>
      ) : card.mode === 'url' ? (
        <div className="grid gap-0.5 rounded-lg bg-text/6 px-3 py-2" data-elicitation-url>
          <p className="text-ui">
            Opens a page on <span className="font-semibold [overflow-wrap:anywhere]" data-elicitation-host>{card.host}</span>
          </p>
          <p className="font-mono text-meta text-muted [overflow-wrap:anywhere]">{card.url}</p>
        </div>
      ) : (
        <div className="grid gap-2.5" data-elicitation-form>
          {card.fields.map((field) => (
            <FieldRow key={field.key} field={field} value={values[field.key] ?? ''} onChange={(value) => onChange(field.key, value)} busy={busy} />
          ))}
        </div>
      )}
    </>
  );
}

function FieldRow({ field, value, onChange, busy }: { field: ElicitationField; value: string | boolean; onChange(value: string | boolean): void; busy: boolean }) {
  const id = useId();
  const hint = field.description && <p className="text-meta text-muted [overflow-wrap:anywhere]">{field.description}</p>;
  if (field.kind === 'boolean') {
    return (
      <div className="grid gap-0.5" data-elicitation-field={field.key}>
        <Checkbox checked={value === true} onChange={onChange} disabled={busy}>
          {field.label}
        </Checkbox>
        {hint}
      </div>
    );
  }
  const label = `${field.label}${field.required ? '' : ' (optional)'}`;
  return (
    <div className="grid gap-1" data-elicitation-field={field.key}>
      <label htmlFor={id} className="text-ui font-medium [overflow-wrap:anywhere]">
        {label}
      </label>
      {field.kind === 'choice' ? (
        <Select
          value={typeof value === 'string' ? value : ''}
          options={(field.options ?? []).map((o) => ({ value: o.value, label: o.label }))}
          onChange={onChange}
          label={field.label}
          placeholder="Choose…"
          disabled={busy}
          className={`${FIELD} h-7 w-full px-2.5 text-ui`}
        />
      ) : (
        <input
          id={id}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
          disabled={busy}
          inputMode={field.kind === 'text' ? undefined : field.kind === 'integer' ? 'numeric' : 'decimal'}
          autoComplete="off"
          spellCheck={false}
          className={`${FIELD} h-7 w-full px-2.5 text-ui`}
        />
      )}
      {hint}
    </div>
  );
}
