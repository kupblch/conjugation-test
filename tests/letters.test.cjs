const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const data = require('../data/a2-spelling-words.json');
const script = fs.readFileSync(path.join(root, 'letters.js'), 'utf8');
const document = {
  addEventListener() {},
  getElementById: () => ({ addEventListener() {} }),
};
const context = vm.createContext({ document, data });
vm.runInContext(script.replace(/\nloadWords\(\);\s*$/, ''), context);
const cards = vm.runInContext('buildCards(data)', context);

test('spelling cards offer exactly one letter pair', () => {
  assert.deepEqual(data.spelling_options, { i: ['η', 'ι'], o: ['ο', 'ω'] });
  const identities = new Set();
  for (const card of cards) {
    const identity = card.word + ':' + card.group;
    assert.ok(!identities.has(identity), identity);
    identities.add(identity);
    const plain = card.word.normalize('NFD').replaceAll('\u0301', '').normalize('NFC');
    assert.ok(card.spelling_slots.length > 0, identity);
    for (const slot of card.spelling_slots) {
      assert.equal(slot.group, card.group, identity);
      assert.ok(data.spelling_options[card.group].includes(slot.answer), identity);
      assert.equal(plain[slot.start], slot.answer, identity);
    }
  }
  for (const { words } of data.topics) {
    for (const word of words) {
      for (const group of new Set(word.spelling_slots.map(slot => slot.group))) {
        assert.ok(identities.has(word.word + ':' + group));
      }
    }
  }
});

test('one word can yield two cards with separate gaps and the same stress and article', () => {
  const variants = cards.filter(card => card.word === 'δήμος');
  assert.equal(variants.length, 2);
  assert.equal(variants.find(card => card.group === 'i').spelling_slots[0].answer, 'η');
  assert.equal(variants.find(card => card.group === 'o').spelling_slots[0].answer, 'ο');
  assert.ok(variants.every(card => card.stress_index === 1 && card.articles.includes('ο')));
  assert.ok(!cards.some(card => card.word === 'στοιχεία'));
});
