// A stand-in for SimDeck's `service run` in tests (simdeck.test.ts, simulators.test.ts): serves the few REST routes
// Seshboard uses, checks the token, and records every action in `<SIMDECK_HOME>/actions.jsonl`.
import { appendFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const port = Number(arg('--port'));
const token = arg('--access-token');
const home = process.env.SIMDECK_HOME;
writeFileSync(join(home, 'argv.json'), JSON.stringify(process.argv.slice(2)));
writeFileSync(join(home, 'env.json'), JSON.stringify(Object.keys(process.env)));
writeFileSync(join(home, 'ice.txt'), process.env.SIMDECK_WEBRTC_ICE_SERVERS ?? '');
// `--silent`: never answers, like a SimDeck that hangs while starting.
if (process.argv.includes('--silent')) {
  writeFileSync(join(home, 'pid'), String(process.pid));
  setInterval(() => {}, 1000);
}

// A 1×1 PNG.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const TREE = {
  source: 'native-ax',
  roots: [
    {
      type: 'Application',
      AXLabel: 'Settings',
      frame: { x: 0, y: 0, width: 402, height: 874 },
      children: [{ type: 'Button', AXLabel: 'General', AXUniqueId: 'com.apple.settings.general', AXValue: null, frame: { x: 16, y: 380, width: 370, height: 52 }, children: [] }],
    },
  ],
};

const server = createServer((req, res) => {
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  if (req.url === '/api/health') return send(200, { ok: true });
  if (req.headers['x-simdeck-token'] !== token) return send(401, { error: 'SimDeck API access token is required.' });
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/simulators') return send(200, { simulators: [{ udid: 'IOS-1', isBooted: true }, { id: 'android:pixel', isBooted: false }] });
  const match = /^\/api\/simulators\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (!match) return send(404, { error: 'Not found' });
  const [, id, rest] = match;
  if (decodeURIComponent(id) === 'missing') return send(404, { error: 'Simulator missing was not found.' });
  if (rest === 'screenshot.png') return send(200, PNG, 'image/png');
  if (rest === 'accessibility-tree') return send(200, TREE);
  if (rest === 'logs') {
    // Like SimDeck: `entries`, oldest first, and `limit` of them.
    const all = ['one', 'two', 'three'].map((message, i) => ({ timestamp: `12:00:0${i}`, level: 'Info', process: 'App', message }));
    return send(200, { entries: all.slice(-Number(url.searchParams.get('limit') ?? 250)), query: url.search });
  }
  // iOS has a bezel; Android answers with a profile but no picture, as SimDeck does.
  if (rest === 'chrome-profile' && decodeURIComponent(id) === 'IOS-BROKEN') return send(500, { error: 'No chrome profile for this device.' });
  if (rest === 'chrome-profile') return send(200, { totalWidth: 500, totalHeight: 1000, screenX: 40, screenY: 50, screenWidth: 420, screenHeight: 900, cornerRadius: 55 });
  if (rest === 'chrome.png') return decodeURIComponent(id).startsWith('android:') ? send(404, { error: 'Android emulators do not expose device chrome assets.' }) : send(200, PNG, 'image/png');
  // A canned answer, and the offer as it came in `<SIMDECK_HOME>/offers.jsonl`.
  if (rest === 'webrtc/offer' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const offer = JSON.parse(body);
      // Like SimDeck: only its own profile ids and codecs.
      const config = offer.streamConfig ?? {};
      if (config.profile && !['full', 'balanced', 'smooth', 'economy', 'low', 'tiny'].includes(config.profile)) return send(400, { error: `Unknown profile ${config.profile}` });
      if (config.videoCodec && !['auto', 'hardware', 'software'].includes(config.videoCodec)) return send(400, { error: `Unknown codec ${config.videoCodec}` });
      appendFileSync(join(home, 'offers.jsonl'), JSON.stringify({ id: decodeURIComponent(id), ...offer }) + '\n');
      send(200, { type: 'answer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=fake answer\r\n', video: { width: 1206, height: 2622 } });
    });
    return;
  }
  if ((rest === 'action' || rest === 'install') && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      appendFileSync(join(home, 'actions.jsonl'), JSON.stringify({ id: decodeURIComponent(id), ...(rest === 'install' ? { action: 'install' } : {}), ...JSON.parse(body) }) + '\n');
      send(200, { ok: true });
    });
    return;
  }
  send(404, { error: 'Not found' });
});
if (!process.argv.includes('--silent')) server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
