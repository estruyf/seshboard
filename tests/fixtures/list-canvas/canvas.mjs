// The smoke run's reading list (docs/canvases.md, Saying what changed): its actions say what they changed, with a way to
// show it and to undo it.
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';

const items = new Map([['dune', 'Dune'], ['emma', 'Emma'], ['piranesi', 'Piranesi']]);
let shown = null;
let server = null;

const id = { type: 'string' };
const title = { type: 'string' };
const idOf = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const state = () => ({ items: Object.fromEntries(items), shown });
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const page = () => `<!doctype html><title>Reading list</title><style>
body { margin: 0; padding: 16px; font: 13px/1.5 var(--sb-font-sans, system-ui); color: var(--sb-text); background: var(--sb-bg); }
h1 { font-size: 15px; margin: 0 0 12px; } li { list-style: none; padding: 10px 12px; border: 1px solid var(--sb-border); border-radius: 10px; margin-bottom: 8px; background: var(--sb-card); }
ul { margin: 0; padding: 0; } li[data-shown] { border-color: var(--sb-accent-ink); }</style>
<h1>Reading list</h1><ul>${[...items].map(([key, name]) => `<li data-item="${escape(key)}" ${key === shown ? 'data-shown' : ''}>${escape(name)}</li>`).join('')}</ul>
<script>let seen = ''; setInterval(async () => { const now = await (await fetch('/state')).text(); if (seen && seen !== now) location.reload(); seen = now; }, 300);</script>`;

const host = serve(
  canvas({
    api: 1,
    name: 'Reading list',
    description: 'The books you want to read next',
    icon: 'book-open',
    async open() {
      if (!server) {
        server = createServer((request, response) => {
          const json = request.url === '/state';
          response.setHeader('content-type', json ? 'application/json' : 'text/html; charset=utf-8');
          response.end(json ? JSON.stringify(state()) : page());
        });
        await new Promise((done) => server.listen(0, '127.0.0.1', done));
      }
      return { url: `http://127.0.0.1:${server.address().port}/`, title: 'Reading list' };
    },
    close() {
      server?.close();
      server = null;
    },
    actions: {
      list: { description: 'What is on the list', run: state },
      show_item: { description: 'Marks a book', input: { type: 'object', properties: { id } }, run: (input) => ((shown = input.id), { shown }) },
      add_item: {
        description: 'Adds a book',
        input: { type: 'object', properties: { title } },
        run: (input) => {
          const key = idOf(input.title);
          items.set(key, input.title);
          return { id: key, changed: { title: 'Added a book to Reading list', lines: [{ label: 'New', after: input.title }], show: { action: 'show_item', input: { id: key } }, undo: { action: 'remove_item', input: { id: key } } } };
        },
      },
      rename_item: {
        description: 'Changes a book',
        input: { type: 'object', properties: { id, title } },
        run: (input) => {
          const before = items.get(input.id);
          items.set(input.id, input.title);
          return { changed: { title: 'Changed a book in Reading list', lines: [{ label: 'Book', before, after: input.title }], undo: { action: 'rename_item', input: { id: input.id, title: before } } } };
        },
      },
      remove_item: {
        description: 'Takes a book off',
        input: { type: 'object', properties: { id } },
        run: (input) => {
          const before = items.get(input.id);
          items.delete(input.id);
          return { changed: { title: 'Took a book off Reading list', lines: [{ before }], undo: { action: 'add_item', input: { title: before } } } };
        },
      },
      ask: { description: 'Asks about a book in the message box', run: () => (host.compose({ text: 'Is Emma a long read?' }), { asked: true }) },
    },
  }),
);
