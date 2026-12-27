/**
 * The main features on the features page, in order. One with a `clip` shows a short video of the app
 * (`src/assets/clips/<clip>-<dark|light>.mp4` with its first frame as `.webp`, recorded by `npm run website:clips`);
 * the others show a screenshot (`shot`). showcase.test.ts keeps this list, the files and the recorder in step.
 */
interface Entry {
  /** The heading's id, for links to it. */
  id: string;
  title: string;
  /** One or two sentences. */
  text: string;
  /** The docs page, as in features.json: `sessions/sidebar`. */
  page: string;
  /** What the clip or the screenshot shows, for people who can't see it. */
  alt: string;
}
export interface ClipFeature extends Entry {
  clip: string;
}
export interface ShotFeature extends Entry {
  shot: string;
}

export const clipFeatures: ClipFeature[] = [
  {
    id: 'needs-you',
    title: 'See which session needs you',
    text: 'Every session from every project, agent and account sits in one list. The ones that wait for you are on top, and one click opens them.',
    page: 'sessions/sidebar',
    clip: 'needs-you',
    alt: 'Home lists a session that needs you, one that is working and one to review. A click on the first one opens its conversation.',
  },
  {
    id: 'catch-up',
    title: 'Catch up in seconds',
    text: 'When a session finishes, a short briefing says what it did, what it skipped and what comes next. It also shows whether the tests passed.',
    page: 'sessions/catch-up',
    clip: 'catch-up',
    alt: 'A finished session. Show catch-up opens a briefing with what it did, what it skipped, 14 tests passed and the next step: commit the changes.',
  },
  {
    id: 'ask',
    title: 'Ask while it works',
    text: 'Ask a question about a session in a panel next to it. The session keeps working, and nothing is added to its conversation.',
    page: 'sessions/ask',
    clip: 'ask',
    alt: 'A question typed in a working session, and its answer in the Ask panel beside the conversation.',
  },
  {
    id: 'worktrees',
    title: 'Give each task its own worktree',
    text: 'Turn on Worktree when you start a session, and it works in its own copy of the repository, on its own branch. Several sessions in one project stay out of each other’s way.',
    page: 'new-session/worktrees',
    clip: 'worktrees',
    alt: 'New session with a prompt typed for acme-store, and the Worktree switch turned on before Start.',
  },
  {
    id: 'split-view',
    title: 'Watch sessions side by side',
    text: 'Open a second session next to the first one, and move or resize them as you like. A session can also have a window of its own.',
    page: 'sessions/split-view',
    clip: 'split-view',
    alt: 'A second session opens from the sidebar next to the first, each with its own conversation.',
  },
  {
    id: 'changes',
    title: 'Review the changes and open the pull request',
    text: 'Read the diff next to the conversation and comment on lines. Then commit, push and create the pull request from the same window.',
    page: 'terminal-changes-git/changes',
    clip: 'changes',
    alt: 'The Changes panel opens with three changed files and a diff. The git menu then opens Create pull request with the title and description filled in.',
  },
  {
    id: 'companions',
    title: 'Hand work to a companion',
    text: 'Tell a companion what has to happen. It starts the sessions, follows them, and tells you which one needs your answer.',
    page: 'companions/overview',
    clip: 'companions',
    alt: 'The chat of a companion named Nova. The thread under a message shows the four sessions she started, with the state of each.',
  },
  {
    id: 'pipelines',
    title: 'Run the same steps every time',
    text: 'A pipeline runs a task in steps, each in its own session: one plans, one builds, and a fresh one checks the work before it is pushed.',
    page: 'sessions/pipelines',
    clip: 'pipelines',
    alt: 'A pipeline run with Plan and Execute done and Validate in its second round. The first Validate step opens and shows the changes it asked for.',
  },
  {
    id: 'search',
    title: 'Find anything you talked about',
    text: 'Search every conversation at once, also the old ones. A result opens the session at that message.',
    page: 'sessions/search',
    clip: 'search',
    alt: 'A search for “theme” lists memories and messages. A click on a result opens the conversation at that message.',
  },
  {
    id: 'command-palette',
    title: 'Do it all from the keyboard',
    text: 'The command palette runs any command, goes to any session or project, and starts a new session without the mouse.',
    page: 'command-palette',
    clip: 'command-palette',
    alt: 'The command palette opens, “new session” is typed, and the arrow keys pick a project.',
  },
];

export const shotFeatures: ShotFeature[] = [
  {
    id: 'remote',
    title: 'Answer from your phone',
    text: 'Pair your phone to follow your sessions, answer them and start new ones. It is end-to-end encrypted, and off until you turn it on.',
    page: 'remote-access',
    shot: 'remote-phone-first-screen',
    alt: 'The remote app on a phone: what needs you, what is working and your usage',
  },
  {
    id: 'triggers',
    title: 'Start on an issue or a failed build',
    text: 'A trigger starts a session when CI fails, when an issue is yours, or when a pull request asks for your review.',
    page: 'projects/triggers',
    shot: 'triggers-tab',
    alt: 'A project’s Triggers tab with three triggers and the issues one of them picked up',
  },
  {
    id: 'upcoming',
    title: 'See what runs next',
    text: 'Everything queued, scheduled and triggered is in one view, with the scheduled runs of the next seven days.',
    page: 'sessions/upcoming',
    shot: 'upcoming',
    alt: 'Upcoming with the queue, the schedules and the days of the week',
  },
  {
    id: 'usage',
    title: 'Know what is left of your plan',
    text: 'See how much of each limit you used and when it comes back, and which sessions and models used the most.',
    page: 'usage',
    shot: 'usage-limits',
    alt: 'The Usage view with the limits of two profiles over a week',
  },
  {
    id: 'canvases',
    title: 'Put your own tools in the app',
    text: 'A canvas is a small web app inside Seshboard, such as a dashboard. You can start work from it.',
    page: 'canvases/overview',
    shot: 'canvas',
    alt: 'A release dashboard as a canvas, with a message box beside it',
  },
  {
    id: 'other-computers',
    title: 'Use your other computers',
    text: 'Pair another computer to follow its sessions and start new ones there, from the same window.',
    page: 'other-computers',
    shot: 'computers-session',
    alt: 'A session that runs on another computer, open in Seshboard',
  },
  {
    id: 'memory',
    title: 'See what your agent remembers',
    text: 'Read, edit and clean up the memories Claude Code keeps for a project.',
    page: 'projects/memory',
    shot: 'project-memory',
    alt: 'A project’s Memory tab with its memories',
  },
  {
    id: 'sync',
    title: 'Take your setup with you',
    text: 'Sync keeps your settings, instructions, skills and memory the same on every computer, through a private Git repo of your own.',
    page: 'settings/sync',
    shot: 'settings-sync',
    alt: 'Settings › Sync with the repository and what is in sync',
  },
];
