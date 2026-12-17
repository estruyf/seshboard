// A made-up canvas for the website's pictures (scripts/website-screenshots.ts): a desk to plan a shop's next release.
// Everything on it is example data. It reads nothing and starts nothing.
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';

const items = {
  'To do': [
    ['Add a gift card field to the checkout', 'acme-store', '#231', 'Feature'],
    ['Show delivery dates on the product page', 'acme-store', '#228', 'Feature'],
    ['Explain refunds in the API docs', 'docs-site', '#57', 'Docs'],
  ],
  'In progress': [
    ['Upgrade the Stripe SDK to v18', 'payments-api', '#142', 'Upkeep'],
    ['Fix rounding in invoice totals', 'payments-api', '#139', 'Bug'],
  ],
  'Ready to ship': [
    ['Dark mode toggle in settings', 'acme-store', '#219', 'Feature'],
    ['One cart request per checkout', 'acme-store', '#224', 'Speed'],
    ['Getting started guide', 'docs-site', '#52', 'Docs'],
  ],
};
const checks = [
  ['Tests pass on main', true],
  ['Release notes written', true],
  ['Database migration tried on staging', false],
  ['Support team knows the date', false],
];
const days = [3, 5, 2, 6, 4, 1, 0, 4, 7, 5, 8, 6, 2, 5];

const card = ([title, project, number, kind]) =>
  `<article><h3>${title}</h3><p><span>${project}</span><span>${number}</span><span class="kind">${kind}</span></p><button type="button">Start a session</button></article>`;

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Release desk</title><style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 13px/1.5 var(--sb-font-sans, system-ui); color: var(--sb-text); background: var(--sb-bg); padding: 24px 28px; }
  header { display: flex; align-items: end; justify-content: space-between; gap: 16px; }
  h1 { font-size: 20px; } h2 { font-size: 12px; color: var(--sb-muted); font-weight: 600; } h3 { font-size: 13px; font-weight: 600; line-height: 1.4; }
  header p, .stat p, article p { color: var(--sb-muted); }
  .primary { background: var(--sb-accent); color: var(--sb-on-accent, #1a1a1a); border: 0; font-weight: 600; padding: 8px 14px; border-radius: 8px; font-size: 13px; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 20px 0; }
  .stat, article, .box { background: var(--sb-card); border: 1px solid var(--sb-border); border-radius: 10px; }
  .stat { padding: 12px 14px; } .stat strong { font-size: 22px; display: block; line-height: 1.3; }
  .board { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .column { display: grid; gap: 8px; align-content: start; }
  article { padding: 11px 12px; display: grid; gap: 6px; } article p { display: flex; flex-wrap: wrap; gap: 4px 8px; font-size: 11.5px; }
  article button { justify-self: start; font: inherit; font-size: 12px; padding: 3px 9px; border-radius: 6px; border: 1px solid var(--sb-border); background: transparent; color: var(--sb-text); }
  .kind { color: var(--sb-text); }
  .bottom { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 16px; }
  .box { padding: 12px 14px; } .box ul { list-style: none; padding: 0; margin-top: 8px; display: grid; gap: 6px; }
  li::before { content: '○'; margin-right: 8px; color: var(--sb-muted); } li.done::before { content: '●'; color: var(--sb-ok, #40c057); }
  .bars { display: flex; align-items: end; gap: 5px; height: 84px; margin-top: 12px; } .bars i { flex: 1; min-height: 2px; background: var(--sb-accent); border-radius: 3px 3px 0 0; }
</style>
<header><div><h1>Release desk</h1><p>Acme Store 4.2, planned for Thursday</p></div><button type="button" class="primary">Write the release notes</button></header>
<section class="stats">
  <div class="stat"><strong>3 of 8</strong><p>items ready to ship</p></div>
  <div class="stat"><strong>2</strong><p>sessions at work</p></div>
  <div class="stat"><strong>2 of 4</strong><p>checks done</p></div>
</section>
<section class="board">${Object.entries(items).map(([name, list]) => `<div class="column"><h2>${name} · ${list.length}</h2>${list.map(card).join('')}</div>`).join('')}</section>
<section class="bottom">
  <div class="box"><h2>Before we ship</h2><ul>${checks.map(([text, done]) => `<li${done ? ' class="done"' : ''}>${text}</li>`).join('')}</ul></div>
  <div class="box"><h2>Merged per day, last two weeks</h2><div class="bars">${days.map((n) => `<i style="height:${n * 12}%"></i>`).join('')}</div></div>
</section></html>`;

let server = null;

serve(
  canvas({
    api: 1,
    name: 'Release desk',
    description: 'What ships next, who works on it and what is left',
    async open() {
      if (!server) {
        server = createServer((_request, response) => response.setHeader('content-type', 'text/html; charset=utf-8').end(page));
        await new Promise((done) => server.listen(0, '127.0.0.1', done));
      }
      return { url: `http://127.0.0.1:${server.address().port}/`, title: 'Release desk' };
    },
    close() {
      server?.close();
      server = null;
    },
  }),
);
