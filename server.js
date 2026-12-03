'use strict';
// Serves the app to this computer only. Saves words in vocabrecap.db, or in Turso if TURSO_DATABASE_URL is set.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { handleState } = require('./handlers.js');
const { openDb } = require('./db.js');

const FILES = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/core.js': ['core.js', 'text/javascript'],
  '/xlsx.js': ['xlsx.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
};

function createServer(db) {
  return http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      // Stops other websites from reaching the words through a domain pointed at this computer.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(403, { error: 'Forbidden' });
      if (req.url === '/api/state') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = req.method === 'PUT' ? Buffer.concat(chunks) : undefined;
        const answer = await handleState(new Request('http://localhost/api/state', { method: req.method, body }), db);
        return send(answer.status, await answer.json());
      }
      const file = req.method === 'GET' && Object.hasOwn(FILES, req.url) && FILES[req.url];
      if (!file) return send(404, { error: 'Not found' });
      return send(200, fs.readFileSync(path.join(__dirname, file[0])), file[1]);
    } catch (e) {
      console.error(e);
      return send(500, { error: 'Server error' });
    }
  });
}

async function main() {
  const port = Number(process.env.PORT) || 3210;
  const file = path.join(__dirname, 'vocabrecap.db');
  const remote = process.env.TURSO_DATABASE_URL;
  const server = createServer(await openDb(remote || pathToFileURL(file).href, process.env.TURSO_AUTH_TOKEN));
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. VocabRecap may already be running.` : e);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`VocabRecap: http://localhost:${port}\nWords are saved in ${remote || file}`));
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { createServer };
