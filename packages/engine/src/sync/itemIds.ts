/**
 * Item ids (docs/device-sync.md, The item format). Ids are the same on every device and never hold a path: a tool's
 * items go by its "Sync as" name, a project's by its project id. Names and project ids are URI-encoded inside an id,
 * so the `/` of a project id (`github.com/acme/app`) never splits it.
 */

const enc = encodeURIComponent;

/** `claude/<sync as>/`, `codex/<sync as>/`, `copilot/<sync as>/`: a profile's items. The name matches without case. */
export const toolPrefix = (tool: 'claude' | 'codex' | 'copilot', syncAs: string) => `${tool}/${enc(syncAs.trim().toLowerCase())}/`;

export const PERSONAL_MEMORY = 'memory/personal/';

export const projectMemoryPrefix = (projectId: string) => `project-memory/${enc(projectId)}/`;

/** The project an item belongs to (project memory, a project's Seshboard settings, actions and saved prompts); null for the rest. */
export function projectOfItem(id: string): string | null {
  const parts = id.split('/');
  const decode = (part: string | undefined) => {
    try {
      return part ? decodeURIComponent(part) : null;
    } catch {
      return null;
    }
  };
  if (parts[0] === 'project-memory') return decode(parts[1]);
  if (parts[0] === 'seshboard' && parts[1] === 'project') return decode(parts[2]);
  if (parts[0] === 'seshboard' && (parts[1] === 'action' || parts[1] === 'prompt') && parts[2] !== 'global') return decode(parts[2]);
  if (parts[0] === 'seshboard' && parts[1] === 'action-order') return decode(parts[2]);
  return null;
}
