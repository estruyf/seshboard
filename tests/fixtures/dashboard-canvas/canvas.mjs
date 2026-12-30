// A dashboard as an agent writes one, for the runs that open a canvas from another device (docs/canvases.md, On another
// device): scripts, modules, styles, pictures and data from its own server, an action, live updates and a second page.
import { createServer } from 'node:http';
import { canvas, serve } from '@seshboard/canvas';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const rides = [{ day: 1, name: 'Easy spin', km: 28 }, { day: 3, name: 'Threshold 3 × 12', km: 46 }, { day: 5, name: 'Coffee ride', km: 61 }];
const live = new Set();

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="#e8590c"/><path d="M12 24l6-10 5 8 5-4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const HEAD = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="/logo.svg"><link rel="stylesheet" href="/styles/main.css">';

const FILES = {
  '/': ['text/html', `<!doctype html><html lang="en"><head>${HEAD}<title>Training week</title><script src="/early.js"></script><script defer src="late.js"></script><script type="module" src="./app.js"></script></head><body>
<header><img src="/logo.svg" alt="" width="40" height="40" id="logo"><div><h1>Training week</h1><p id="where"></p></div></header>
<section class="tiles"><div class="tile"><b id="km">–</b><span>km this week</span></div><div class="tile"><b id="count">–</b><span>rides</span></div><div class="tile"><b id="live">–</b><span>live</span></div></section>
<section class="card"><h2>Distance per day</h2><div id="chart"></div></section>
<section class="card"><h2>Rides</h2><ul id="rides"></ul><button id="add">Add a ride</button></section>
<nav><a href="/about?from=home#notes" id="about">About this week</a><a href="https://example.com/plan" id="out">Plan online</a></nav>
</body></html>`],
  '/about': ['text/html', `<!doctype html><html lang="en"><head>${HEAD}<title>About</title></head><body><h1 id="page">About this week</h1><p id="search"></p><script>document.getElementById('search').textContent = window.location.search + location.hash;</script><p id="notes">Base week. Keep it easy.</p><form action="/about" id="find"><input name="q" value="long ride"><button>Search</button></form><a href="/" id="home">Back to the week</a></body></html>`],
  '/early.js': ['text/javascript', 'window.steps = ["early"]; window.earlyBody = document.body === null;'],
  '/late.js': ['text/javascript', 'window.steps.push("late:" + document.querySelectorAll("section").length);'],
  // Two modules that need each other, a name in a module, and one that is only fetched when it is used.
  '/app.js': ['text/javascript', `import { chart } from './lib/chart.js';
import { total } from '/lib/sum.js';
export const unit = 'km';
const $ = (id) => document.getElementById(id);
export async function draw() {
  const week = await (await fetch('/api/week')).json();
  $('km').textContent = total(week.rides);
  $('count').textContent = week.rides.length;
  $('rides').innerHTML = week.rides.map((r) => '<li><img src="/logo.svg" alt="" width="16"><span>' + r.name + '</span><b>' + r.km + ' km</b></li>').join('');
  chart($('chart'), week);
}
$('where').textContent = location.pathname === '/' ? 'Week 52, base' : 'elsewhere';
$('add').addEventListener('click', async () => {
  const { nextRide } = await import('./lib/' + 'next.js');
  await fetch('/api/rides', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(nextRide()) });
  await draw();
});
new EventSource('/api/live').addEventListener('beat', (event) => { $('live').textContent = event.data; });
localStorage.setItem('seen', 'yes');
window.steps.push('module:' + localStorage.getItem('seen') + ':' + new URL('./x.png', import.meta.url).pathname);
await draw();
document.body.dataset.ready = 'yes';
`],
  '/lib/chart.js': ['text/javascript', `import { unit } from '../app.js';
export function chart(el, week) {
  const most = Math.max(...week.rides.map((r) => r.km));
  el.innerHTML = week.days.map((day, i) => { const ride = week.rides.find((r) => r.day === i); return '<div><i style="height:' + (ride ? Math.round((ride.km / most) * 90) : 2) + 'px" title="' + (ride ? ride.km + ' ' + unit : '') + '"></i><span>' + day + '</span></div>'; }).join('');
}`],
  '/lib/sum.js': ['text/javascript', 'export const total = (rides) => rides.reduce((sum, r) => sum + r.km, 0);'],
  '/lib/next.js': ['text/javascript', "export const nextRide = () => ({ day: 6, name: 'Long ride', km: 104 });"],
  '/styles/main.css': ['text/css', `@import url("./theme.css");
* { box-sizing: border-box; } body { margin: 0; padding: 20px 16px 32px; font: 16px/1.5 var(--sb-font-sans, system-ui, sans-serif); background: var(--sb-bg, var(--page)); color: var(--sb-text, var(--ink)); }
header { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; } h1 { font-size: 22px; margin: 0; } h2 { font-size: 15px; margin: 0 0 12px; } header p { margin: 0; color: var(--sb-muted, #666); }
.tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; } .tile, .card { background: var(--sb-card, #fff); border: 1px solid var(--sb-border, #ddd); border-radius: 12px; padding: 12px; } .tile b { display: block; font-size: 24px; } .tile span { color: var(--sb-muted, #666); font-size: 13px; }
.card { margin-top: 12px; } #chart { display: flex; gap: 8px; align-items: end; height: 120px; } #chart div { flex: 1; text-align: center; font-size: 12px; } #chart i { display: block; background: #e8590c; border-radius: 4px; margin-bottom: 4px; }
ul { list-style: none; margin: 0 0 12px; padding: 0; } li { display: flex; gap: 8px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--sb-border, #ddd); } li span { flex: 1; min-width: 0; }
button { font: inherit; padding: 10px 16px; border: 0; border-radius: 8px; background: #c2410c; color: #fff; } nav { display: flex; gap: 16px; margin-top: 16px; } a { color: var(--sb-link, #1769aa); }
.card { background-image: url("../logo.svg"); background-repeat: no-repeat; background-position: right 12px top 12px; background-size: 20px; }`],
  '/styles/theme.css': ['text/css', ':root { color-scheme: light dark; --page: #fafafa; --ink: #1c1c1c; --mode: light; } @media (prefers-color-scheme: dark) { :root { --page: #161616; --ink: #eee; --mode: dark; } }'],
  '/logo.svg': ['image/svg+xml', PICTURE],
};

let server = null;
const handle = (request, response) => {
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  if (pathname === '/api/week') return response.setHeader('content-type', 'application/json').end(JSON.stringify({ days: DAYS, rides }));
  if (pathname === '/api/rides' && request.method === 'POST') {
    // As a careful canvas does: only its own page may change something.
    if (request.headers.origin !== `http://${request.headers.host}`) return response.writeHead(403).end('Not from this page');
    let body = '';
    return request.on('data', (d) => (body += d)).on('end', () => (rides.push(JSON.parse(body)), response.writeHead(201).end()));
  }
  if (pathname === '/api/live') {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    let n = 0;
    const beat = () => response.write(`event: beat\ndata: ${++n}\n\n`);
    beat();
    const timer = setInterval(beat, 500);
    live.add(response);
    return response.on('close', () => (clearInterval(timer), live.delete(response)));
  }
  const file = FILES[pathname];
  if (!file) return response.writeHead(404).end('Not found');
  response.setHeader('content-type', `${file[0]}; charset=utf-8`).end(file[1]);
};

serve(
  canvas({
    api: 1,
    name: 'Training week',
    description: 'This week’s rides, the distance per day and a button to add one',
    async open() {
      if (!server) {
        server = createServer(handle);
        await new Promise((done) => server.listen(0, '127.0.0.1', done));
      }
      return { url: `http://127.0.0.1:${server.address().port}/`, title: 'Week 52' };
    },
    close() {
      for (const response of live) response.end();
      server?.close();
      server = null;
    },
    actions: { rides: { description: 'The rides this week', run: () => rides } },
  }),
);
