'use strict';
// SQLite storage, using the module built into Node.
const { DatabaseSync } = require('node:sqlite');

function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS cards (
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
    );
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
    INSERT OR IGNORE INTO settings VALUES ('newPerDay', 20), ('revision', 0);
  `);
  const setting = (name) => db.prepare('SELECT value FROM settings WHERE name = ?').get(name).value;
  const set = (name, value) => db.prepare('UPDATE settings SET value = ? WHERE name = ?').run(value, name);

  function read() {
    const cards = db.prepare(`SELECT id, category, word, meaning, example, added, introduced, due, interval, ease
      FROM cards ORDER BY position`).all();
    return { revision: setting('revision'), state: { cards, newPerDay: setting('newPerDay') } };
  }

  // Replaces everything. Returns the new revision, or null if `revision` is out of date.
  function write(state, revision) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (setting('revision') !== revision) { db.exec('ROLLBACK'); return null; }
      db.exec('DELETE FROM cards');
      const insert = db.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      state.cards.forEach((c, i) => insert.run(c.id, i, c.category ?? '', c.word, c.meaning, c.example, c.added,
        c.introduced, c.due ?? null, c.interval, c.ease));
      set('newPerDay', state.newPerDay);
      set('revision', revision + 1);
      db.exec('COMMIT');
      return revision + 1;
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  }

  return { read, write, close: () => db.close() };
}

module.exports = { openDb };
