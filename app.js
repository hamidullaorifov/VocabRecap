'use strict';

const KEY = 'vocabrecap';
const main = document.getElementById('main');
const notice = document.getElementById('notice');
const today = () => Core.ymd(new Date());

// ---------- Storage ----------
let state = null;     // loaded from the server before anything is shown
let revision = 0;     // lets the server refuse a save based on out-of-date words
let pending = 0;      // saves not finished yet
let failed = false;   // the last save failed, so the words on screen are newer than the database
let queue = Promise.resolve(); // one request at a time, in order
const channel = new BroadcastChannel(KEY); // tells other tabs about saves

class SignedOut extends Error {} // only the hosted version has a password

function adopt(data) {
  state = data.state;
  revision = data.revision;
}

async function fetchState() {
  const res = await fetch('/api/state');
  if (res.status === 401) throw new SignedOut();
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return res.json();
}

// Resolves to true once the words are in the database.
function save() {
  pending++;
  const result = queue.then(push).finally(() => { pending--; });
  queue = result;
  return result;
}

async function push() {
  try {
    const res = await fetch('/api/state', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state, revision }),
    });
    if (res.status === 409) {
      adopt(await res.json());
      failed = false;
      renderIfIdle();
      say('Your words were changed in another tab or on another device, so the last change here was not saved. Please repeat it.');
      return false;
    }
    if (res.status === 401) throw new SignedOut();
    if (!res.ok) throw new Error(`Server answered ${res.status}`);
    revision = (await res.json()).revision;
    failed = false;
    channel.postMessage('saved');
    return true;
  } catch (e) {
    failed = true;
    say(e instanceof SignedOut
      ? 'Not saved: you are signed out. Sign in from another tab, then carry on here to save.'
      : 'Could not save. Check your connection or the VocabRecap server, and keep this page open.');
    return false;
  }
}

// Re-rendering would wipe a half-pasted list or half-typed answer.
function renderIfIdle() {
  if (!session && view !== 'import') render();
}

let view = 'today';
let range = 1;        // Words page: days to show, 0 = all
let category = '';    // Words page: category to show, '' = all
let session = null;  // { mode, practice, queue: [id], done, shown, typed }

// ---------- Small DOM helpers ----------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (typeof v === 'boolean') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let noticeTimer;
function say(text) {
  notice.textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 6000);
}

const plural = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function go(next) {
  view = next;
  session = null;
  render();
}

function render() {
  document.querySelectorAll('nav button').forEach((b) => {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  const page = session ? sessionView : { today: todayView, words: wordsView, import: importView }[view];
  main.replaceChildren(...page().filter(Boolean));
  const focus = main.querySelector('[data-focus]');
  if (focus) focus.focus();
}

// ---------- Today ----------
function todayView() {
  if (!state.cards.length) {
    return [
      h('h1', {}, 'Start with your word list'),
      h('p', { class: 'muted' }, 'Import the words you are learning and your first recap will be ready.'),
      h('button', { class: 'primary', onclick: () => go('import') }, 'Import words'),
    ];
  }
  const { review, fresh } = Core.dueToday(state.cards, today(), state.newPerDay);
  const ids = [...shuffle(review), ...fresh].map((c) => c.id);
  const newPerDay = h('input', {
    type: 'number', min: '0', max: '999', value: String(state.newPerDay),
    onchange: (e) => {
      state.newPerDay = Math.min(999, Math.max(0, Math.round(Number(e.target.value) || 0)));
      save();
      render();
    },
  });
  return [
    h('h1', {}, ids.length ? `${plural(ids.length, 'word')} to recap` : 'All caught up for today'),
    h('p', { class: 'muted' }, ids.length
      ? `${review.length} due for review, ${fresh.length} new.`
      : 'Come back tomorrow, or practise any words from the Words page.'),
    ids.length > 0 && h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => start('cards', ids) }, 'Flashcards'),
      h('button', { class: 'primary', onclick: () => start('type', ids) }, 'Type the word')),
    h('div', { class: 'row' },
      h('button', { onclick: () => { range = 1; go('words'); } }, "Read today's words"),
      h('button', { onclick: () => { range = 7; go('words'); } }, "Read this week's words")),
    h('div', { class: 'row' }, h('label', {}, 'New words per day', newPerDay)),
  ];
}

// ---------- Recap session ----------
function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function start(mode, ids, practice = false) {
  session = { mode, practice, queue: [...ids], done: 0, shown: false, typed: '' };
  render();
}

function answer(grade) {
  const id = session.queue.shift();
  if (!session.practice) {
    state.cards = state.cards.map((c) => (c.id === id ? Core.schedule(c, grade, today()) : c));
    save();
  }
  if (grade === 'again') session.queue.push(id);
  else session.done++;
  session.shown = false;
  session.typed = '';
  render();
}

function sessionView() {
  // Words may have been deleted in another tab.
  session.queue = session.queue.filter((id) => state.cards.some((c) => c.id === id));
  if (!session.queue.length) {
    return [
      h('h1', {}, 'Recap finished'),
      h('p', { class: 'muted' }, `You went through ${plural(session.done, 'word')}.`),
      h('button', { class: 'primary', 'data-focus': '', onclick: () => go(view) }, 'Done'),
    ];
  }
  const card = state.cards.find((c) => c.id === session.queue[0]);
  return [
    h('div', { class: 'row' },
      h('span', { class: 'muted' }, `${session.queue.length} left${session.practice ? ' (practice, schedule unchanged)' : ''}`),
      h('button', { class: 'quiet', onclick: () => go(view) }, 'Stop')),
    ...(session.mode === 'cards' ? flashcard(card) : typing(card)),
  ];
}

const example = (card) => (card.example ? h('p', { class: 'example', dir: 'auto' }, card.example) : null);
const categoryLabel = (card) => (card.category ? h('p', { class: 'category', dir: 'auto' }, card.category) : null);

function flashcard(card) {
  const face = h('div', { class: 'card' },
    categoryLabel(card),
    h('p', { class: 'prompt', dir: 'auto' }, card.word),
    session.shown && h('p', { class: 'answer', dir: 'auto' }, card.meaning),
    session.shown && example(card));
  if (!session.shown) {
    return [face, h('button', {
      class: 'primary', 'data-focus': '', onclick: () => { session.shown = true; render(); },
    }, 'Show meaning')];
  }
  const grade = (name, label) => {
    const days = Core.nextInterval(card, name);
    return h('button', {
      'data-grade': name, ...(name === 'good' ? { 'data-focus': '' } : {}), onclick: () => answer(name),
    }, label, session.practice ? null : h('small', {}, days ? plural(days, 'day') : 'soon'));
  };
  return [face,
    h('div', { class: 'grades' },
      grade('again', 'Again'), grade('hard', 'Hard'), grade('good', 'Good'), grade('easy', 'Easy')),
    h('p', { class: 'muted' }, 'Keys 1 to 4 also work.')];
}

function typing(card) {
  if (!session.shown) {
    const input = h('input', {
      type: 'text', 'aria-label': 'The word', dir: 'auto', 'data-focus': '',
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    });
    const check = (e) => {
      e.preventDefault();
      session.typed = input.value;
      session.shown = true;
      render();
    };
    return [h('div', { class: 'card' },
      categoryLabel(card),
      h('p', { class: 'prompt', dir: 'auto' }, card.meaning),
      h('form', { onsubmit: check }, input, h('div', { class: 'row' }, h('button', { class: 'primary' }, 'Check'))))];
  }
  const correct = Core.isCorrect(session.typed, card.word);
  return [
    h('div', { class: 'card' },
      categoryLabel(card),
      h('p', { class: 'prompt', dir: 'auto' }, card.word),
      h('p', { class: `answer ${correct ? 'right' : 'wrong'}` },
        correct ? 'Correct' : session.typed.trim() ? `You typed: ${session.typed}` : 'No answer given'),
      h('p', { class: 'answer', dir: 'auto' }, card.meaning),
      example(card)),
    h('div', { class: 'row' },
      h('button', { class: 'primary', 'data-focus': '', onclick: () => answer(correct ? 'good' : 'again') }, 'Next'),
      !correct && h('button', { onclick: () => answer('good') }, 'Count as correct')),
  ];
}

document.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const grade = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[e.key];
  if (grade && main.querySelector('[data-grade]')) answer(grade);
});

// ---------- Words ----------
function wordsView() {
  const categories = [...new Set(state.cards.flatMap(Core.categoriesOf))].sort((a, b) => a.localeCompare(b));
  if (!categories.includes(category)) category = '';
  const inRange = (range ? Core.addedWithin(state.cards, today(), range) : state.cards)
    .filter((c) => !category || Core.categoriesOf(c).includes(category));
  const picker = categories.length > 0 && h('select', {
    'aria-label': 'Category', onchange: (e) => { category = e.target.value; render(); },
  }, h('option', { value: '' }, 'All categories'),
  categories.map((name) => h('option', { value: name, selected: name === category }, name)));
  const list = h('ul', { class: 'list' });
  const empty = h('p', { class: 'muted' });
  const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search words', oninput: fill });

  function fill() {
    const q = Core.normalize(search.value);
    const found = inRange.filter((c) => !q || Core.normalize(`${c.word} ${c.meaning}`).includes(q))
      .sort((a, b) => b.added.localeCompare(a.added));
    empty.textContent = found.length ? '' : q ? 'No words match your search.' : 'No words were added in this period.';
    list.replaceChildren(...found.map((c) => h('li', {},
      h('div', {},
        h('p', { dir: 'auto' }, h('strong', {}, c.word)),
        h('p', { dir: 'auto' }, c.meaning),
        c.example ? h('p', { class: 'muted', dir: 'auto' }, c.example) : null,
        h('p', { class: 'muted' }, h('small', {}, `${c.category ? `${c.category}. ` : ''}Added ${c.added}, ${c.introduced ? `next recap ${c.due}` : 'not started'}`))),
      h('button', { class: 'quiet', 'aria-label': `Delete ${c.word}`, onclick: () => remove(c) }, 'Delete'))));
  }
  fill();

  const tab = (days, label) => h('button', {
    'aria-pressed': String(range === days), onclick: () => { range = days; render(); },
  }, label);
  const practise = (mode) => start(mode, shuffle(inRange).map((c) => c.id), true);
  return [
    h('h1', {}, plural(inRange.length, 'word')),
    h('div', { class: 'row' }, tab(1, 'Today'), tab(7, 'Last 7 days'), tab(0, 'All'), picker, search),
    h('div', { class: 'row' },
      h('button', { disabled: !inRange.length, onclick: () => practise('cards') }, 'Practise with flashcards'),
      h('button', { disabled: !inRange.length, onclick: () => practise('type') }, 'Practise by typing')),
    empty, list,
  ];
}

function remove(card) {
  if (!confirm(`Delete "${card.word}" and its progress?`)) return;
  state.cards = state.cards.filter((c) => c.id !== card.id);
  save();
  render();
}

// ---------- Import ----------
async function readList(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03) {
    const book = await Xlsx.read(bytes);
    if (book.otherSheets) say(`Read the sheet "${book.sheet}" only. This file has ${plural(book.otherSheets, 'other sheet')}.`);
    return { text: Xlsx.toText(book.rows), format: 'tab' };
  }
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('This is an old .xls or password-protected file. Save it as a normal .xlsx and try again.');
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), format: 'auto' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), format: 'auto' };
  } catch {
    throw new Error('This file is not saved as UTF-8. Save it as "CSV UTF-8", or copy the words and paste them here.');
  }
}

function importView() {
  const text = h('textarea', {
    id: 'list', dir: 'auto', spellcheck: 'false', oninput: preview,
    placeholder: 'abate - to become less strong\nzeal - great enthusiasm',
  });
  const formats = [
    ['auto', 'Detect automatically'], ['dash', 'word - meaning'], ['colon', 'word: meaning'],
    ['equals', 'word = meaning'], ['tab', 'Tabs (pasted from Excel)'], ['comma', 'Commas'], ['semicolon', 'Semicolons'],
  ];
  const separator = h('select', { onchange: preview }, formats.map(([value, label]) => h('option', { value }, label)));
  const swap = h('input', { type: 'checkbox', onchange: preview });
  const date = h('input', { type: 'date', value: today(), max: today() });
  const file = h('input', {
    type: 'file', accept: '.xlsx,.xls,.csv,.tsv,.txt,.md', 'aria-label': 'Choose a list file',
    onchange: async () => {
      if (!file.files[0]) return;
      try {
        const list = await readList(file.files[0]);
        text.value = list.text;
        separator.value = list.format;
        preview();
      } catch (e) { say(e.message); }
      file.value = '';
    },
  });
  const result = h('div');
  const button = h('button', { class: 'primary', disabled: true, onclick: commit }, 'Import');
  const parse = () => Core.parseList(text.value, { separator: separator.value, swap: swap.checked });

  function preview() {
    const { entries, skipped } = parse();
    button.disabled = !entries.length;
    button.textContent = entries.length ? `Import ${plural(entries.length, 'line')}` : 'Import';
    if (!text.value.trim()) { result.replaceChildren(); return; }
    const more = skipped.length > 3 ? ' ...' : '';
    result.replaceChildren(...[
      h('h2', {}, 'Preview'),
      h('ul', { class: 'list' }, entries.slice(0, 5).map((e) => h('li', {}, h('div', {},
        h('p', { dir: 'auto' }, h('strong', {}, e.word)),
        h('p', { dir: 'auto' }, e.meaning),
        e.example ? h('p', { class: 'muted', dir: 'auto' }, e.example) : null,
        e.category ? h('p', { class: 'muted' }, h('small', {}, `Category: ${e.category}`)) : null)))),
      entries.length > 5 && h('p', { class: 'muted' }, `and ${entries.length - 5} more`),
      skipped.length > 0 && h('p', { class: 'wrong' },
        `Skipping ${plural(skipped.length, 'line')} without both a word and a meaning: ${skipped.slice(0, 3).join(' | ')}${more}`),
    ].filter(Boolean));
  }

  async function commit() {
    const day = Core.isDay(date.value) && date.value <= today() ? date.value : today();
    const merged = Core.mergeEntries(state.cards, parse().entries, day);
    const before = state.cards;
    state.cards = merged.cards;
    button.disabled = true;
    if (!await save()) {
      if (state.cards === merged.cards) state.cards = before;
      button.disabled = false;
      return;
    }
    go('today');
    say(`${plural(merged.added, 'word')} added, ${merged.updated} updated.`);
  }

  return [
    h('h1', {}, 'Import words'),
    h('p', { class: 'muted' }, 'Choose an Excel or CSV file with the columns category, word, definition and example, or paste a list. Importing a longer version of the same list is fine: words you already have keep their progress.'),
    h('label', { for: 'list' }, 'Your list'), text,
    h('div', { class: 'row' }, file),
    h('div', { class: 'row' },
      h('label', {}, 'Format', separator), h('label', {}, 'Learned on', date), h('label', {}, swap, 'Meaning comes first')),
    result,
    h('div', { class: 'row' }, button),
    h('h2', {}, 'Backup'),
    h('p', { class: 'muted' }, 'Download a backup now and then, or to move to another device.'),
    h('div', { class: 'row' },
      h('button', { disabled: !state.cards.length, onclick: download }, 'Download backup'),
      h('label', {}, 'Restore', h('input', { type: 'file', accept: '.json', onchange: restore }))),
  ];
}

const download = () => downloadText(JSON.stringify(state, null, 2), `vocabrecap-${today()}.json`);

function downloadText(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function restore(e) {
  const file = e.target.files[0];
  if (!file) return;
  let backup = null;
  try { backup = JSON.parse(await file.text()); } catch { /* reported below */ }
  e.target.value = '';
  if (!Core.validState(backup)) { say('That file is not a VocabRecap backup.'); return; }
  if (state.cards.length && !confirm(`Replace your ${plural(state.cards.length, 'word')} with the ${plural(backup.cards.length, 'word')} in this backup?`)) return;
  const before = state;
  state = backup;
  if (!await save()) {
    if (state === backup) state = before;
    return;
  }
  go('today');
  say(`${plural(backup.cards.length, 'word')} restored.`);
}

// ---------- Start ----------
// Opened as a file there is no server. Words saved by the earlier version are still in this browser.
function fileView() {
  const old = localStorage.getItem(KEY);
  return [
    h('h1', {}, 'Start the VocabRecap server'),
    h('p', {}, 'Words are now saved in an SQLite database. Run "node server.js" in the app folder, then open ',
      h('a', { href: 'http://localhost:3210' }, 'http://localhost:3210'), '.'),
    old && h('p', {}, 'This browser still holds words from the earlier version. Download them here, then use Restore on the Import page at the new address.'),
    old && h('button', { class: 'primary', onclick: () => downloadText(old, 'vocabrecap-old-words.json') }, 'Download old words'),
  ];
}

function loginView() {
  const input = h('input', { type: 'password', 'aria-label': 'Password', autocomplete: 'current-password', 'data-focus': '' });
  const submit = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value }),
      });
      if (res.ok) location.reload();
      else say(res.status === 401 ? 'Wrong password.' : 'Could not sign in. Check the server settings.');
    } catch { say('Could not sign in. Check your connection.'); }
  };
  return [h('h1', {}, 'Sign in'),
    h('form', { class: 'row', onsubmit: submit }, input, h('button', { class: 'primary' }, 'Sign in'))];
}

async function begin() {
  if (location.protocol === 'file:') { main.replaceChildren(...fileView().filter(Boolean)); return; }
  try {
    adopt(await fetchState());
  } catch (e) {
    if (e instanceof SignedOut) {
      main.replaceChildren(...loginView());
      main.querySelector('[data-focus]').focus();
      return;
    }
    main.replaceChildren(h('h1', {}, 'Could not load your words'),
      h('p', {}, 'Check your connection or the VocabRecap server, then reload this page.'));
    return;
  }
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

  // Pick up changes from another tab or device, unless this one has changes of its own to save.
  const refresh = () => {
    queue = queue.then(async () => {
      if (pending || failed) return;
      try {
        const data = await fetchState();
        if (pending || data.revision === revision) return;
        adopt(data);
        renderIfIdle();
      } catch { /* the next save reports it */ }
    });
  };
  channel.addEventListener('message', refresh);

  // Refresh counts when the app is left open overnight.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!session && view === 'today') render();
    refresh();
  });

  addEventListener('beforeunload', (e) => { if (pending || failed) e.preventDefault(); });
  render();
}

begin();
