import type { PermissionDecision, PermissionRequest } from '@seshboard/protocol';
import { clipJson, LIMITS } from '../../claude/transcript.ts';
import { vibeToolCard } from './vibeEvents.ts';
import type { VibeServerRequest } from './vibeAppServer.ts';
import type { CallbackOutput } from './vibeProtocol.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The last part of a path, for a title. */
const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** What the callback's effect would run, as the card shows the tool. */
function effectOf(detail: Loose): { toolName: string; input: Loose; kind: string | null } | null {
  const effect = obj(detail.effect);
  const name = str(effect.toolName)?.trim();
  if (!name) return null;
  return { toolName: name, input: obj(effect.input), kind: str(effect.kind) };
}

/** Whether Vibe takes this answer: all of them when it doesn't list them (`choices`). */
const offers = (detail: Loose, decision: string) => !Array.isArray(detail.choices) || detail.choices.includes(decision);

/**
 * One of Vibe's callbacks (`callback/call`'s `callback`: an approval, or a question to the person) as the permission
 * or question card Claude Code's would show. Null for a callback Seshboard doesn't show, which the driver refuses.
 */
export function vibePermissionRequest(requestId: string, request: VibeServerRequest, now = Date.now()): Omit<PermissionRequest, 'sessionId'> | null {
  if (request.method !== 'callback/call') return null;
  const callback = obj(obj(request.params).callback);
  const callbackId = str(callback.callbackId);
  const detail = obj(callback.detail);
  if (!callbackId) return null;
  let toolName: string;
  let input: Loose;
  let title: string | null = null;
  let description: string | null = null;
  let alwaysLabel: string | null = null;
  switch (detail.kind) {
    case 'approval': {
      const effect = effectOf(detail);
      if (!effect) return null;
      const { name, input: mapped } = vibeToolCard(effect.toolName, effect.input, { kind: effect.kind, agentName: str(obj(detail.effect).agentName) });
      toolName = name;
      input = mapped;
      const verb = { Bash: 'run a command', Edit: `edit ${fileName(str(mapped.file_path) ?? '')}`, Write: `create ${fileName(str(mapped.file_path) ?? '')}`, Read: `read ${fileName(str(mapped.file_path) ?? '')}`, MultiEdit: `edit ${fileName(str(mapped.file_path) ?? '')}`, WebFetch: 'fetch a page', WebSearch: 'search the web' }[name];
      title = verb ? `Vibe wants to ${verb}` : `Vibe wants to use ${name}`;
      description = str(detail.reason);
      // Vibe's "for this session" keeps asking nothing until the session ends; a grant for every session to come
      // (`approve_permanently`) would outlive Seshboard's card, and is not offered.
      alwaysLabel = offers(detail, 'approve_for_session') ? 'Allow this in this session' : null;
      break;
    }
    case 'user_input': {
      const questions = arr(obj(detail.request).questions).map(obj).filter((q) => str(q.question));
      if (!questions.length) return null;
      toolName = 'AskUserQuestion';
      // Vibe's questions take one answer each, or what you type (`hideOther` hides the free text).
      input = {
        questions: questions.map((q) => ({
          question: q.question,
          header: str(q.header) ?? '',
          multiSelect: q.multiSelect === true,
          hideOther: q.hideOther === true,
          options: arr(q.options)
            .map(obj)
            .flatMap((o) => (str(o.label) ? [{ label: o.label, description: str(o.description) ?? '' }] : [])),
        })),
      };
      break;
    }
    default:
      // A connector's sign in (`connector_auth`) and anything newer: refused by the driver.
      return null;
  }
  const { value, truncated } = clipJson(input, LIMITS.toolInputString);
  return {
    requestId,
    toolName,
    toolUseId: null,
    input: value,
    ...(truncated ? { truncated } : {}),
    title,
    description,
    decisionReason: null,
    blockedPath: null,
    alwaysLabel,
    agentId: null,
    createdAt: now,
  };
}

/**
 * The output Vibe expects with `callback/result`, from the card's decision: an approval's decision, or a question's
 * answers. Null for a callback `vibePermissionRequest` doesn't show. An edited command can't go to Vibe, which runs
 * only what it asked for: that is denied, as you didn't approve what it would run.
 */
export function vibeAnswer(callback: Loose, decision: PermissionDecision): CallbackOutput | null {
  const detail = obj(callback.detail);
  switch (detail.kind) {
    case 'approval': {
      const effect = effectOf(detail);
      if (!effect) return null;
      if (decision.behavior === 'deny') return { type: 'approval', decision: { type: decision.interrupt ? 'cancel_turn' : 'deny' } };
      // An edited input can't go to Vibe, which runs only what it asked for: that is denied, as you didn't approve it.
      // (The approval card never edits a tool's input; only a question's answers come back as `updatedInput`.)
      if (decision.updatedInput && Object.keys(decision.updatedInput).length) return { type: 'approval', decision: { type: 'deny' } };
      return { type: 'approval', decision: { type: decision.always && offers(detail, 'approve_for_session') ? 'approve_for_session' : 'approve' } };
    }
    case 'user_input': {
      // A decline with words (a pipeline's "decide yourself") goes to Vibe as the answer to each question.
      const told = decision.behavior === 'deny' && !decision.interrupt ? decision.message?.trim() : undefined;
      if (decision.behavior === 'deny' && !told) return { type: 'user_input', result: { answers: [], cancelled: true } };
      // The card answers by question text: what you picked or typed, marked `isOther` when it is none of the options.
      const given: Record<string, unknown> = decision.behavior === 'allow' ? obj(decision.updatedInput?.answers) : {};
      const answers = arr(obj(detail.request).questions)
        .map(obj)
        .filter((q) => str(q.question))
        .flatMap((q) => {
          const question = str(q.question)!;
          const answer = told ?? str(given[question])?.trim();
          if (!answer) return [];
          const isOther = !arr(q.options).some((o) => obj(o).label === answer);
          return [{ question, answer, ...(isOther ? { isOther: true } : {}) }];
        });
      return { type: 'user_input', result: { answers } };
    }
    default:
      return null;
  }
}
