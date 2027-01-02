import type { DatabaseSync } from 'node:sqlite';
import { type PersonaChoice, readCompanionChat, type CompanionChat, COMPANION_ASK_STATES, isCompanionReach, type CompanionAsk, type CompanionReach, type CompanionAskState, type CompanionRelay, firstUnusedBody, firstUnusedColor, isCompanionAppearance, isCompanionBody, isCompanionColor, isCompanionVoice, isRuleTool, readLookSchedule, readWork, workFromLook, briefSchedule, type CompanionWork, type WorkRun, type CardPart, type CompanionCard, type CardState, type DecisionCard, isCardKind, MAX_CARDS, type CompanionSource, type SourceStatus, type SourceTool, isSourceLevel, isGithub, readRepos, type CompanionDuty, readDutyWhen, type CompanionAppearance, type CompanionBody, type CompanionColor, type CompanionVoice, type CompanionRule, type CompanionSessionKind, type CompanionSuggestion, type CompanionQuestion, type CompanionQuestionState, type HandledQuestion, type WaitingLater, type LookSchedule, type RuleChoice, type RuleTool, type SuggestionState } from '@seshboard/protocol';

/** A companion as it is stored: `companions` and its rows in `companion_projects`. */
export interface StoredCompanion {
  id: string;
  name: string;
  profileId: string | null;
  model: string | null;
  effort: string | null;
  instructions: string;
  /** When its instructions last changed; null for one from before that has not changed them since. */
  instructionsAt: number | null;
  sessionId: string | null;
  /** Paused: it starts no sessions until you resume it. */
  paused: boolean;
  /** How it works for you (`companionWork.ts`): stored, or read from its background look until it is saved. */
  work: CompanionWork;
  /** Its brief's schedule on the look's scheduler (`briefSchedule`): off while it works On demand. */
  look: LookSchedule;
  /** Its background look as it was stored before How it works for you (kept for the one-time move of an every-few-hours look). */
  oldLook: LookSchedule;
  /** Whether `work` is stored yet, or still read from the look. */
  workStored: boolean;
  /** Since when its brief's schedule counts, and when the brief last ran. */
  lookSince: number | null;
  lastLookAt: number | null;
  /** The last time a due brief couldn't run, and why; null once a look runs or the schedule changes. */
  lookSkipAt: number | null;
  lookSkipReason: string | null;
  createdAt: number;
  /** The projects it reaches, by folder; null for all of them (no rows). */
  projects: string[] | null;
  /** Its projects only (the default), its projects and `folders`, or anywhere on this computer. */
  reach: CompanionReach;
  /** The folders its reach `folders` adds, normalised (`normaliseFolder`); kept under the other reaches, unused there. */
  folders: string[];
  /** How it looks and writes (`companionFaces.ts`). */
  appearance: CompanionAppearance;
  body: CompanionBody;
  color: CompanionColor;
  voice: CompanionVoice;
  /** Its own persona text, in the user's words; empty: none. Kept while it links to a persona. */
  persona: string;
  /** The persona it links to (`PersonaStore`), whose text it goes by; null: none. */
  personaId: string | null;
  /** Its place on the nav rail (0 first), null while it isn't pinned there. */
  railPin: number | null;
  /** How its chat looks, and the canvas beside it (`companionChat.ts`). */
  chat: CompanionChat;
  /** Had a duty on when duties began to run On demand (v132), and wasn't told about it yet. */
  dutiesUntold: boolean;
}

/** What a companion's fields are when stored: how it looks may be left to the store (the first body and colour free). */
export type CompanionFields = Omit<StoredCompanion, 'id' | 'instructionsAt' | 'sessionId' | 'createdAt' | 'paused' | 'railPin' | 'work' | 'oldLook' | 'workStored' | 'look' | 'lookSince' | 'lastLookAt' | 'lookSkipAt' | 'lookSkipReason' | 'appearance' | 'body' | 'color' | 'voice' | 'persona' | 'personaId' | 'reach' | 'folders' | 'chat' | 'dutiesUntold'> & {
  persona?: string;
  /** Left out: as it is (none for a new one). */
  personaId?: string | null;
  /** Left out: as they are (Detailed, no canvas for a new one). */
  chatStyle?: CompanionChat['chatStyle'];
  canvas?: CompanionChat['canvas'];
  canvasOpen?: boolean;
  /** Left out: as it is (Its projects for a new one). */
  reach?: CompanionReach;
  /** Left out: as they are (none for a new one). */
  folders?: string[];
  appearance?: CompanionAppearance;
  body?: CompanionBody | null;
  color?: CompanionColor | null;
  voice?: CompanionVoice;
};

/** A source as stored: your settings, and what its last test found. */
export interface StoredSource extends CompanionSource {
  status: SourceStatus | null;
  serverTools: SourceTool[];
}

/** An ask as stored: what the windows see, and what ties it to the companion's turn. */
export interface StoredCompanionAsk extends CompanionAsk {
  /** The companion's session it went to (null while that session starts). */
  companionSessionId: string | null;
  /** Its entry in that session's Up next while it waits there. */
  queueId: string | null;
}

/** Its folders as stored (a JSON array of paths); none when the column holds anything else. */
function readFolders(json: string | null): string[] {
  try {
    const value: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(value) ? value.filter((f): f is string => typeof f === 'string' && f !== '') : [];
  } catch {
    return [];
  }
}

/** Its chat settings as stored; the defaults when the column holds anything else. */
function readChat(json: string | null): CompanionChat {
  try {
    return readCompanionChat(json ? JSON.parse(json) : null);
  } catch {
    return readCompanionChat(null);
  }
}

const ASK_COLUMNS = 'id, companion_id AS companionId, companion_name AS companionName, companion_session_id AS companionSessionId, from_session_id AS fromSessionId, text, attachments, at, state, queue_id AS queueId, answer, error, done_at AS doneAt, computer_id AS computerId, computer_name AS computerName';
const readAsk = ({ computerId, computerName, ...row }: Record<string, unknown>): StoredCompanionAsk => ({
  ...(row as unknown as StoredCompanionAsk),
  state: COMPANION_ASK_STATES.includes(row.state as CompanionAskState) ? (row.state as CompanionAskState) : 'failed',
  // One to a companion on another computer names it; one here has no `computer` at all, as before.
  ...(typeof computerId === 'string' ? { computer: { id: computerId, name: typeof computerName === 'string' ? computerName : computerId } } : {}),
});

/** A session a companion started. */
export interface StoredCompanionSession {
  companionId: string;
  sessionId: string;
  projectRoot: string;
  title: string;
  startedAt: number;
  kind: CompanionSessionKind;
  /** Its lane colour (`JOB_LANES`), given when it started; null for a row from before lanes until it is read. */
  lane: number | null;
  /** The message of yours in the chat that began the turn it was started in (board 16): its uuid and first line. Null: none known. */
  startedFrom: { key: string; excerpt: string } | null;
  summary: { lines: string[]; at: number } | null;
}

/**
 * `companions`, `companion_projects` and `companion_sessions` (#424): each companion, the projects it reaches and the
 * sessions it started. User data: they survive a restart and a cache rebuild.
 */
/**
 * The companion that started a session (a worker or an orchestrator, not one of its own chats), read straight from the
 * table: the session index asks it for every summary, before the store exists, and it must see a start at once.
 */
export function companionStarterOf(db: DatabaseSync): (sessionId: string) => string | null {
  const one = db.prepare("SELECT companion_id AS id FROM companion_sessions WHERE session_id = ? AND kind != 'own' LIMIT 1");
  return (sessionId) => (one.get(sessionId) as { id: string } | undefined)?.id ?? null;
}

/** A companion's newest card that still stands, and the newest that asks you to decide (null: none). */
export interface CompanionNews {
  at: number;
  decisionAt: number | null;
}

/**
 * The news in a companion's own chat, by that chat's session; null for any other session, and without any card that
 * stands. A card you answered or put away is no news, nor is the line of a skipped brief.
 */
export function companionNewsOf(db: DatabaseSync): (sessionId: string) => CompanionNews | null {
  const one = db.prepare(
    `SELECT MAX(k.at) AS at, MAX(CASE WHEN k.kind IN ('proposal', 'change') THEN k.at END) AS decisionAt
     FROM companions c JOIN companion_cards k ON k.companion_id = c.id
     WHERE c.session_id = ? AND k.state = 'open' AND k.kind != 'skipped'`,
  );
  return (sessionId) => {
    const row = one.get(sessionId) as { at: number | null; decisionAt: number | null };
    return row.at === null ? null : { at: row.at, decisionAt: row.decisionAt };
  };
}

type QuestionRow = Pick<CompanionQuestion, 'id' | 'companionId' | 'job' | 'question' | 'askedAt' | 'state'> & { choicesJson: string; context: string | null; detailsJson: string | null; recommended: number | null; laterUntil: number | null };

const toQuestion = (row: QuestionRow): CompanionQuestion => ({
  id: row.id,
  companionId: row.companionId,
  job: row.job,
  question: row.question,
  ...(row.context ? { context: row.context } : {}),
  choices: JSON.parse(row.choicesJson) as string[],
  ...(row.detailsJson ? { details: JSON.parse(row.detailsJson) as string[] } : {}),
  ...(row.recommended === null ? {} : { recommended: row.recommended }),
  askedAt: row.askedAt,
  state: row.state,
  ...(row.laterUntil === null ? {} : { laterUntil: row.laterUntil }),
});

export class CompanionStore {
  private readonly statements;
  /** The news in a companion's chat, by its session (`companionNewsOf`). */
  readonly newsIn: (sessionId: string) => CompanionNews | null;
  /** Read once: every start of a session asks whether it is a companion's. */
  private cache: { companions: StoredCompanion[]; sessions: StoredCompanionSession[]; rules: CompanionRule[] } | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.newsIn = companionNewsOf(db);
    this.statements = {
      companions: db.prepare('SELECT id, name, profile_id AS profileId, model, effort, instructions, instructions_at AS instructionsAt, session_id AS sessionId, paused, look_json AS lookJson, work_json AS workJson, look_since AS lookSince, last_look_at AS lastLookAt, look_skip_at AS lookSkipAt, look_skip_reason AS lookSkipReason, created_at AS createdAt, appearance, body, color, voice, persona, persona_id AS personaId, reach, folders_json AS foldersJson, rail_pin AS railPin, chat_json AS chatJson, no_projects AS noProjects, duties_untold AS dutiesUntold FROM companions ORDER BY created_at, rowid'),
      clearRailPins: db.prepare('UPDATE companions SET rail_pin = NULL WHERE rail_pin IS NOT NULL'),
      setChat: db.prepare('UPDATE companions SET chat_json = ? WHERE id = ?'),
      setNoProjects: db.prepare('UPDATE companions SET no_projects = ? WHERE id = ?'),
      setRailPin: db.prepare('UPDATE companions SET rail_pin = ? WHERE id = ?'),
      projects: db.prepare('SELECT companion_id AS companionId, project_root AS projectRoot FROM companion_projects ORDER BY rowid'),
      sessions: db.prepare('SELECT companion_id AS companionId, session_id AS sessionId, project_root AS projectRoot, title, kind, started_at AS startedAt, lane, started_from_key AS startedFromKey, started_from_excerpt AS startedFromExcerpt, summary_json AS summaryJson FROM companion_sessions ORDER BY started_at, rowid'),
      setSummary: db.prepare("UPDATE companion_sessions SET summary_json = ? WHERE companion_id = ? AND session_id = ? AND kind != 'own'"),
      rules: db.prepare("SELECT companion_id AS companionId, project_root AS projectRoot, tool, choice, last_applied_at AS lastAppliedAt FROM companion_rules ORDER BY rowid"),
      setRule: db.prepare('INSERT INTO companion_rules (companion_id, project_root, tool, choice) VALUES (?, ?, ?, ?) ON CONFLICT (companion_id, project_root, tool) DO UPDATE SET choice = excluded.choice'),
      removeRule: db.prepare('DELETE FROM companion_rules WHERE companion_id = ? AND project_root = ? AND tool = ?'),
      removeRules: db.prepare('DELETE FROM companion_rules WHERE companion_id = ?'),
      ruleApplied: db.prepare('UPDATE companion_rules SET last_applied_at = ? WHERE companion_id = ? AND project_root = ? AND tool = ?'),
      add: db.prepare('INSERT INTO companions (id, name, profile_id, model, effort, instructions, instructions_at, session_id, created_at, appearance, body, color, voice, persona, persona_id, reach, folders_json) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      update: db.prepare('UPDATE companions SET name = ?, profile_id = ?, model = ?, effort = ?, instructions = ?, instructions_at = ?, appearance = ?, body = ?, color = ?, voice = ?, persona = ?, persona_id = ?, reach = ?, folders_json = ? WHERE id = ?'),
      setPersona: db.prepare('UPDATE companions SET persona = ?, persona_id = ? WHERE id = ?'),
      setReach: db.prepare('UPDATE companions SET reach = ?, folders_json = ? WHERE id = ?'),
      setLooks: db.prepare('UPDATE companions SET body = ?, color = ? WHERE id = ?'),
      setSession: db.prepare('UPDATE companions SET session_id = ? WHERE id = ?'),
      setPaused: db.prepare('UPDATE companions SET paused = ? WHERE id = ?'),
      setWork: db.prepare('UPDATE companions SET work_json = ? WHERE id = ?'),
      dutiesTold: db.prepare('UPDATE companions SET duties_untold = 0 WHERE id = ?'),
      setWorkSince: db.prepare('UPDATE companions SET work_json = ?, look_since = ?, look_skip_at = NULL, look_skip_reason = NULL WHERE id = ?'),
      looked: db.prepare('UPDATE companions SET last_look_at = ?, look_skip_at = NULL, look_skip_reason = NULL WHERE id = ?'),
      lookSkipped: db.prepare('UPDATE companions SET look_skip_at = ?, look_skip_reason = ? WHERE id = ?'),
      suggestions: db.prepare('SELECT id, companion_id AS companionId, project_root AS projectRoot, text, state, created_at AS createdAt FROM companion_suggestions WHERE companion_id = ? ORDER BY created_at, rowid'),
      addSuggestion: db.prepare('INSERT INTO companion_suggestions (id, companion_id, project_root, text, state, created_at) VALUES (?, ?, ?, ?, \'new\', ?)'),
      answerSuggestion: db.prepare('UPDATE companion_suggestions SET state = ?, answered_at = ? WHERE id = ?'),
      removeSuggestions: db.prepare('DELETE FROM companion_suggestions WHERE companion_id = ?'),
      questions: db.prepare("SELECT id, companion_id AS companionId, job, question, context, choices_json AS choicesJson, details_json AS detailsJson, recommended, asked_at AS askedAt, state, later_until AS laterUntil FROM companion_questions WHERE companion_id = ? AND state != 'answered' ORDER BY asked_at, rowid"),
      handled: db.prepare("SELECT id, companion_id AS companionId, job, question, context, choices_json AS choicesJson, details_json AS detailsJson, recommended, asked_at AS askedAt, state, later_until AS laterUntil, answer, answered_at AS handledAt FROM companion_questions WHERE companion_id = ? AND state = 'answered' AND answered_at >= ? ORDER BY answered_at DESC, rowid DESC LIMIT 50"),
      addQuestion: db.prepare("INSERT INTO companion_questions (id, companion_id, job, question, context, choices_json, details_json, recommended, state, asked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)"),
      replaceQuestion: db.prepare('UPDATE companion_questions SET question = ?, context = ?, choices_json = ?, details_json = ?, recommended = ? WHERE id = ?'),
      setQuestionState: db.prepare('UPDATE companion_questions SET state = ?, answered_at = ?, later_until = ?, answer = ? WHERE id = ?'),
      dueQuestions: db.prepare("UPDATE companion_questions SET state = 'open' WHERE state = 'later' AND later_until IS NOT NULL AND later_until <= ?"),
      later: db.prepare('SELECT item, until FROM companion_later WHERE companion_id = ? ORDER BY rowid'),
      putOff: db.prepare('INSERT INTO companion_later (companion_id, item, until) VALUES (?, ?, ?) ON CONFLICT (companion_id, item) DO UPDATE SET until = excluded.until'),
      takeBack: db.prepare('DELETE FROM companion_later WHERE companion_id = ? AND item = ?'),
      dueLater: db.prepare('DELETE FROM companion_later WHERE until IS NOT NULL AND until <= ?'),
      removeLater: db.prepare('DELETE FROM companion_later WHERE companion_id = ?'),
      follows: db.prepare('SELECT root, follow FROM companion_follows WHERE companion_id = ?'),
      setFollow: db.prepare('INSERT INTO companion_follows (companion_id, root, follow) VALUES (?, ?, ?) ON CONFLICT (companion_id, root) DO UPDATE SET follow = excluded.follow'),
      removeFollows: db.prepare('DELETE FROM companion_follows WHERE companion_id = ?'),
      removeQuestions: db.prepare('DELETE FROM companion_questions WHERE companion_id = ?'),
      addLook: db.prepare('INSERT INTO companion_looks (companion_id, at, tokens, tokens_unknown, suggestions, error, kind, ref, cards) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      runsSince: db.prepare('SELECT at, kind, tokens, tokens_unknown FROM companion_looks WHERE companion_id = ? AND at >= ? ORDER BY at'),
      looks: db.prepare("SELECT at, tokens, tokens_unknown, suggestions, error, cards FROM companion_looks WHERE companion_id = ? AND kind = 'brief' ORDER BY at DESC, id DESC LIMIT ?"),
      removeLooks: db.prepare('DELETE FROM companion_looks WHERE companion_id = ?'),
      cards: db.prepare('SELECT id, at, kind, card_json AS cardJson, state, ref FROM companion_cards WHERE companion_id = ? ORDER BY at DESC, rowid DESC LIMIT ?'),
      card: db.prepare('SELECT id, companion_id AS companionId, at, kind, card_json AS cardJson, state, ref FROM companion_cards WHERE id = ?'),
      addCard: db.prepare('INSERT INTO companion_cards (id, companion_id, at, kind, card_json, state, ref, parts_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
      cardParts: db.prepare('SELECT parts_json AS partsJson FROM companion_cards WHERE id = ? AND companion_id = ?'),
      setCard: db.prepare('UPDATE companion_cards SET card_json = ?, state = ? WHERE id = ?'),
      trimCards: db.prepare('DELETE FROM companion_cards WHERE companion_id = ? AND id NOT IN (SELECT id FROM companion_cards WHERE companion_id = ? ORDER BY at DESC, rowid DESC LIMIT ?)'),
      removeCards: db.prepare('DELETE FROM companion_cards WHERE companion_id = ?'),
      fired: db.prepare('SELECT 1 FROM companion_event_fires WHERE companion_id = ? AND key = ?'),
      fire: db.prepare('INSERT OR IGNORE INTO companion_event_fires (companion_id, key, at) VALUES (?, ?, ?)'),
      removeFires: db.prepare('DELETE FROM companion_event_fires WHERE companion_id = ?'),
      sources: db.prepare('SELECT id, kind, ref, on_ AS isOn, level, notes, tools_json AS toolsJson, repos_json AS reposJson, status_json AS statusJson, server_tools_json AS serverToolsJson FROM companion_sources WHERE companion_id = ? ORDER BY created_at, rowid'),
      addSource: db.prepare('INSERT INTO companion_sources (id, companion_id, kind, ref, on_, level, notes, tools_json, repos_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      setSource: db.prepare('UPDATE companion_sources SET on_ = ?, level = ?, notes = ?, tools_json = ?, repos_json = ? WHERE id = ?'),
      setSourceStatus: db.prepare('UPDATE companion_sources SET status_json = ?, server_tools_json = COALESCE(?, server_tools_json) WHERE id = ?'),
      removeSource: db.prepare('DELETE FROM companion_sources WHERE id = ?'),
      removeSources: db.prepare('DELETE FROM companion_sources WHERE companion_id = ?'),
      duties: db.prepare('SELECT id, name, sentence, when_json AS whenJson, sources_json AS sourcesJson, outcome, on_ AS isOn, runs_json AS runsJson, paused_json AS pausedJson, skip_json AS skipJson, waiting_json AS waitingJson, since, created_at AS createdAt FROM companion_duties WHERE companion_id = ? ORDER BY created_at, rowid'),
      putDuty: db.prepare(`INSERT INTO companion_duties (id, companion_id, name, sentence, when_json, sources_json, outcome, on_, runs_json, paused_json, skip_json, waiting_json, since, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, sentence = excluded.sentence, when_json = excluded.when_json, sources_json = excluded.sources_json, outcome = excluded.outcome, on_ = excluded.on_, runs_json = excluded.runs_json, paused_json = excluded.paused_json, skip_json = excluded.skip_json, waiting_json = excluded.waiting_json, since = excluded.since`),
      removeDuty: db.prepare('DELETE FROM companion_duties WHERE id = ?'),
      removeDuties: db.prepare('DELETE FROM companion_duties WHERE companion_id = ?'),
      rename: db.prepare('UPDATE companions SET name = ? WHERE id = ?'),
      remove: db.prepare('DELETE FROM companions WHERE id = ?'),
      asksFrom: db.prepare(`SELECT ${ASK_COLUMNS} FROM companion_asks WHERE from_session_id = ? ORDER BY at, rowid`),
      openAsksOf: db.prepare(`SELECT ${ASK_COLUMNS} FROM companion_asks WHERE companion_session_id = ? AND state IN ('waiting', 'working') ORDER BY at, rowid`),
      openAsksOfCompanion: db.prepare(`SELECT ${ASK_COLUMNS} FROM companion_asks WHERE companion_id = ? AND state IN ('waiting', 'working') ORDER BY at, rowid`),
      getAsk: db.prepare(`SELECT ${ASK_COLUMNS} FROM companion_asks WHERE id = ?`),
      addAsk: db.prepare('INSERT INTO companion_asks (id, companion_id, companion_name, companion_session_id, from_session_id, text, attachments, at, state, queue_id, computer_id, computer_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      openAsksThere: db.prepare(`SELECT ${ASK_COLUMNS} FROM companion_asks WHERE computer_id IS NOT NULL AND state IN ('waiting', 'working') ORDER BY at, rowid`),
      setAsk: db.prepare('UPDATE companion_asks SET state = ?, answer = ?, error = ?, done_at = ?, queue_id = ?, companion_session_id = ? WHERE id = ?'),
      removeAsksFrom: db.prepare('DELETE FROM companion_asks WHERE from_session_id = ?'),
      relaysIn: db.prepare('SELECT id, companion_id AS companionId, chat_session_id AS chatSessionId, session_id AS sessionId, title, text, quote_key AS quoteKey, excerpt, at FROM companion_relays WHERE chat_session_id = ? ORDER BY at, rowid'),
      addRelay: db.prepare('INSERT INTO companion_relays (id, companion_id, chat_session_id, session_id, title, text, quote_key, excerpt, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      clearProjects: db.prepare('DELETE FROM companion_projects WHERE companion_id = ?'),
      addProject: db.prepare('INSERT OR IGNORE INTO companion_projects (companion_id, project_root) VALUES (?, ?)'),
      addSession: db.prepare('INSERT OR IGNORE INTO companion_sessions (companion_id, session_id, project_root, title, kind, started_at, lane, started_from_key, started_from_excerpt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      seen: db.prepare('SELECT job_id AS job, seen_at AS at FROM companion_seen WHERE companion_id = ?'),
      markSeen: db.prepare('INSERT INTO companion_seen (companion_id, job_id, seen_at) VALUES (?, ?, ?) ON CONFLICT (companion_id, job_id) DO UPDATE SET seen_at = MAX(seen_at, excluded.seen_at)'),
      removeSeen: db.prepare('DELETE FROM companion_seen WHERE companion_id = ?'),
      setLane: db.prepare('UPDATE companion_sessions SET lane = ? WHERE session_id = ? AND lane IS NULL'),
      removeSessions: db.prepare('DELETE FROM companion_sessions WHERE companion_id = ?'),
      removeSession: db.prepare('DELETE FROM companion_sessions WHERE session_id = ?'),
    };
  }

  private read() {
    if (this.cache) return this.cache;
    const projects = this.statements.projects.all() as unknown as Array<{ companionId: string; projectRoot: string }>;
    type Row = Omit<StoredCompanion, 'projects' | 'paused' | 'work' | 'oldLook' | 'workStored' | 'look' | 'appearance' | 'body' | 'color' | 'voice' | 'reach' | 'folders' | 'chat' | 'dutiesUntold'> & { dutiesUntold: number; chatJson: string | null; noProjects: number; paused: number; lookJson: string | null; workJson: string | null; appearance: string; body: string | null; color: string | null; voice: string; persona: string | null; reach: string | null; foldersJson: string | null };
    const rows = this.statements.companions.all() as unknown as Row[];
    // One stored before faces (or with a body or colour this version doesn't know) gets the first free ones, in the
    // order they were made, and keeps them.
    const bodies: string[] = rows.flatMap((r) => (isCompanionBody(r.body) ? [r.body] : []));
    const colors: string[] = rows.flatMap((r) => (isCompanionColor(r.color) ? [r.color] : []));
    for (const row of rows) {
      if (isCompanionBody(row.body) && isCompanionColor(row.color)) continue;
      const body = isCompanionBody(row.body) ? row.body : firstUnusedBody(bodies);
      const color = isCompanionColor(row.color) ? row.color : firstUnusedColor(colors);
      if (!isCompanionBody(row.body)) bodies.push(body);
      if (!isCompanionColor(row.color)) colors.push(color);
      this.statements.setLooks.run(body, color, row.id);
      row.body = body;
      row.color = color;
    }
    const companions = rows.map(({ lookJson, workJson, appearance, body, color, voice, persona, reach, foldersJson, chatJson, noProjects, ...c }) => {
      const own = projects.filter((p) => p.companionId === c.id).map((p) => p.projectRoot);
      let oldLook: LookSchedule = { kind: 'off' };
      try {
        oldLook = readLookSchedule(lookJson ? JSON.parse(lookJson) : null);
      } catch {
        // A schedule this version can't read is off.
      }
      let stored: CompanionWork | null = null;
      try {
        stored = readWork(workJson ? JSON.parse(workJson) : null);
      } catch {
        // A setting this version can't read comes from the look again.
      }
      // Until it is saved, how it works comes from its background look (`workFromLook`).
      const work = stored ?? workFromLook(oldLook).work;
      return { ...c, paused: c.paused === 1, dutiesUntold: c.dutiesUntold === 1, work, oldLook, workStored: stored !== null, look: briefSchedule(work), projects: own.length ? own : noProjects ? [] : null, chat: readChat(chatJson), appearance: isCompanionAppearance(appearance) ? appearance : 'face', body: body as CompanionBody, color: color as CompanionColor, voice: isCompanionVoice(voice) ? voice : 'calm', persona: persona ?? '', reach: isCompanionReach(reach) ? reach : 'projects', folders: readFolders(foldersJson) };
    });
    const rules = (this.statements.rules.all() as unknown as Array<Omit<CompanionRule, 'projectRoot' | 'tool' | 'choice'> & { projectRoot: string; tool: string; choice: string }>)
      .filter((r) => isRuleTool(r.tool) && (r.choice === 'ask' || r.choice === 'allow' || r.choice === 'block'))
      .map((r) => ({ ...r, projectRoot: r.projectRoot === '' ? null : r.projectRoot, tool: r.tool as RuleTool, choice: r.choice as RuleChoice }));
    type SessionRow = Omit<StoredCompanionSession, 'startedFrom' | 'summary'> & { startedFromKey: string | null; startedFromExcerpt: string | null; summaryJson: string | null };
    const sessions = (this.statements.sessions.all() as unknown as SessionRow[]).map(({ startedFromKey, startedFromExcerpt, summaryJson, ...s }) => ({
      ...s,
      startedFrom: startedFromKey ? { key: startedFromKey, excerpt: startedFromExcerpt ?? '' } : null,
      summary: summaryJson ? JSON.parse(summaryJson) as StoredCompanionSession['summary'] : null,
    }));
    this.cache = { companions, sessions, rules };
    return this.cache;
  }

  list(): StoredCompanion[] {
    return this.read().companions;
  }

  get(id: string): StoredCompanion | null {
    return this.read().companions.find((c) => c.id === id) ?? null;
  }

  /** The companion whose own session this is, or null. */
  bySession(sessionId: string): StoredCompanion | null {
    return this.read().companions.find((c) => c.sessionId === sessionId) ?? null;
  }

  add(id: string, fields: CompanionFields): StoredCompanion {
    const others = this.list();
    const body = fields.body ?? firstUnusedBody(others.map((c) => c.body));
    const color = fields.color ?? firstUnusedColor(others.map((c) => c.color));
    this.db.exec('BEGIN');
    try {
      this.statements.add.run(id, fields.name, fields.profileId, fields.model, fields.effort, fields.instructions, fields.instructions ? this.now() : null, this.now(), fields.appearance ?? 'face', body, color, fields.voice ?? 'calm', fields.persona ?? '', fields.personaId ?? null, fields.reach ?? 'projects', JSON.stringify(fields.folders ?? []));
      for (const root of fields.projects ?? []) this.statements.addProject.run(id, root);
      this.putChat(id, fields, undefined);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.cache = null;
    return this.get(id)!;
  }

  update(id: string, fields: CompanionFields): void {
    const current = this.get(id);
    this.db.exec('BEGIN');
    try {
      this.statements.update.run(fields.name, fields.profileId, fields.model, fields.effort, fields.instructions, current && current.instructions === fields.instructions ? current.instructionsAt : this.now(), fields.appearance ?? current?.appearance ?? 'face', fields.body ?? current?.body ?? 'blob', fields.color ?? current?.color ?? 'violet', fields.voice ?? current?.voice ?? 'calm', fields.persona ?? current?.persona ?? '', fields.personaId === undefined ? (current?.personaId ?? null) : fields.personaId, fields.reach ?? current?.reach ?? 'projects', JSON.stringify(fields.folders ?? current?.folders ?? []), id);
      this.statements.clearProjects.run(id);
      for (const root of fields.projects ?? []) this.statements.addProject.run(id, root);
      this.putChat(id, fields, current?.chat);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.cache = null;
  }

  /** Its chat settings (a field left out: as it is), and whether it has no projects rather than all of them. Runs in the caller's transaction. */
  private putChat(id: string, fields: CompanionFields, current: CompanionChat = readCompanionChat(null)): void {
    const chat: CompanionChat = { chatStyle: fields.chatStyle ?? current.chatStyle, canvas: fields.canvas === undefined ? current.canvas : fields.canvas, canvasOpen: fields.canvasOpen ?? current.canvasOpen };
    this.statements.setChat.run(JSON.stringify(chat), id);
    this.statements.setNoProjects.run(fields.projects?.length === 0 ? 1 : 0, id);
  }

  /** Pins these companions to the rail, in this order; every other one is unpinned. */
  setRailPins(ids: readonly string[]): void {
    this.db.exec('BEGIN');
    try {
      this.statements.clearRailPins.run();
      ids.forEach((id, index) => this.statements.setRailPin.run(index, id));
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.cache = null;
  }

  /** Its persona alone: the one it links to, and its own text. One statement, so it also runs inside an import. */
  setPersona(id: string, choice: PersonaChoice): void {
    this.statements.setPersona.run(choice.persona, choice.personaId, id);
    this.cache = null;
  }

  setPaused(id: string, paused: boolean): void {
    this.statements.setPaused.run(paused ? 1 : 0, id);
    this.cache = null;
  }

  /** Sets its reach and its folders only (a card's "Always allow" folder), leaving the rest as it is. */
  setReach(id: string, reach: CompanionReach, folders: readonly string[]): void {
    this.statements.setReach.run(reach, JSON.stringify(folders), id);
    this.cache = null;
  }

  rename(id: string, name: string): void {
    this.statements.rename.run(name, id);
    this.cache = null;
  }

  setSession(id: string, sessionId: string | null): void {
    this.statements.setSession.run(sessionId, id);
    this.cache = null;
  }

  /** The companion is gone, with what it knew of the sessions it started (they stay, on their own). */
  remove(id: string): void {
    this.statements.remove.run(id);
    this.statements.clearProjects.run(id);
    this.statements.removeSessions.run(id);
    this.statements.removeRules.run(id);
    this.statements.removeSeen.run(id);
    this.statements.removeSuggestions.run(id);
    this.statements.removeQuestions.run(id);
    this.statements.removeLater.run(id);
    this.statements.removeFollows.run(id);
    this.statements.removeLooks.run(id);
    this.statements.removeCards.run(id);
    this.statements.removeFires.run(id);
    this.statements.removeSources.run(id);
    this.statements.removeDuties.run(id);
    this.cache = null;
  }

  // --- Duties (section 4) ----------------------------------------------------------------------------------------------

  /** Its duties, in the order you made them, with when each was made. */
  dutiesOf(companionId: string): Array<CompanionDuty & { createdAt: number }> {
    type Row = { id: string; name: string; sentence: string; whenJson: string; sourcesJson: string; outcome: string; isOn: number; runsJson: string; pausedJson: string | null; skipJson: string | null; waitingJson: string | null; since: number | null; createdAt: number };
    const json = <T>(text: string | null, fallback: T): T => {
      try {
        return text ? (JSON.parse(text) as T) : fallback;
      } catch {
        return fallback;
      }
    };
    return (this.statements.duties.all(companionId) as unknown as Row[]).flatMap((r) => {
      const when = readDutyWhen(json<unknown>(r.whenJson, null));
      if (!when) return [];
      const outcome = r.outcome === 'draft' || r.outcome === 'act' ? r.outcome : 'tell';
      return [{ id: r.id, name: r.name, sentence: r.sentence, when, sources: json<string[]>(r.sourcesJson, []).filter((s) => typeof s === 'string'), outcome, on: r.isOn === 1, runs: json<CompanionDuty['runs']>(r.runsJson, []), paused: json<CompanionDuty['paused']>(r.pausedJson, null), skip: json<CompanionDuty['skip']>(r.skipJson, null), waiting: json<CompanionDuty['waiting']>(r.waitingJson, null), ...(r.since !== null ? { since: r.since } : {}), createdAt: r.createdAt }];
    });
  }

  /** Saves a duty: a new one, or the changes to one (its runs and pause with it). */
  putDuty(companionId: string, duty: CompanionDuty, createdAt = this.now()): void {
    this.statements.putDuty.run(duty.id, companionId, duty.name, duty.sentence, JSON.stringify(duty.when), JSON.stringify(duty.sources), duty.outcome, duty.on ? 1 : 0, JSON.stringify(duty.runs), duty.paused ? JSON.stringify(duty.paused) : null, duty.skip ? JSON.stringify(duty.skip) : null, duty.waiting ? JSON.stringify(duty.waiting) : null, duty.since ?? null, createdAt);
  }

  /** The upgrade's notice about its duties is done with (`Companions.tellDutiesRun`). */
  dutiesTold(id: string): void {
    this.statements.dutiesTold.run(id);
    this.cache = null;
  }

  removeDuty(id: string): void {
    this.statements.removeDuty.run(id);
  }

  // --- Sources (section 3) ---------------------------------------------------------------------------------------------

  /** Its sources, in the order you added them, with what their last test found. */
  sourcesOf(companionId: string): StoredSource[] {
    const rows = this.statements.sources.all(companionId) as unknown as Array<{ id: string; kind: string; ref: string; isOn: number; level: string; notes: string; toolsJson: string | null; reposJson: string | null; statusJson: string | null; serverToolsJson: string | null }>;
    const json = <T>(text: string | null, fallback: T): T => {
      try {
        return text ? (JSON.parse(text) as T) : fallback;
      } catch {
        return fallback;
      }
    };
    return rows.flatMap((r) => {
      if (r.kind !== 'skill' && r.kind !== 'mcp' && r.kind !== 'builtin') return [];
      const tools = json<Record<string, boolean> | null>(r.toolsJson, null);
      return [{ id: r.id, kind: r.kind, ref: r.ref, on: r.isOn === 1, level: isSourceLevel(r.level) ? r.level : 'read', notes: r.notes, ...(tools ? { tools } : {}), ...(isGithub(r) ? { repos: readRepos(json<unknown>(r.reposJson, null)) } : {}), status: json<SourceStatus | null>(r.statusJson, null), serverTools: json<SourceTool[]>(r.serverToolsJson, []) }];
    });
  }

  addSource(companionId: string, source: CompanionSource): void {
    this.statements.addSource.run(source.id, companionId, source.kind, source.ref, source.on ? 1 : 0, source.level, source.notes, source.tools ? JSON.stringify(source.tools) : null, source.repos ? JSON.stringify(source.repos) : null, this.now());
  }

  setSource(source: CompanionSource): void {
    this.statements.setSource.run(source.on ? 1 : 0, source.level, source.notes, source.tools ? JSON.stringify(source.tools) : null, source.repos ? JSON.stringify(source.repos) : null, source.id);
  }

  /** A test ran: its status, and for an MCP server the tools it listed (null keeps the ones from before). */
  setSourceStatus(id: string, status: SourceStatus, serverTools: SourceTool[] | null): void {
    this.statements.setSourceStatus.run(JSON.stringify(status), serverTools ? JSON.stringify(serverTools) : null, id);
  }

  removeSource(id: string): void {
    this.statements.removeSource.run(id);
  }

  // --- Cards in its chat (board 22) ----------------------------------------------------------------------------------

  private readCard(row: { id: string; at: number; kind: string; cardJson: string; state: string; ref: string | null }, companionId: string): CompanionCard | null {
    if (!isCardKind(row.kind)) return null;
    try {
      const card = JSON.parse(row.cardJson) as Partial<CompanionCard>;
      const state = (['open', 'done', 'undone', 'discarded'] as const).find((s) => s === row.state) ?? 'open';
      return { icon: 'info', title: '', line: '', items: [], footer: null, actions: [], tokens: null, ...card, id: row.id, companionId, at: row.at, kind: row.kind, state, ref: row.ref };
    } catch {
      return null;
    }
  }

  /** Its cards, newest first (at most `limit`). */
  cardsOf(companionId: string, limit = MAX_CARDS): CompanionCard[] {
    const rows = this.statements.cards.all(companionId, limit) as unknown as Array<{ id: string; at: number; kind: string; cardJson: string; state: string; ref: string | null }>;
    return rows.flatMap((r) => this.readCard(r, companionId) ?? []);
  }

  /** Its open cards that ask you to decide, oldest first: a proposed duty, a change to one. */
  decisionsOf(companionId: string): DecisionCard[] {
    return this.cardsOf(companionId)
      .flatMap((card) => (card.state === 'open' && (card.kind === 'proposal' || card.kind === 'change') ? [{ id: card.id, title: card.title, at: card.at }] : []))
      .reverse();
  }

  card(id: string): CompanionCard | null {
    const row = this.statements.card.get(id) as { id: string; companionId: string; at: number; kind: string; cardJson: string; state: string; ref: string | null } | undefined;
    return row ? this.readCard(row, row.companionId) : null;
  }

  /** The tables changed under it (a session went on under another id, `moveSessionRows`): read them again. */
  refresh(): void {
    this.cache = null;
  }

  /** Adds a card; the oldest go past `MAX_CARDS`. */
  addCard(card: CompanionCard, parts: readonly CardPart[] = []): void {
    const { id, companionId, at, kind, state, ref, ...rest } = card;
    this.statements.addCard.run(id, companionId, at, kind, JSON.stringify(rest), state, ref, parts.length ? JSON.stringify(parts) : null);
    this.statements.trimCards.run(companionId, companionId, MAX_CARDS);
  }

  /** What one of its cards shows of a session, in order; empty for none. */
  cardParts(companionId: string, id: string): CardPart[] {
    const row = this.statements.cardParts.get(id, companionId) as { partsJson: string | null } | undefined;
    return row?.partsJson ? (JSON.parse(row.partsJson) as CardPart[]) : [];
  }

  /** Changes a card's state, and its words, actions or what you chose with `patch`. */
  updateCard(id: string, state: CardState, patch: Partial<Pick<CompanionCard, 'title' | 'line' | 'actions' | 'items' | 'footer' | 'chosen' | 'told'>> = {}): void {
    const card = this.card(id);
    if (!card) return;
    const { id: _id, companionId: _c, at: _at, kind: _k, state: _s, ref: _r, ...rest } = { ...card, ...patch };
    this.statements.setCard.run(JSON.stringify(rest), state, id);
  }

  /** Whether an event's key already fired for this companion. */
  hasFired(companionId: string, key: string): boolean {
    return this.statements.fired.get(companionId, key) !== undefined;
  }

  fire(companionId: string, key: string): void {
    this.statements.fire.run(companionId, key, this.now());
  }

  /**
   * Sets how it works for you. When the brief's schedule changes (the mode or its days and time), it counts from now and
   * a kept skip goes, as setting a look's schedule did.
   */
  setWork(id: string, work: CompanionWork): void {
    const current = this.get(id);
    const schedule = (w: CompanionWork | undefined) => JSON.stringify(w ? briefSchedule(w) : null);
    if (current && schedule(current.work) === schedule(work)) this.statements.setWork.run(JSON.stringify(work), id);
    else this.statements.setWorkSince.run(JSON.stringify(work), this.now(), id);
    this.cache = null;
  }

  /** A brief ran: when, its tokens (null: its agent reported none), its suggestions and cards, and why it failed. */
  looked(id: string, look: { tokens: number | null; suggestions: number; error: string | null; cards?: number }): void {
    const at = this.now();
    this.statements.looked.run(at, id);
    this.statements.addLook.run(id, at, look.tokens ?? 0, look.tokens === null ? 1 : 0, look.suggestions, look.error, 'brief', null, look.cards ?? 0);
    this.cache = null;
  }

  /** An event, a duty or a try ran: kept with the briefs, so the day's wake-ups and tokens count it. */
  ran(id: string, run: { kind: 'event' | 'duty' | 'try'; ref: string | null; tokens: number | null; error: string | null; cards?: number }): void {
    this.statements.addLook.run(id, this.now(), run.tokens ?? 0, run.tokens === null ? 1 : 0, 0, run.error, run.kind, run.ref, run.cards ?? 0);
  }

  /** Its runs since `since` (all kinds), oldest first: what `usageToday` counts. */
  runsSince(id: string, since: number): WorkRun[] {
    const rows = this.statements.runsSince.all(id, since) as unknown as Array<{ at: number; kind: string; tokens: number; tokens_unknown: number }>;
    return rows.map((r) => ({ at: r.at, kind: r.kind === 'event' || r.kind === 'duty' || r.kind === 'try' ? r.kind : 'brief', tokens: r.tokens_unknown ? null : r.tokens }));
  }

  /** A due look couldn't run: when it was due and why. */
  lookSkipped(id: string, at: number, reason: string): void {
    this.statements.lookSkipped.run(at, reason, id);
    this.cache = null;
  }

  /** Its last briefs, newest first. */
  looksOf(id: string, limit = 5): Array<{ at: number; tokens: number | null; suggestions: number; error: string | null; cards: number }> {
    const rows = this.statements.looks.all(id, limit) as unknown as Array<{ at: number; tokens: number; tokens_unknown: number; suggestions: number; error: string | null; cards: number }>;
    return rows.map(({ tokens_unknown, tokens, ...look }) => ({ ...look, tokens: tokens_unknown ? null : tokens }));
  }

  suggestionsOf(id: string): CompanionSuggestion[] {
    return (this.statements.suggestions.all(id) as unknown as CompanionSuggestion[]).map((s) => ({ ...s }));
  }

  addSuggestion(suggestion: Omit<CompanionSuggestion, 'state'>): void {
    this.statements.addSuggestion.run(suggestion.id, suggestion.companionId, suggestion.projectRoot, suggestion.text, suggestion.createdAt);
  }

  setSuggestionState(id: string, state: SuggestionState): void {
    this.statements.answerSuggestion.run(state, this.now(), id);
  }

  /** Its questions not answered yet (open, or under Later), oldest first. */
  questionsOf(id: string): CompanionQuestion[] {
    return (this.statements.questions.all(id) as unknown as QuestionRow[]).map(toQuestion);
  }

  /** The questions answered or dismissed since a time, newest first, with what you said. */
  handledSince(id: string, since: number): HandledQuestion[] {
    return (this.statements.handled.all(id, since) as unknown as Array<QuestionRow & { answer: string | null; handledAt: number }>).map((row) => ({ ...toQuestion(row), answer: row.answer, handledAt: row.handledAt }));
  }

  addQuestion(question: Omit<CompanionQuestion, 'state'>): void {
    this.statements.addQuestion.run(question.id, question.companionId, question.job, question.question, question.context ?? null, JSON.stringify(question.choices), question.details ? JSON.stringify(question.details) : null, question.recommended ?? null, question.askedAt);
  }

  /** A second ask of the same question: its words and choices replace the card's, which stays where it is. */
  replaceQuestion(id: string, ask: Pick<CompanionQuestion, 'question' | 'choices' | 'context' | 'details' | 'recommended'>): void {
    this.statements.replaceQuestion.run(ask.question, ask.context ?? null, JSON.stringify(ask.choices), ask.details ? JSON.stringify(ask.details) : null, ask.recommended ?? null, id);
  }

  /** `until`: when one put off waits again; `answer`: what you said, when it was you who settled it. */
  setQuestionState(id: string, state: CompanionQuestionState, { until = null, answer = null }: { until?: number | null; answer?: string | null } = {}): void {
    this.statements.setQuestionState.run(state, state === 'answered' ? this.now() : null, state === 'later' ? until : null, answer, id);
  }

  /** What else you put off under Waiting on you, with until when. */
  laterOf(id: string): WaitingLater[] {
    return this.statements.later.all(id) as unknown as WaitingLater[];
  }

  /** Puts one off, until a time or until you open it (null); undefined takes it back. */
  setLater(id: string, item: string, until: number | null | undefined): void {
    if (until === undefined) this.statements.takeBack.run(id, item);
    else this.statements.putOff.run(id, item, until);
  }

  /** Whatever was put off until `now` or before waits again. True when anything does. */
  wakeLater(now: number): boolean {
    return Number(this.statements.dueQuestions.run(now).changes) + Number(this.statements.dueLater.run(now).changes) > 0;
  }

  /** The threads you follow or stopped following yourself, by their root's key. */
  followsOf(id: string): Record<string, boolean> {
    return Object.fromEntries((this.statements.follows.all(id) as Array<{ root: string; follow: number }>).map((row) => [row.root, row.follow === 1]));
  }

  setFollow(id: string, root: string, follow: boolean): void {
    this.statements.setFollow.run(id, root, follow ? 1 : 0);
  }

  rulesOf(companionId: string): CompanionRule[] {
    return this.read().rules.filter((r) => r.companionId === companionId);
  }

  /** Sets a rule; null removes it. */
  setRule(companionId: string, projectRoot: string | null, tool: RuleTool, choice: RuleChoice | null): void {
    if (choice === null) this.statements.removeRule.run(companionId, projectRoot ?? '', tool);
    else this.statements.setRule.run(companionId, projectRoot ?? '', tool, choice);
    this.cache = null;
  }

  /** A rule decided a call now: Settings shows when. */
  ruleApplied(rule: Pick<CompanionRule, 'companionId' | 'projectRoot' | 'tool'>): void {
    this.statements.ruleApplied.run(this.now(), rule.companionId, rule.projectRoot ?? '', rule.tool);
    this.cache = null;
  }

  sessionsOf(companionId: string): StoredCompanionSession[] {
    return this.read().sessions.filter((s) => s.companionId === companionId);
  }

  /** Replace the job's summary, never appending old lines. */
  setSummary(companionId: string, sessionId: string, summary: NonNullable<StoredCompanionSession['summary']>): void {
    this.statements.setSummary.run(JSON.stringify(summary), companionId, sessionId);
    this.cache = null;
  }

  /** The companion that started a session (a worker or an orchestrator, not one of its own), or null. */
  starterOf(sessionId: string): StoredCompanionSession | null {
    return this.read().sessions.find((s) => s.sessionId === sessionId && s.kind !== 'own') ?? null;
  }

  /** The companion one of whose own sessions this is (its chat now, or an earlier one), or null. */
  ownerOf(sessionId: string): string | null {
    return this.read().sessions.find((s) => s.sessionId === sessionId && s.kind === 'own')?.companionId ?? null;
  }

  addSession(companionId: string, session: { sessionId: string; projectRoot: string; title: string; kind?: CompanionSessionKind; lane?: number | null; startedFrom?: { key: string; excerpt: string } | null }): void {
    this.statements.addSession.run(companionId, session.sessionId, session.projectRoot, session.title, session.kind ?? 'worker', this.now(), session.lane ?? null, session.startedFrom?.key ?? null, session.startedFrom?.excerpt ?? null);
    this.cache = null;
  }

  /** What you have seen of a companion's jobs: by job, the time of the newest item you saw in it. */
  seenOf(companionId: string): Record<string, number> {
    return Object.fromEntries((this.statements.seen.all(companionId) as Array<{ job: string; at: number }>).map((r) => [r.job, r.at]));
  }

  /** Marks jobs seen up to a time each (never back in time). True when anything changed. */
  markSeen(companionId: string, seen: Readonly<Record<string, number>>): boolean {
    const before = this.seenOf(companionId);
    let changed = false;
    for (const [job, at] of Object.entries(seen)) {
      if (!(at > (before[job] ?? -1))) continue;
      this.statements.markSeen.run(companionId, job, Math.round(at));
      changed = true;
    }
    return changed;
  }

  /** The store's clock (what `startedAt` is in). */
  clock(): number {
    return this.now();
  }

  /** Lanes for rows from before lanes (`assignMissingLanes`): a row that has one keeps it. */
  setLanes(lanes: ReadonlyMap<string, number>): void {
    if (!lanes.size) return;
    for (const [sessionId, lane] of lanes) this.statements.setLane.run(lane, sessionId);
    this.cache = null;
  }

  // --- Asks (`@Nova …` in a session) ----------------------------------------------------------------------------------

  /** The asks sent from a session, oldest first. */
  asksFrom(sessionId: string): StoredCompanionAsk[] {
    return (this.statements.asksFrom.all(sessionId) as Array<Record<string, unknown>>).map(readAsk);
  }

  /** The asks that still wait for an answer in a companion's session, oldest first. */
  openAsksOf(companionSessionId: string): StoredCompanionAsk[] {
    return (this.statements.openAsksOf.all(companionSessionId) as Array<Record<string, unknown>>).map(readAsk);
  }

  /** A companion's asks that still wait, whichever session they went to. */
  openAsksOfCompanion(companionId: string): StoredCompanionAsk[] {
    return (this.statements.openAsksOfCompanion.all(companionId) as Array<Record<string, unknown>>).map(readAsk);
  }

  /** The asks to companions on other computers that still wait for their answer. */
  openAsksThere(): StoredCompanionAsk[] {
    return (this.statements.openAsksThere.all() as Array<Record<string, unknown>>).map(readAsk);
  }

  getAsk(id: string): StoredCompanionAsk | null {
    const row = this.statements.getAsk.get(id) as Record<string, unknown> | undefined;
    return row ? readAsk(row) : null;
  }

  addAsk(ask: Omit<StoredCompanionAsk, 'answer' | 'error' | 'doneAt'>): void {
    this.statements.addAsk.run(ask.id, ask.companionId, ask.companionName, ask.companionSessionId, ask.fromSessionId, ask.text, ask.attachments, ask.at, ask.state, ask.queueId, ask.computer?.id ?? null, ask.computer?.name ?? null);
  }

  /** Moves an ask on: its state, its answer or why it failed (when it is done, `doneAt` is now). */
  updateAsk(id: string, patch: Partial<Pick<StoredCompanionAsk, 'state' | 'answer' | 'error' | 'queueId' | 'companionSessionId'>>): StoredCompanionAsk | null {
    const ask = this.getAsk(id);
    if (!ask) return null;
    const next = { ...ask, ...patch };
    const done = next.state !== 'waiting' && next.state !== 'working';
    next.doneAt = done ? (ask.doneAt ?? this.now()) : null;
    this.statements.setAsk.run(next.state, next.answer, next.error, next.doneAt, next.queueId, next.companionSessionId, id);
    return next;
  }

  // --- Relays: To the session, from a companion's chat ----------------------------------------------------------------

  /** The replies sent from a companion's chat straight to its sessions, oldest first. */
  relaysIn(chatSessionId: string): CompanionRelay[] {
    return this.statements.relaysIn.all(chatSessionId) as unknown as CompanionRelay[];
  }

  addRelay(relay: CompanionRelay): void {
    this.statements.addRelay.run(relay.id, relay.companionId, relay.chatSessionId, relay.sessionId, relay.title, relay.text, relay.quoteKey, relay.excerpt, relay.at);
  }

  /** A session is gone: the asks sent from it go with it. True when it had some. */
  removeAsksFrom(sessionId: string): boolean {
    return Number(this.statements.removeAsksFrom.run(sessionId).changes) > 0;
  }

  /** A session is gone (deleted). True when a companion had started it. */
  sessionRemoved(sessionId: string): boolean {
    const known = this.read().sessions.some((s) => s.sessionId === sessionId);
    if (known) {
      this.statements.removeSession.run(sessionId);
      this.cache = null;
    }
    return known;
  }
}
