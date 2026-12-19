// Hollow Moon local server: run `node server.js`, then open the printed address
// on every phone connected to the same Wi-Fi. No npm install needed.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const games = new Map(); // code -> { game, players: Map, clients: Set, touched }

const okCode = c => typeof c === 'string' && /^[A-Z]{4}$/.test(c);
const room = c => {
  let g = games.get(c);
  if (!g) { g = { game: null, players: new Map(), clients: new Set(), touched: Date.now() }; games.set(c, g); }
  return g;
};
const snapshot = g => JSON.stringify({ game: g.game, players: [...g.players.values()] });
const broadcast = g => { const s = 'data: ' + snapshot(g) + '\n\n'; for (const res of g.clients) res.write(s); };
const json = (res, obj, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise((resolve, reject) => {
  let b = '';
  req.on('data', d => { b += d; if (b.length > 1e6) { reject(new Error('too big')); req.destroy(); } });
  req.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    const code = url.searchParams.get('code');
    if (req.method === 'GET' && url.pathname === '/api/events' && okCode(code)) {
      const g = room(code);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      res.write('data: ' + snapshot(g) + '\n\n');
      g.clients.add(res);
      const keepAlive = setInterval(() => res.write(': ka\n\n'), 20000);
      req.on('close', () => { clearInterval(keepAlive); g.clients.delete(res); });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/game' && okCode(code)) {
      return json(res, { game: games.get(code)?.game || null });
    }
    if (req.method === 'POST' && (url.pathname === '/api/game' || url.pathname === '/api/player')) {
      const b = await readBody(req);
      if (!okCode(b.code)) return json(res, { error: 'bad code' }, 400);
      const g = room(b.code);
      g.touched = Date.now();
      if (url.pathname === '/api/game') {
        g.game = b.data ?? null;
      } else {
        if (typeof b.pid !== 'string' || !b.pid || b.pid.length > 40) return json(res, { error: 'bad player id' }, 400);
        if (b.data) g.players.set(b.pid, b.data); else g.players.delete(b.pid);
      }
      broadcast(g);
      return json(res, { ok: true });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
      // Any other address on the site shows the game.
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
    }
    json(res, { error: 'not found' }, 404);
  } catch (e) {
    json(res, { error: 'bad request' }, 400);
  }
}).listen(PORT, '0.0.0.0', () => {
  console.log('\nHollow Moon is running. On each phone (same Wi-Fi), open:\n');
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`   http://${a.address}:${PORT}`);
  }
  console.log(`   http://localhost:${PORT}  (this computer)\n`);
});

// Forget games nobody has touched for 12 hours.
setInterval(() => {
  for (const [c, g] of games) if (!g.clients.size && Date.now() - g.touched > 12 * 3600e3) games.delete(c);
}, 3600e3);
