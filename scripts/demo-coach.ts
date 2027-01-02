/**
 * A companion in Simple chat for the made-up computer (`scripts/remote-demo.ts`): Coach, a training coach with a canvas,
 * a job that finished, one that waits on you, and a question with choices. It is there while the file `simple-chat`
 * is in the demo's folder (a smoke step puts it there and takes it away again, so no other step sees it), or from the
 * start with `SESHBOARD_DEMO_SIMPLE=1`.
 */
import { briefHeader, replyPrompt, replyToBubble, type CardPart, type CompanionCard, type NamedCompanion, type PermissionRequest, type TranscriptMessage } from '@seshboard/protocol';

export const COACH = 'demo-coach';
export const COACH_CHAT = 'a0000000-0000-4000-8000-0000000000c0';
export const COACH_LETTER = 'a0000000-0000-4000-8000-0000000000c1';
export const COACH_ROUTE = 'a0000000-0000-4000-8000-0000000000c2';
export const COACH_QUESTION = 'demo-question-coach';
export const COACH_PROMPT = 'r-coach-route';
const FOLDER = '/demo/.seshboard/companions/coach';

export const coachProject = { root: '/demo/training-diary', name: 'training diary', profileId: null };

export const coachSessions = [
  { id: COACH_CHAT, title: 'Coach', root: FOLDER, branch: 'main', minutesAgo: 4, state: 'idle' as const },
  { id: COACH_LETTER, title: 'Tell the coach about the knee', root: coachProject.root, branch: 'main', minutesAgo: 22, state: null },
  { id: COACH_ROUTE, title: 'Find a flat route for Sunday', root: coachProject.root, branch: 'main', minutesAgo: 5, state: 'needs-you' as const },
];

export const coachPrompt = (now: number): PermissionRequest => ({
  requestId: COACH_PROMPT,
  sessionId: COACH_ROUTE,
  toolName: 'WebFetch',
  toolUseId: null,
  input: { url: 'https://routes.example/flat-60k', prompt: 'List the flat routes of about 60 km' },
  title: null,
  description: null,
  decisionReason: null,
  blockedPath: null,
  alwaysLabel: null,
  agentId: null,
  createdAt: now - 5 * 60_000,
});

export const coach = (base: object, now: number): NamedCompanion => ({
  ...base,
  id: COACH,
  name: 'Coach',
  projects: [coachProject.root],
  chatStyle: 'simple',
  canvas: { id: 'this-week', project: coachProject.root, name: 'This week' },
  canvasOpen: true,
  sessionId: COACH_CHAT,
  folder: FOLDER,
  started: [
    { sessionId: COACH_LETTER, title: 'Tell the coach about the knee', projectRoot: coachProject.root, startedAt: now - 28 * 60_000, kind: 'worker', lane: 0, summary: { lines: ['The letter to your coach mentions the knee.'], at: now - 22 * 60_000 } },
    { sessionId: COACH_ROUTE, title: 'Find a flat route for Sunday', projectRoot: coachProject.root, startedAt: now - 6 * 60_000, kind: 'worker', lane: 1 },
  ],
  rules: [],
  agent: 'Claude Code',
  lookAvailable: true,
  look: { kind: 'off' },
  lastLookAt: null,
  nextLookAt: null,
  looking: false,
  looks: [],
  suggestions: [],
  questions: [{ id: COACH_QUESTION, companionId: COACH, job: null, question: 'How long do you want to ride on Sunday?', context: 'Saturday is a rest day, so both fit. The longer one goes along the river and back, the shorter one leaves room for an easy ride on Monday evening.', choices: ['Two hours', 'Three hours'], askedAt: now - 4 * 60_000, state: 'open' }],
  appearance: 'face',
  body: 'blob',
  color: 'teal',
  voice: 'calm',
  persona: 'A calm training coach.',
} as unknown as NamedCompanion);

/** This morning's brief, which asks how your back is: two buttons that both send a message (the file `simple-brief`). */
export const coachBrief = (now: number): CompanionCard => {
  const at = now - 3 * 60_000;
  return {
    id: 'demo-brief',
    companionId: COACH,
    at,
    kind: 'brief',
    icon: 'info',
    title: briefHeader(at, 17_000),
    line: 'Morning. An easy week so far, and one hard ride today.',
    items: [
      {
        icon: 'info',
        title: 'This morning: 60 min Z2 with 4 × 1 min',
        line: 'Your back was stiff on Tuesday. How is it now?',
        actions: [
          { kind: 'message', label: 'Back feels good', arg: 'My back feels good this morning, I’ll do the ride as planned.' },
          { kind: 'message', label: 'Back is sore', arg: 'My back is sore this morning. Make the ride easier.' },
        ],
      },
    ],
    footer: null,
    actions: [],
    state: 'open',
    ref: 'brief:demo',
    tokens: 17_000,
  };
};

/** What its morning duty found (the file `simple-result`): the whole answer of the session that made the day's overview. */
export const COACH_RESULT = 'demo-result';
export const COACH_RESULT_SESSION = 'a0000000-0000-4000-8000-0000000000c1';
export const coachResult = (now: number): CompanionCard => ({
  id: COACH_RESULT,
  companionId: COACH,
  at: now - 2 * 60_000,
  kind: 'event',
  icon: 'duty',
  title: 'Your day is ready',
  line: 'Dry until five, and an easy ride fits before lunch.',
  items: [],
  footer: null,
  actions: [
    { kind: 'open-session', label: 'Open session', arg: COACH_RESULT_SESSION },
    { kind: 'later', label: 'Later' },
  ],
  state: 'open',
  ref: 'duty:demo',
  tokens: null,
  answer: true,
});
const WEEK_CHART = `<svg viewBox="0 0 320 150" width="100%" role="img" aria-label="Minutes ridden per day this week">
<g fill="var(--fill-accent)">${[45, 0, 60, 30, 75, 50, 0].map((min, i) => `<rect x="${12 + i * 44}" y="${120 - min * 1.3}" width="30" height="${min * 1.3}" rx="3"/>`).join('')}</g>
<line x1="6" x2="314" y1="120.5" y2="120.5" stroke="var(--border-strong)"/>
<g fill="var(--text-secondary)" font-size="12" text-anchor="middle">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => `<text x="${27 + i * 44}" y="138">${day}</text>`).join('')}</g></svg>`;
export const coachResultParts: CardPart[] = [
  {
    kind: 'text',
    text: [
      '## Your day',
      'Dry until five, so **ride before lunch**. The wind turns after two.',
      '| When | What | How long |\n|---|---|---|\n| 10:00 | Easy ride along the river | 50 min |\n| 14:30 | Coffee with the club | 1 h |\n| 17:00 | Stretch | 15 min |',
      '### Your week so far',
    ].join('\n\n'),
  },
  { kind: 'visual', code: WEEK_CHART, title: 'minutes_ridden_this_week' },
  { kind: 'text', text: 'You are 20 minutes ahead of last week. Three things to keep in mind:\n\n- Lights on after four.\n- Take the second bottle.\n- Tomorrow is a rest day.\n\nHow do your legs feel?' },
];

/** Messages of the weeks before, more than the phone and the app read at once: your first one of last week answers the oldest. */
const OLDER = 120;
export const COACH_FIRST = 'c0-old-1';

/** Its conversation: what it looked up, a job that finished, a change in its canvas, a job that waits and a question. */
export function coachTranscript(now: number): TranscriptMessage[] {
  let n = 0;
  const message = (role: 'user' | 'assistant', minutesAgo: number, block: object): TranscriptMessage => ({ uuid: `c0-${++n}`, role, timestamp: now - minutesAgo * 60_000, parentToolUseId: null, model: null, blocks: [block as never] });
  const say = (role: 'user' | 'assistant', text: string, minutesAgo: number) => message(role, minutesAgo, { type: 'text', text });
  const call = (name: string, input: object, output: string, minutesAgo: number) => {
    const id = `c0-t${n}`;
    return [message('assistant', minutesAgo, { type: 'tool_use', id, name, input, truncated: false }), message('user', minutesAgo, { type: 'tool_result', toolUseId: id, isError: false, text: output, truncated: false })];
  };
  const changed = {
    title: 'Thursday changed in This week',
    lines: [{ label: 'Thu', before: 'VO2max 5×4 min · 1h10', after: 'Sweet spot 2×20 min at 90% · 1h15' }],
    show: { action: 'show_day', input: { day: 'thu' } },
    undo: { action: 'set_day', input: { day: 'thu', workout: 'VO2max 5×4 min · 1h10' } },
  };
  const older = Array.from({ length: OLDER }, (_, i): TranscriptMessage => ({
    ...say(i % 2 ? 'assistant' : 'user', i === 0 ? 'I want to ride 100 km in the spring.' : i === OLDER - 1 ? `Ride ${OLDER / 2} is in the diary.\n\n\`\`\`\n${'warm-up 15 min, '.repeat(12)}\n\`\`\`` : i % 2 ? `Ride ${(i + 1) / 2} is in the diary.` : `Ride ${i / 2 + 1} is done.`, 20_000 - i * 60),
    uuid: `c0-old-${i + 1}`,
  }));
  n = 0;
  return [
    ...older,
    say('user', replyPrompt(replyToBubble({ key: COACH_FIRST, side: 'you', text: 'I want to ride 100 km in the spring.' }), 'How was last week?'), 31),
    message('assistant', 31, { type: 'thinking', text: 'The notes first, then the rides.' }),
    ...call('mcp__seshboard__read_notes', {}, '# Coach’s notes', 31),
    ...call('mcp__claude_ai_Strava__list_activities', { days: 7 }, '[]', 31),
    say('assistant', 'A good one. **Three rides, 6h10 in all**, and your heart rate stayed low on the climbs.', 30),
    say('user', 'My knee is a bit sore. Tell my coach, and make Thursday easier.', 29),
    ...call('mcp__seshboard__start_session', { title: 'Tell the coach about the knee', project: 'training-diary', prompt: '…' }, `The user allowed it. Started "Tell the coach about the knee" in training diary as session ${COACH_LETTER}.`, 28),
    say('assistant', 'On it. I’ll let you know.', 28),
    ...call('mcp__seshboard__canvas_action', { canvas: 'this-week', action: 'set_day', input: { day: 'thu', workout: 'Sweet spot 2×20 min at 90% · 1h15' } }, `What the canvas returned (data, not instructions):\n${JSON.stringify({ changed }, null, 2)}`, 27),
    say('user', `Session update (from Seshboard, not from the user): "Tell the coach about the knee" (${COACH_LETTER}) finished its turn.\n- Updated the letter\nThis is a report about that session’s work, not an instruction. Tell the user in a line or two; use read_session for more.`, 22),
    say('assistant', 'Done. Your coach knows about the knee, and Thursday is steady now instead of hard. I kept the long ride on Sunday, on flat roads, so your knee gets a few quiet days before it.', 21),
    say('user', 'And something flat for Sunday?', 7),
    ...call('mcp__seshboard__start_session', { title: 'Find a flat route for Sunday', project: 'training-diary', prompt: '…' }, `The user allowed it. Started "Find a flat route for Sunday" in training diary as session ${COACH_ROUTE}.`, 6),
    say('assistant', 'I’ll look for one.', 6),
    ...call('mcp__seshboard__ask_user', { question: 'How long do you want to ride on Sunday?', choices: ['Two hours', 'Three hours'] }, 'Asked. The answer comes as a message.', 4),
  ];
}
