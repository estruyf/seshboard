// The canvas of the `host.send` steps, and the example of docs/canvases.md: a training you save goes to your coach.
// The save answers at once and the page asks for the state after: the question to you can take longer than a request.
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';

let server = null;
let saved = 0;
/** What became of the last message: `idle`, `sending`, `sent` or `failed`. */
let state = { status: 'idle' };

const page = `<!doctype html>
<meta name="viewport" content="width=device-width"><title>Training log</title>
<style>
  body { margin: 0; padding: 20px; font: 15px/1.5 var(--sb-font-sans, system-ui); color: var(--sb-text, #111); background: var(--sb-bg, #fff); }
  h1 { font-size: 18px; margin: 0 0 12px } label { display: block; margin-bottom: 6px }
  textarea { width: 100%; box-sizing: border-box; min-height: 110px; padding: 10px; font: inherit; color: inherit; background: var(--sb-card, #fff); border: 1px solid var(--sb-border, #999); border-radius: 8px }
  button { font: inherit; font-weight: 600; margin: 12px 8px 0 0; padding: 10px 16px; border: 0; border-radius: 8px; color: var(--sb-on-accent, #000); background: var(--sb-accent, #fc0) }
  button[hidden] { display: none } #status { min-height: 24px }
</style>
<h1>Training log</h1>
<label for="note">What did you do?</label>
<textarea id="note">Easy run, 8 km in 48 minutes.\nHeart rate 142. Knee felt fine.</textarea>
<button id="save">Save training</button><button id="reply" hidden>Open the reply</button>
<p id="status" role="status"></p>
<script>
  const at = (id) => document.getElementById(id);
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
  let session = null;
  async function follow() {
    const now = await fetch('/api/state').then((r) => r.json());
    session = now.sessionId ?? session;
    document.body.dataset.status = now.status;
    document.body.dataset.code = now.code ?? '';
    at('reply').hidden = !session;
    at('status').textContent = { idle: '', sending: 'Saved. Sending it to your coach…', sent: 'Saved, and your coach has it.', failed: 'Saved, but not sent. ' + (now.message ?? '') }[now.status];
    if (now.status === 'sending') setTimeout(follow, 300);
  }
  at('save').onclick = async () => { await post('/api/save', { text: at('note').value }); void follow(); };
  at('reply').onclick = () => post('/api/show');
  document.body.dataset.ready = 'yes';
</script>`;

const host = serve(
  canvas({
    api: 1,
    name: 'Training log',
    description: 'A training you save goes to your coach',
    async open() {
      if (!server) {
        server = createServer(async (request, response) => {
          const json = (value) => (response.setHeader('content-type', 'application/json'), response.end(JSON.stringify(value)));
          if (request.url === '/api/state') return json(state);
          if (request.url === '/api/show') return host.showSession(state.sessionId), json({});
          if (request.url === '/api/save') {
            let body = '';
            for await (const part of request) body += part;
            saved++;
            void sendToCoach(JSON.parse(body).text);
            return json({ saved });
          }
          response.setHeader('content-type', 'text/html; charset=utf-8');
          response.end(page);
        });
        await new Promise((done) => server.listen(0, '127.0.0.1', done));
      }
      return { url: `http://127.0.0.1:${server.address().port}/`, title: 'Training log' };
    },
    close() {
      server?.close();
      server = null;
    },
    actions: {
      // An agent's call is not a tap of yours: this one is always refused.
      send_now: { description: 'Sends without a tap', run: () => host.send({ text: 'From an action', target: { companion: 'Coach' } }).catch((error) => ({ code: error.code })) },
    },
  }),
);

async function sendToCoach(text) {
  // A Seshboard from before host.send: the training is saved all the same.
  if (!host.send) return void (state = { status: 'failed', message: 'This Seshboard can’t send messages from a canvas yet.' });
  const before = state.sessionId;
  state = { status: 'sending', sessionId: before };
  try {
    const { sessionId } = await host.send({ text, target: { companion: 'Coach' } });
    state = { status: 'sent', sessionId };
  } catch (error) {
    state = { status: 'failed', code: error.code, message: error.message.replace(/^host.send: /, ''), sessionId: before };
  }
}
