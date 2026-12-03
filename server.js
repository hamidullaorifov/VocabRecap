'use strict';
// Serves the app to this computer only, and saves its words in vocabrecap.db.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('./core.js');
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
      if (req.url === '/api/state' && req.method === 'GET') return send(200, db.read());
      if (req.url === '/api/state' && req.method === 'PUT') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        let body = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* rejected below */ }
        if (!body || !Core.validState(body.state)) return send(400, { error: 'Invalid data' });
        const revision = db.write(body.state, body.revision);
        return revision === null ? send(409, db.read()) : send(200, { revision });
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

if (require.main === module) {
  const port = Number(process.env.PORT) || 3210;
  const file = path.join(__dirname, 'vocabrecap.db');
  const server = createServer(openDb(file));
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. VocabRecap may already be running.` : e);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`VocabRecap: http://localhost:${port}\nWords are saved in ${file}`));
}

module.exports = { createServer };
