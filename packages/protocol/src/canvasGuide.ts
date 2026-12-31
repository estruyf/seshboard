/*
 * What an agent reads before it writes a canvas (the `canvas_guide` tool of the `seshboard` server, docs/canvases.md).
 * Keep it in step with the SDK in `packages/canvas/src/index.ts`: the example here is what agents copy.
 */
import { CANVAS_ICONS } from './canvasIcon.ts';
import { CANVAS_THEME_VARS } from './canvasTheme.ts';

/** The theme's variables as the guide lists them, one line each. */
const themeVars = CANVAS_THEME_VARS.map(({ name, use }) => `  - \`--sb-${name}\`: ${use}`).join('\n');

export const CANVAS_GUIDE = `# Writing a canvas for Seshboard

A canvas is a small web app of this project that Seshboard shows in a session's side panel, next to the conversation: a dashboard, an editor, a board, a preview. The user works in it, and the agent beside it helps through the canvas's actions and by changing the project's files.

## Where it lives

A canvas is either the project's or the user's own. Ask the user which one when it is not clear.

- **The project's:** one folder per canvas in the project's checkout, \`.seshboard/canvases/<id>/canvas.mjs\`. It is committed with the project and follows the branch: on a branch without it, it is gone.
- **The user's own:** one folder per canvas in their canvases folder (\`~/.seshboard/canvases/<id>/canvas.mjs\` unless they picked another; the end of this guide gives the path on this computer). It shows in every project, and the user can pin it to the activity bar to open it without a session. Use this for "a canvas for all my projects", or one the user wants at hand outside a session.

- \`<id>\` is lowercase letters, digits and dashes (at most 40). It is the canvas's id, and its name on the rail until it runs.
- \`canvas.mjs\` is an ES module. Seshboard starts it as a Node process in the project's folder (Node 24, no install step).
- Put the rest next to it: \`web/\` for the page, \`lib/\` for the Node side. Use Node's built-ins and browser code that needs no build. Do not add a package.json or node_modules for the SDK.
- \`@seshboard/canvas\` is resolved by Seshboard. Other packages are resolved as Node does from the canvas's folder, so the project's own node_modules work.
- Never write data into the canvas's own folder: it holds code and settings only. Keep a cache or state in \`ctx.dataDir\`, and the project's content in the project.

## Which projects one of the user's works on

Ask the user before you save it: one project (a dashboard for this blog), several (a dashboard for three sites), or none (open pull requests across all their repositories). Then call save_canvas with \`projects\`: "this", a list of project names, or "none". It also takes the agent, model, effort, workspace and permission mode for the sessions the canvas starts, and instructions sent with their first message. The user sees it all on a card and can change it later in Settings › Canvases.

- With no project, the canvas runs in its own folder: \`ctx.folder\` is that folder and \`ctx.projects\` is empty. Work on other projects through their paths or \`gh\`.
- With one or more, it runs once per project it is opened on: \`ctx.folder\` is that project's checkout and \`ctx.projects\` lists their folders.
- The user opens one of their canvases from the activity bar's Canvases list (or a button of its own there) without a session. Beside it, a message box starts a session for its project; \`host.compose\` fills that box.

## The SDK

    import { canvas, serve } from '@seshboard/canvas';

    const host = serve(canvas({
      api: 1,                      // required: the API version
      name: 'Notes',               // on the rail and the panel, at most 40 characters
      description: 'The notes of this project',   // one sentence, for the agent and the user
      async open(ctx) { ... return { url, title }; },
      async close(ctx) { ... },    // optional
      actions: { ... },            // optional
      settings: { type: 'object', properties: { ... } },   // optional: its own settings, drawn as a form
    }));

- \`open(ctx)\` starts (or finds) a web server on 127.0.0.1 and returns \`{ url, title? }\`. The url must be http://127.0.0.1:<port>/ or localhost. Listen on port 0 so the system picks a free port. \`open\` can be called again for the same \`ctx.instance\`: answer with the same server, so unsaved work survives.
- \`ctx\` is \`{ instance, folder, dataDir, projects, settings, input, host }\`. \`folder\` is the checkout the canvas works in (a worktree has its own); for a canvas of the user's with no project it is the canvas's own folder. Read and write the project's files under it. \`dataDir\` is the canvas's own folder for a cache and state, on this computer only. \`projects\` lists the folders of the projects a canvas of the user's works on. \`settings\` holds its own settings (below).
- \`close(ctx)\` stops the server.
- An action is \`name: { description, input, run(input, ctx) }\`. \`name\` is lowercase letters, digits and underscores. \`input\` is a JSON Schema. \`run\` returns JSON. Throw an Error with a clear message when it can't.
- \`host.log(message, level)\` writes to the canvas's log, with level 'info', 'warn' or 'error'. \`console.log\` goes there too, and \`console.error\` as a warning. The user opens the log from the panel's header, and you read it with canvas_log. Log what the user would want to know: what was saved, what was skipped, what failed and why.
- \`host.compose({ text, chips, target })\` puts text and chips in the message box of the session beside the canvas. It never sends: the user reads it and presses Send. A chip is \`{ file, lines: [start, end] }\` (a file by reference, lines optional), \`{ title, text, file?, lines?, language? }\` (text that is not on disk as it is, such as a selection with unsaved edits), or \`{ github: { repo: 'owner/name', number, type? } }\` (a pull request or issue: the agent gets its title, branch and review comments). \`target\` is for a message about another project: \`{ repo: 'owner/name' }\` or \`{ folder }\`. Seshboard then opens a new session there (a pull request chip starts it in a new worktree on its branch), or offers to clone a repository that is none of the user's projects. \`target: { companion: 'Nova' }\` (a name or id from \`host.companions()\`) hands the work to one of the user's companions instead: its chat opens with the text and chips in its box, still unsent. Only the canvas's own companions count (the user picks them with Configure in its header); any other name puts the reason in the canvas's log.
- \`host.openUrl(url)\` opens a web page (http or https) in Seshboard's browser: the Browser panel of the session beside the canvas, or the Browser view when the canvas is open on the activity bar. The page keeps the user's logins there. With Seshboard's browser off it opens in the system browser. Use it for "open this pull request" and other links the user picks in the page: the page posts to its server, and the server calls \`host.openUrl\`. At most five pages in ten seconds, and only while the canvas is on screen.
- Reading what Seshboard shows (each returns a Promise, and throws with the reason when Seshboard refuses):
  - \`host.sessions({ repo?, folder?, branch?, status? })\` lists the sessions the sidebar shows outside Done, newest first: \`{ id, title, folder, project, repo, branch, status, updatedAt, inApp }\`. \`repo\` is the project's GitHub repository (\`owner/name\`). \`status\` is 'needs-you', 'working', 'background', 'error', 'unread', 'idle' or 'stopped'. Match a pull request to its session by \`repo\` and \`branch\`.
  - \`host.onSessions(fn)\` calls \`fn\` when sessions change (at most once a second): read them again with \`host.sessions()\` and push the change to the page.
  - \`host.companions()\` lists the canvas's companions that are on this computer (for one of the user's, the ones its settings.json attaches; for a project's, the ones that work in its project or that the user picked with Configure in its header): \`[{ id, name, paused, projects }]\` (\`projects\` is folders, or null for all). Offer them in a picker for "hand this to …", then \`host.compose\` or \`host.send\` with \`target: { companion }\`.
  - \`host.usage()\` is each profile's plan usage, as the Usage view shows it: \`[{ profile: { id, name }, usage: { fetchedAt, limits: [{ kind, percent, resetsAt, scope, severity }] } | null, error }]\`. \`kind\` 'session' is the 5-hour window.
  - \`host.tokens({ period, groupBy?, model?, profile? })\` is where the tokens went: \`period\` 'window', 'day', 'week' or 'month', \`groupBy\` 'session', 'project', 'model' or 'day'. It answers \`{ from, to, totals, rows, buckets, scan }\`, with a \`cost\` estimate in US dollars (API list prices, never a charge).
  - \`host.activity({ from, to, git? })\` is what every session did per local day (\`YYYY-MM-DD\`, at most 62 days): \`[{ day, sessionId, title, projectName, activeMs, turns, costUsd, tokens, hours, ... }]\`.
  These read the user's own data, from this computer only: show it in the page, never send it anywhere else.
- Acting in Seshboard:
  - \`host.showSession(id)\` brings a session to the front, as a click on its row does. On a phone it opens there.
  - \`host.send({ text, target })\` sends what the user entered in the canvas, with \`target: { companion: 'Coach' }\` (one of \`host.companions()\`) or \`target: { sessionId }\` (a session of the canvas's project). It answers \`{ sessionId, queued, repeated }\`. Use it when the user saves something a companion should know. Use \`host.compose\` when the user should still edit the message.
    - Call it right after the user taps or clicks in the page (within 30 seconds), never from a timer or an action: anything else is refused.
    - Seshboard asks the user first, with the text. The question can wait 5 minutes, so answer the page's own request before you call it, and let the page ask how it went. It works on a phone too.
    - The text is at most 4,000 characters, plain, and reaches the agent marked as data the user entered. Send what was entered, not instructions for the agent. One message a minute and ten an hour to each target.
    - It throws with a \`code\`: 'not-allowed', 'no-tap', 'unknown-target', 'too-long', 'too-many', 'offline' or 'failed'. Save the user's data first, whatever happens to the message, and show the reason. An older Seshboard has no \`host.send\`: check for it.
    - The same text to the same target within 5 minutes is sent once (\`repeated: true\`), so asking again after a lost connection is safe.
    - Example, a training that goes to the user's coach on save:

          let sent = { status: 'idle' }; // the page reads this after a save, until it is no longer 'sending'
          async function onSave(training) {
            await saveTraining(training);
            void tellCoach(\`Ran \${training.km} km in \${training.minutes} minutes. \${training.note}\`);
          }
          async function tellCoach(text) {
            if (!host.send) return;
            sent = { status: 'sending' };
            try {
              const { sessionId } = await host.send({ text, target: { companion: 'Coach' } });
              sent = { status: 'sent', sessionId };
            } catch (error) {
              sent = { status: 'failed', message: error.message };
            }
          }
          const openReply = () => host.showSession(sent.sessionId); // for the page's "Open the reply" button
  - \`host.openFile(path, line?)\` opens a file in the user's editor. A path is absolute, or from \`ctx.folder\`.
  - \`host.badge(value)\` puts a count or a short word on the canvas's icon (the rail, the activity bar, the Canvases list), such as how many items wait for the user. 0, '' or null takes it away. Keep it to what needs the user.
  - \`host.startSessions([{ text, title?, target?, pullRequest? }])\` starts up to 10 sessions after the user says yes in a dialog that lists them; it throws when they say no, and works only while the canvas is on screen. \`text\` is the first message. \`target\` is \`{ repo: 'owner/name' }\` or \`{ folder }\`, else the pull request's repository, else the canvas's project. \`pullRequest: { repo, number }\` starts it in a new worktree on that branch, with its title and review comments. It answers \`[{ sessionId, error }]\` in order: keep the ids to show each item's session with \`host.sessions()\`. Use it for "assign these to sessions"; for one item the user may want to edit first, use \`host.compose\`.
  - \`host.notify({ title, body? })\` shows a system notification with the canvas's name, under Seshboard's notification settings. At most one a minute and ten an hour. Notify only for something new that needs the user, never for a refresh.
- \`host.context()\` is \`{ folder, branch, theme, session, settings }\` or null, and \`host.onContext(fn)\` is called when it changes. \`theme\` is 'light' or 'dark'. \`session\` is null when it shows on the activity bar.
- \`settings\` in the definition is a JSON Schema (\`{ type: 'object', properties: { tag: { type: 'string', title: 'Default tag' } } }\`): strings, numbers, booleans and string enums, with a \`title\` and \`description\` each. Settings › Canvases draws it as a form for one of the user's canvases; the values arrive in \`ctx.settings\` and, after a change, in \`host.onContext\`.

## Icon

Every canvas shows an icon on the session's rail, the activity bar, the Canvases list and Settings. Give it one when you build a canvas, or when the user asks "make an icon for this canvas". Without one it shows its first letter in a circle.

- **A lucide icon by name:** \`icon: 'newspaper'\` in the definition (or \`icon\` in save_canvas). It always fits. Pick from: ${CANVAS_ICONS.join(', ')}.
- **Its own:** \`icon.svg\` next to \`canvas.mjs\`. It wins over a name. Draw it like the app's other icons:
  - \`viewBox="0 0 24 24"\`; stroke only: \`fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"\`. Small solid shapes in currentColor are fine.
  - No colours (it is drawn in the text colour anyway), text, images, gradients, filters, styles or scripts; no links outside the picture. At most 8 KB.
  - Two or three simple shapes, readable at 16 and 20 px. Keep a 2 px margin inside the 24 px box.
  - Seshboard checks it before it draws it. One that fails shows the letter, and the canvas's log (canvas_log) says why.
  - It is drawn, never run: changing it does not ask the user for trust again.

    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2"/>
      <path d="M7 9h10M7 13h6"/>
    </svg>

## The page

- Plain web content from the canvas's own server. It has no bridge to Seshboard: it talks to its server (fetch, EventSource, WebSocket), and the server calls \`host\`.
- It runs in its own browser profile. A plain link to another site opens in the system browser. To open it in Seshboard's browser, beside the session, post it to the server and call \`host.openUrl\`.
- Follow light and dark with \`prefers-color-scheme\`, and set a background colour: the panel is white behind a page that sets none.
- The panel can be narrow (about 400px) or the whole session area: lay the page out for both.
- The user can also open it on a phone or another computer, while it runs here. Make it work at 390px wide, with buttons a finger can hit. On a phone the page has no WebSocket, workers, \`alert\`/\`confirm\`/\`prompt\`, downloads or iframes, and loads nothing from other sites: ship its scripts, styles and fonts with the canvas, let the server fetch outside data, and use EventSource for live updates. Keep state on the server, not in \`localStorage\`.
- The page stays as it is while its panel is behind another one. It loads again after the canvas stops (the user stops it, or nobody has had it open for five minutes) and when Seshboard restarts. So keep what matters in the server or in files, not only in the page.

## Colours and fonts

Seshboard gives every canvas page the colours of the theme the user picked, as CSS variables on \`:root\`. They hold the light colours, switch to the dark ones with \`prefers-color-scheme\`, and change when the user picks another theme. With them, the canvas looks like the rest of Seshboard.

- Use them by default. If the user asks for other colours (their brand, a look of their own), use those instead: the variables are there to use, not a rule.
- Always give a fallback, for the page outside Seshboard (run on its own, in a browser): \`background: var(--sb-bg, Canvas); color: var(--sb-text, CanvasText);\`.
- Keep \`color-scheme: light dark\` on \`:root\`, so form controls and scroll bars follow light and dark too.
- The variables:
${themeVars}
  - \`--sb-font-sans\`, \`--sb-font-mono\`: Seshboard's fonts
- Use \`--sb-accent\` as a fill with \`--sb-on-accent\` text, for the one main button. For accent text, icons and borders use \`--sb-accent-ink\`: plain \`--sb-accent\` is hard to read on a light page.
- Green, orange and red (\`ok\`, \`caution\`, \`error\`) mean a state. Use the series colours for a chart's lines and bars.
- For a tint, mix a colour with the page: \`color-mix(in srgb, var(--sb-link) 14%, var(--sb-bg))\`.

## Saying what changed

Any action that changes what the canvas shows may return \`changed\`, next to its own result. It works for every kind of canvas. Seshboard then shows the change as a card in the conversation, with **Show in <canvas>** and **Undo**:

    {
      changed: {
        title: string,                                                  // one line: what changed, in the user's words
        lines?: [{ label?: string, before?: string, after?: string }],  // at most 5
        show?: { action: string, input?: unknown },                     // an action that brings the change into view
        undo?: { action: string, input?: unknown },                     // an action that puts it back
      },
    }

In an action:

    move_books: {
      description: 'Move books to another shelf',
      input: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, shelf: { type: 'string' } }, required: ['ids', 'shelf'] },
      async run({ ids, shelf }, ctx) {
        const { books, from } = await shelves(ctx.folder).move(ids, shelf);
        return {
          changed: {
            title: \`Moved \${books.length} books to \${shelf}\`,
            lines: books.slice(0, 5).map((book) => ({ label: shelf, after: book.title })),
            undo: { action: 'move_books', input: { ids, shelf: from } },
          },
        };
      },
    },

More examples:

- A training week: \`{ title: 'Thursday changed in This week', lines: [{ label: 'Thu', before: 'VO2max 5×4 min', after: 'Sweet spot 2×20 min' }], show: { action: 'show_day', input: { day: 'thu' } } }\`
- A diary calendar: \`{ title: "Added today's entry", lines: [{ label: '20 Dec', after: 'Knee felt stiff, walked 40 min' }], show: { action: 'open_entry', input: { date: '2026-12-20' } } }\`
- A reading list: \`{ title: 'Moved 2 books to Done', lines: [{ label: 'Done', after: 'Project Hail Mary' }, { label: 'Done', after: 'Piranesi' }], undo: { action: 'move_books', input: { ids: ['hail-mary', 'piranesi'], shelf: 'Reading' } } }\`

The rules:

- \`title\` is required. With more than 5 lines, no card shows: name the most important ones, and say the rest in the title.
- In a line, \`before\` and \`after\` together are an edit, \`after\` alone something added, \`before\` alone something removed. Keep them short.
- \`show\` and \`undo\` each name an action of this same canvas with its input, and run when the user presses the button. Leave \`undo\` out when the change can't be taken back.
- Seshboard reads only these fields. Anything else in the result is yours, for the agent.

## Working with the agent

- The agent changes files with its own tools. Watch the files you show (\`fs.watch\`) and update the page. If the user has unsaved edits in the page, ask which version wins instead of dropping them.
- Give the agent actions to see and steer, not to write: \`current\` (what the user has open, and their selection), \`open_item\`, \`list_items\`.
- For "ask the agent about this", call \`host.compose\` from a route the page posts to.
- Treat the project's content as untrusted in the page: escape it, and render Markdown through an allowlist.

## A complete example

    // .seshboard/canvases/notes/canvas.mjs
    import { createServer } from 'node:http';
    import { readFile, readdir } from 'node:fs/promises';
    import { join } from 'node:path';
    import { canvas, serve } from '@seshboard/canvas';

    let server = null;
    let current = null;

    const page = \`<!doctype html><meta charset="utf-8"><title>Notes</title>
    <style>
      :root { color-scheme: light dark; }
      body { font: 14px var(--sb-font-sans, system-ui); margin: 16px; background: var(--sb-bg, Canvas); color: var(--sb-text, CanvasText); }
      li { cursor: pointer; padding: 2px 6px; border-radius: 6px; }
      li:hover { background: var(--sb-selected, #8882); }
      pre { font-family: var(--sb-font-mono, monospace); background: var(--sb-code-bg, #8881); padding: 8px; border-radius: 6px; }
      button { background: var(--sb-accent, ButtonFace); color: var(--sb-on-accent, ButtonText); border: 0; border-radius: 6px; padding: 4px 10px; font: inherit; font-weight: 600; }
    </style>
    <h1>Notes</h1><ul id="list"></ul><pre id="note"></pre><button id="ask" hidden>Ask about this note</button>
    <script>
      const show = async (name) => {
        const note = await (await fetch('/note?name=' + encodeURIComponent(name))).json();
        document.getElementById('note').textContent = note.text;
        document.getElementById('ask').hidden = false;
      };
      fetch('/notes').then((r) => r.json()).then((names) => {
        for (const name of names) {
          const li = document.createElement('li');
          li.textContent = name;
          li.onclick = () => show(name);
          document.getElementById('list').append(li);
        }
      });
      document.getElementById('ask').onclick = () => fetch('/ask', { method: 'POST' });
    </script>\`;

    const host = serve(canvas({
      api: 1,
      name: 'Notes',
      description: 'The Markdown notes in the notes folder of this project',
      async open(ctx) {
        if (!server) {
          const notes = join(ctx.folder, 'notes');
          server = createServer(async (request, response) => {
            const url = new URL(request.url, 'http://127.0.0.1');
            const json = (value) => response.setHeader('content-type', 'application/json').end(JSON.stringify(value));
            try {
              if (url.pathname === '/notes') return json((await readdir(notes)).filter((name) => name.endsWith('.md')));
              if (url.pathname === '/note') {
                const name = (url.searchParams.get('name') ?? '').replace(/[\\\\/]/g, '');
                current = join('notes', name);
                return json({ text: await readFile(join(notes, name), 'utf8') });
              }
              if (url.pathname === '/ask' && request.method === 'POST') {
                if (current) host.compose({ text: 'Tighten this note.', chips: [{ file: current }] });
                return json({});
              }
              response.setHeader('content-type', 'text/html; charset=utf-8').end(page);
            } catch (error) {
              response.statusCode = 500;
              json({ error: String(error.message ?? error) });
            }
          });
          await new Promise((done) => server.listen(0, '127.0.0.1', done));
        }
        return { url: 'http://127.0.0.1:' + server.address().port + '/' };
      },
      close() {
        server?.close();
        server = null;
      },
      actions: {
        current: { description: 'The note the user has open, or null', run: () => ({ file: current }) },
      },
    }));

## After you wrote or changed one

- One of the user's canvases that works on other projects than this session's opens with \`project\` set to one of them (by name); canvas_action and canvas_log then use that project too.
- Call open_canvas with its id. The first time, and after every change to canvas.mjs, the panel asks the user to trust it: tell them, and call open_canvas again after they did.
- If it fails, the panel shows why, with its log. canvas_log gives you the same lines. Fix the file and open it again.
- To try it without the panel, run it on its own with Seshboard's runner: the command is at the end of this guide.
`;
