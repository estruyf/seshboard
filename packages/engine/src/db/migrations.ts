/**
 * Schema migrations for the cache database, applied in order and tracked with
 * `PRAGMA user_version`. The cache is never the source of truth (that is
 * ~/.claude), so a migration may drop and rebuild derived tables freely.
 */
export const migrations: readonly string[] = [
  // v1: initial schema (PLAN.md §4)
  `
  CREATE TABLE projects (
    id            TEXT PRIMARY KEY,
    path          TEXT NOT NULL UNIQUE,
    git_root      TEXT,
    name          TEXT NOT NULL,
    last_activity INTEGER
  );

  CREATE TABLE sessions (
    id                TEXT PRIMARY KEY,
    project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title             TEXT,
    origin            TEXT NOT NULL DEFAULT 'cli' CHECK (origin IN ('app', 'cli', 'ide', 'desktop', 'sdk')),
    status            TEXT NOT NULL DEFAULT 'idle',
    model             TEXT,
    cwd               TEXT,
    created_at        INTEGER,
    updated_at        INTEGER,
    jsonl_path        TEXT,
    jsonl_offset      INTEGER NOT NULL DEFAULT 0,
    jsonl_mtime       INTEGER,
    message_count     INTEGER NOT NULL DEFAULT 0,
    cost_usd          REAL,
    parent_session_id TEXT,
    worktree_path     TEXT,
    pinned            INTEGER NOT NULL DEFAULT 0,
    archived          INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_project_updated ON sessions (project_id, updated_at DESC);

  CREATE VIRTUAL TABLE messages_fts USING fts5 (
    session_id UNINDEXED,
    uuid UNINDEXED,
    role UNINDEXED,
    text,
    tokenize = 'porter unicode61'
  );

  CREATE TABLE project_actions (
    id                     TEXT NOT NULL,
    project_id             TEXT REFERENCES projects(id) ON DELETE CASCADE,
    name                   TEXT NOT NULL,
    icon                   TEXT,
    type                   TEXT NOT NULL CHECK (type IN ('shell', 'prompt')),
    command                TEXT NOT NULL,
    cwd_mode               TEXT NOT NULL DEFAULT 'session' CHECK (cwd_mode IN ('session', 'project-root')),
    confirm                INTEGER NOT NULL DEFAULT 0,
    shortcut               TEXT,
    run_on_worktree_create INTEGER NOT NULL DEFAULT 0,
    sort                   INTEGER NOT NULL DEFAULT 0
  );
  -- project_id NULL means a global action; COALESCE keeps ids unique per scope.
  CREATE UNIQUE INDEX project_actions_scope_id ON project_actions (COALESCE(project_id, ''), id);

  CREATE TABLE trusted_commands (
    project_id   TEXT NOT NULL,
    command_hash TEXT NOT NULL,
    trusted_at   INTEGER NOT NULL,
    PRIMARY KEY (project_id, command_hash)
  );

  CREATE TABLE app_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,

  // v2: sessions become a cache of SessionSummary JSON keyed by transcript file (Phase 2).
  // Safe to drop: everything in it is rebuilt from ~/.claude on the next scan.
  `
  DROP TABLE sessions;
  CREATE TABLE sessions (
    id           TEXT PRIMARY KEY,
    project_root TEXT NOT NULL,
    updated_at   INTEGER NOT NULL,
    jsonl_path   TEXT,
    jsonl_mtime  INTEGER,
    entrypoint   TEXT,
    summary_json TEXT NOT NULL,
    pinned       INTEGER NOT NULL DEFAULT 0,
    archived     INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_project_updated ON sessions (project_root, updated_at DESC);
  `,

  // v3: sessions created by this app (origin badge). Kept apart from the
  // sessions cache, which may be dropped and rebuilt at any time.
  `
  CREATE TABLE owned_sessions (
    id         TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  `,

  // v4: user choices for the sidebar. Like owned_sessions, never dropped on rebuilds.
  `
  CREATE TABLE session_flags (
    id         TEXT PRIMARY KEY,
    pinned     INTEGER NOT NULL DEFAULT 0,
    settled_at INTEGER,
    viewed_at  INTEGER
  );
  CREATE TABLE project_settings (
    root      TEXT PRIMARY KEY,
    icon_json TEXT,
    added_at  INTEGER
  );
  `,

  // v5: project actions are keyed by project folder; v1 pointed them at the unused projects table.
  // Nothing could be saved under v1's foreign key, so the table is recreated empty.
  `
  DROP TABLE project_actions;
  CREATE TABLE project_actions (
    id                     TEXT NOT NULL,
    project_id             TEXT,
    name                   TEXT NOT NULL,
    icon                   TEXT,
    type                   TEXT NOT NULL CHECK (type IN ('shell', 'prompt')),
    command                TEXT NOT NULL,
    cwd_mode               TEXT NOT NULL DEFAULT 'session' CHECK (cwd_mode IN ('session', 'project-root')),
    confirm                INTEGER NOT NULL DEFAULT 0,
    shortcut               TEXT,
    run_on_worktree_create INTEGER NOT NULL DEFAULT 0,
    sort                   INTEGER NOT NULL DEFAULT 0
  );
  -- project_id NULL means a global action; COALESCE keeps ids unique per scope.
  CREATE UNIQUE INDEX project_actions_scope_id ON project_actions (COALESCE(project_id, ''), id);
  `,

  // v6: full-text search over transcripts (Phase 5). Derived from ~/.claude, rebuilt as needed.
  `
  DROP TABLE IF EXISTS messages_fts;
  CREATE VIRTUAL TABLE transcript_fts USING fts5 (
    session_id UNINDEXED,
    uuid UNINDEXED,
    role UNINDEXED,
    at UNINDEXED,
    text,
    tokenize = 'porter unicode61 remove_diacritics 2'
  );
  -- What was indexed per session, so only changed transcripts are read again.
  CREATE TABLE transcript_indexed (
    session_id TEXT PRIMARY KEY,
    version    TEXT NOT NULL
  );
  `,

  // v7: a session's updated_at is now its last message, not the file's mtime. Forgetting the
  // cached mtimes makes the next scan read every transcript's tail once.
  `
  UPDATE sessions SET jsonl_mtime = NULL;
  -- Sessions started elsewhere that the user continued in Switchboard. A user choice: keep it.
  CREATE TABLE continued_sessions (
    id         TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
  `,

  // v8: projects are added by hand, with their own order and defaults for new sessions (user choices: keep them).
  // Upgrading users keep the projects they worked with in Switchboard: every folder with a session started or
  // continued here. On a new install these tables are empty, so the list starts empty.
  `
  ALTER TABLE project_settings ADD COLUMN sort INTEGER;
  ALTER TABLE project_settings ADD COLUMN defaults_json TEXT;
  INSERT INTO project_settings (root, added_at)
    SELECT project_root, MAX(updated_at) FROM sessions
    WHERE project_root LIKE '/%' AND (id IN (SELECT id FROM owned_sessions) OR id IN (SELECT id FROM continued_sessions))
    GROUP BY project_root
  ON CONFLICT (root) DO UPDATE SET added_at = COALESCE(project_settings.added_at, excluded.added_at);
  `,

  // v9: Claude profiles, one login per config folder, and the profile a project uses. User choices: keep them.
  // config_dir is NULL for the built-in profile (Claude Code's own folder); the engine adds that row itself.
  `
  CREATE TABLE claude_profiles (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    color      TEXT NOT NULL,
    config_dir TEXT UNIQUE,
    sort       INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  ALTER TABLE project_settings ADD COLUMN profile_id TEXT;
  `,

  // v10: actions brought in from a settings file. Imported shell actions need approval before they run,
  // like shared ones; approving or editing one clears the flag.
  `
  ALTER TABLE project_actions ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;
  `,

  // v11: what each session last ran with (its permission mode, and the model and effort you picked), so a resume
  // after Stop, the idle timeout or an app restart carries on the same way. User choices: keep them.
  `
  CREATE TABLE session_settings (
    id              TEXT PRIMARY KEY,
    permission_mode TEXT,
    model           TEXT,
    effort          TEXT
  );
  `,

  // v12: archived sessions are hidden from the sidebar (Settled included) until they have new activity. A user choice: keep it.
  `
  ALTER TABLE session_flags ADD COLUMN archived_at INTEGER;
  `,

  // v13: settling and archiving become one thing, called archiving. A session hidden either way stays hidden,
  // from the later of the two moments, so activity after it still brings it back. A user choice: keep it.
  `
  UPDATE session_flags SET settled_at = MAX(COALESCE(settled_at, 0), archived_at) WHERE archived_at IS NOT NULL;
  ALTER TABLE session_flags DROP COLUMN archived_at;
  ALTER TABLE session_flags RENAME COLUMN settled_at TO archived_at;
  `,

  // v14: prompts saved for later instead of starting a session (the focus limit's Later list). A user choice: keep it.
  `
  CREATE TABLE later_prompts (
    id            TEXT PRIMARY KEY,
    cwd           TEXT NOT NULL,
    prompt        TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX later_prompts_cwd ON later_prompts (cwd, created_at DESC);
  `,

  // v15: a project's own name, shown instead of its folder's name. A user choice: keep it.
  `
  ALTER TABLE project_settings ADD COLUMN name TEXT;
  `,

  // v16: the Later list becomes the queue: an order of its own, and what each item waits for (NULL: any session in
  // its project). Saved prompts keep their place by age, oldest first. Started items remember their session, so an
  // item waiting on one follows it. User choices: keep them.
  `
  ALTER TABLE later_prompts ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE later_prompts ADD COLUMN wait_json TEXT;
  UPDATE later_prompts SET position = (
    SELECT COUNT(*) FROM later_prompts AS older
    WHERE older.created_at < later_prompts.created_at OR (older.created_at = later_prompts.created_at AND older.id < later_prompts.id)
  );
  DROP INDEX later_prompts_cwd;
  CREATE INDEX later_prompts_position ON later_prompts (position);
  CREATE TABLE later_started (
    item_id    TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    started_at INTEGER NOT NULL
  );
  `,

  // v17: full-text search over Claude Code memory (projects' and the personal folder). Derived from the memory
  // folders, which stay the source of truth: dropped and rebuilt as needed.
  `
  CREATE VIRTUAL TABLE memory_fts USING fts5 (
    path UNINDEXED,
    root UNINDEXED,
    profile_id UNINDEXED,
    type UNINDEXED,
    modified UNINDEXED,
    origin UNINDEXED,
    name,
    description,
    body,
    tokenize = 'porter unicode61 remove_diacritics 2'
  );
  -- What was indexed per file (its mtime and size), so only changed files are read again.
  CREATE TABLE memory_indexed (
    path    TEXT PRIMARY KEY,
    version TEXT NOT NULL
  );
  `,

  // v18: when a session was unarchived by hand. It stays in the main list, however quiet, until it has new
  // activity (then it's archived after 48 quiet hours, like any session). A user choice: keep it.
  `
  ALTER TABLE session_flags ADD COLUMN restored_at INTEGER;
  `,

  // v19: token usage from the transcripts, for the Usage view. `scope` is a config folder (its real path), so
  // profiles that share one count once. Claude Code deletes old transcripts (cleanupPeriodDays), and these totals
  // are the only record left of them: keep the tables when rebuilding the cache.
  `
  -- How far each transcript was read: its size and mtime then, the byte offset parsed up to (always after a
  -- newline), and a hash of the bytes just before it, to notice a file that was rewritten rather than appended to.
  CREATE TABLE usage_files (
    path      TEXT PRIMARY KEY,
    scope     TEXT NOT NULL,
    size      INTEGER NOT NULL,
    mtime     INTEGER NOT NULL,
    offset    INTEGER NOT NULL,
    tail_hash TEXT
  );
  -- One row per API response already counted (message.id + requestId), within a file and across files. Its time
  -- and session tell whether another session ran during a measured change in plan %.
  CREATE TABLE usage_messages (
    key        TEXT PRIMARY KEY,
    scope      TEXT NOT NULL,
    session_id TEXT NOT NULL,
    at         INTEGER NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX usage_messages_scope_at ON usage_messages (scope, at);
  -- Token totals per session, UTC hour and model. Hourly, because one session can span several windows.
  CREATE TABLE session_usage (
    scope       TEXT NOT NULL,
    session_id  TEXT NOT NULL,
    hour        INTEGER NOT NULL,
    model       TEXT NOT NULL,
    input       INTEGER NOT NULL DEFAULT 0,
    output      INTEGER NOT NULL DEFAULT 0,
    cache_read  INTEGER NOT NULL DEFAULT 0,
    cache_write INTEGER NOT NULL DEFAULT 0,
    turns       INTEGER NOT NULL DEFAULT 0,
    fast_turns  INTEGER NOT NULL DEFAULT 0,
    max_context INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scope, session_id, hour, model)
  );
  CREATE INDEX session_usage_scope_hour ON session_usage (scope, hour);
  -- The folder a session ran in, from its transcript: its project after the transcript is gone.
  CREATE TABLE usage_sessions (
    scope      TEXT NOT NULL,
    session_id TEXT NOT NULL,
    cwd        TEXT,
    PRIMARY KEY (scope, session_id)
  );
  -- Plan % over time: every /usage result the usage monitor fetched, and Claude Code's rate-limit updates during a
  -- turn (with the session that caused them). History starts when this table does.
  CREATE TABLE plan_usage (
    scope      TEXT NOT NULL,
    at         INTEGER NOT NULL,
    kind       TEXT NOT NULL,
    limit_scope TEXT NOT NULL DEFAULT '',
    percent    REAL NOT NULL,
    resets_at  INTEGER,
    source     TEXT NOT NULL CHECK (source IN ('usage', 'event')),
    session_id TEXT
  );
  CREATE INDEX plan_usage_scope_at ON plan_usage (scope, at);
  `,

  // v20: Auto model. What Auto picked for a session (with its reason) is kept with the session's settings, and
  // each routing call's tokens are kept here, since the call leaves no transcript for the Usage scanner. Both are
  // user data (a choice made for the session, and the only record of those tokens): keep them when rebuilding.
  `
  ALTER TABLE session_settings ADD COLUMN auto_pick_json TEXT;
  CREATE TABLE auto_routing (
    id          TEXT PRIMARY KEY,
    scope       TEXT NOT NULL,
    at          INTEGER NOT NULL,
    model       TEXT NOT NULL,
    picked      TEXT,
    session_id  TEXT,
    input       INTEGER NOT NULL,
    output      INTEGER NOT NULL,
    cache_read  INTEGER NOT NULL,
    cache_write INTEGER NOT NULL
  );
  CREATE INDEX auto_routing_scope_at ON auto_routing (scope, at);
  `,

  // v21: Claude profiles have defaults for new sessions too, under the project's own (user choices: keep them).
  `
  ALTER TABLE claude_profiles ADD COLUMN defaults_json TEXT;
  `,

  // v22: Up next, the messages you sent while Claude was working that wait for their turn, with their images. Your
  // own messages, not derived from ~/.claude: keep them when rebuilding.
  `
  CREATE TABLE up_next (
    id               TEXT PRIMARY KEY,
    session_id       TEXT NOT NULL,
    position         INTEGER NOT NULL,
    text             TEXT NOT NULL,
    attachments_json TEXT NOT NULL,
    created_at       INTEGER NOT NULL
  );
  CREATE INDEX up_next_session ON up_next (session_id, position);
  `,

  // v23: Side questions (/btw) and their answers, per session. Claude Code doesn't write them to the transcript, so
  // this is the only record of them: keep them when rebuilding.
  `
  CREATE TABLE side_questions (
    id         TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    question   TEXT NOT NULL,
    answer     TEXT NOT NULL,
    at         INTEGER NOT NULL
  );
  CREATE INDEX side_questions_session ON side_questions (session_id, at);
  `,

  // v24: Remote, the phones you paired. Only their public keys: a copy of the database gives nobody access. Your
  // own choices, not derived from ~/.claude: keep them when rebuilding.
  `
  CREATE TABLE remote_devices (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    public_key   TEXT NOT NULL UNIQUE,
    created_at   INTEGER NOT NULL,
    last_seen_at INTEGER,
    revoked_at   INTEGER
  );
  `,

  // v25: Catch-up, the briefing on each session's latest turn (one per session, replaced by the next turn), and the
  // tokens its Haiku summaries used. Summaries run with `persistSession: false`, so no transcript holds those tokens and
  // the Usage scanner never sees them; this is their only record.
  `
  CREATE TABLE catchup (
    session_id TEXT PRIMARY KEY,
    turn_id    TEXT NOT NULL,
    json       TEXT NOT NULL
  );
  CREATE TABLE catchup_usage (
    id          TEXT PRIMARY KEY,
    scope       TEXT NOT NULL,
    at          INTEGER NOT NULL,
    model       TEXT NOT NULL,
    session_id  TEXT,
    input       INTEGER NOT NULL,
    output      INTEGER NOT NULL,
    cache_read  INTEGER NOT NULL,
    cache_write INTEGER NOT NULL
  );
  CREATE INDEX catchup_usage_scope_at ON catchup_usage (scope, at);
  `,

  // v26: Ask about this session. Questions about a session come in threads (a thread's earlier questions go along
  // with each follow-up), and a failed one is kept with its error. Earlier side questions become one thread per
  // session. Each answer's tokens are kept too, since the short-lived process that answers leaves no transcript for
  // the Usage scanner. All of it is user data: keep it when rebuilding.
  `
  CREATE TABLE ask_threads (
    id         TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    title      TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX ask_threads_session ON ask_threads (session_id, created_at);
  ALTER TABLE side_questions ADD COLUMN thread_id TEXT;
  ALTER TABLE side_questions ADD COLUMN error TEXT;
  WITH first AS (
    SELECT session_id, question, MIN(at) AS at FROM side_questions GROUP BY session_id
  )
  INSERT INTO ask_threads (id, session_id, title, created_at)
    SELECT 'btw-' || session_id, session_id, CASE WHEN length(question) > 80 THEN substr(question, 1, 79) || '…' ELSE question END, at FROM first;
  UPDATE side_questions SET thread_id = 'btw-' || session_id;
  CREATE INDEX side_questions_thread ON side_questions (thread_id, at);
  CREATE TABLE side_question_usage (
    id          TEXT PRIMARY KEY,
    scope       TEXT NOT NULL,
    session_id  TEXT,
    at          INTEGER NOT NULL,
    model       TEXT NOT NULL,
    input       INTEGER NOT NULL,
    output      INTEGER NOT NULL,
    cache_read  INTEGER NOT NULL,
    cache_write INTEGER NOT NULL
  );
  CREATE INDEX side_question_usage_scope_at ON side_question_usage (scope, at);
  `,

  // v27: Usage limits. The limit each Claude profile is at (one per profile, until a turn there gets through), and the
  // sessions armed to resume when it resets, so a resume survives quitting the app. The armed resumes are your own
  // choices: keep them when rebuilding.
  `
  CREATE TABLE usage_limits (
    profile_id TEXT PRIMARY KEY,
    json       TEXT NOT NULL
  );
  CREATE TABLE limit_resumes (
    session_id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    at         INTEGER NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0
  );
  `,

  // v28: Other computers. This app paired with Remote on another computer, as a phone does: that computer's public
  // key, address and the id it gave this one (this app's own device key stays in the system's keychain). And whether a
  // device paired here is a phone or another computer, for Settings › Remote, and the address each one last connected
  // through (to tell when a quick tunnel's new address hasn't reached them). Your own choices: keep them.
  `
  CREATE TABLE remote_computers (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    engine_key TEXT NOT NULL UNIQUE,
    address    TEXT NOT NULL,
    device_id  TEXT NOT NULL,
    paired_at  INTEGER NOT NULL
  );
  ALTER TABLE remote_devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'phone';
  ALTER TABLE remote_devices ADD COLUMN last_address TEXT;
  `,

  // v29: A shell action can send its output to the session when it ends. Your choice, on your actions.
  `
  ALTER TABLE project_actions ADD COLUMN send_output INTEGER NOT NULL DEFAULT 0;
  `,

  // v30: Saved prompts with blanks. Yours for every project (no project root) or for one project, just for you. The
  // shared ones live in the project's .switchboard.json, but how often you use them is yours, so it is kept here by
  // project and id, never in that file. All of it is your own: keep it when rebuilding.
  `
  CREATE TABLE saved_prompts (
    id           TEXT NOT NULL,
    project_root TEXT,
    name         TEXT NOT NULL,
    text         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    uses         INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER
  );
  CREATE UNIQUE INDEX saved_prompts_key ON saved_prompts (COALESCE(project_root, ''), id);
  CREATE TABLE shared_prompt_uses (
    project_root TEXT NOT NULL,
    id           TEXT NOT NULL,
    uses         INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER,
    PRIMARY KEY (project_root, id)
  );
  `,

  // v31: Writes to the hour-long prompt cache cost more than to the 5-minute one, so the cost estimate keeps them apart:
  // `cache_write_1h` is the part of `cache_write` that went to it. Responses counted before have no split yet
  // (`split` 0): every transcript is read once more to add it, without counting anything twice. The usage of
  // transcripts that are gone stays as it was, priced as 5-minute writes.
  `
  ALTER TABLE session_usage ADD COLUMN cache_write_1h INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE usage_messages ADD COLUMN split INTEGER NOT NULL DEFAULT 0;
  UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL;
  `,

  // v32: Session linking (docs/session-linking.md). Links between sessions (a message in one linked the other), and the
  // pull requests each session opened or whose branch it worked on. Both are read back from transcripts (a brief names
  // its session, `gh pr create` prints its link), so a rebuild may drop them.
  `
  CREATE TABLE session_links (
    from_session TEXT NOT NULL,
    to_session   TEXT NOT NULL,
    label        TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    PRIMARY KEY (from_session, to_session, created_at)
  );
  CREATE INDEX session_links_to ON session_links (to_session);
  CREATE TABLE session_prs (
    session_id TEXT NOT NULL,
    repo       TEXT NOT NULL,
    number     INTEGER NOT NULL,
    url        TEXT NOT NULL,
    state      TEXT NOT NULL,
    base       TEXT,
    head       TEXT,
    source     TEXT NOT NULL,
    seen_at    INTEGER NOT NULL,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, repo, number)
  );
  `,

  // v33: The issue or pull request a session was started from (New session from it), where it works on it, and whether
  // it is a pull request from a fork Switchboard can't push to (push and Create pull request are off there). Set when
  // the session starts and never read back from a transcript: keep it.
  `
  CREATE TABLE session_github (
    session_id TEXT PRIMARY KEY,
    type       TEXT NOT NULL,
    repo       TEXT NOT NULL,
    number     INTEGER NOT NULL,
    read_only  INTEGER NOT NULL DEFAULT 0,
    cwd        TEXT NOT NULL,
    branch     TEXT,
    created_at INTEGER NOT NULL
  );
  `,

  // v34: Scheduled sessions (#173). A schedule is a user choice like a queued prompt: keep it. `checked_at` is the moment
  // up to which its runs were dealt with, so runs due while Switchboard was closed are found at the next start.
  // `schedule_runs` remembers which sessions a schedule started (the repeat icon on their rows); it can't be read back
  // from a transcript, so keep it too.
  `
  CREATE TABLE schedules (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    draft_json    TEXT NOT NULL,
    rule_json     TEXT NOT NULL,
    missed        TEXT NOT NULL DEFAULT 'run',
    paused        INTEGER NOT NULL DEFAULT 0,
    paused_reason TEXT,
    last_run_json TEXT,
    checked_at    INTEGER NOT NULL,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );
  CREATE TABLE schedule_runs (
    session_id  TEXT PRIMARY KEY,
    schedule_id TEXT NOT NULL,
    at          INTEGER NOT NULL
  );
  CREATE INDEX schedule_runs_schedule ON schedule_runs (schedule_id);
  `,

  // v35: Upcoming. A schedule keeps its last runs (today's past runs in the timeline) and the single runs you skipped
  // (Skip this run), both as JSON on its row. User data like the schedule itself.
  `
  ALTER TABLE schedules ADD COLUMN runs_json TEXT;
  ALTER TABLE schedules ADD COLUMN skipped_runs_json TEXT;
  `,

  // v36: Event triggers (#180). A trigger is a user choice like a schedule: keep it. `seen_json` is what its last check
  // saw, so only what is new starts. `trigger_events` are its events, one per key (a run's workflow and commit, an
  // issue's number); the unique index is the dedupe. `trigger_sessions` remembers which sessions a trigger started
  // (the bolt on their rows, the line in their header); it can't be read back from a transcript, so keep all three.
  `
  CREATE TABLE triggers (
    id              TEXT PRIMARY KEY,
    project_root    TEXT NOT NULL,
    name            TEXT NOT NULL,
    source_json     TEXT NOT NULL,
    prompt          TEXT NOT NULL,
    draft_json      TEXT NOT NULL,
    max_at_once     INTEGER NOT NULL DEFAULT 3,
    max_waiting     INTEGER NOT NULL DEFAULT 10,
    interval_min    INTEGER NOT NULL DEFAULT 5,
    state_labels_json TEXT NOT NULL,
    assign_on_pickup INTEGER NOT NULL DEFAULT 0,
    paused          INTEGER NOT NULL DEFAULT 0,
    paused_reason   TEXT,
    failures        INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    blocked_until   INTEGER,
    last_checked_at INTEGER,
    seeded_at       INTEGER,
    seen_json       TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );
  CREATE INDEX triggers_project ON triggers (project_root);
  CREATE TABLE trigger_events (
    id            TEXT PRIMARY KEY,
    trigger_id    TEXT NOT NULL,
    key           TEXT NOT NULL,
    kind          TEXT NOT NULL,
    title         TEXT NOT NULL,
    url           TEXT NOT NULL,
    fields_json   TEXT NOT NULL,
    context       TEXT,
    status        TEXT NOT NULL,
    reason        TEXT,
    session_id    TEXT,
    item_id       TEXT,
    label         TEXT,
    reassigned_to TEXT,
    created_at    INTEGER NOT NULL,
    started_at    INTEGER
  );
  CREATE UNIQUE INDEX trigger_events_key ON trigger_events (trigger_id, key);
  CREATE INDEX trigger_events_session ON trigger_events (session_id);
  CREATE TABLE trigger_sessions (
    session_id   TEXT PRIMARY KEY,
    trigger_id   TEXT NOT NULL,
    event_id     TEXT NOT NULL,
    trigger_name TEXT NOT NULL,
    kind         TEXT NOT NULL,
    ref          TEXT NOT NULL,
    url          TEXT NOT NULL,
    at           INTEGER NOT NULL
  );
  `,

  // v37: Pipelines (#179). Pipelines and their runs are user data, so they survive a cache rebuild. A run keeps the
  // pipeline as it was when it started (`pipeline_json`), its steps one row per round. `session_parents` puts a
  // pipeline's sub-sessions under the session (or run row) they were run from: the `sessions` table is a cache of
  // ~/.claude that may be dropped, and this can't be read back from a transcript.
  `
  CREATE TABLE pipelines (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    scope_json  TEXT NOT NULL,
    steps_json  TEXT NOT NULL,
    auto_push   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE pipeline_runs (
    id                TEXT PRIMARY KEY,
    pipeline_id       TEXT NOT NULL,
    pipeline_json     TEXT NOT NULL,
    parent_session_id TEXT,
    task              TEXT,
    title             TEXT NOT NULL,
    project_root      TEXT NOT NULL,
    cwd               TEXT NOT NULL,
    profile_id        TEXT,
    status            TEXT NOT NULL,
    reason            TEXT,
    waiting_for       TEXT,
    step              INTEGER NOT NULL DEFAULT 0,
    round             INTEGER NOT NULL DEFAULT 1,
    sent_back_to      INTEGER,
    pr_json           TEXT,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL,
    ended_at          INTEGER
  );
  CREATE INDEX pipeline_runs_parent ON pipeline_runs (parent_session_id);
  CREATE TABLE pipeline_run_steps (
    run_id       TEXT NOT NULL,
    idx          INTEGER NOT NULL,
    round        INTEGER NOT NULL,
    step         TEXT NOT NULL,
    session_id   TEXT,
    status       TEXT NOT NULL,
    outcome      TEXT,
    verdict_json TEXT,
    reason       TEXT,
    plan         TEXT,
    actions_json TEXT,
    started_at   INTEGER NOT NULL,
    ended_at     INTEGER,
    PRIMARY KEY (run_id, idx, round)
  );
  CREATE INDEX pipeline_run_steps_session ON pipeline_run_steps (session_id);
  CREATE TABLE session_parents (
    session_id TEXT PRIMARY KEY,
    parent_id  TEXT NOT NULL,
    run_id     TEXT
  );
  CREATE INDEX session_parents_parent ON session_parents (parent_id);
  `,

  // v38: Pipelines (#179). A run row archived and unarchived by hand, like a session, and sessions taken out of
  // Switchboard with their run (Delete… on a run), whose transcripts stay. User choices: keep them.
  `
  ALTER TABLE pipeline_runs ADD COLUMN archived_at INTEGER;
  ALTER TABLE pipeline_runs ADD COLUMN restored_at INTEGER;
  ALTER TABLE session_flags ADD COLUMN hidden_at INTEGER;
  `,

  // v39: Pipelines (#179). The images sent with a run's task, kept (as a JSON list) so every step that starts a
  // session gets them, also after a restart. Part of the run: keep them.
  `
  ALTER TABLE pipeline_runs ADD COLUMN attachments_json TEXT;
  `,

  // v40: Event triggers start pipelines (#185). What a trigger starts (`start_json`, null: a session, as before), the
  // run an event became, and the event's text (an issue, a failed log) a triggered run gives its first step as context.
  // All user data: keep them.
  `
  ALTER TABLE triggers ADD COLUMN start_json TEXT;
  ALTER TABLE trigger_events ADD COLUMN run_id TEXT;
  CREATE INDEX trigger_events_run ON trigger_events (run_id);
  ALTER TABLE pipeline_runs ADD COLUMN context TEXT;
  `,

  // v41: A run a trigger starts without stopping for you (#185): plans approved, steps that wait started, questions
  // answered with "decide". Part of the run: keep it.
  `
  ALTER TABLE pipeline_runs ADD COLUMN unattended INTEGER NOT NULL DEFAULT 0;
  `,

  // v42: Profiles of other providers (#199): a profile's config folder and login can be GitHub Copilot's
  // (`COPILOT_HOME`). Every profile from before is Claude Code's. A user choice: keep it.
  `
  ALTER TABLE claude_profiles ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude';
  `,

  // v43: What another provider's session showed but didn't write to its own file (#199): a slash command you ran and
  // the words it answered, put back into the conversation when it is read. Nothing else has them: keep them.
  `
  CREATE TABLE provider_notes (
    uuid TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    message_json TEXT NOT NULL
  );
  CREATE INDEX provider_notes_session ON provider_notes (session_id, at);
  `,

  // v44: What's left in a session, in your words (session triage): one line, shown under its title. A user choice:
  // keep it.
  `
  ALTER TABLE session_flags ADD COLUMN note TEXT;
  `,

  // v45: Loose ends (session triage): what each session (or run row) left behind in git and on GitHub, as last found,
  // so a restart or gh offline starts from what was known. Derived: fine to drop, a look finds them again.
  `
  CREATE TABLE loose_ends (
    owner TEXT PRIMARY KEY,
    root TEXT NOT NULL,
    ends_json TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX loose_ends_root ON loose_ends (root);
  `,

  // v46: A session moved to Done because its pull request merged (session triage): the pull request's number, which
  // its row shows ("Merged #123") and which marks the merge as handled, so Reopen sticks. A user choice: keep it.
  `
  ALTER TABLE session_flags ADD COLUMN done_pr INTEGER;
  `,

  // v47: Remind me later (session triage): when a session comes back, and when its reminder came due (it shows under
  // Reminders until you open it). A user choice: keep it.
  `
  ALTER TABLE session_flags ADD COLUMN remind_at INTEGER;
  ALTER TABLE session_flags ADD COLUMN reminded_at INTEGER;
  `,

  // v48: A name and a colour you give a paired computer here (Settings › Remote, Other computers). `name` stays what
  // it calls itself, updated from its `hello`. Your choices: keep them.
  `
  ALTER TABLE remote_computers ADD COLUMN label TEXT;
  ALTER TABLE remote_computers ADD COLUMN color TEXT;
  `,

  // v49: Which of a paired computer's notifications show here (Settings › Remote, Other computers); null is all of
  // them. A user choice: keep it.
  `
  ALTER TABLE remote_computers ADD COLUMN notify TEXT;
  `,

  // v50: The sessions this computer started on a paired computer, for its "Started here" notifications: only this
  // computer knows them. Keep them.
  `
  CREATE TABLE remote_started_sessions (
    computer_id TEXT NOT NULL,
    session_id  TEXT NOT NULL,
    started_at  INTEGER NOT NULL,
    PRIMARY KEY (computer_id, session_id)
  );
  `,

  // v51: Remote, on the computer others reach: which paired device started a session (or a pipeline run) from afar, so
  // a computer sharing this one can say whose it is (`RemoteSession.startedBy`). Nothing else has it: keep it.
  `
  CREATE TABLE remote_session_origins (
    session_id  TEXT PRIMARY KEY,
    device_id   TEXT NOT NULL,
    device_name TEXT NOT NULL,
    started_at  INTEGER NOT NULL
  );
  `,

  // v52: Activity (#270). Your prompts' times and first words, read from the transcripts like the tokens (every
  // transcript is read once more, without counting anything twice), so a day knows its turns even after Claude Code
  // deleted the transcript. `catchup_turns` keeps what each turn's catch-up said, as `catchup` only has the latest turn,
  // starting from the cards there are now. `activity_summaries` is the day in short, one Haiku call each. Nothing can
  // read back the last two: keep them when rebuilding.
  `
  CREATE TABLE usage_prompts (
    key        TEXT PRIMARY KEY,
    scope      TEXT NOT NULL,
    session_id TEXT NOT NULL,
    at         INTEGER NOT NULL,
    text       TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX usage_prompts_at ON usage_prompts (at);
  CREATE INDEX usage_messages_at ON usage_messages (at);
  CREATE INDEX session_usage_hour ON session_usage (hour);
  UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL;
  CREATE TABLE catchup_turns (
    session_id TEXT NOT NULL,
    turn_id    TEXT NOT NULL,
    at         INTEGER NOT NULL,
    did_json   TEXT NOT NULL,
    PRIMARY KEY (session_id, turn_id)
  );
  CREATE INDEX catchup_turns_at ON catchup_turns (at);
  INSERT INTO catchup_turns (session_id, turn_id, at, did_json)
    SELECT session_id, turn_id, json_extract(json, '$.generatedAt'), json_extract(json, '$.did') FROM catchup
    WHERE json_valid(json) AND json_extract(json, '$.state') != 'waiting' AND json_extract(json, '$.generatedAt') IS NOT NULL AND json_extract(json, '$.did') IS NOT NULL;
  CREATE TABLE activity_summaries (
    day          TEXT PRIMARY KEY,
    text         TEXT NOT NULL,
    generated_at INTEGER NOT NULL,
    sessions     INTEGER NOT NULL,
    input_hash   TEXT NOT NULL,
    final        INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE skim_highlights (
    session_id TEXT NOT NULL,
    reply_key  TEXT NOT NULL,
    total      INTEGER NOT NULL,
    keep_json  TEXT NOT NULL,
    at         INTEGER NOT NULL,
    PRIMARY KEY (session_id, reply_key)
  );
  CREATE TABLE skim_usage (
    id          TEXT PRIMARY KEY,
    scope       TEXT NOT NULL,
    at          INTEGER NOT NULL,
    model       TEXT NOT NULL,
    session_id  TEXT,
    input       INTEGER NOT NULL,
    output      INTEGER NOT NULL,
    cache_read  INTEGER NOT NULL,
    cache_write INTEGER NOT NULL
  );
  CREATE INDEX skim_usage_scope_at ON skim_usage (scope, at);
  `,

  // v54: Forks Seshboard made of another provider's sessions (Codex, #276). Codex's own list leaves out a fork without a
  // turn of its own, so this is the only record that it exists until something is sent to it: keep it when rebuilding.
  `
  CREATE TABLE provider_forks (
    session_id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX provider_forks_profile ON provider_forks (profile_id);
  `,
  // Skim's fade by Haiku gave way to the agent's own keep line: its answers and usage go.
  `
  DROP TABLE IF EXISTS skim_highlights;
  DROP TABLE IF EXISTS skim_usage;
  `,
  // v56: Pinned browser tabs, a session's or the Browser view's, so they come back after a restart. They are your own
  // choices and nothing else has them: keep them when rebuilding.
  `
  CREATE TABLE browser_tabs (
    id         TEXT PRIMARY KEY,
    owner      TEXT NOT NULL,
    url        TEXT NOT NULL,
    title      TEXT NOT NULL,
    position   INTEGER NOT NULL,
    pinned_at  INTEGER NOT NULL
  );
  CREATE INDEX browser_tabs_owner ON browser_tabs (owner);
  `,
  // v57: A pinned tab's name of your own (Rename tab), which the page's title doesn't replace. Null: the page's title.
  `
  ALTER TABLE browser_tabs ADD COLUMN name TEXT;
  `,
  // v58: Browser favourites, the sites you open often. Your own choices that nothing else has: keep them when rebuilding.
  `
  CREATE TABLE browser_favorites (
    id         TEXT PRIMARY KEY,
    url        TEXT NOT NULL,
    title      TEXT NOT NULL,
    favicon    TEXT,
    position   INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,
  // v59: A pinned tab's icon (a small `data:` image), so it shows at start before the page loads again.
  `
  ALTER TABLE browser_tabs ADD COLUMN favicon TEXT;
  `,
  // v60: The browser's history, the pages you opened, for the address bar's suggestions. Nothing else has it: keep it when rebuilding.
  `
  CREATE TABLE browser_history (
    url        TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    visits     INTEGER NOT NULL,
    last_visit INTEGER NOT NULL
  );
  CREATE INDEX browser_history_last_visit ON browser_history (last_visit);
  `,
  // v61: Browser bookmarks: links to find again, in folders, for one project (its root) or everywhere (null). Your own
  // choices that nothing else has: keep them when rebuilding.
  `
  CREATE TABLE browser_bookmarks (
    id           TEXT PRIMARY KEY,
    url          TEXT NOT NULL,
    title        TEXT NOT NULL,
    favicon      TEXT,
    folder       TEXT NOT NULL DEFAULT '',
    project_root TEXT,
    position     INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX browser_bookmarks_project ON browser_bookmarks (project_root);
  `,
  // v62: The orchestrator (docs/orchestrator.md): which sessions are orchestrators, and the sessions each started. A
  // start that waits in the queue has an item and no session yet. Nothing else has this: keep it when rebuilding.
  `
  CREATE TABLE orchestrators (
    session_id   TEXT PRIMARY KEY,
    project_root TEXT NOT NULL,
    created_at   INTEGER NOT NULL
  );
  CREATE TABLE orchestrator_workers (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    orchestrator_id TEXT NOT NULL,
    session_id      TEXT,
    item_id         TEXT,
    title           TEXT NOT NULL,
    created_at      INTEGER NOT NULL
  );
  CREATE INDEX orchestrator_workers_orchestrator ON orchestrator_workers (orchestrator_id);
  CREATE INDEX orchestrator_workers_session ON orchestrator_workers (session_id);
  `,
  // v63: Browser profiles (docs/browser.md): pages with their own cookies and storage, for one project (its root) or
  // everywhere (null). Your own choices that nothing else has: keep them when rebuilding. A pinned tab keeps its profile
  // (null: the built-in Default one), and the history is kept per profile ('' for Default, so the key is never null).
  `
  CREATE TABLE browser_profiles (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    color        TEXT NOT NULL,
    project_root TEXT,
    position     INTEGER NOT NULL,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX browser_profiles_project ON browser_profiles (project_root);
  ALTER TABLE browser_tabs ADD COLUMN profile_id TEXT;
  CREATE TABLE browser_history_by_profile (
    url        TEXT NOT NULL,
    profile_id TEXT NOT NULL DEFAULT '',
    title      TEXT NOT NULL,
    visits     INTEGER NOT NULL,
    last_visit INTEGER NOT NULL,
    PRIMARY KEY (url, profile_id)
  );
  INSERT INTO browser_history_by_profile (url, profile_id, title, visits, last_visit) SELECT url, '', title, visits, last_visit FROM browser_history;
  DROP TABLE browser_history;
  ALTER TABLE browser_history_by_profile RENAME TO browser_history;
  CREATE INDEX browser_history_last_visit ON browser_history (last_visit);
  `,

  // v64: A Haiku 5.5 request whose prompt is over 100k tokens costs five times as much, so the cost estimate needs the
  // tokens of those requests apart (`long_*`, a part of the totals). Responses counted before have no such part yet
  // (`long` 0): if Haiku 5.5 was used, every transcript is read once more to add it, without counting anything twice.
  `
  ALTER TABLE session_usage ADD COLUMN long_input INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE session_usage ADD COLUMN long_output INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE session_usage ADD COLUMN long_cache_read INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE session_usage ADD COLUMN long_cache_write INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE session_usage ADD COLUMN long_cache_write_1h INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE usage_messages ADD COLUMN long INTEGER NOT NULL DEFAULT 0;
  UPDATE usage_files SET size = -1, offset = 0, tail_hash = NULL WHERE EXISTS (SELECT 1 FROM session_usage WHERE model LIKE '%haiku-5%');
  `,

  // v65: Tokens of other providers' sessions (Copilot, Codex) count in the Usage view too, under their profile's folder.
  // Copilot says what its tokens cost (AI credits): `usd`, null where the price table prices them.
  `
  ALTER TABLE session_usage ADD COLUMN usd REAL;
  `,

  // v66: Search adds only the new messages of a transcript that grew: how many it read, a hash of their uuids, and the
  // row of the last one (indexed again with the next ones). Rows from before have none, and are indexed whole once.
  `
  ALTER TABLE transcript_indexed ADD COLUMN messages INTEGER;
  ALTER TABLE transcript_indexed ADD COLUMN prefix TEXT;
  ALTER TABLE transcript_indexed ADD COLUMN last_rowid INTEGER;
  `,

  // v67: The folder Seshboard started another provider's session in. Antigravity lists a session started in a worktree
  // under `/`, so the sidebar puts it in the folder it was started in. Like the rest of owned_sessions, never dropped.
  `
  ALTER TABLE owned_sessions ADD COLUMN cwd TEXT;
  `,

  // v68: The order you gave a project's actions (dragged pills, the editor's list): their ids, as JSON, across yours,
  // shared and global ones. Actions it doesn't name follow in the list's own order. A choice of yours: never dropped.
  `
  CREATE TABLE action_order (
    project_id TEXT PRIMARY KEY,
    ids        TEXT NOT NULL
  );
  `,

  // v69: A trigger can move what it started to Done once it finishes (`done_when_finished`); `done_at` says it did, so
  // a session you brought back from Done isn't moved there again.
  `
  ALTER TABLE triggers ADD COLUMN done_when_finished INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trigger_events ADD COLUMN done_at INTEGER;
  `,
  // v70: Device sync (docs/device-sync.md). What sync keeps on this device and never syncs: its settings and device id
  // (`sync_settings`), the map from project id to this device's folder (`sync_projects`), what each item was the last
  // time this device synced it (`sync_base`, so a change on either side is told from one on both) and the activity
  // list. All are this device's own choices or state nothing else has: never dropped.
  `
  CREATE TABLE sync_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE sync_projects (
    project_id TEXT PRIMARY KEY,
    path       TEXT,
    how        TEXT NOT NULL,
    linked_at  INTEGER NOT NULL
  );
  CREATE TABLE sync_base (
    item_id   TEXT PRIMARY KEY,
    version   TEXT NOT NULL,
    hash      TEXT,
    synced_at INTEGER NOT NULL
  );
  CREATE TABLE sync_activity (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        INTEGER NOT NULL,
    kind      TEXT NOT NULL,
    item_id   TEXT,
    label     TEXT NOT NULL,
    device    TEXT,
    detail    TEXT
  );
  `,

  // v71: The Triggers view. A trigger's waiting list choice (`waiting`: 'list' keeps one, 'none' looks again at the
  // next check); triggers from before keep their list. `automation_settings` holds Triggers settings with the switch
  // for all triggers, and the switch for all schedules; `trigger_project_switches` the projects whose triggers are
  // off. All three are this computer's own choices (the watcher and the scheduler run here), never synced: never dropped.
  // `skip_before`: turned on again with Skip at that moment, so the next check marks what changed before it as seen.
  `
  ALTER TABLE triggers ADD COLUMN waiting TEXT NOT NULL DEFAULT 'list';
  ALTER TABLE triggers ADD COLUMN skip_before INTEGER;
  CREATE TABLE automation_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE trigger_project_switches (
    root        TEXT PRIMARY KEY,
    switch_json TEXT NOT NULL
  );
  `,

  // v72: Skip on turn-on covers only the time a trigger was off. `skip_since`: when it went off (null: from the
  // start), so what was there before and never recorded (no slot free) is still found; `skip_before` is where it
  // ends. `paused_at`: when the trigger was paused, where a Skip on its Resume starts.
  `
  ALTER TABLE triggers ADD COLUMN skip_since INTEGER;
  ALTER TABLE triggers ADD COLUMN paused_at INTEGER;
  `,

  // v73: `queued_prompt`: the filled prompt a trigger's event went on the queue with, so a look again before it
  // starts can tell whether you edited the item's prompt since (it keeps yours) or not (it gets the new one).
  `
  ALTER TABLE trigger_events ADD COLUMN queued_prompt TEXT;
  `,

  // v74: `after_pause`: a trigger's own choice for what came in while it was off ('start' or 'skip'), followed
  // whatever the turn-on asks; 'default' follows the turn-on, else Triggers settings.
  `
  ALTER TABLE triggers ADD COLUMN after_pause TEXT NOT NULL DEFAULT 'default';
  `,

  // v75: Trigger priority: High, Normal or Low, which goes first when something is short (the cap over all triggers,
  // starts per day, the usage guard, gh's rate limit). Triggers from before are Normal. The project order and the slots
  // kept for High are Triggers settings, in `automation_settings`.
  `
  ALTER TABLE triggers ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
  `,
  // v76: When an event's item was opened on GitHub (a run's creation time), so the one line across triggers starts the
  // oldest item first. Null for events from before: they line up by when they were found.
  `
  ALTER TABLE trigger_events ADD COLUMN item_at INTEGER;
  `,
  // v77: Duplicate to… and Sync from…: the trigger a copy was made from and when it was made or last synced from it,
  // as JSON (`{ triggerId, at }`). Null for a trigger that is no copy, and for every trigger from before.
  `
  ALTER TABLE triggers ADD COLUMN copied_from TEXT;
  `,
  // v78: A trigger's history: its last saved versions, each the fields as saved (`trigger_json`, a TriggerSave) with who
  // saved it (`made_by`: you, agent, sync, import, restore). User data like the trigger itself: it survives a cache rebuild.
  `
  CREATE TABLE trigger_versions (
    id           TEXT PRIMARY KEY,
    trigger_id   TEXT NOT NULL,
    at           INTEGER NOT NULL,
    made_by      TEXT NOT NULL,
    trigger_json TEXT NOT NULL
  );
  CREATE INDEX trigger_versions_trigger ON trigger_versions (trigger_id, at);
  `,

  // v79: the versions Clear history removed, by id, so an import of an older backup doesn't bring them back. Kept after
  // the trigger is deleted too (a cleared prompt may hold a secret). User data: it survives a cache rebuild.
  `
  CREATE TABLE trigger_cleared_versions (
    version_id TEXT PRIMARY KEY,
    trigger_id TEXT NOT NULL,
    cleared_at INTEGER NOT NULL
  );
  `,
  // v80: how many starts of a trigger's event failed (its worktree couldn't be made, say), so its next checks try again
  // up to a limit instead of skipping it for good.
  `
  ALTER TABLE trigger_events ADD COLUMN start_tries INTEGER NOT NULL DEFAULT 0;
  `,
  // v81: Attention modes (Settings › Attention, Activity › Waiting): how long each session waited on you, per state
  // ('question', 'permission', 'review', 'error'), from when it got that state to when it lost it (null while it still
  // waits); `computer_id` for a wait on another computer (null: this one). And your check-ins: you answered a question
  // or an OK, or opened a waiting session. Kept 90 days. What nothing else has: they survive a cache rebuild.
  `
  CREATE TABLE attention_waits (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL,
    state       TEXT NOT NULL,
    started_at  INTEGER NOT NULL,
    ended_at    INTEGER,
    computer_id TEXT
  );
  CREATE INDEX attention_waits_started ON attention_waits (started_at);
  CREATE INDEX attention_waits_open ON attention_waits (ended_at) WHERE ended_at IS NULL;
  CREATE TABLE attention_check_ins (
    at INTEGER NOT NULL
  );
  CREATE INDEX attention_check_ins_at ON attention_check_ins (at);
  `,
  // v82: Agents across computers (#419). `agent_access`: what agents may do, per paired computer and direction (`in`:
  // agents on that device here, by its `remote_devices` id; `out`: agents here on that computer, by its
  // `remote_computers` id); no row is the default (`DEFAULT_AGENT_POLICY`). And which session on the other computer
  // asked for a session started from afar, for "Started by". Your choices and what nothing else has: keep them.
  `
  CREATE TABLE agent_access (
    direction     TEXT NOT NULL,
    peer_id       TEXT NOT NULL,
    level         TEXT NOT NULL,
    projects_json TEXT NOT NULL,
    mode_cap      TEXT NOT NULL,
    PRIMARY KEY (direction, peer_id)
  );
  ALTER TABLE remote_session_origins ADD COLUMN agent_session_id TEXT;
  ALTER TABLE remote_session_origins ADD COLUMN agent_title TEXT;
  `,
  // v83: Agents across computers (#419): agents' messages to sessions on a paired computer that isn't connected, sent
  // in order when it connects and dropped after a day (`AgentOutbox`). What nothing else has: keep it.
  `
  CREATE TABLE agent_outbox (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    computer_id TEXT NOT NULL,
    title       TEXT NOT NULL,
    params_json TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX agent_outbox_computer ON agent_outbox (computer_id, id);
  `,
  // v84: Agents across computers, phase 3 (#419): agent links. A session here and a peer (here, or on a paired
  // computer) that may message each other: a session another one started (`started`) or two you or an agent linked
  // (`link`). Your choices and what nothing else has (a started session keeps reporting back after a restart): keep them.
  `
  CREATE TABLE agent_links (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id       TEXT NOT NULL,
    peer_computer_id TEXT,
    peer_device_id   TEXT,
    peer_session_id  TEXT NOT NULL,
    peer_title       TEXT NOT NULL,
    kind             TEXT NOT NULL,
    direction        TEXT NOT NULL,
    report_back      INTEGER NOT NULL DEFAULT 0,
    paused           INTEGER NOT NULL DEFAULT 0,
    created_by       TEXT NOT NULL,
    created_at       INTEGER NOT NULL
  );
  CREATE INDEX agent_links_session ON agent_links (session_id);
  CREATE INDEX agent_links_peer ON agent_links (peer_session_id);
  `,
  // v85: a trigger's own active hours (JSON `{ days, from, to }`), null for Triggers settings' hours or any time.
  `
  ALTER TABLE triggers ADD COLUMN active_hours TEXT;
  `,
  // v86: Companions (#424): agents you name, that stay and work across your projects. `companions` holds each one, its
  // own session and whether you paused it (it starts no sessions then), its background look's schedule (`look_json`,
  // off without) and how it looks and writes (`appearance`, `body` and `color`, null: the store gives it the first free
  // ones; `voice`, `persona`); `companion_projects` the projects it reaches (no row: all of them); `companion_sessions`
  // the sessions it started (`kind`: a worker, an orchestrator, or one of its own), for "Started by"; `companion_rules`
  // your Ask, Allow or Block per tool and project ('' for all projects); `companion_suggestions` what its looks suggested
  // and your answers; `companion_looks` each look's tokens (`tokens_unknown`: its agent reported none). Your choices and
  // what nothing else has: they survive a cache rebuild.
  `
  CREATE TABLE companions (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    profile_id   TEXT,
    model        TEXT,
    effort       TEXT,
    instructions TEXT NOT NULL DEFAULT '',
    session_id   TEXT,
    paused       INTEGER NOT NULL DEFAULT 0,
    look_json    TEXT,
    look_since   INTEGER,
    last_look_at INTEGER,
    created_at   INTEGER NOT NULL,
    appearance   TEXT NOT NULL DEFAULT 'face',
    body         TEXT,
    color        TEXT,
    voice        TEXT NOT NULL DEFAULT 'calm',
    persona      TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE companion_projects (
    companion_id TEXT NOT NULL,
    project_root TEXT NOT NULL,
    PRIMARY KEY (companion_id, project_root)
  );
  CREATE TABLE companion_sessions (
    companion_id TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    project_root TEXT NOT NULL,
    title        TEXT NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'worker',
    started_at   INTEGER NOT NULL,
    PRIMARY KEY (companion_id, session_id)
  );
  CREATE INDEX companion_sessions_session ON companion_sessions (session_id);
  CREATE TABLE companion_rules (
    companion_id    TEXT NOT NULL,
    project_root    TEXT NOT NULL DEFAULT '',
    tool            TEXT NOT NULL,
    choice          TEXT NOT NULL,
    last_applied_at INTEGER,
    PRIMARY KEY (companion_id, project_root, tool)
  );
  CREATE TABLE companion_suggestions (
    id           TEXT PRIMARY KEY,
    companion_id TEXT NOT NULL,
    project_root TEXT,
    text         TEXT NOT NULL,
    state        TEXT NOT NULL DEFAULT 'new',
    created_at   INTEGER NOT NULL,
    answered_at  INTEGER
  );
  CREATE INDEX companion_suggestions_companion ON companion_suggestions (companion_id, created_at);
  CREATE TABLE companion_looks (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    companion_id   TEXT NOT NULL,
    at             INTEGER NOT NULL,
    tokens         INTEGER NOT NULL DEFAULT 0,
    tokens_unknown INTEGER NOT NULL DEFAULT 0,
    suggestions    INTEGER NOT NULL DEFAULT 0,
    error          TEXT
  );
  CREATE INDEX companion_looks_companion ON companion_looks (companion_id, at);
  `,
  // v87: a companion pinned to the nav rail (#424): its place there (0 first), null while it isn't. Companions made
  // before stay unpinned. A user choice: it survives a cache rebuild with the rest of `companions`.
  `
  ALTER TABLE companions ADD COLUMN rail_pin INTEGER;
  `,
  // v88: what you asked a companion from a session (`@Nova …`, #424) and its answer, per session and apart from its
  // transcript, as side questions are. `companion_session_id` is the companion's session that got it; `queue_id` its
  // place in that session's Up next while it waits. What nothing else has: it survives a cache rebuild.
  `
  CREATE TABLE companion_asks (
    id                   TEXT PRIMARY KEY,
    companion_id         TEXT NOT NULL,
    companion_name       TEXT NOT NULL,
    companion_session_id TEXT,
    from_session_id      TEXT NOT NULL,
    text                 TEXT NOT NULL,
    attachments          INTEGER NOT NULL DEFAULT 0,
    at                   INTEGER NOT NULL,
    state                TEXT NOT NULL,
    queue_id             TEXT,
    answer               TEXT,
    error                TEXT,
    done_at              INTEGER
  );
  CREATE INDEX companion_asks_from ON companion_asks (from_session_id, at);
  CREATE INDEX companion_asks_companion ON companion_asks (companion_session_id, state);
  `,
  // v89: the browser's history as a list of visits (the History view): each page a tab opened, when, and where (the
  // Browser view, or a session and its project), and whether the session's agent opened it. Kept on this computer only,
  // capped by count and age (`visits.ts`). The icons are kept once per site. Nothing else has these: keep them when rebuilding.
  `
  CREATE TABLE browser_visits (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    url        TEXT NOT NULL,
    origin     TEXT,
    title      TEXT NOT NULL,
    visited_at INTEGER NOT NULL,
    tab_id     TEXT NOT NULL,
    session_id TEXT,
    project    TEXT,
    by_agent   INTEGER NOT NULL DEFAULT 0,
    profile_id TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX browser_visits_at ON browser_visits (visited_at);
  CREATE INDEX browser_visits_session ON browser_visits (session_id, visited_at);
  CREATE INDEX browser_visits_tab ON browser_visits (tab_id, id);
  CREATE TABLE browser_visit_icons (
    origin  TEXT PRIMARY KEY,
    favicon TEXT NOT NULL
  );
  `,
  // v90: replies sent from a companion's chat straight to one of its sessions (To the session, #424 board 10): the row
  // the chat shows for each. The prompt is in that session's transcript; this row is in nothing else: keep it when rebuilding.
  `
  CREATE TABLE companion_relays (
    id              TEXT PRIMARY KEY,
    companion_id    TEXT NOT NULL,
    chat_session_id TEXT NOT NULL,
    session_id      TEXT NOT NULL,
    title           TEXT NOT NULL,
    text            TEXT NOT NULL,
    quote_key       TEXT NOT NULL,
    excerpt         TEXT NOT NULL,
    at              INTEGER NOT NULL
  );
  CREATE INDEX companion_relays_chat ON companion_relays (chat_session_id, at);
  `,
  // v91: companions here take work from another computer's agents (#424, message_companion), per paired device in
  // `agent_access` (`in` rows; off by default). Your choice: kept with the rest of the row.
  `
  ALTER TABLE agent_access ADD COLUMN companion_work INTEGER NOT NULL DEFAULT 0;
  `,
  // v92: how far a companion's own session reaches (#424): 'projects' (its projects and its own folder, as before) or
  // 'anywhere' (any folder on this computer, within its rules). Your choice: kept with the rest of `companions`.
  `
  ALTER TABLE companions ADD COLUMN reach TEXT NOT NULL DEFAULT 'projects';
  `,
  // v93: sessions here take your approvals passed on by another computer's agents (on_behalf_of_user, #424), per
  // paired device in `agent_access` (`in` rows; off by default). Your choice: kept with the rest of the row.
  `
  ALTER TABLE agent_access ADD COLUMN relay_approvals INTEGER NOT NULL DEFAULT 0;
  `,
  // v94: an ask to a companion on another paired computer (#424, `@Innie@involv-elio …` in a session): that computer's
  // id and name, null for one here. Kept with the rest of `companion_asks`.
  `
  ALTER TABLE companion_asks ADD COLUMN computer_id TEXT;
  ALTER TABLE companion_asks ADD COLUMN computer_name TEXT;
  `,
  // v95: the folders a companion reaches besides its projects, under its reach 'folders' (Its projects and these
  // folders), as a JSON array of full paths. Its reach column takes the new value; existing rows keep theirs and get
  // no folders. Your choice: kept with the rest of `companions`.
  `
  ALTER TABLE companions ADD COLUMN folders_json TEXT NOT NULL DEFAULT '[]';
  `,
  // v96: each job a companion started gets a lane colour when it starts (#424, board 14): the first one no other live
  // job of that companion uses. Null for rows from before, which get one when they are read. Kept with the row.
  `
  ALTER TABLE companion_sessions ADD COLUMN lane INTEGER;
  `,
  // v97: what you have seen of each job a companion started (#424, board 14): the time of the newest item you saw in it,
  // shared by every window and the phone (NEW on a job's card and in the job tray). Your state: kept when rebuilding.
  `
  CREATE TABLE companion_seen (
    companion_id TEXT NOT NULL,
    job_id       TEXT NOT NULL,
    seen_at      INTEGER NOT NULL,
    PRIMARY KEY (companion_id, job_id)
  );
  `,
  // v98: the folder a session moved to (`SessionFolders`): its own was removed (an agent removed its worktree), or its
  // agent moved it with switch_folder. Claude Code records only the folder it started in. Nothing else has it: kept.
  `
  CREATE TABLE session_folders (
    session_id TEXT PRIMARY KEY,
    cwd        TEXT NOT NULL,
    moved_from TEXT,
    moved_at   INTEGER NOT NULL
  );
  `,
  // v99: a job a companion started turns unread when its turn ends again (To review), where before it never did. The
  // jobs from before count as read now, so they don't all come back to review at once. Kept in `session_flags`.
  `
  INSERT INTO session_flags (id, viewed_at)
    SELECT DISTINCT session_id, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM companion_sessions WHERE kind != 'own'
    ON CONFLICT (id) DO UPDATE SET viewed_at = MAX(COALESCE(session_flags.viewed_at, 0), excluded.viewed_at);
  `,
  // v100: "Merged #123" on a Done row shows only while the merge's own move to Done still stands. `done_pr` stays the
  // "merge handled" marker; `merged_at` is the `archived_at` the merge set. Sessions in Done from a merge keep their label.
  `
  ALTER TABLE session_flags ADD COLUMN merged_at INTEGER;
  UPDATE session_flags SET merged_at = archived_at WHERE done_pr IS NOT NULL AND archived_at IS NOT NULL;
  `,
  // v101: a run row started from New session goes to Done when its pull request merges, once, like a session
  // (`session_flags.done_pr` and `merged_at` v100): the merge handled, and the `archived_at` the merge set.
  `
  ALTER TABLE pipeline_runs ADD COLUMN done_pr INTEGER;
  ALTER TABLE pipeline_runs ADD COLUMN merged_at INTEGER;
  `,
  // v102: when an event's start failed (`failed_at`), for the failed count of a trigger's cost and outcome over a window
  // (#408). Null for events from before and for those that never failed. Kept with the rest of `trigger_events`.
  `
  ALTER TABLE trigger_events ADD COLUMN failed_at INTEGER;
  `,
  // v103: a trigger's Watch only (#408): a dry run that records what it would start as `watched` events and starts
  // nothing. Existing triggers run for real. Your choice: kept with the rest of `triggers`.
  `
  ALTER TABLE triggers ADD COLUMN watch_only INTEGER NOT NULL DEFAULT 0;
  `,
  // v104: where a companion's job started (#424, board 16): the message in its chat that began the turn it was started
  // in (its uuid), and that message's first line, for "Started by Nova from your message" on the phone. Null for jobs
  // from before, and for a job a session's report or the companion's own look started. Kept with `companion_sessions`.
  `
  ALTER TABLE companion_sessions ADD COLUMN started_from_key TEXT;
  ALTER TABLE companion_sessions ADD COLUMN started_from_excerpt TEXT;
  `,
  // v105: a companion's open questions (#424, board 17): what it asked you once with ask_user, a card in its job tray
  // until you answer. `job` is the session it is about (null: none), `choices_json` its button labels, `state` open,
  // later (Not now) or answered. Your answers: kept, with the rest of a companion's.
  `
  CREATE TABLE companion_questions (
    id           TEXT PRIMARY KEY,
    companion_id TEXT NOT NULL,
    job          TEXT,
    question     TEXT NOT NULL,
    choices_json TEXT NOT NULL,
    state        TEXT NOT NULL DEFAULT 'open',
    asked_at     INTEGER NOT NULL,
    answered_at  INTEGER
  );
  CREATE INDEX companion_questions_companion ON companion_questions (companion_id, asked_at);
  `,
  // v106: why a companion's due background look couldn't run (#424, section 5): the time it was due and the reason
  // (paused, Do not disturb, a usage limit, no chat yet). A look at a time counts from it, so it runs at the next time
  // instead of hours late. Cleared when a look runs or the schedule changes. Kept with the rest of `companions`.
  `
  ALTER TABLE companions ADD COLUMN look_skip_at INTEGER;
  ALTER TABLE companions ADD COLUMN look_skip_reason TEXT;
  `,
  // v107: when you last changed a companion's instructions (Settings › Companions: "1,240 characters · updated Monday").
  // Null for companions from before, until their instructions change. Kept with the rest of `companions`.
  `
  ALTER TABLE companions ADD COLUMN instructions_at INTEGER;
  `,
  // v108: how a companion works for you (#424, boards 11, 12, 23): On demand, Check in or Proactive, its brief's days
  // and time, the events it wakes on and its daily limits, as JSON (`companionWork.ts`). Null for one from before: it is
  // read from its background look (`workFromLook`). The look's schedule columns become the brief's. Each row of
  // `companion_looks` becomes one run (the brief, an event, a duty or a try) with its cards, so a day's wake-ups and
  // tokens can be counted; rows from before are briefs. Your choices: kept with the rest of `companions`.
  `
  ALTER TABLE companions ADD COLUMN work_json TEXT;
  ALTER TABLE companion_looks ADD COLUMN kind TEXT NOT NULL DEFAULT 'brief';
  ALTER TABLE companion_looks ADD COLUMN ref TEXT;
  ALTER TABLE companion_looks ADD COLUMN cards INTEGER NOT NULL DEFAULT 0;
  `,
  // v109: what a companion shows in its chat on its own (#424, board 22): the brief, an event's card, what it did on its
  // own, drafts and notices (`companionCards.ts`), apart from its transcript, with their state (open, done, undone,
  // discarded). And the events it already woke on (`companion_event_fires`), so a job, run, pull request, beta or
  // question fires once. Its record of what it did: kept with the rest of a companion's.
  `
  CREATE TABLE companion_cards (
    id           TEXT PRIMARY KEY,
    companion_id TEXT NOT NULL,
    at           INTEGER NOT NULL,
    kind         TEXT NOT NULL,
    card_json    TEXT NOT NULL,
    state        TEXT NOT NULL DEFAULT 'open',
    ref          TEXT
  );
  CREATE INDEX companion_cards_companion ON companion_cards (companion_id, at);
  CREATE TABLE companion_event_fires (
    companion_id TEXT NOT NULL,
    key          TEXT NOT NULL,
    at           INTEGER NOT NULL,
    PRIMARY KEY (companion_id, key)
  );
  `,
  // v110: a companion's sources (#424, section 3): what it may read or use in its brief, events and duties. A reference
  // to a skill, an MCP server or connector, or a built-in, with your switch, level, notes and tool overrides, and what
  // its last test found (its status and, for an MCP server, its tools). Never a credential. Your choices: kept.
  `
  CREATE TABLE companion_sources (
    id                TEXT PRIMARY KEY,
    companion_id      TEXT NOT NULL,
    kind              TEXT NOT NULL,
    ref               TEXT NOT NULL,
    on_               INTEGER NOT NULL DEFAULT 1,
    level             TEXT NOT NULL DEFAULT 'read',
    notes             TEXT NOT NULL DEFAULT '',
    tools_json        TEXT,
    status_json       TEXT,
    server_tools_json TEXT,
    created_at        INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX companion_sources_ref ON companion_sources (companion_id, kind, ref);
  `,
  // v111: a companion's duties (#424, section 4): standing orders in one sentence, with when they run, the sources they
  // may use (by id), their outcome, on or off, their last 20 runs and tries, and why one is paused (a source that stopped
  // working). An old background look every few hours becomes one ("Look over my projects"), once. Your choices: kept.
  `
  CREATE TABLE companion_duties (
    id           TEXT PRIMARY KEY,
    companion_id TEXT NOT NULL,
    name         TEXT NOT NULL,
    sentence     TEXT NOT NULL,
    when_json    TEXT NOT NULL,
    sources_json TEXT NOT NULL DEFAULT '[]',
    outcome      TEXT NOT NULL DEFAULT 'tell',
    on_          INTEGER NOT NULL DEFAULT 1,
    runs_json    TEXT NOT NULL DEFAULT '[]',
    paused_json  TEXT,
    skip_json    TEXT,
    since        INTEGER,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX companion_duties_companion ON companion_duties (companion_id, created_at);
  `,
  // v112: a companion's limits are off by default (quiet hours, wake-ups and tokens a day). Nothing records whether you
  // edited them, so only a companion whose limits are all three still the old defaults (quiet hours 20:00 to 07:00 not on
  // weekends, 6 wake-ups, 200k tokens) moves to no limits. Any other value is one you chose: kept.
  `
  UPDATE companions SET work_json = json_set(work_json, '$.limits', json('{"quiet":null,"wakes":null,"tokens":null}'))
  WHERE json_valid(work_json)
    AND json_extract(work_json, '$.limits.quiet.from') = '20:00'
    AND json_extract(work_json, '$.limits.quiet.to') = '07:00'
    AND json_type(work_json, '$.limits.quiet.weekends') = 'false'
    AND json_type(work_json, '$.limits.wakes') = 'integer' AND json_extract(work_json, '$.limits.wakes') = 6
    AND json_type(work_json, '$.limits.tokens') = 'integer' AND json_extract(work_json, '$.limits.tokens') = 200000;
  `,
  // v113: each quick question's own folder in Seshboard's home folder (`~/.seshboard/questions/<day>-<slug>`): the session
  // it belongs to and its last activity (the seam for a later cleanup of old question folders), and what you chose about
  // the "This looks like a project" hint (`dismissed`) or where the folder moved to. Nothing else has it.
  `
  CREATE TABLE question_folders (
    path          TEXT PRIMARY KEY,
    session_id    TEXT,
    created_at    INTEGER NOT NULL,
    last_activity INTEGER NOT NULL,
    hint          TEXT,
    moved_to      TEXT
  );
  CREATE INDEX question_folders_session ON question_folders (session_id);
  `,
  // v114: the GitHub repositories a companion's GitHub source may use: its projects' (null, so every source from before
  // too), those and the ones you named, or reading all you can access. Your choice: kept.
  `
  ALTER TABLE companion_sources ADD COLUMN repos_json TEXT;
  `,
  // v115: why a companion asks a question, and its latest summary of each job.
  `
  ALTER TABLE companion_questions ADD COLUMN context TEXT;
  ALTER TABLE companion_sessions ADD COLUMN summary_json TEXT;
  `,
  // v116: cleaning up finished worktrees on a schedule (#545): its settings (off until you turn it on), the moment its
  // runs were dealt with up to and the run you skipped, and its history: what went, when, how much space it freed and
  // what stayed with why. Your choices, and what nothing else has: kept.
  `
  CREATE TABLE worktree_cleanup_settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE worktree_cleanup_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER,
    run_json    TEXT NOT NULL
  );
  `,
  // v117: how a companion's chat looks (Simple chat or Detailed) and the canvas beside it (`readCompanionChat`), and
  // whether it has no projects at all: without a row in `companion_projects` it has all of them. Your choices: kept.
  `
  ALTER TABLE companions ADD COLUMN chat_json TEXT;
  ALTER TABLE companions ADD COLUMN no_projects INTEGER NOT NULL DEFAULT 0;
  `,
  // v118: Waiting on you and the threads of a companion's chat. A question's choices each get a line and one can be
  // recommended, a question can be put off until a time, and its answer is kept so you can change it. `companion_later`:
  // what else you put off (one of its sessions' requests, a review), until a time or until you open it (null).
  // `companion_follows`: the threads you follow or stopped following yourself, by their root message. Your choices: kept.
  `
  ALTER TABLE companion_questions ADD COLUMN details_json TEXT;
  ALTER TABLE companion_questions ADD COLUMN recommended INTEGER;
  ALTER TABLE companion_questions ADD COLUMN later_until INTEGER;
  ALTER TABLE companion_questions ADD COLUMN answer TEXT;
  CREATE TABLE companion_later (
    companion_id TEXT NOT NULL,
    item         TEXT NOT NULL,
    until        INTEGER,
    PRIMARY KEY (companion_id, item)
  );
  CREATE TABLE companion_follows (
    companion_id TEXT NOT NULL,
    root         TEXT NOT NULL,
    follow       INTEGER NOT NULL,
    PRIMARY KEY (companion_id, root)
  );
  `,
  // v119: Claude's answers to messages you sent while it worked (Answer while working), by the message's uuid. The
  // transcript only has them in a note for the model: kept. And which messages in Up next you wrote yourself: only those
  // get an answer (one from before counts as not yours, so it gets none).
  `
  CREATE TABLE mid_turn_replies (
    session_id   TEXT NOT NULL,
    message_uuid TEXT NOT NULL,
    text         TEXT NOT NULL,
    at           INTEGER NOT NULL,
    PRIMARY KEY (session_id, message_uuid)
  );
  ALTER TABLE up_next ADD COLUMN person INTEGER NOT NULL DEFAULT 0;
  `,
  // v120: personas (#560): yours (the built-in ones come with the app), and the one a companion links to. What you wrote
  // as a companion's persona stays its own text in `persona`, linked to nothing. Nothing else has either: kept.
  `
  CREATE TABLE personas (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    tagline     TEXT NOT NULL DEFAULT '',
    traits_json TEXT NOT NULL DEFAULT '[]',
    kind        TEXT NOT NULL DEFAULT 'general',
    text        TEXT NOT NULL,
    based_on    TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  ALTER TABLE companions ADD COLUMN persona_id TEXT;
  `,
  // v121: a compaction's summary was indexed as something you said. The words only find the sessions to read again (the
  // index is from the transcripts); what counts as a summary there is Claude Code's own flag.
  `
  UPDATE transcript_indexed SET version = '', messages = NULL, prefix = NULL
  WHERE session_id IN (
    SELECT session_id FROM transcript_fts WHERE transcript_fts MATCH 'text : "this session is being continued from a previous conversation"' AND role = 'user'
  );
  `,
  // v122: Highlights in replies (#535). What a session's last reply left open (a Decision, a block that marks it as
  // Needs you) and how many Deleted blocks its replies had, for its row; and the blocks you asked Seshboard to collect.
  // The collected ones have nothing else to come from once the transcript is gone: kept.
  `
  CREATE TABLE session_highlights (
    session_id TEXT PRIMARY KEY,
    reply_id   TEXT,
    decide     INTEGER NOT NULL DEFAULT 0,
    deleted    INTEGER NOT NULL DEFAULT 0,
    needs      TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE highlight_collected (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    reply_id   TEXT NOT NULL,
    position   INTEGER NOT NULL,
    token      TEXT NOT NULL,
    body       TEXT NOT NULL,
    cwd        TEXT,
    at         INTEGER NOT NULL,
    UNIQUE (session_id, reply_id, position)
  );
  CREATE INDEX highlight_collected_at ON highlight_collected (at);
  `,
  // v123: which paired devices added a session (or a pipeline run) here to their own sessions, so its row says whose it is.
  // By the device's key: its id changes when it pairs again.
  // Apart from `remote_session_origins`, which also decides what agents may do. Nothing else has it: keep it.
  `
  CREATE TABLE remote_session_assignees (
    session_id TEXT NOT NULL,
    device_key TEXT NOT NULL,
    added_at   INTEGER NOT NULL,
    PRIMARY KEY (session_id, device_key)
  );
  `,
  // v124: Always allow on an agent's start_session card for another computer: per paired computer (its
  // `remote_computers` id) and project here, starts go without a card while it matches the same project there
  // (`remote_project_id`, its id there) (`StartAllows`). Your choice: keep it.
  `
  CREATE TABLE remote_start_allows (
    computer_id       TEXT NOT NULL,
    project_root      TEXT NOT NULL,
    remote_project_id TEXT NOT NULL,
    project_name      TEXT NOT NULL,
    allowed_at   INTEGER NOT NULL,
    PRIMARY KEY (computer_id, project_root)
  );
  `,
  // v125: what a paired computer may do here (#551): `sessions` as before, or `full`. Every new pairing starts there (`RemoteHub`, `onPaired`).
  `
  ALTER TABLE remote_devices ADD COLUMN access TEXT NOT NULL DEFAULT 'sessions';
  `,
  // v126: whether dev servers of a paired computer's sessions may open on this one, asked once (`ComputerHub.forward`, #551).
  `
  ALTER TABLE remote_computers ADD COLUMN opens_servers INTEGER NOT NULL DEFAULT 0;
  `,
  // v127: whether a computer with Full access also sees the pages agents open here (#551). A new pairing starts without.
  `
  ALTER TABLE remote_devices ADD COLUMN browser INTEGER NOT NULL DEFAULT 0;
  `,
  // v128: when that computer last saw such a page, for its row in Settings › Remote (#551). Null: never.
  `
  ALTER TABLE remote_devices ADD COLUMN page_seen_at INTEGER;
  `,
  // v129: the icons of the projects on paired computers (`ProjectIcon` as JSON), so they show while that computer is away.
  // It sends them again when they are gone: may be dropped.
  `
  CREATE TABLE remote_project_icons (
    computer_id TEXT NOT NULL,
    project_id  TEXT NOT NULL,
    hash        TEXT NOT NULL,
    icon_json   TEXT NOT NULL,
    PRIMARY KEY (computer_id, project_id)
  );
  `,
  // v130: Always allow on the card that passes on your approval to a session on another computer (message_session with
  // `on_behalf_of_user`), as `remote_start_allows` for starts (`StartAllows`). Your choice: keep it.
  `
  CREATE TABLE remote_relay_allows (
    computer_id       TEXT NOT NULL,
    project_root      TEXT NOT NULL,
    remote_project_id TEXT NOT NULL,
    project_name      TEXT NOT NULL,
    allowed_at        INTEGER NOT NULL,
    PRIMARY KEY (computer_id, project_root)
  );
  `,
  // v131: a paired device that is one companion's app (`appAccess.ts`): the companion and the name you gave the app. Null:
  // a device that has all of Remote.
  `
  ALTER TABLE remote_devices ADD COLUMN app_companion TEXT;
  ALTER TABLE remote_devices ADD COLUMN app_name TEXT;
  `,
  // v132: duties run On demand too. A companion with a duty on is marked once, on the upgrade; the engine tells you on
  // the ones that work On demand, whose duties never ran before, and clears it (`Companions.tellDutiesRun`).
  `
  ALTER TABLE companions ADD COLUMN duties_untold INTEGER NOT NULL DEFAULT 0;
  UPDATE companions SET duties_untold = 1 WHERE id IN (SELECT companion_id FROM companion_duties WHERE on_ = 1);
  `,
  // v133: folders you added in the Access panel (`AddedFolders`), for one session (`owner` is its id) or for every session
  // of a project (its root). Your choice: keep it.
  `
  CREATE TABLE access_folders (
    scope    TEXT NOT NULL CHECK (scope IN ('session', 'project')),
    owner    TEXT NOT NULL,
    path     TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (scope, owner, path)
  );
  `,
  // v134: Always allow on an agent's start_session card for this computer: sessions of the project start others on that
  // profile without a card (`LocalStartAllows`). Your choice: keep it.
  `
  CREATE TABLE start_allows (
    project_root TEXT NOT NULL,
    profile_id   TEXT NOT NULL,
    allowed_at   INTEGER NOT NULL,
    PRIMARY KEY (project_root, profile_id)
  );
  `,
  // v135: what a companion's card shows of a session (its answer, a chart it drew), as JSON (`CardPart[]`). Apart from the card, which is
  // read and sent often. The session may be gone later: keep it.
  `
  ALTER TABLE companion_cards ADD COLUMN parts_json TEXT;
  `,
  // v136: `host.send` of canvases (`CanvasSendAllows`): Always allow for one canvas's code and one target, with the paired
  // device it was given on, and the companions you picked for a project's canvas. Your choices: keep them.
  `
  CREATE TABLE canvas_send_allows (
    trust_root  TEXT NOT NULL,
    canvas_id   TEXT NOT NULL,
    target_kind TEXT NOT NULL CHECK (target_kind IN ('companion', 'session')),
    target_id   TEXT NOT NULL,
    target_name TEXT NOT NULL,
    code_hash   TEXT NOT NULL,
    device_id   TEXT,
    allowed_at  INTEGER NOT NULL,
    PRIMARY KEY (trust_root, canvas_id, target_kind, target_id)
  );
  CREATE TABLE canvas_companions (
    project_root    TEXT NOT NULL,
    canvas_id       TEXT NOT NULL,
    companions_json TEXT NOT NULL,
    PRIMARY KEY (project_root, canvas_id)
  );
  `,
  // v137: the finished session a duty still has to run for, so a restart before its run doesn't lose it.
  `
  ALTER TABLE companion_duties ADD COLUMN waiting_json TEXT;
  `,
];
