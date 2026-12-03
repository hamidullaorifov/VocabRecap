'use strict';
// The API, shared by the local server and the Vercel functions. Takes a Request, returns a Response.
const { createHmac, timingSafeEqual } = require('node:crypto');
const Core = require('./core.js');

const MIN_PASSWORD = 12;
const COOKIE = 'vocabrecap';
const YEAR = 365 * 24 * 60 * 60;

const reply = (status, body, headers = {}) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', ...headers },
});

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

async function handleState(request, db) {
  if (request.method === 'GET') return reply(200, await db.read());
  if (request.method !== 'PUT') return reply(405, { error: 'Method not allowed' });
  const body = await readJson(request);
  if (!body || !Core.validState(body.state) || !Number.isInteger(body.revision)) return reply(400, { error: 'Invalid data' });
  const revision = await db.write(body.state, body.revision);
  return revision === null ? reply(409, await db.read()) : reply(200, { revision });
}

// For hosting, where anyone can reach the address. Changing the password signs every device out.
function createAuth(password) {
  if (!password || password.length < MIN_PASSWORD) {
    throw new Error(`Set APP_PASSWORD to at least ${MIN_PASSWORD} characters`);
  }
  const sign = (text) => createHmac('sha256', password).update(text).digest('hex');
  const same = (a, b) => timingSafeEqual(Buffer.from(sign(a)), Buffer.from(sign(b)));
  const token = sign('vocabrecap session');

  function signedIn(request) {
    const cookies = (request.headers.get('cookie') || '').split(/;\s*/);
    const found = cookies.find((c) => c.startsWith(`${COOKIE}=`));
    return Boolean(found) && same(found.slice(COOKIE.length + 1), token);
  }

  async function login(request) {
    const body = await readJson(request);
    if (typeof body?.password !== 'string' || !same(body.password, password)) return reply(401, { error: 'Wrong password' });
    return reply(200, {}, {
      'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Strict`,
    });
  }

  return { signedIn, login };
}

module.exports = { handleState, createAuth, reply };
