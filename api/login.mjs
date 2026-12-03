// Vercel function for /api/login.
import handlers from '../handlers.js';

export async function POST(request) {
  try {
    return await handlers.createAuth(process.env.APP_PASSWORD).login(request);
  } catch (e) {
    console.error(e);
    return handlers.reply(500, { error: 'Server error' });
  }
}
