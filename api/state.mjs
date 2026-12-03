// Vercel function for /api/state.
import handlers from '../handlers.js';
import database from '../db.js';

let opening; // reused while this function instance stays warm

async function handle(request) {
  try {
    const auth = handlers.createAuth(process.env.APP_PASSWORD);
    if (!auth.signedIn(request)) return handlers.reply(401, { error: 'Sign in first' });
    const url = process.env.TURSO_DATABASE_URL;
    if (!url) throw new Error('Set TURSO_DATABASE_URL');
    opening ??= database.openDb(url, process.env.TURSO_AUTH_TOKEN);
    return await handlers.handleState(request, await opening.catch((e) => { opening = undefined; throw e; }));
  } catch (e) {
    console.error(e);
    return handlers.reply(500, { error: 'Server error' });
  }
}

export { handle as GET, handle as PUT };
