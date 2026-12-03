const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { openDb } = require('../db.js');
const { pathToFileURL } = require('node:url');
const { createServer } = require('../server.js');
const { createAuth } = require('../handlers.js');

const card = (id, extra = {}) => ({
  id, category: 'c', word: id, meaning: 'm', example: '', added: '2026-12-01',
  introduced: null, due: null, interval: 0, ease: 2.5, ...extra,
});

function tempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vocabrecap-'));
  return {
    url: pathToFileURL(path.join(dir, 'test.db')).href,
    // Windows may hold the file briefly after it is closed.
    remove: () => { try { fs.rmSync(dir, { recursive: true, maxRetries: 5 }); } catch { /* left in the temp folder */ } },
  };
}

test('words survive reopening the database, in order', async () => {
  const { url, remove } = tempDb();
  const state = {
    cards: [card('zeal'), card('abate', { introduced: '2026-12-01', due: '2026-12-04', interval: 3, ease: 2.35 })],
    newPerDay: 7,
  };
  let db = await openDb(url);
  assert.equal(await db.write(state, 0), 1);
  db.close();
  db = await openDb(url);
  assert.deepEqual(await db.read(), { revision: 1, state });
  await assert.rejects(db.write({ cards: [card('x'), card('x')], newPerDay: 1 }, 1));
  await assert.rejects(db.write({ cards: [card('x', { word: null })], newPerDay: 1 }, 1));
  assert.deepEqual(await db.read(), { revision: 1, state }); // a failed save changes nothing
  assert.equal(await db.write({ cards: [], newPerDay: 1 }, 0), null);
  const next = { cards: [card('new'), { ...state.cards[1], due: '2026-12-09', interval: 8 }], newPerDay: 9 };
  assert.equal(await db.write(next, 1), 2); // adds, updates, reorders and deletes
  assert.deepEqual(await db.read(), { revision: 2, state: next });
  db.close();
  remove();
});

test('the server saves, and rejects stale, invalid and foreign requests', async () => {
  const { url, remove } = tempDb();
  const db = await openDb(url);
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
    remove();
  }
});

test('the hosted version needs the password', async () => {
  assert.throws(() => createAuth(undefined));
  assert.throws(() => createAuth('short'));
  process.env.APP_PASSWORD = 'correct horse battery';
  const { url, remove } = tempDb();
  process.env.TURSO_DATABASE_URL = url;
  const state = await import('../api/state.mjs');
  const login = await import('../api/login.mjs');
  const get = (cookie) => state.GET(new Request('https://x.example/api/state', { headers: cookie ? { cookie } : {} }));
  const signIn = (password) => login.POST(new Request('https://x.example/api/login', {
    method: 'POST', body: JSON.stringify({ password }),
  }));
  assert.equal((await get()).status, 401);
  assert.equal((await get('vocabrecap=wrong')).status, 401);
  assert.equal((await signIn('wrong')).status, 401);
  const ok = await signIn('correct horse battery');
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await get(cookie)).status, 200);
  const put = (c) => state.PUT(new Request('https://x.example/api/state', {
    method: 'PUT', headers: { cookie: c }, body: JSON.stringify({ state: { cards: [card('a')], newPerDay: 3 }, revision: 0 }),
  }));
  assert.equal((await put('')).status, 401);
  assert.equal((await put(cookie)).status, 200);
  process.env.APP_PASSWORD = 'another long password';
  assert.equal((await get(cookie)).status, 401);
  delete process.env.APP_PASSWORD;
  assert.equal((await get(cookie)).status, 500);
  remove();
});
