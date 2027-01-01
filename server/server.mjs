// Serves the game and relays each player's state to the others in the same race.
//   node server/server.mjs lan     same Wi-Fi, one shared lobby, no internet needed
//   node server/server.mjs online  on a Node host, one private race per link
// Nothing is stored: a race lives in memory while its players are connected.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const online = process.argv[2] === 'online';
const root = fileURLToPath(new URL(online ? '../dist/online' : '../dist/lan', import.meta.url));
const MAX_PLAYERS = 400, MAX_PER_RACE = 4, MAX_PER_SECOND = 60;
const port = Number(process.env.PORT) || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

const server = createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = join(root, path === sep ? 'index.html' : path);
    if (!file.startsWith(root + sep)) throw new Error('outside');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
});

const wss = new WebSocketServer({ server, path: '/link', maxPayload: 4096 });
const last = new Map(); // socket -> { id, s }
const mates = (ws) => [...wss.clients].filter((c) => c !== ws && !c.replaced && c.race === ws.race && c.readyState === 1);
const tell = (from, msg) => { for (const c of mates(from)) c.send(msg); };
wss.on('connection', (ws, req) => {
  const query = new URL(req.url, 'http://x').searchParams;
  const race = query.get('race') ?? '', id = query.get('id') ?? '';
  ws.on('error', () => ws.terminate());
  if (!/^[a-z0-9]{0,12}$/.test(race) || !/^[a-z0-9]{4,12}$/.test(id) || (online && !race)) return ws.close(1008, 'bad race');
  ws.race = race; ws.player = id;
  // The same phone coming back replaces its old connection.
  for (const c of mates(ws)) if (c.player === id) { c.replaced = true; last.delete(c); c.terminate(); }
  if (wss.clients.size > MAX_PLAYERS || mates(ws).length >= MAX_PER_RACE) return ws.close(1013, 'full');
  ws.live = true;
  ws.on('pong', () => { ws.live = true; });
  let sent = 0, second = 0;
  ws.send(JSON.stringify({ me: id }));
  for (const c of mates(ws)) if (last.has(c)) ws.send(JSON.stringify(last.get(c)));
  ws.on('message', (data) => {
    const now = Math.floor(Date.now() / 1000);
    if (now !== second) { second = now; sent = 0; }
    if (++sent > MAX_PER_SECOND) return;
    let s;
    try { s = JSON.parse(data); } catch { return; }
    if (s) last.set(ws, { id, s }); else last.delete(ws);
    tell(ws, JSON.stringify({ id, s }));
  });
  ws.on('close', () => { last.delete(ws); if (!ws.replaced) tell(ws, JSON.stringify({ id, s: null })); });
});
// Drop phones that vanished without saying goodbye.
setInterval(() => {
  for (const c of wss.clients) { if (c.live === false) { c.terminate(); continue; } c.live = false; c.ping(); }
}, 20000).unref();

server.listen(port, () => {
  if (online) { console.log(`Low Pass online is listening on port ${port}`); return; }
  const ips = Object.values(networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log('Low Pass is ready. On both phones, on this Wi-Fi, open:\n');
  for (const ip of ips.length ? ips : ['localhost']) console.log(`  http://${ip}:${port}`);
});
