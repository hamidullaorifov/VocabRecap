// Pure logic: dates, list parsing, merging and scheduling. No DOM, so Node can test it.
(function (root) {
  'use strict';

  // ---------- Dates (local calendar days as YYYY-MM-DD) ----------
  function ymd(date) {
    const p = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  }

  function addDays(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }

  function isDay(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && addDays(s, 0) === s;
  }

  // ---------- Text ----------
  function normalize(s) {
    return s
      .normalize('NFC')
      .replace(/[‘’ʻʼ`]/g, "'")
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  // ---------- Checking typed answers ----------
  const SHORT_FORMS = {
    something: 'sth', someone: 'sb', somebody: 'sb', 'sth.': 'sth', 'sb.': 'sb', somewhere: 'swh',
  };
  const MAX_FORMS = 500;

  // Dictionary notation: "set out/off" also means "set out" or "set off", and "(x)" is optional.
  function acceptedForms(word) {
    let forms = [word];
    while (forms.length < MAX_FORMS && forms.some((f) => /\([^()]*\)/.test(f))) {
      forms = forms.flatMap((f) => {
        const m = /\(([^()]*)\)/.exec(f);
        if (!m) return [f];
        const before = f.slice(0, m.index), after = f.slice(m.index + m[0].length);
        return [before + m[1] + after, before + after];
      });
    }
    return forms.flatMap((form) => form.split(/\s+/).reduce((starts, token) => {
      const options = token.split('/').filter((o) => o && o !== 'etc');
      if (!options.length || starts.length * options.length > MAX_FORMS) return starts.map((s) => `${s} ${token}`);
      return starts.flatMap((s) => options.map((o) => `${s} ${o}`));
    }, ['']));
  }

  function isCorrect(typed, word) {
    const tidy = (s) => normalize(s).split(' ').map((t) => (Object.hasOwn(SHORT_FORMS, t) ? SHORT_FORMS[t] : t)).join(' ');
    const answer = tidy(typed);
    if (!answer) return false;
    return answer === tidy(word) || acceptedForms(normalize(word)).some((f) => tidy(f) === answer);
  }

  // ---------- List parsing ----------
  // "table" separators split every column; "note" separators split once: word / meaning.
  const SEPARATORS = {
    tab: { table: '\t' },
    dash: { note: /\s+[-–—]\s+/ },
    equals: { note: /\s*=\s*/ },
    colon: { note: /\s*:\s+/ },
    semicolon: { table: ';' },
    comma: { table: ',' },
  };

  const HEADERS = {
    category: ['category', 'categories', 'topic', 'theme', 'group', 'unit', 'type', 'part of speech'],
    word: ['word', 'words', 'term', 'vocabulary', 'vocab', 'front'],
    meaning: ['meaning', 'meanings', 'definition', 'translation', 'back'],
    example: ['example', 'examples', 'sentence', 'example sentence'],
    date: ['date', 'added', 'date added'],
  };

  function parseTable(text, sep) {
    const rows = [];
    let row = [], field = '', quoted = false;
    const endRow = () => { row.push(field); rows.push(row); row = []; field = ''; };
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') field += c;
        else if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else if (c === '"' && field === '') quoted = true;
      else if (c === sep) { row.push(field); field = ''; }
      else if (c === '\n') endRow();
      else field += c;
    }
    endRow();
    return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some(Boolean));
  }

  function parseNotes(text, pattern) {
    return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
      const clean = line.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
      const m = pattern.exec(clean);
      return m ? [clean.slice(0, m.index).trim(), clean.slice(m.index + m[0].length).trim()] : [clean];
    });
  }

  function readHeader(row) {
    const columns = {};
    row.forEach((cell, i) => {
      for (const name in HEADERS) {
        if (!(name in columns) && HEADERS[name].includes(normalize(cell))) columns[name] = i;
      }
    });
    return 'word' in columns && 'meaning' in columns ? columns : null;
  }

  // The header may sit below a title, so look at the first few rows.
  const findHeader = (rows) => rows.slice(0, 5).findIndex((r) => readHeader(r));

  function detectSeparator(text) {
    const lines = text.split('\n').filter((l) => l.trim());
    if (!lines.length) return 'comma';
    for (const name in SEPARATORS) {
      const sep = SEPARATORS[name].table;
      if (sep && findHeader(parseTable(lines.slice(0, 5).join('\n'), sep)) >= 0) return name;
    }
    let best = 'comma', bestCount = 0;
    for (const name in SEPARATORS) {
      const { table, note } = SEPARATORS[name];
      const count = lines.filter((l) => (table ? l.includes(table) : note.test(l))).length;
      if (count > bestCount) { best = name; bestCount = count; }
    }
    return best;
  }

  // Returns { separator, entries: [{category, word, meaning, example, date}], skipped: [text] }
  function parseList(raw, options = {}) {
    const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    const separator = options.separator && options.separator !== 'auto'
      ? options.separator : detectSeparator(text);
    const { table, note } = SEPARATORS[separator];
    let rows = table ? parseTable(text, table) : parseNotes(text, note);

    let columns;
    const header = findHeader(rows);
    if (header >= 0) {
      columns = readHeader(rows[header]);
      rows = rows.slice(header + 1);
    } else {
      // A leading column of row numbers is not a word.
      const numbered = rows.length > 0 && rows.every((r) => r.length >= 3 && /^\d+\.?$/.test(r[0]));
      const o = numbered ? 1 : 0;
      // Without a header, four filled columns mean category, word, meaning, example.
      columns = rows.some((r) => r[o + 3])
        ? { category: o, word: o + 1, meaning: o + 2, example: o + 3 }
        : { word: o, meaning: o + 1, example: o + 2 };
    }
    if (options.swap) columns = { ...columns, word: columns.meaning, meaning: columns.word };

    const entries = [], skipped = [];
    for (const r of rows) {
      const get = (name) => (r[columns[name]] || '').trim();
      const word = get('word'), meaning = get('meaning'), date = get('date');
      if (!word || !meaning) { skipped.push(r.filter(Boolean).join(' ')); continue; }
      entries.push({
        category: get('category'), word, meaning, example: get('example'), date: isDay(date) ? date : '',
      });
    }
    return { separator, entries, skipped };
  }

  // ---------- Merging ----------
  function join(a, b, glue) {
    if (!a || !b) return a || b;
    return a.split(glue).includes(b) ? a : a + glue + b;
  }

  // A word listed under several categories keeps all of them, as "noun; verb".
  const categoriesOf = (card) => (card.category ? card.category.split('; ') : []);

  // Known words keep their progress; their meaning (and category and example, if given) is updated.
  function mergeEntries(cards, entries, day) {
    const incoming = new Map();
    for (const e of entries) {
      const id = normalize(e.word);
      const seen = incoming.get(id);
      if (!seen) { incoming.set(id, { ...e }); continue; }
      seen.meaning = join(seen.meaning, e.meaning, '; ');
      seen.category = join(seen.category, e.category, '; ');
      seen.example = join(seen.example, e.example, '\n');
    }
    let added = 0, updated = 0;
    const result = cards.map((card) => {
      const e = incoming.get(card.id);
      if (!e) return card;
      incoming.delete(card.id);
      const example = e.example || card.example;
      const category = e.category || card.category || '';
      if (e.meaning === card.meaning && example === card.example && category === (card.category || '')) return card;
      updated++;
      return { ...card, category, meaning: e.meaning, example };
    });
    for (const [id, e] of incoming) {
      added++;
      result.push({
        id, category: e.category || '', word: e.word, meaning: e.meaning, example: e.example, added: e.date || day,
        introduced: null, due: null, interval: 0, ease: 2.5,
      });
    }
    return { cards: result, added, updated };
  }

  // ---------- Scheduling (a simplified SM-2) ----------
  function nextInterval(card, grade) {
    if (grade === 'again') return 0;
    const i = card.interval;
    if (i === 0) return grade === 'easy' ? 4 : 1;
    const hard = Math.max(i + 1, Math.round(i * 1.2));
    if (grade === 'hard') return hard;
    const good = Math.max(hard + 1, Math.round(i * card.ease));
    if (grade === 'good') return good;
    return Math.max(good + 1, Math.round(i * card.ease * 1.3));
  }

  function schedule(card, grade, today) {
    const interval = nextInterval(card, grade);
    let ease = card.ease;
    // Repeated misses in one sitting count as a single lapse.
    if (grade === 'again' && card.interval > 0) ease -= 0.2;
    if (grade === 'hard') ease -= 0.15;
    if (grade === 'easy') ease += 0.15;
    return {
      ...card, interval, ease: Math.max(1.3, Math.round(ease * 100) / 100),
      introduced: card.introduced || today, due: addDays(today, interval),
    };
  }

  function dueToday(cards, today, newPerDay) {
    const review = cards.filter((c) => c.introduced && c.due <= today);
    const startedToday = cards.filter((c) => c.introduced === today).length;
    const fresh = cards.filter((c) => !c.introduced)
      .slice(0, Math.max(0, newPerDay - startedToday));
    return { review, fresh };
  }

  function addedWithin(cards, today, days) {
    const from = addDays(today, 1 - days);
    return cards.filter((c) => c.added >= from && c.added <= today);
  }

  // ---------- Saved data ----------
  function validState(s) {
    return Boolean(s) && Array.isArray(s.cards) && Number.isInteger(s.newPerDay) && s.newPerDay >= 0 &&
      s.cards.every((c) => c &&
        ['id', 'word', 'meaning', 'example', 'added'].every((k) => typeof c[k] === 'string') &&
        (c.category === undefined || typeof c.category === 'string') && // added later, so older data lacks it
        Number.isFinite(c.interval) && Number.isFinite(c.ease) &&
        (c.introduced === null || (isDay(c.introduced) && isDay(c.due))));
  }

  const api = {
    ymd, addDays, isDay, normalize, isCorrect, parseList, mergeEntries, categoriesOf,
    nextInterval, schedule, dueToday, addedWithin, validState,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
