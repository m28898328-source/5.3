// Logic test for the stripMarks option of CTCRunner.encodeText (experiment for stage D).
// It checks the label bookkeeping only. It is NOT evidence of alignment accuracy.
const assert = require('assert');
const R = require('../www/js/ctc-runner.js');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log('✔ ' + name); pass++; } catch (e) { console.log('✘ ' + name + ' :: ' + e.message); fail++; }
}

// small vocabulary: base letters, harakat and the word delimiter
const vocab = { '<pad>': 0, '|': 4, 'ق': 5, 'ل': 6, 'ه': 9, 'و': 10, 'ْ': 7, 'ُ': 8, 'َ': 11 };
const text = 'قُلْ هُوَ';

t('default (no option) keeps every vocabulary mark as before', () => {
  const e = R.encodeText(text, vocab);
  // ق ُ ل ْ | ه ُ و َ  -> 4 + 1 delimiter + 4 = 9 labels
  assert.strictEqual(e.labels.length, 9);
});

t('stripMarks removes combining marks and keeps base letters in order', () => {
  const e = R.encodeText(text, vocab, { stripMarks: true });
  assert.deepStrictEqual(e.words.map(w => w.kept), ['قل', 'هو']);
});

t('stripMarks keeps the word ids aligned to the words (no shift, no new word)', () => {
  const e = R.encodeText(text, vocab, { stripMarks: true });
  assert.strictEqual(e.words.length, 2);
  const ids = new Set(e.wordIds.filter(x => x >= 0));
  assert.deepStrictEqual([...ids].sort(), [0, 1]);
});

t('stripMarks produces fewer labels than the default and never more', () => {
  const full = R.encodeText(text, vocab);
  const base = R.encodeText(text, vocab, { stripMarks: true });
  assert.ok(base.labels.length < full.labels.length);
  // ق ل | ه و -> 5 labels
  assert.strictEqual(base.labels.length, 5);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
