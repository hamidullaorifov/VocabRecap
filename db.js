'use strict';
// SQLite storage: a local file (file:...) or a hosted Turso database (libsql://...).

const COLUMNS = ['category', 'word', 'meaning', 'example', 'added', 'introduced', 'due', 'interval', 'ease'];
const STORED = ['position', ...COLUMNS];

// Adds new cards and updates only those that differ, because Turso counts every row written.
const UPSERT = `
  INSERT INTO cards (id, ${STORED.join(', ')})
  SELECT value ->> 'id', key, ${COLUMNS.map((c) => `value ->> '${c}'`).join(', ')} FROM json_each(?) WHERE true
  ON CONFLICT (id) DO UPDATE SET ${STORED.map((c) => `${c} = excluded.${c}`).join(', ')}
  WHERE ${STORED.map((c) => `cards.${c} IS NOT excluded.${c}`).join(' OR ')}`;

async function openDb(url, authToken) {
  // The web client is plain JavaScript, so hosting does not need the native SQLite library.
  const { createClient } = url.startsWith('file:') ? require('@libsql/client') : require('@libsql/client/web');
  const client = createClient({ url: url.replace(/^libsql:/, 'https:'), authToken });
  await client.batch([
    `CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      category TEXT NOT NULL,
      word TEXT NOT NULL,
      meaning TEXT NOT NULL,
      example TEXT NOT NULL,
      added TEXT NOT NULL,
      introduced TEXT,
      due TEXT,
      interval REAL NOT NULL,
      ease REAL NOT NULL
    )`,
    'CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value INTEGER NOT NULL)',
    "INSERT OR IGNORE INTO settings VALUES ('newPerDay', 20), ('revision', 0)",
  ], 'write');

  async function read() {
    const [settings, cards] = await client.batch([
      'SELECT name, value FROM settings',
      `SELECT id, ${COLUMNS.join(', ')} FROM cards ORDER BY position`,
    ], 'read');
    const { revision, newPerDay } = Object.fromEntries(settings.rows.map((r) => [r.name, r.value]));
    return { revision, state: { cards: cards.rows.map((r) => ({ ...r })), newPerDay } };
  }

  // Replaces everything. Returns the new revision, or null if `revision` is out of date.
  async function write(state, revision) {
    if (new Set(state.cards.map((c) => c.id)).size !== state.cards.length) throw new Error('Duplicate card id');
    const cards = JSON.stringify(state.cards.map((c) => ({ ...c, category: c.category ?? '' })));
    const tx = await client.transaction('write');
    try {
      const claimed = await tx.execute({
        sql: "UPDATE settings SET value = value + 1 WHERE name = 'revision' AND value = ?", args: [revision],
      });
      if (!claimed.rowsAffected) return null;
      await tx.batch([
        { sql: "DELETE FROM cards WHERE id NOT IN (SELECT value ->> 'id' FROM json_each(?))", args: [cards] },
        { sql: UPSERT, args: [cards] },
        { sql: "UPDATE settings SET value = ? WHERE name = 'newPerDay'", args: [state.newPerDay] },
      ]);
      await tx.commit();
      return revision + 1;
    } finally {
      tx.close(); // rolls back unless committed
    }
  }

  return { read, write, close: () => client.close() };
}

module.exports = { openDb };
