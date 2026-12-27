'use strict';

const reviewGap = 3;
const vowels = new Set('αεηιουωϊϋ');

const ui = {};
for (const name of [
  'loading', 'load-status', 'retry', 'exercise', 'count', 'review', 'progress',
  'step-spelling', 'step-stress', 'step-article', 'topic', 'instruction', 'word',
  'choices', 'options-label', 'options', 'message', 'translation', 'next',
  'summary', 'summary-title', 'total', 'first-try', 'repeated', 'restart',
]) {
  ui[name] = document.getElementById('letters-' + name);
}

let bank;
let spellingOptions;
let articleOptions;
let queue;
let position;
let sessionLength;
let firstTry;
let repeated;
let entry;
let phase;
let plainWord;
let values;
let wrongStress;
let wrongArticle;
let chosenArticle;
let hadError;

function clearTonos(word) {
  return word.normalize('NFD').replaceAll('\u0301', '').normalize('NFC');
}

function markTonos(letter) {
  return (letter + '\u0301').normalize('NFC');
}

function message(text, tone = '') {
  ui.message.textContent = text;
  ui.message.dataset.tone = tone;
}

function makeButton(text, className, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  button.addEventListener('click', action);
  return button;
}

function shuffle(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

function updateProgress() {
  ui.count.textContent = `Карточка ${position + 1} из ${queue.length}`;
  ui.progress.max = queue.length;
  ui.progress.value = position + Number(phase === 'result');
}

function updateSteps() {
  const steps = entry.articles.length ? ['spelling', 'stress', 'article'] : ['spelling', 'stress'];
  ui['step-article'].hidden = !entry.articles.length;
  const current = phase === 'result' ? steps.length : steps.indexOf(phase);
  steps.forEach((step, index) => {
    const item = ui['step-' + step];
    item.classList.toggle('is-done', index < current);
    item.firstElementChild.textContent = index < current ? '✓' : index + 1;
    if (index === current) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
}

function makeSlot(index) {
  const options = spellingOptions[entry.group];
  const dropdown = document.createElement('details');
  dropdown.className = 'letters-dropdown';
  dropdown.setAttribute('name', 'letters-spelling');

  const trigger = document.createElement('summary');
  trigger.className = 'letters-slot';
  trigger.textContent = '–';
  const label = `Пропуск ${index + 1}, ${options.join(' или ')}`;
  trigger.setAttribute('aria-label', label);
  trigger.addEventListener('click', () => closeDropdowns(dropdown));

  const menu = document.createElement('div');
  menu.className = 'letters-dropdown-options';
  for (const letter of options) {
    menu.append(makeButton(letter, 'letters-dropdown-option', () => {
      trigger.textContent = letter;
      trigger.setAttribute('aria-label', `${label}, выбрано ${letter}`);
      dropdown.open = false;
      trigger.focus({ preventScroll: true });
      chooseLetter(index, letter);
    }));
  }
  dropdown.append(trigger, menu);
  dropdown.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dropdown.open) {
      event.preventDefault();
      dropdown.open = false;
      trigger.focus({ preventScroll: true });
    }
  });
  return dropdown;
}

function closeDropdowns(except) {
  for (const dropdown of ui.word.querySelectorAll('details[open]')) {
    if (dropdown !== except) dropdown.open = false;
  }
}

function updateWord() {
  const parts = document.createDocumentFragment();
  const slots = entry.spelling_slots;
  const length = plainWord.length + (phase === 'spelling' ? slots.length : chosenArticle.length);
  ui.word.style.setProperty('--word-fit', `${100 / (0.65 * length + 0.6)}cqi`);

  if (phase === 'spelling') {
    let cursor = 0;
    slots.forEach((slot, index) => {
      parts.append(plainWord.slice(cursor, slot.start));
      parts.append(makeSlot(index));
      cursor = slot.start + slot.answer.length;
    });
    parts.append(plainWord.slice(cursor));
  } else if (phase === 'stress') {
    [...plainWord].forEach((letter, index) => {
      if (!vowels.has(letter)) {
        parts.append(letter);
        return;
      }
      const wrong = index === wrongStress;
      const button = makeButton(wrong ? markTonos(letter) : letter, 'letters-vowel', () => chooseStress(index));
      button.setAttribute('aria-label', `Поставить ударение на ${letter}, позиция ${index + 1}`);
      button.classList.toggle('is-wrong', wrong);
      if (wrong) button.setAttribute('aria-invalid', 'true');
      parts.append(button);
    });
  } else {
    if (chosenArticle) {
      const prefix = document.createElement('span');
      prefix.textContent = chosenArticle;
      prefix.className = 'letters-article-prefix';
      parts.append(prefix);
    }
    const index = entry.stress_index;
    const accented = document.createElement('span');
    accented.className = 'letters-accent';
    accented.textContent = entry.word[index];
    parts.append(entry.word.slice(0, index), accented, entry.word.slice(index + 1));
  }
  ui.word.replaceChildren(parts);
}

function updateOptions() {
  ui.choices.hidden = phase !== 'article';
  if (ui.choices.hidden) {
    ui.options.replaceChildren();
    return;
  }
  ui['options-label'].textContent = 'Определённый артикль';
  ui.options.replaceChildren(...articleOptions.map(option => {
    const button = makeButton(option, 'letters-option', () => chooseArticle(option));
    if (wrongArticle === option) {
      button.classList.add('is-wrong');
      button.setAttribute('aria-invalid', 'true');
    }
    return button;
  }));
}

function jumpToPhase(nextPhase, instruction, feedback, tone = '') {
  phase = nextPhase;
  ui.instruction.textContent = instruction;
  updateSteps();
  updateWord();
  updateOptions();
  message(feedback, tone);
  if (nextPhase === 'stress') ui.word.querySelector('button').focus({ preventScroll: true });
  if (nextPhase === 'article') ui.options.querySelector('button').focus({ preventScroll: true });
}

function chooseLetter(index, option) {
  values[index] = option;
  if (values.includes('')) return;

  const correct = entry.spelling_slots.map((slot, index) => slot.answer === values[index]);
  if (correct.every(Boolean)) {
    jumpToPhase('stress', 'Поставьте ударение', 'ОК · Буквы верны', 'success');
    return;
  }

  hadError = true;
  ui.word.querySelectorAll('summary').forEach((trigger, index) => {
    trigger.classList.toggle('is-correct', correct[index]);
    trigger.classList.toggle('is-wrong', !correct[index]);
    if (correct[index]) trigger.removeAttribute('aria-invalid');
    else trigger.setAttribute('aria-invalid', 'true');
  });
  message('Проверьте выделенные пропуски.', 'error');
}

function chooseStress(index) {
  if (index !== entry.stress_index) {
    hadError = true;
    wrongStress = index;
    message('Ударение на другой букве. Попробуйте ещё раз.', 'error');
    const focused = document.activeElement;
    const buttonIndex = [...ui.word.querySelectorAll('button')].indexOf(focused);
    updateWord();
    ui.word.querySelectorAll('button')[buttonIndex]?.focus({ preventScroll: true });
    return;
  }
  if (entry.articles.length) {
    jumpToPhase('article', 'Выберите артикль', 'Ударение верное', 'success');
  } else {
    showResult();
  }
}

function chooseArticle(article) {
  if (!entry.articles.includes(article)) {
    hadError = true;
    wrongArticle = article;
    message('Нужен другой артикль. Попробуйте ещё раз.', 'error');
    updateOptions();
    ui.options.querySelector('.is-wrong').focus({ preventScroll: true });
    return;
  }
  chosenArticle = article;
  showResult();
}

function showResult() {
  const card = queue[position];
  if (card.review) repeated++;
  if (hadError) {
    queue.splice(position + reviewGap + 1, 0, { entry, review: true });
  } else if (!card.review) {
    firstTry++;
  }
  jumpToPhase('result', 'Верно!', 'Перевод');
  ui.translation.textContent = entry.translation_ru;
  ui.translation.hidden = false;
  ui.next.hidden = false;
  ui.next.focus({ preventScroll: true });
  updateProgress();
}

function showCard(moveFocus) {
  const card = queue[position];
  entry = card.entry;
  plainWord = clearTonos(entry.word);
  values = entry.spelling_slots.map(() => '');
  wrongStress = null;
  wrongArticle = null;
  chosenArticle = '';
  hadError = false;

  ui.review.hidden = !card.review;
  ui.topic.textContent = entry.topic;
  ui.translation.hidden = true;
  ui.translation.textContent = '';
  ui.next.hidden = true;
  const pair = spellingOptions[entry.group].join(' или ');
  jumpToPhase('spelling', `Выберите ${pair}`, 'Нажмите на пропуск, чтобы выбрать букву.');
  updateProgress();
  if (moveFocus) ui.instruction.focus({ preventScroll: true });
}

function startSession(moveFocus = false) {
  queue = shuffle(bank).map(entry => ({ entry, review: false }));
  sessionLength = queue.length;
  position = 0;
  firstTry = 0;
  repeated = 0;
  ui.summary.hidden = true;
  ui.exercise.hidden = false;
  showCard(moveFocus);
}

function advance() {
  if (phase !== 'result') return;
  position++;
  if (position < queue.length) {
    showCard(true);
    return;
  }
  ui.exercise.hidden = true;
  ui.total.textContent = sessionLength;
  ui['first-try'].textContent = firstTry;
  ui.repeated.textContent = repeated;
  ui.summary.hidden = false;
  ui['summary-title'].focus({ preventScroll: true });
}

function buildCards(data) {
  const groups = Object.keys(data.spelling_options);
  return data.topics.flatMap(({ topic_ru, words }) => words.flatMap(word => {
    const cards = [];
    for (const group of groups) {
      const slots = word.spelling_slots.filter(slot => slot.group === group);
      if (slots.length) cards.push({ ...word, topic: topic_ru, group, spelling_slots: slots });
    }
    return cards;
  }));
}

async function loadWords() {
  ui['load-status'].textContent = 'Загружаем слова…';
  ui.retry.hidden = true;
  try {
    const response = await fetch('./data/a2-spelling-words.json?v=letter-pairs');
    if (!response.ok) throw new Error('Dictionary unavailable');
    const data = await response.json();
    spellingOptions = data.spelling_options;
    articleOptions = data.article_options;
    bank = buildCards(data);
    if (!bank.length) throw new Error('Dictionary is empty');
    startSession();
    ui.loading.hidden = true;
  } catch {
    ui.exercise.hidden = true;
    ui['load-status'].textContent = 'Не удалось загрузить список слов.';
    ui.retry.hidden = false;
  }
}

ui.next.addEventListener('click', advance);
ui.restart.addEventListener('click', () => startSession(true));
ui.retry.addEventListener('click', loadWords);
document.addEventListener('pointerdown', event => {
  closeDropdowns(event.target.closest('.letters-dropdown'));
});
loadWords();
