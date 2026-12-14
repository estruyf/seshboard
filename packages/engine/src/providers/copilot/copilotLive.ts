import { liveStepOf, type ApiRetry, type LiveStep } from '@seshboard/protocol';
import type { DriverEvents } from '../provider.ts';
import { claudeTool, CopilotConverter, isHiddenTool, type CopilotEvent } from './copilotEvents.ts';
import { modelOfChange } from './copilotFusion.ts';

/** `session.error`'s `errorType` for the account's quota being used up (HTTP 402); a rate limit (429) is another type and passes. */
export const QUOTA_ERROR_TYPE = 'quota';
const QUOTA_ERROR_CODES: readonly string[] = ['quota_exceeded', 'session_quota_exceeded'];
const WEEKLY_RATE_LIMIT_CODE = 'user_weekly_rate_limited';

/** The limit a `session.error` of this type and code is, if any; `billing_not_configured` and the like stay plain errors. */
export function copilotLimitStop(errorType: string | null, errorCode: string | null): { kind: string } | null {
  if (errorType === QUOTA_ERROR_TYPE && (!errorCode || QUOTA_ERROR_CODES.includes(errorCode))) return { kind: 'premium_requests' };
  if (errorType === 'rate_limit' && errorCode === WEEKLY_RATE_LIMIT_CODE) return { kind: 'weekly_rate_limit' };
  return null;
}

/** Events that show a model call got through, or the turn is over. */
const PROGRESS = new Set(['assistant.message_delta', 'assistant.reasoning_delta', 'assistant.usage', 'assistant.message', 'tool.execution_start', 'session.idle', 'session.error', 'abort']);

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * Translates the events of a Copilot session running here into what a Claude Code session reports (`DriverEvents`):
 * streamed text, thinking and tool names while a reply is written, the complete messages once it is, and when a turn
 * starts, ends or fails. The complete messages come from the same converter as a session read from disk, so the live
 * transcript and the file agree.
 */
export class CopilotLive {
  private readonly converter = new CopilotConverter();
  private streaming = false;
  /** The retry line is up: the next sign of progress takes it down. */
  private retrying = false;
  /** The newest snapshot of Copilot's predictions (`epoch`, `revision`), and the reply in it. */
  private prediction: { epoch: number; revision: number } | null = null;
  private reply: string | null = null;
  /** The calls that run, by id, in the order they started: the "now" line shows the newest and stays until none is left. */
  private readonly steps = new Map<string, LiveStep>();
  /** Names calls that came without an id, so two of them never collide. */
  private anonymous = 0;
  /** Premium requests this session has used while it ran here. */
  private spent = 0;

  constructor(private readonly events: Pick<DriverEvents, 'stream' | 'messages' | 'state' | 'usage' | 'model' | 'compacting' | 'apiRetry' | 'step' | 'suggestion' | 'limit'>) {}

  handle(event: CopilotEvent): void {
    const data = (event.data ?? {}) as Record<string, unknown>;
    const messages = this.converter.push(event);
    // A turn's last messages (MCP calls it held) are in before it ends.
    const ends = event.type === 'session.idle' || event.type === 'session.error';
    if (ends) this.send(messages);
    // A subagent's own steps stay out of the conversation, as on disk.
    const sub = !!str(data.parentToolCallId);
    // A reply, a tool or a call's cost means the call got through.
    if (this.retrying && !sub && PROGRESS.has(event.type)) this.retry(null);
    switch (event.type) {
      case 'assistant.turn_start':
        if (!sub) {
          // What it guessed answered the turn before.
          this.reply = null;
          this.events.state('running');
        }
        break;
      case 'assistant.message_delta':
        if (!sub && str(data.deltaContent)) this.delta('text', str(data.deltaContent)!);
        break;
      case 'assistant.reasoning_delta':
        if (!sub && str(data.deltaContent)) this.delta('thinking', str(data.deltaContent)!);
        break;
      case 'tool.execution_start': {
        const name = str(data.toolName);
        if (!sub && name && !isHiddenTool(name)) {
          const tool = claudeTool(name, data.arguments, data);
          this.delta('tool', tool.name);
          const step = liveStepOf(tool.name, tool.input);
          const id = str(data.toolCallId) ?? `call-${this.anonymous++}`;
          // A start of an id again is the newest: it moves to the end.
          this.steps.delete(id);
          this.steps.set(id, step);
          this.events.step?.(step);
        }
        break;
      }
      case 'tool.execution_complete': {
        const id = str(data.toolCallId);
        if (id && this.steps.delete(id)) this.events.step?.([...this.steps.values()].at(-1) ?? null);
        break;
      }
      case 'session.usage_info': {
        // How full the context is: what the next request sends, of what the model takes.
        const tokens = data.currentTokens;
        const limit = data.tokenLimit;
        const categories = [
          { name: 'System prompt', tokens: data.systemTokens },
          { name: 'Messages', tokens: data.conversationTokens },
          { name: 'Tool definitions', tokens: data.toolDefinitionsTokens },
        ].flatMap((c) => (typeof c.tokens === 'number' ? [{ name: c.name, tokens: c.tokens }] : []));
        if (typeof tokens === 'number' && typeof limit === 'number' && limit > 0) this.events.usage({ contextTokens: tokens, contextMax: limit, ...(categories.length ? { categories } : {}) });
        break;
      }
      case 'assistant.usage':
        // Each model call's cost, in premium requests (a cheaper model costs a fraction of one).
        if (typeof data.cost === 'number') {
          this.spent += data.cost;
          this.events.usage({ spent: { amount: Math.round(this.spent * 100) / 100, unit: 'premium requests' } });
        }
        break;
      case 'session.model_change': {
        // Auto with a Fusion tier is that tier, as the model menu has it.
        const model = modelOfChange(data);
        if (model) this.events.model(model);
        break;
      }
      case 'model.call_failure': {
        // A failed call the runtime goes on with (the turn's own error follows when it doesn't). A sub-agent's isn't this turn's.
        if (sub || (str(data.source) ?? 'top_level') !== 'top_level') break;
        const status = typeof data.statusCode === 'number' ? data.statusCode : null;
        // Copilot says how many tries it has left to no one: 0 leaves "(1 of 3)" out of the line.
        this.retry({ attempt: (typeof data.retryAttempt === 'number' ? data.retryAttempt : 0) + 1, maxRetries: 0, delayMs: 0, status, at: Date.now(), ...(status === null && data.failureKind === 'transport' ? { noResponse: true } : {}) });
        break;
      }
      case 'assistant.service_tier_wait': {
        // The flex tier had no capacity: the runtime waits and asks again, like Claude Code's overloaded API.
        const wait = typeof data.retryAfterSeconds === 'number' ? data.retryAfterSeconds : 0;
        this.retry({ attempt: typeof data.attempt === 'number' ? data.attempt : 1, maxRetries: 0, delayMs: Math.max(0, wait) * 1000, status: 529, at: Date.now() });
        break;
      }
      case 'next_action_prediction.changed':
        if (!sub) this.predicted(data);
        break;
      case 'session.compaction_start':
        this.events.compacting?.(true);
        break;
      case 'session.compaction_complete':
        this.events.compacting?.(false);
        break;
      case 'session.idle':
        this.endStep();
        this.clear();
        this.events.state('idle');
        // A guess that came before the turn ended is offered now.
        if (this.reply) this.events.suggestion?.(this.reply);
        break;
      case 'session.error': {
        this.endStep();
        this.clear();
        const message = str(data.message) ?? 'GitHub Copilot stopped with an error';
        // A limit of the account that resets monthly or weekly, so nothing waits for it by itself: the premium requests are used up (a 402;
        // with an error code only the two quota ones, not a billing setup that is missing), or the weekly rate limit is hit.
        const stop = copilotLimitStop(str(data.errorType), str(data.errorCode));
        if (stop) this.events.limit?.({ ...stop, resetsAt: null, message, resumes: false });
        this.events.state('error', message);
        break;
      }
      default:
        break;
    }
    if (!ends) this.send(messages);
  }

  /**
   * Copilot's guess at your next message. Snapshots can arrive out of order: the highest (epoch, revision) is the
   * current one. A steer is for the turn that runs, not a reply; one already applied (autopilot) leaves nothing to take.
   */
  private predicted(data: Record<string, unknown>): void {
    const { epoch, revision } = data;
    if (typeof epoch !== 'number' || typeof revision !== 'number') return;
    if (this.prediction && (epoch < this.prediction.epoch || (epoch === this.prediction.epoch && revision <= this.prediction.revision))) return;
    this.prediction = { epoch, revision };
    const reply = (Array.isArray(data.suggestions) ? data.suggestions : []).find((s: Record<string, unknown>) => s?.kind === 'reply' && s.applied !== true && typeof s.text === 'string' && s.text.trim());
    this.reply = reply ? String(reply.text) : null;
    this.events.suggestion?.(this.reply);
  }

  private endStep(): void {
    if (!this.steps.size) return;
    this.steps.clear();
    this.events.step?.(null);
  }

  private retry(retry: ApiRetry | null): void {
    this.retrying = retry !== null;
    this.events.apiRetry?.(retry);
  }

  private send(messages: ReturnType<CopilotConverter['push']>): void {
    if (!messages.length) return;
    // The complete message takes the place of what streamed.
    this.clear();
    if (!messages.some((m) => m.replaces)) return this.events.messages(messages);
    // What Copilot's file doesn't keep (a whole plan) is kept as a note, in its place among the others.
    for (const message of messages) this.events.messages([message], message.replaces ? { keep: true } : undefined);
  }

  private delta(kind: 'text' | 'thinking' | 'tool', text: string): void {
    this.streaming = true;
    this.events.stream({ kind, text });
  }

  private clear(): void {
    if (!this.streaming) return;
    this.streaming = false;
    this.events.stream({ kind: 'clear', text: '' });
  }
}
