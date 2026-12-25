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
    assert.ok(['A', 'B1', 'B2', 'PA', 'PB1', 'PB2', 'PB3', 'PB4', 'SPECIAL'].includes(verb.omada));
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

// Check every available person against a complete present-tense model.
// A variant in a slot is sufficient: some entries retain forms from another model.
test('every verb matches exactly one present-tense group', () => {
  const special = new Set(['eimai', 'lego', 'pigaino', 'akouo', 'troo', 'klaio', 'kaio']);
  const models = {
    A: ['ω', 'εις', 'ει', '(ουμε|ομε)', 'ετε', '(ουν|ουνε)'],
    B1: ['(αω|ω)', 'ας', '(αει|α)', '(αμε|ουμε)', 'ατε', '(αν|ανε|ουν|ουνε)'],
    B2: ['ω', 'εις', 'ει', 'ουμε', 'ειτε', '(ουν|ουνε)'],
    PA: ['ομαι', 'εσαι', 'εται', 'ομαστε', '(εστε|οσαστε)', 'ονται'],
    PB1: ['ιεμαι', 'ιεσαι', 'ιεται', 'ιομαστε', '(ιεστε|ιοσαστε)', '(ιουνται|ιονται)'],
    PB2: ['ουμαι', 'εισαι', 'ειται', 'ουμαστε', 'ειστε', 'ουνται'],
    PB3: ['αμαι', 'ασαι', 'αται', '(ομαστε|ουμαστε)', '(αστε|οσαστε)', '(ουνται|ονται)'],
    PB4: ['ωμαι', 'ασαι', 'αται', 'ομαστε', 'αστε', 'ωνται']
  };
  const plain = form => form.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const verb of data.verbs) {
    const matches = special.has(verb.id) ? ['SPECIAL'] : Object.entries(models)
      .filter(([group]) => group !== 'B2' || verb.forms.present[2].some(form => /εί$/.test(form) || form === 'ζει'))
      .filter(([, endings]) => verb.forms.present.every((variants, i) =>
        !variants.length || variants.some(form => new RegExp(endings[i] + '$').test(plain(form)))))
      .map(([group]) => group);
    assert.deepEqual(matches, [verb.omada], verb.lemma);
  }
  assert.deepEqual([...special].sort(), data.verbs.filter(v => v.omada === 'SPECIAL').map(v => v.id).sort());
});

// Run the actual application script with a small DOM substitute.
function app(verb) {
  const elements = new Map();
  const timers = new Map();
  let timerId = 0;
  function element() {
    const classes = new Set();
    return {
      children: [], dataset: {}, style: {}, hidden: false, disabled: false,
      classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
      setAttribute() {}, addEventListener() {}, focus() {},
      replaceChildren() { this.children = []; },
      getBoundingClientRect() { return { left: 0, right: 100, top: 0, height: 68 }; },
      append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } },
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
    createElementNS: element,
    querySelectorAll: selector => {
      const name = selector.includes('name="group"') ? 'group' : selector.includes('name="tense"') ? 'tense' : null;
      if (!name) return [];
      return [...elements.values()].flatMap(el => el.children).flatMap(el => el.children)
        .filter(el => el.name === name && el.checked);
    },
    querySelector: () => element()
  };
  const context = vm.createContext({ document,
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    ResizeObserver: class { observe() {} }, fetch: async () => ({ ok: true, json: async () => ({ ...data, verbs: [verb] }) }) });
  const html = fs.readFileSync(path.join(root, 'conjugations.html'), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInContext(script.replace(/\s*loadVerbs\(\);\s*$/, ''), context);
  return { context, elements, document, timers };
}

for (const [lemma, count] of [['συμβαίνω', 2], ['γίνομαι', 6]]) {
  test(`${lemma}: load, match ${count} pairs, restart and advance`, async () => {
    const verb = data.verbs.find(v => v.lemma === lemma);
    // Exercise every tense, including the sparse past and future forms.
    for (const [tense, forms] of Object.entries(verb.forms)) {
      const { context, document, timers } = app({ ...verb, forms: { [tense]: forms } });
      await vm.runInContext('loadVerbs()', context);
      vm.runInContext(`document.querySelectorAll('input[name="group"]:checked');
        for (const id of ['group-choices', 'tense-choices']) {
          for (const label of document.getElementById(id).children) label.children[0].checked = true;
        }
        updateSelection(); nextExercise();`, context);
      const get = id => document.getElementById(id);
      assert.equal(get('pronouns').children.length, count);
      assert.equal(get('forms').children.length, count);
      assert.equal(get('progress').textContent, `0 / ${count}`);
      assert.equal(get('connections').children.length, 0);
      context.pronounCard = get('pronouns').children[0];
      context.formCard = get('forms').children.find(c => c.dataset.answer !== context.pronounCard.dataset.answer);
      vm.runInContext("select(pronounCard, 'pronouns'); select(formCard, 'forms')", context);
      assert.equal(get('connections').children.length, 0);
      for (const pronoun of get('pronouns').children) {
        const form = get('forms').children.find(c => !c.disabled && c.dataset.answer === pronoun.dataset.answer);
        context.pronounCard = pronoun;
        context.formCard = form;
        vm.runInContext("select(pronounCard, 'pronouns'); select(formCard, 'forms')", context);
      }
      assert.equal(get('progress').textContent, `${count} / ${count}`);
      assert.equal(get('connections').children.length, count);
      assert.equal(get('next').hidden, false);
      assert.equal(get('restart').hidden, true);
      assert.equal(timers.size, 1);
      for (const callback of timers.values()) callback();
      const standardPronouns = ['εγώ', 'εσύ', 'αυτός / αυτή / αυτό', 'εμείς', 'εσείς', 'αυτοί / αυτές / αυτά'];
      const orderedPronouns = [...get('pronouns').children].sort((a, b) => a.style.order - b.style.order);
      const orderedForms = [...get('forms').children].sort((a, b) => a.style.order - b.style.order);
      assert.deepEqual(orderedPronouns.map(c => c.textContent), standardPronouns.filter((_, i) => forms[i].length));
      assert.deepEqual(orderedForms.map(c => c.textContent), orderedPronouns.map(c => c.dataset.answer));
      assert.equal(get('connections').children.length, count);
      assert.ok(orderedForms.every(c => c.disabled));
      vm.runInContext('start()', context);
      assert.equal(timers.size, 0);
      assert.equal(get('connections').children.length, 0);
      assert.equal(get('progress').textContent, `0 / ${count}`);
      assert.equal(get('next').hidden, true);
      assert.ok(get('forms').children.every(c => !c.disabled));
      vm.runInContext('nextExercise()', context);
      assert.equal(get('pronouns').children.length, count);
    }
  });
}


test('setup waits for start and filters groups and available tenses', async () => {
  const { context, document } = app(data.verbs[0]);
  await vm.runInContext('loadVerbs()', context);
  assert.equal(document.getElementById('pronouns').children.length, 0);
  const groups = document.getElementById('group-choices').children.map(label => label.children[0]);
  const tenses = document.getElementById('tense-choices').children.map(label => label.children[0]);
  assert.equal(groups.length, 6);
  assert.deepEqual(groups.filter(input => input.checked).map(input => input.value), ['A']);
  assert.deepEqual(tenses.filter(input => input.checked).map(input => input.value), ['present']);
  assert.equal(tenses.length, 4);
  for (const input of groups) input.checked = false;
  vm.runInContext('updateSelection()', context);
  assert.equal(document.getElementById('begin').disabled, true);
  groups.find(input => input.value === 'SPECIAL').checked = true;
  for (const input of tenses) input.checked = input.value === 'aorist';
  vm.runInContext('updateSelection()', context);
  assert.equal(document.getElementById('begin').disabled, true);
  tenses.find(input => input.value === 'present').checked = true;
  vm.runInContext('updateSelection(); nextExercise()', context);
  assert.equal(document.getElementById('begin').disabled, false);
  assert.equal(document.getElementById('verb').textContent, 'είμαι');
  assert.equal(document.getElementById('tense').textContent, 'Настоящее · Ενεστώτας');
});


test('PB checkbox includes each PB subgroup', async () => {
  for (const group of ['PB1', 'PB2', 'PB3', 'PB4']) {
    const verb = data.verbs.find(verb => verb.omada === group);
    const { context, document } = app(verb);
    await vm.runInContext('loadVerbs()', context);
    for (const label of document.getElementById('group-choices').children) {
      label.children[0].checked = label.children[0].value === 'PB';
    }
    vm.runInContext('updateSelection(); nextExercise()', context);
    assert.equal(document.getElementById('begin').disabled, false);
    assert.equal(document.getElementById('verb').textContent, verb.lemma);
  }
});
