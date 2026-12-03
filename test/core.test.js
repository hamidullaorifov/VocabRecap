const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');

const pairs = (text, o) => C.parseList(text, o).entries.map((e) => [e.word, e.meaning, e.example]);
const entry = (word, meaning = 'm') => ({ word, meaning, example: '', date: '' });

test('reads note-style lists, with commas and list markers', () => {
  assert.deepEqual(pairs('1. abate - to lessen, reduce\n2. well-known – famous'),
    [['abate', 'to lessen, reduce', ''], ['well-known', 'famous', '']]);
  assert.deepEqual(pairs('abate: lessen\nzeal: passion'), [['abate', 'lessen', ''], ['zeal', 'passion', '']]);
});

test('reads quoted CSV, BOM and CRLF', () => {
  assert.deepEqual(pairs('﻿abate,"to lessen, ""reduce""",The storm abated\r\nzeal,passion,\r\n'),
    [['abate', 'to lessen, "reduce"', 'The storm abated'], ['zeal', 'passion', '']]);
});

test('uses headers in any order and ISO dates', () => {
  const { entries } = C.parseList('Date,Definition,Word\n2026-11-30,to lessen - reduce,abate\n30/11/26,passion,zeal');
  assert.deepEqual(entries.map((e) => [e.word, e.meaning, e.date]),
    [['abate', 'to lessen - reduce', '2026-11-30'], ['zeal', 'passion', '']]);
});

test('reads cells pasted from Excel, ignoring a row-number column', () => {
  assert.deepEqual(pairs('1\tabate\tlessen\n2\tzeal\tpassion'), [['abate', 'lessen', ''], ['zeal', 'passion', '']]);
});

test('reads category, word, definition, example with or without a header or title', () => {
  const row = 'Weather,abate,"to lessen, reduce",The storm abated.';
  const expected = [{ category: 'Weather', word: 'abate', meaning: 'to lessen, reduce', example: 'The storm abated.', date: '' }];
  for (const top of ['', 'Category,Word,Definition,Example\n', 'My words,,,\nCategory,Word,Definition,Example\n']) {
    assert.deepEqual(C.parseList(top + row).entries, expected);
  }
});

test('a word in two categories keeps both, and older cards gain a category', () => {
  const rows = C.parseList('Category,Word,Definition,Example\nnoun,run,a jog,A long run.\nverb,run,to move fast,I run.').entries;
  const [card] = C.mergeEntries([], rows, '2026-12-02').cards;
  assert.deepEqual(C.categoriesOf(card), ['noun', 'verb']);
  assert.equal(card.example, 'A long run.\nI run.');
  const old = { ...card, introduced: '2026-12-01', due: '2026-12-05' };
  delete old.category;
  const merged = C.mergeEntries([old], rows, '2026-12-02');
  assert.deepEqual([merged.updated, merged.cards[0].category, merged.cards[0].due], [1, 'noun; verb', '2026-12-05']);
});

test('typed answers may use any form of dictionary notation', () => {
  const right = [
    ['Set off', 'set out/off'], ['set out/off', 'set out/off'], ['turn left', 'go/turn/etc left'],
    ['at speed', 'at (high/full/etc) speed'], ['at full speed', 'at (high/full/etc) speed'],
    ['do something by accident', 'do sth by accident'], ['keen on doing', 'keen on sth/sb/doing'],
    ['write to someone', 'write (sth) (to sb)'], ['go on a tour around somewhere', 'go on/take a tour of/(a)round somewhere'],
  ];
  const wrong = [
    ['set', 'set out/off'], ['etc left', 'go/turn/etc left'], ['', '(to)'], ['left', 'go/turn/etc left'],
    ['keen to do', 'keen on sth/sb/doing'], ['do by accident', 'do sth by accident'],
  ];
  for (const [typed, word] of right) assert.equal(C.isCorrect(typed, word), true, `${typed} | ${word}`);
  for (const [typed, word] of wrong) assert.equal(C.isCorrect(typed, word), false, `${typed} | ${word}`);
  assert.equal(C.isCorrect('x', '(a/b) '.repeat(40)), false); // stays fast on extreme input
});

test('swaps columns and reports lines without a meaning', () => {
  assert.deepEqual(pairs('lessen - abate', { swap: true }), [['abate', 'lessen', '']]);
  assert.deepEqual(C.parseList('abate - lessen\nUnit 4').skipped, ['Unit 4']);
  assert.deepEqual(C.parseList('').entries, []);
});

test('re-importing keeps progress, updates meanings and joins repeats', () => {
  const first = C.mergeEntries([], [entry('Bank', 'money place'), entry('bank', 'river side')], '2026-12-01');
  assert.equal(first.added, 1);
  assert.equal(first.cards[0].meaning, 'money place; river side');
  const studied = [C.schedule(first.cards[0], 'good', '2026-12-01')];
  const second = C.mergeEntries(studied, [entry('bank', 'shore'), entry('zeal', 'passion')], '2026-12-02');
  assert.deepEqual([second.added, second.updated], [1, 1]);
  assert.equal(second.cards[0].meaning, 'shore');
  assert.equal(second.cards[0].due, '2026-12-02');
  assert.equal(second.cards[0].added, '2026-12-01');
});

test('intervals grow, order by grade, and reset on a miss', () => {
  let card = C.mergeEntries([], [entry('a')], '2026-12-31').cards[0];
  card = C.schedule(card, 'good', '2026-12-31');
  assert.equal(card.due, '2027-01-01');
  for (let i = 0; i < 4; i++) {
    const [h, g, e] = ['hard', 'good', 'easy'].map((x) => C.nextInterval(card, x));
    assert.ok(card.interval < h && h < g && g < e);
    card = C.schedule(card, 'good', card.due);
  }
  const missed = C.schedule(card, 'again', card.due);
  assert.deepEqual([missed.interval, missed.due, missed.ease], [0, card.due, 2.3]);
  assert.equal(C.schedule(missed, 'again', card.due).ease, 2.3);
});

test('new words are capped per day, and due reviews are not', () => {
  const { cards } = C.mergeEntries([], ['a', 'b', 'c', 'd'].map((w) => entry(w)), '2026-12-02');
  assert.equal(C.dueToday(cards, '2026-12-02', 2).fresh.length, 2);
  cards[0] = C.schedule(cards[0], 'again', '2026-12-02');
  const due = C.dueToday(cards, '2026-12-02', 2);
  assert.deepEqual([due.review.length, due.fresh.length], [1, 1]);
});

test('week review covers seven days; answers ignore case and apostrophe style', () => {
  const cards = ['2026-12-02', '2026-11-26', '2026-11-25'].map((added) => ({ added }));
  assert.equal(C.addedWithin(cards, '2026-12-02', 7).length, 2);
  assert.equal(C.normalize('  Oʻzbek  Tili '), C.normalize("o'zbek tili"));
});
