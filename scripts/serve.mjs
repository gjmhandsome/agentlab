import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const types = new Map([
  ['index.html', 'text/html'], ['style.css', 'text/css'], ['mark.svg', 'image/svg+xml'],
  ['start.js', 'text/javascript'], ['web/app.js', 'text/javascript'],
  ['src/trace.js', 'text/javascript'], ['src/types.js', 'text/javascript'],
]);
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT.');
const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  const url = req.url?.split('?')[0];
  const name = url === '/' ? 'index.html' : url?.slice(1);
  const type = name && types.get(name);
  if (!name || !type) return res.writeHead(404).end();
  try {
    const data = await readFile(new URL('../dist/' + name, import.meta.url));
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'GET' ? data : undefined);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(port, '127.0.0.1', () => console.log('Open http://127.0.0.1:' + server.address().port + '/'));
