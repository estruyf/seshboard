import { AGENT_LEVEL_LABEL, AGENT_LEVELS, AGENT_MODE_CAPS, type AgentModeCap, type AgentPolicy } from '@seshboard/protocol/client';
import { Button } from '../ui/Button.tsx';
import { Checkbox } from '../ui/Checkbox.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import { Select } from '../ui/Select.tsx';
import { AGENT_MODE_LABEL, agentLevelHint } from './agentsText.ts';

/**
 * What agents on a paired computer may do here (#419), in a strip under its row in Paired devices: the level, which
 * projects, whether companions here take work from it (at Message, #424), and the highest mode a session they start runs with. Each change saves at once; Esc or Done closes it.
 */
export function AgentsStrip({ name, policy, projects, enabled, onChange, onClose }: { name: string; policy: AgentPolicy; projects: ReadonlyArray<{ id: string; name: string }>; enabled: boolean; onChange(policy: AgentPolicy): void; onClose(): void }) {
  const picked = policy.projects === 'all' ? null : new Set(policy.projects);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    onChange({ ...policy, projects: [...next] });
  };
  return (
    <div
      role="group"
      aria-label={`What agents on ${name} may do here`}
      className="mx-4 mb-3 grid gap-3 rounded-lg bg-text/6 px-3 py-2.5"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        event.preventDefault();
        onClose();
      }}
      data-remote-agents-strip
    >
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-ui text-text">What agents on {name} may do here</span>
          <SegmentedControl mode="radio" size="sm" label={`What agents on ${name} may do here`} value={policy.level} onChange={(level) => onChange({ ...policy, level })} segments={AGENT_LEVELS.map((value) => ({ value, label: AGENT_LEVEL_LABEL[value], data: { 'data-remote-agents-level': value } }))} />
        </div>
        <p className="text-meta text-muted">{enabled ? agentLevelHint(policy.level, 'here') : 'Agents across computers are off, so nothing goes through until you turn them on.'}</p>
      </div>
      {policy.level !== 'off' && (
        <>
          <div className="grid gap-1.5">
            <Checkbox checked={picked === null} onChange={(all) => onChange({ ...policy, projects: all ? 'all' : projects.map((p) => p.id) })} dataAttrs={{ 'data-remote-agents-all': true }}>
              Every project
            </Checkbox>
            {picked && (
              <div className="grid gap-1 pl-6">
                {projects.length === 0 && <p className="text-meta text-muted">No projects added yet.</p>}
                {projects.map((project) => (
                  <Checkbox key={project.id} checked={picked.has(project.id)} onChange={(on) => toggle(project.id, on)} dataAttrs={{ 'data-remote-agents-project': project.id }}>
                    {project.name}
                  </Checkbox>
                ))}
              </div>
            )}
          </div>
          {policy.level === 'message' && (
            <div className="grid gap-0.5">
              <Checkbox checked={policy.companionWork === true} onChange={(companionWork) => onChange({ ...policy, companionWork })} dataAttrs={{ 'data-remote-agents-companion-work': true }}>
                Companions here take work from {name}
              </Checkbox>
              <p className="pl-6 text-meta text-muted">Its companions can hand work to yours, who do it with their own projects and rules.</p>
              <Checkbox checked={policy.relayApprovals === true} onChange={(relayApprovals) => onChange({ ...policy, relayApprovals })} dataAttrs={{ 'data-remote-agents-relay': true }}>
                Accept your approvals passed on from {name}
              </Checkbox>
              <p className="pl-6 text-meta text-muted">A session its agent started here takes what you allowed on {name}, on a card or with Always allow, as your own words, such as a commit. Off by default: this computer trusts {name} on that.</p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-ui text-text">Sessions they start run at most with</span>
            <Select<AgentModeCap> label="Highest mode" value={policy.modeCap} onChange={(modeCap) => onChange({ ...policy, modeCap })} options={AGENT_MODE_CAPS.map((value) => ({ value, label: AGENT_MODE_LABEL[value] }))} dataAttrs={{ 'data-remote-agents-mode': true }} />
          </div>
        </>
      )}
      <div>
        <Button size="sm" onClick={onClose} data-remote-agents-done>
          Done
        </Button>
      </div>
    </div>
  );
}
