// The smoke run's training week (docs/canvases.md, Saying what changed): its actions say what they changed, with a
// way to show it and to undo it.
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';

const week = { mon: 'Rest', tue: 'Endurance · 1h30', wed: 'Easy hour', thu: 'VO2max 5×4 min · 1h10', fri: 'Rest', sat: 'Long ride · 3h', sun: 'Easy hour' };
const NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
let shown = null;
let server = null;

const day = { type: 'string', enum: Object.keys(week) };
const page = () => `<!doctype html><title>This week</title><style>
body { margin: 0; padding: 16px; font: 13px/1.5 var(--sb-font, system-ui); color: var(--sb-text); background: var(--sb-bg); }
h1 { font-size: 15px; margin: 0 0 12px; } li { list-style: none; display: flex; gap: 12px; padding: 10px 12px; border: 1px solid var(--sb-border); border-radius: 10px; margin-bottom: 8px; background: var(--sb-card); }
ul { margin: 0; padding: 0; } b { width: 84px; } li[data-shown] { border-color: var(--sb-accent-ink); }</style>
<h1>This week</h1><ul>${Object.entries(week).map(([key, workout]) => `<li data-day="${key}" ${key === shown ? 'data-shown' : ''}><b>${NAMES[key]}</b><span>${workout}</span></li>`).join('')}</ul>
<script>let seen = ''; setInterval(async () => { const now = await (await fetch('/state')).text(); if (seen && seen !== now) location.reload(); seen = now; }, 300);</script>`;

const host = serve(
  canvas({
    api: 1,
    name: 'This week',
    description: 'Your training week',
    icon: 'calendar',
    async open() {
      if (!server) {
        server = createServer((request, response) => {
          const state = request.url === '/state';
          response.setHeader('content-type', state ? 'application/json' : 'text/html; charset=utf-8');
          response.end(state ? JSON.stringify({ week, shown }) : page());
        });
        await new Promise((done) => server.listen(0, '127.0.0.1', done));
      }
      return { url: `http://127.0.0.1:${server.address().port}/`, title: 'This week' };
    },
    close() {
      server?.close();
      server = null;
    },
    actions: {
      week: { description: 'What the week holds', run: () => ({ week, shown }) },
      show_day: { description: 'Marks a day', input: { type: 'object', properties: { day } }, run: (input) => ((shown = input.day), { shown }) },
      set_day: {
        description: 'Puts a workout on a day',
        input: { type: 'object', properties: { day, workout: { type: 'string' } } },
        run: (input) => {
          const before = week[input.day];
          week[input.day] = input.workout;
          return { changed: { title: `${NAMES[input.day]} changed in This week`, lines: [{ label: NAMES[input.day].slice(0, 3), before, after: input.workout }], show: { action: 'show_day', input: { day: input.day } }, undo: { action: 'set_day', input: { day: input.day, workout: before } } } };
        },
      },
      ask: { description: 'Asks about a day in the message box', run: () => (host.compose({ text: 'Can Saturday be shorter?' }), { asked: true }) },
    },
  }),
);
