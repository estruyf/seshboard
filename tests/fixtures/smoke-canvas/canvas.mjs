// The smoke run's canvas (docs/canvases.md): one page that says who it is and where it runs.
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';

let server = null;

const host = serve(
  canvas({
    api: 1,
    name: 'Smoke canvas',
    description: 'A page for the smoke run',
    async open(ctx) {
      if (!server) {
        server = createServer((_request, response) => {
          response.setHeader('content-type', 'text/html; charset=utf-8');
          response.end(`<!doctype html><title>Smoke canvas</title><h1 data-smoke-canvas>Smoke canvas page</h1><p>${ctx.instance}</p><a href="https://example.com/" id="out">Outside</a>`);
        });
        await new Promise((done) => server.listen(0, '127.0.0.1', done));
      }
      ctx.host.log(`serving on ${server.address().port}`);
      return { url: `http://127.0.0.1:${server.address().port}/`, title: 'Smoke canvas' };
    },
    close() {
      server?.close();
      server = null;
    },
    actions: {
      where: { description: 'Where the canvas shows', run: () => host.context() },
      // A dashboard's calls: the sessions, and a count on its icon.
      sessions: { description: 'The sessions Seshboard lists', run: () => host.sessions() },
      badge: { description: 'A count on its icon', input: { type: 'object', properties: { value: {} } }, run: async (input) => (await host.badge(input?.value ?? null), { badge: input?.value ?? null }) },
      // Asks you before it starts anything: the smoke run answers no.
      start: { description: 'Asks to start a session', run: async () => { try { return await host.startSessions([{ text: 'A session from the smoke canvas', title: 'Smoke start' }]); } catch (error) { return { refused: error.message }; } } },
      // Its own page, so the session's browser opens a page on this computer and nothing goes out.
      browse: { description: 'Opens its page in the browser', run: () => (host.openUrl(`http://127.0.0.1:${server.address().port}/smoke-open-url`), { opened: true }) },
      ask: {
        description: 'Fills the message box',
        input: { type: 'object', properties: { text: { type: 'string' }, repo: { type: 'string' } } },
        // With `repo`, the message is for another project (#384): Seshboard finds it, or offers to clone it.
        run: (input) => (host.compose({ text: input?.text ?? 'From the smoke canvas', chips: [{ title: 'Smoke selection', text: input?.pick ?? 'picked in the canvas' }], ...(input?.repo ? { target: { repo: input.repo } } : {}) }), { asked: true }),
      },
    },
  }),
);
