import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const page = await readFile(new URL('./index.html', import.meta.url));
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  res.setHeader('Cache-Control', 'no-store');
  if (pathname === '/' || pathname === '/warehouse') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(page);
    return;
  }

  function json(status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }

  switch (`${req.method} ${pathname}`) {
    case 'GET /api/stock':
      return json(200, { item: 'Field notebook', available: 18 });
    case 'GET /api/shipping':
      return json(503, { error: 'Courier offline' });
    case 'GET /api/health':
      return json(200, { service: 'order-desk', region: 'Bruges', queue: 7 });
    case 'POST /api/notes':
      req.resume();
      return json(201, { message: 'Note accepted for order 1042' });
    default:
      return json(404, { error: 'Not found' });
  }
});

server.listen(4329, '127.0.0.1', () => {
  console.log('Seshboard browser demo: http://127.0.0.1:4329/ (Ctrl+C to stop)');
});
