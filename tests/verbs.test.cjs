const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/verbs.json'), 'utf8'));

test('verb data has unique identifiers and valid person slots', () => {
  assert.equal(data.verbs.length, 264);
  assert.deepEqual(data.person_order, ['1sg', '2sg', '3sg', '1pl', '2pl', '3pl']);
  for (const key of ['id', 'lemma']) {
    assert.equal(new Set(data.verbs.map(v => v[key])).size, data.verbs.length);
  }
  for (const verb of data.verbs) {
    assert.match(verb.id, /^[a-z0-9_]+$/);
    assert.ok(verb.translation_ru.trim());
    assert.ok(['A', 'B1', 'B2', 'irregular'].includes(verb.omada));
    for (const [tense, slots] of Object.entries(verb.forms)) {
      assert.ok(['present', 'imperfect', 'aorist', 'future'].includes(tense));
      assert.equal(slots.length, 6, `${verb.lemma}: ${tense}`);
      assert.ok(slots.some(variants => variants.length));
      for (const [i, variants] of slots.entries()) {
        assert.ok(Array.isArray(variants));
        if (!variants.length) assert.ok(verb.lemma === 'συμβαίνω' && [0, 1, 3, 4].includes(i));
        assert.equal(new Set(variants).size, variants.length);
        for (const form of variants) {
          assert.equal(typeof form, 'string');
          assert.ok(form.trim());
          assert.equal(form, form.normalize('NFC'));
          if (tense === 'future') assert.ok(form.startsWith('θα '));
        }
      }
    }
  }
});

// Run the actual application script with a small DOM substitute.
function app(verb) {
  const elements = new Map();
  function element() {
    const classes = new Set();
    return {
      children: [], dataset: {}, hidden: false, disabled: false,
      classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
      setAttribute() {}, addEventListener() {}, focus() {},
      append(child) { child.parent = this; this.children.push(child); },
      remove() { this.parent.children = this.parent.children.filter(c => c !== this); },
      querySelectorAll() { return this.children; }
    };
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    createElement: element,
    querySelectorAll: () => [],
    querySelector: () => element()
  };
  const context = vm.createContext({ document, fetch: async () => ({ ok: true, json: async () => ({ ...data, verbs: [verb] }) }) });
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInContext(script.replace(/\s*loadVerbs\(\);\s*$/, ''), context);
  return { context, elements, document };
}

for (const [lemma, count] of [['συμβαίνω', 2], ['γίνομαι', 6]]) {
  test(`${lemma}: load, match ${count} pairs, restart and advance`, async () => {
    const verb = data.verbs.find(v => v.lemma === lemma);
    // Exercise every tense, including the sparse past and future forms.
    for (const [tense, forms] of Object.entries(verb.forms)) {
      const { context, document } = app({ ...verb, forms: { [tense]: forms } });
      await vm.runInContext('loadVerbs()', context);
      const get = id => document.getElementById(id);
      assert.equal(get('pronouns').children.length, count);
      assert.equal(get('forms').children.length, count);
      assert.equal(get('progress').textContent, `0 / ${count}`);
      for (const pronoun of get('pronouns').children) {
        const form = get('forms').children.find(c => !c.disabled && c.dataset.answer === pronoun.dataset.answer);
        context.pronounCard = pronoun;
        context.formCard = form;
        vm.runInContext("select(pronounCard, 'pronouns'); select(formCard, 'forms')", context);
      }
      assert.equal(get('progress').textContent, `${count} / ${count}`);
      assert.equal(get('next').hidden, false);
      assert.equal(get('restart').hidden, true);
      vm.runInContext('start()', context);
      assert.equal(get('progress').textContent, `0 / ${count}`);
      assert.equal(get('next').hidden, true);
      assert.ok(get('forms').children.every(c => !c.disabled));
      vm.runInContext('nextExercise()', context);
      assert.equal(get('pronouns').children.length, count);
    }
  });
}
