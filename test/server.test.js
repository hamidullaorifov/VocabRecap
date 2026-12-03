const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { openDb } = require('../db.js');
const { createServer } = require('../server.js');

const card = (id, extra = {}) => ({
  id, category: 'c', word: id, meaning: 'm', example: '', added: '2026-12-01',
  introduced: null, due: null, interval: 0, ease: 2.5, ...extra,
});

test('words survive reopening the database, in order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vocabrecap-'));
  const file = path.join(dir, 'test.db');
  const state = {
    cards: [card('zeal'), card('abate', { introduced: '2026-12-01', due: '2026-12-04', interval: 3, ease: 2.35 })],
    newPerDay: 7,
  };
  let db = openDb(file);
  assert.equal(db.write(state, 0), 1);
  db.close();
  db = openDb(file);
  assert.deepEqual(JSON.parse(JSON.stringify(db.read())), { revision: 1, state });
  assert.throws(() => db.write({ cards: [card('x'), card('x')], newPerDay: 1 }, 1));
  assert.equal(db.read().state.cards.length, 2); // a failed save changes nothing
  db.close();
  fs.rmSync(dir, { recursive: true });
});

test('the server saves, and rejects stale, invalid and foreign requests', async () => {
  const db = openDb(':memory:');
  const server = createServer(db);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = (body) => fetch(`${base}/api/state`, { method: 'PUT', body: JSON.stringify(body) });
  try {
    const state = { cards: [card('abate')], newPerDay: 20 };
    assert.equal((await put({ state, revision: 0 })).status, 200);
    const stale = await put({ state: { cards: [], newPerDay: 20 }, revision: 0 });
    assert.equal(stale.status, 409);
    assert.deepEqual((await stale.json()).state, state);
    assert.equal((await put({ state: {}, revision: 1 })).status, 400);
    assert.equal((await fetch(`${base}/vocabrecap.db`)).status, 404);
    assert.equal((await fetch(base)).status, 200);
    const foreign = await new Promise((resolve) => http.get(
      `${base}/api/state`, { headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }));
    assert.equal(foreign, 403);
  } finally {
    server.closeAllConnections();
    server.close();
    db.close();
  }
});
