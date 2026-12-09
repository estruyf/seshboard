import { ShieldAlert } from 'lucide-react';
import type { CompanionReach } from '@seshboard/protocol/client';
import { Notice } from '../ui/Notice.tsx';
import { Radio, RadioGroup } from '../ui/Radio.tsx';

/**
 * A companion's Reach, in New companion and Settings › Companions: Its projects (the default) or Anywhere on this
 * computer, with a warning under Anywhere before you save. `hook` prefixes its `data-` hooks (`data-<hook>-reach`,
 * `-reach-choice`, `-reach-warning`), so each place keeps its own for the smoke steps.
 */
export function CompanionReachField({ name, value, onChange, hook }: { name: string; value: CompanionReach; onChange(next: CompanionReach): void; hook: string }) {
  return (
    <div className="flex flex-col gap-1.5" {...{ [`data-${hook}-reach`]: value }}>
      <RadioGroup label="Reach" className="flex flex-col items-start gap-1.5">
        <Radio checked={value === 'projects'} onSelect={() => onChange('projects')} dataAttrs={{ [`data-${hook}-reach-choice`]: 'projects' }}>
          Its projects
        </Radio>
        <Radio checked={value === 'anywhere'} onSelect={() => onChange('anywhere')} dataAttrs={{ [`data-${hook}-reach-choice`]: 'anywhere' }}>
          Anywhere on this computer
        </Radio>
      </RadioGroup>
      {value === 'projects' ? (
        <p className="text-meta text-muted">It reads files and runs commands only in its projects and its own folder.</p>
      ) : (
        <Notice tone="warn" icon={<ShieldAlert size={13} aria-hidden />} {...{ [`data-${hook}-reach-warning`]: true }}>
          {name} can read and change any file and run any command on this computer, within its rules. Its sessions and automation can go to any project in Seshboard, never to a folder that isn’t one.
        </Notice>
      )}
    </div>
  );
}
