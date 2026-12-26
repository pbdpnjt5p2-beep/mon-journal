'use strict';

/* =====================================
   MON JOURNAL — APP.JS
   Старі функції + фінанси + подорожі
   ===================================== */

const $ = s => document.querySelector(s);
const DB = 'mon-journal-db';
const STORE = 'vault';

let db;
let key = null;
let data = {};
let editingEntryId = null;
let editingPageId = null;
let pendingPhotos = [];
let calendarMonth = new Date();
let selectedCalendarDate = localDate();

const enc = new TextEncoder();
const dec = new TextDecoder();

const HABITS = [
  'Випити достатньо води',
  'Прочитати 10 сторінок',
  'Приділити час собі',
  'Зробити зарядку',
  'Догляд за собою',
  'Лягти спати вчасно',
  'Прогулятися на свіжому повітрі',
  'Не забути про відпочинок'
];

const PROMPTS = [
  'Що сьогодні зробило мене щасливою?',
  'Чим я пишаюся цього тижня?',
  'Що хочу змінити у своєму житті?',
  'Який момент хочу запам’ятати?',
  'Що я можу зробити сьогодні для себе?',
  'За що я можу похвалити себе?',
  'Якою я бачу себе через рік?',
  'Що приносить мені найбільше радості?',
  'Яку свою мрію хочу здійснити?',
  'Що сьогодні було особливого?'
];

const EXPENSE_CATEGORIES = [
  'Продукти', 'Житло', 'Транспорт', 'Здоров’я',
  'Покупки', 'Краса', 'Розваги', 'Подорожі',
  'Навчання', 'Інше'
];

const INCOME_CATEGORIES = [
  'Зарплата', 'Підробіток', 'Подарунок',
  'Продаж', 'Інше'
];

function localDate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function today() {
  return localDate();
}

function uid() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;',
    '"': '&quot;', "'": '&#39;'
  })[c]);
}

function money(value) {
  return new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR'
  }).format(Number(value) || 0);
}

function monthKey(date = today()) {
  return String(date).slice(0, 7);
}

function normalizeData(obj = {}) {
  return {
    entries: Array.isArray(obj.entries) ? obj.entries : [],
    goals: Array.isArray(obj.goals) ? obj.goals : [],
    habits: obj.habits && typeof obj.habits === 'object' ? obj.habits : {},
    gratitude: Array.isArray(obj.gratitude) ? obj.gratitude : [],
    wishes: Array.isArray(obj.wishes) ? obj.wishes : [],
    reminders: Array.isArray(obj.reminders) ? obj.reminders : [],
    pages: Array.isArray(obj.pages) ? obj.pages : [],
    transactions: Array.isArray(obj.transactions) ? obj.transactions : [],
    monthlyBudgets: obj.monthlyBudgets && typeof obj.monthlyBudgets === 'object'
      ? obj.monthlyBudgets : {},
    savingsGoals: Array.isArray(obj.savingsGoals) ? obj.savingsGoals : [],
    trips: Array.isArray(obj.trips) ? obj.trips : [],
    galleryAlbums: Array.isArray(obj.galleryAlbums) ? obj.galleryAlbums : [],
    galleryPhotoMeta: obj.galleryPhotoMeta && typeof obj.galleryPhotoMeta === 'object'
      ? obj.galleryPhotoMeta : {}
  };
}

/* DATABASE */

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };

    request.onsuccess = () => {
      db = request.result;
      resolve(db);
    };

    request.onerror = () => reject(request.error);
  });
}

function get(id) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function put(id, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* ENCRYPTION — сумісне зі старою версією */

async function derive(pin, salt) {
  const material = await crypto.subtle.importKey(
    'raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']
  );

  return crypto.subtle.deriveKey({
    name: 'PBKDF2',
    salt,
    iterations: 310000,
    hash: 'SHA-256'
  }, material, {
    name: 'AES-GCM',
    length: 256
  }, false, ['encrypt', 'decrypt']);
}

async function encrypt(obj) {
  if (!key) throw new Error('Щоденник заблокований.');

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(JSON.stringify(obj))
  );

  return {
    iv: Array.from(iv),
    cipher: Array.from(new Uint8Array(result))
  };
}

async function decrypt(blob, encryptionKey) {
  const result = await crypto.subtle.decrypt({
    name: 'AES-GCM',
    iv: new Uint8Array(blob.iv)
  }, encryptionKey, new Uint8Array(blob.cipher));

  return JSON.parse(dec.decode(result));
}

async function save() {
  if (!key) throw new Error('Щоденник заблокований.');
  await put('vault', await encrypt(data));
}

function showError(message) {
  const el = $('#pin-error');
  if (el) el.textContent = message;
}

function bind(selector, event, callback) {
  const el = $(selector);
  if (el) el.addEventListener(event, callback);
}

function setValue(selector, value) {
  const el = $(selector);
  if (el) el.value = value;
}

/* LOGIN */

async function boot() {
  if (!window.crypto?.subtle || !window.indexedDB) {
    throw new Error('Браузер не підтримує необхідні функції безпеки.');
  }

  await openDB();

  const vault = await get('vault');

  if ($('#pin-label')) {
    $('#pin-label').textContent = vault
      ? 'Введи свій PIN-код'
      : 'Створи PIN-код із 4 цифр';
  }

  if ($('#pin-submit')) {
    $('#pin-submit').textContent = vault
      ? 'Увійти' : 'Створити щоденник';
  }

  if ($('#lock-copy')) {
    $('#lock-copy').textContent = vault
      ? 'Твій щоденник чекає на тебе 🤍'
      : 'Твій маленький світ 🤍';
  }

  setValue('#entry-date', today());
  setValue('#reminder-date', today());
  setValue('#transaction-date', today());
  setValue('#trip-start', today());
}

bind('#pin-form', 'submit', async event => {
  event.preventDefault();

  const pin = $('#pin-input')?.value || '';

  if (!/^\d{4}$/.test(pin)) {
    showError('Потрібно ввести рівно 4 цифри.');
    return;
  }

  const submit = $('#pin-submit');
  if (submit) submit.disabled = true;

  showError('Зачекай, відкриваємо щоденник…');

  try {
    const vault = await get('vault');

    if (!vault) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      key = await derive(pin, salt);
      data = normalizeData({});
      await put('salt', Array.from(salt));
      await save();
    } else {
      const storedSalt = await get('salt');
      if (!storedSalt) throw new Error('Відсутня сіль шифрування.');

      key = await derive(pin, new Uint8Array(storedSalt));
      data = normalizeData(await decrypt(vault, key));

      // Додаємо нові поля, не змінюючи старі записи.
      await save();
    }

    if ($('#lock')) $('#lock').hidden = true;
    if ($('#journal')) $('#journal').hidden = false;

    setValue('#entry-date', today());
    setValue('#reminder-date', today());
    setValue('#transaction-date', today());
    render();
    showError('');
  } catch (error) {
    console.error(error);
    key = null;
    showError('Неправильний PIN або пошкоджені дані.');
  } finally {
    setValue('#pin-input', '');
    if (submit) submit.disabled = false;
  }
});

/* LOCK */

bind('#lock-now', 'click', () => {
  key = null;
  pendingPhotos = [];
  data = normalizeData({});

  if ($('#journal')) $('#journal').hidden = true;
  if ($('#lock')) $('#lock').hidden = false;

  setValue('#pin-input', '');
  showError('');
});

/* TABS */

document.querySelectorAll('[data-tab]').forEach(button => {
  button.addEventListener('click', () => {
    const tab = button.dataset.tab;

    document.querySelectorAll('[data-tab]').forEach(item => {
      item.classList.toggle('active', item === button);
    });

    document.querySelectorAll('[id^="tab-"]').forEach(section => {
      section.hidden = section.id !== `tab-${tab}`;
    });

    const renderers = {
      diary: renderEntries,
      calendar: renderCalendar,
      stats: renderStats,
      goals: renderGoals,
      habits: renderHabits,
      extras: renderExtras,
      pages: renderPages,
      finance: renderFinance,
      travel: renderTrips,
      memories: renderMemories
    };

    if (renderers[tab]) renderers[tab]();
  });
});

/* PHOTOS */

function fileToData(file) {

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

bind('#photo-input', 'change', async event => {
  pendingPhotos = [];

  for (const file of [...event.target.files].slice(0, 6)) {
    if (file.size > 2 * 1024 * 1024) {
      alert('Кожне фото має бути менше 2 МБ.');
      continue;
    }
    if (file.type.startsWith('image/')) {
      pendingPhotos.push(await fileToData(file));
    }
  }

  renderPhotoPreview();
});

function renderPhotoPreview(existing = []) {
  const el = $('#photo-preview');
  if (!el) return;

  el.innerHTML = [...existing, ...pendingPhotos].map(photo =>
    `<img src="${esc(photo)}" alt="Фото запису">`
  ).join('');
}

/* DIARY */

bind('#save-entry', 'click', async () => {
  const title = $('#entry-title')?.value.trim() || '';
  const text = $('#entry-text')?.value.trim() || '';
  const date = $('#entry-date')?.value || today();
  const mood = $('#entry-mood')?.value || '😊 Добре';

  if (!date) return alert('Обери дату запису.');
  if (!title && !text && !pendingPhotos.length) {
    return alert('Додай текст, назву або фото.');
  }

  if (editingEntryId) {
    const entry = data.entries.find(item => item.id === editingEntryId);
    if (!entry) return;

    entry.title = title;
    entry.text = text;
    entry.date = date;
    entry.mood = mood;

    if (pendingPhotos.length) entry.photos = pendingPhotos;
    editingEntryId = null;
    if ($('#save-entry')) $('#save-entry').textContent = 'Зберегти запис';
  } else {
    data.entries.unshift({
      id: uid(), date, mood, title, text, photos: pendingPhotos
    });
  }

  pendingPhotos = [];
  setValue('#entry-title', '');
  setValue('#entry-text', '');
  setValue('#entry-date', today());
  setValue('#photo-input', '');
  renderPhotoPreview();

  await save();
  renderEntries();
  renderCalendar();
  renderStats();
});

function editEntry(id) {
  const entry = data.entries.find(item => item.id === id);
  if (!entry) return;

  editingEntryId = id;
  setValue('#entry-date', entry.date);
  setValue('#entry-mood', entry.mood);
  setValue('#entry-title', entry.title || '');
  setValue('#entry-text', entry.text || '');
  pendingPhotos = [];
  setValue('#photo-input', '');
  renderPhotoPreview(entry.photos || []);

  if ($('#save-entry')) $('#save-entry').textContent = 'Зберегти зміни';
  $('#entry-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function renderEntries() {
  const list = $('#entries-list');
  if (!list) return;

  list.innerHTML = data.entries.map(entry => `
    <article class="item">
      <div class="content">
        <small>${esc(entry.date)} · ${esc(entry.mood)}</small>
        <h3>${esc(entry.title || 'Мій день')}</h3>
        <p>${esc(entry.text || '')}</p>
        <div class="photo-grid">
          ${(entry.photos || []).map(photo =>
            `<img src="${esc(photo)}" alt="Фото зі спогаду">`
          ).join('')}
        </div>
      </div>
      <div>
        <button data-edit-entry="${esc(entry.id)}">✎</button>
        <button data-delete-entry="${esc(entry.id)}">✕</button>
      </div>
    </article>
  `).join('') || '<p class="muted">Тут з’являться твої спогади 🤍</p>';

  list.querySelectorAll('[data-edit-entry]').forEach(button => {
    button.onclick = () => editEntry(button.dataset.editEntry);
  });

  list.querySelectorAll('[data-delete-entry]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('Видалити цей запис?')) return;

      data.entries = data.entries.filter(
        entry => entry.id !== button.dataset.deleteEntry
      );

      await save();
      renderEntries();
      renderCalendar();
      renderStats();
    };
  });
}

/* CALENDAR */

bind('#calendar-prev', 'click', () => {
  calendarMonth.setMonth(calendarMonth.getMonth() - 1);
  renderCalendar();
});

bind('#calendar-next', 'click', () => {
  calendarMonth.setMonth(calendarMonth.getMonth() + 1);
  renderCalendar();
});

function renderCalendar() {
  const grid = $('#calendar-grid');
  if (!grid) return;

  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const offset = (firstDay.getDay() + 6) % 7;

  if ($('#calendar-title')) {
    $('#calendar-title').textContent =
      firstDay.toLocaleDateString('uk-UA', { month: 'long', year: 'numeric' });
  }

  let html = '';
  for (let i = 0; i < offset; i++) html += '<span class="calendar-empty"></span>';

  for (let day = 1; day <= days; day++) {
    const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const hasEntry = data.entries.some(entry => entry.date === date);

    html += `
      <button class="calendar-day
        ${date === today() ? 'today' : ''}
        ${date === selectedCalendarDate ? 'selected' : ''}
        ${hasEntry ? 'has-entry' : ''}"
        data-calendar-date="${date}">${day}</button>
    `;
  }

  grid.innerHTML = html;

  grid.querySelectorAll('[data-calendar-date]').forEach(button => {
    button.onclick = () => {
      selectedCalendarDate = button.dataset.calendarDate;
      renderCalendar();
    };
  });

  const dayEntries = data.entries.filter(
    entry => entry.date === selectedCalendarDate
  );

  if ($('#calendar-day-title')) {
    $('#calendar-day-title').textContent = selectedCalendarDate;
  }

  if ($('#calendar-day-entries')) {
    $('#calendar-day-entries').innerHTML = dayEntries.map(entry => `
      <article class="item">
        <div class="content">
          <strong>${esc(entry.title || 'Мій день')}</strong>
          <p>${esc(entry.text || '')}</p>
        </div>
      </article>
    `).join('') || '<p class="muted">За цей день записів немає.</p>';
  }
}

/* STATISTICS */

function renderStats() {
  const total = data.entries.length;
  const summary = $('#stats-summary');

  if (summary) {
    summary.innerHTML = `
      <div class="stat-box"><strong>${total}</strong><span>Записів</span></div>
      <div class="stat-box"><strong>${data.entries.filter(e => e.photos?.length).length}</strong><span>Днів із фото</span></div>
    `;
  }

  const moodBox = $('#mood-stats');
  if (moodBox) {
    const counts = {};
    data.entries.forEach(entry => {
      counts[entry.mood || 'Без настрою'] =
        (counts[entry.mood || 'Без настрою'] || 0) + 1;
    });

    moodBox.innerHTML = Object.entries(counts).map(([mood, count]) => `
      <div class="mood-row">
        <span>${esc(mood)}</span>
        <div class="bar"><i style="width:${total ? count / total * 100 : 0}%"></i></div>
        <strong>${count}</strong>
      </div>
    `).join('') || '<p class="muted">Статистика з’явиться після перших записів.</p>';
  }

  const week = $('#week-stats');
  if (week) {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const date = localDate(d);
      days.push({
        label: d.toLocaleDateString('uk-UA', { weekday: 'short' }),
        count: data.entries.filter(e => e.date === date).length
      });
    }

    const max = Math.max(1, ...days.map(d => d.count));
    week.innerHTML = days.map(day => `
      <div class="week-day">
        <div class="week-track"><i style="height:${day.count / max * 100}%"></i></div>
        <small>${esc(day.label)}</small>
      </div>
    `).join('');
  }
}

/* GOALS */

bind('#goal-form', 'submit', async event => {
  event.preventDefault();
  const input = $('#goal-input');
  const text = input?.value.trim();
  if (!text) return;

  data.goals.push({ id: uid(), text, done: false, created: today() });
  input.value = '';
  await save();
  renderGoals();
});

function renderGoals() {
  const list = $('#goals-list');
  if (!list) return;

  const completed = data.goals.filter(goal => goal.done).length;

  list.innerHTML = `
    <p class="muted">Виконано ${completed} із ${data.goals.length} цілей.</p>
    ${data.goals.map(goal => `
      <div class="item">
        <input type="checkbox" data-goal="${esc(goal.id)}" ${goal.done ? 'checked' : ''}>
        <div class="content">${esc(goal.text)}</div>
        <button data-del-goal="${esc(goal.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Додай свою першу ціль 🌷</p>'}
  `;

  list.querySelectorAll('[data-goal]').forEach(input => {
    input.onchange = async () => {
      const goal = data.goals.find(g => g.id === input.dataset.goal);
      if (!goal) return;
      goal.done = input.checked;
      await save();
      renderGoals();
    };
  });

  list.querySelectorAll('[data-del-goal]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('Видалити ціль?')) return;
      data.goals = data.goals.filter(g => g.id !== button.dataset.delGoal);
      await save();
      renderGoals();
    };
  });
}

/* HABITS */

function renderHabits() {
  const list = $('#habits-list');
  if (!list) return;

  const day = today();
  const done = data.habits[day] || [];

  list.innerHTML = `
    ${HABITS.map((habit, index) => `
      <label class="habit">
        <input type="checkbox" data-habit="${index}" ${done.includes(index) ? 'checked' : ''}>
        <span>${esc(habit)}</span>
      </label>
    `).join('')}
    <div class="card">
      <h3>Мій результат сьогодні 🌿</h3>
      <strong>${done.length} / ${HABITS.length}</strong>
      <div class="bar"><i style="width:${done.length / HABITS.length * 100}%"></i></div>
      <p class="muted">${done.length === HABITS.length
        ? 'Усі звички виконано! Ти молодець 🤍'
        : 'Кожен маленький крок має значення.'}</p>
    </div>
  `;

  list.querySelectorAll('[data-habit]').forEach(input => {
    input.onchange = async () => {
      const index = Number(input.dataset.habit);
      const current = data.habits[day] || [];
      data.habits[day] = input.checked
        ? [...new Set([...current, index])]
        : current.filter(i => i !== index);
      await save();
      renderHabits();
    };
  });
}

/* GRATITUDE, WISHES, PROMPTS */

bind('#add-gratitude', 'click', async () => {
  const input = $('#gratitude-input');
  const text = input?.value.trim();
  if (!text) return;

  data.gratitude.unshift({ id: uid(), text, date: today() });
  input.value = '';
  await save();
  renderExtras();
});

bind('#wish-form', 'submit', async event => {
  event.preventDefault();
  const input = $('#wish-input');
  const text = input?.value.trim();
  if (!text) return;

  data.wishes.push({ id: uid(), text, done: false });
  input.value = '';
  await save();
  renderExtras();
});

bind('#new-prompt', 'click', () => {
  if ($('#prompt-text')) {
    $('#prompt-text').textContent =
      PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
  }
});

function renderExtras() {
  renderReminders();

  const gratitude = $('#gratitude-list');
  if (gratitude) {
    gratitude.innerHTML = data.gratitude.map(item => `
      <div class="item">
        <div class="content">${esc(item.text)}<br><small>${esc(item.date)}</small></div>
        <button data-del-grat="${esc(item.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Тут будуть твої моменти вдячності 🤍</p>';

    gratitude.querySelectorAll('[data-del-grat]').forEach(button => {
      button.onclick = async () => {
        data.gratitude = data.gratitude.filter(i => i.id !== button.dataset.delGrat);
        await save();
        renderExtras();
      };
    });
  }

  const wishes = $('#wishes-list');
  if (wishes) {
    wishes.innerHTML = data.wishes.map(wish => `
      <div class="item">
        <input type="checkbox" data-wish="${esc(wish.id)}" ${wish.done ? 'checked' : ''}>
        <div class="content">${esc(wish.text)}</div>
        <button data-del-wish="${esc(wish.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Запиши свою першу мрію ✨</p>';

    wishes.querySelectorAll('[data-wish]').forEach(input => {
      input.onchange = async () => {
        const wish = data.wishes.find(w => w.id === input.dataset.wish);
        if (!wish) return;
        wish.done = input.checked;
        await save();
      };
    });

    wishes.querySelectorAll('[data-del-wish]').forEach(button => {
      button.onclick = async () => {
        data.wishes = data.wishes.filter(w => w.id !== button.dataset.delWish);
        await save();
        renderExtras();
      };
    });
  }
}

 /* REMINDERS */

bind('#reminder-form', 'submit', async event => {
  event.preventDefault();

  const text = $('#reminder-text')?.value.trim();
  const date = $('#reminder-date')?.value;
  const time = $('#reminder-time')?.value;
  if (!text || !date || !time) return;

  data.reminders.push({ id: uid(), text, date, time, done: false });
  setValue('#reminder-text', '');
  await save();
  renderReminders();
});

function renderReminders() {
  const list = $('#reminders-list');
  if (!list) return;

  list.innerHTML = data.reminders.slice()
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .map(item => `
      <div class="item">
        <div class="content">
          <strong>${esc(item.text)}</strong><br>
          <small>${esc(item.date)} · ${esc(item.time)} ${item.done ? '· Виконано ✓' : ''}</small>
        </div>
        <button data-reminder-done="${esc(item.id)}">${item.done ? '↶' : '✓'}</button>
        <button data-reminder-del="${esc(item.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Поки немає нагадувань.</p>';

  list.querySelectorAll('[data-reminder-done]').forEach(button => {
    button.onclick = async () => {
      const item = data.reminders.find(r => r.id === button.dataset.reminderDone);
      if (!item) return;
      item.done = !item.done;
      await save();
      renderReminders();
    };
  });

  list.querySelectorAll('[data-reminder-del]').forEach(button => {
    button.onclick = async () => {
      data.reminders = data.reminders.filter(r => r.id !== button.dataset.reminderDel);
      await save();
      renderReminders();
    };
  });
}

function checkReminders() {
  const now = new Date();
  const date = localDate(now);
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const due = data.reminders.filter(r =>
    !r.done && (r.date < date || (r.date === date && r.time <= time))
  );

  if (due.length) {
    alert('Нагадування Mon Journal:\n\n' +
      due.map(r => `${r.text} — ${r.date} ${r.time}`).join('\n'));
  }
}

/* PERSONAL PAGES */

bind('#save-page', 'click', async () => {
  const title = $('#page-title')?.value.trim();
  const body = $('#page-body')?.value.trim();
  const icon = $('#page-icon')?.value || '🌷';

  if (!title) return alert('Введи назву сторінки.');

  if (editingPageId) {
    const page = data.pages.find(p => p.id === editingPageId);
    if (page) Object.assign(page, { title, body, icon });
    editingPageId = null;
  } else {
    data.pages.unshift({ id: uid(), title, body, icon, created: today() });
  }

  setValue('#page-title', '');
  setValue('#page-body', '');
  if ($('#save-page')) $('#save-page').textContent = 'Зберегти сторінку';
  if ($('#cancel-page-edit')) $('#cancel-page-edit').hidden = true;

  await save();
  renderPages();
});

bind('#cancel-page-edit', 'click', () => {
  editingPageId = null;
  setValue('#page-title', '');
  setValue('#page-body', '');
  if ($('#save-page')) $('#save-page').textContent = 'Зберегти сторінку';
  if ($('#cancel-page-edit')) $('#cancel-page-edit').hidden = true;
});

function renderPages() {
  const list = $('#pages-list');
  if (!list) return;

  list.innerHTML = data.pages.map(page => `
    <article class="item">
      <div class="content">
        <h3>${esc(page.icon || '🌷')} ${esc(page.title)}</h3>
        <p>${esc(page.body || '')}</p>
        <small>${esc(page.created || '')}</small>
      </div>
      <button data-edit-page="${esc(page.id)}">✎</button>
      <button data-delete-page="${esc(page.id)}">✕</button>
    </article>
  `).join('') || '<p class="muted">Тут з’являтимуться твої власні сторінки 🤍</p>';

  list.querySelectorAll('[data-edit-page]').forEach(button => {
    button.onclick = () => {
      const page = data.pages.find(p => p.id === button.dataset.editPage);
      if (!page) return;

      editingPageId = page.id;
      setValue('#page-title', page.title);
      setValue('#page-body', page.body);
      setValue('#page-icon', page.icon || '🌷');

      if ($('#save-page')) $('#save-page').textContent = 'Зберегти зміни';
      if ($('#cancel-page-edit')) $('#cancel-page-edit').hidden = false;
      $('#page-title')?.scrollIntoView({ behavior: 'smooth' });
    };
  });

  list.querySelectorAll('[data-delete-page]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('Видалити сторінку?')) return;
      data.pages = data.pages.filter(p => p.id !== button.dataset.deletePage);
      await save();
      renderPages();
    };
  });
}

/* FINANCES */

bind('#transaction-form', 'submit', async event => {
  event.preventDefault();

  const type = $('#transaction-type')?.value || 'expense';
  const amount = Number($('#transaction-amount')?.value);
  const category = $('#transaction-category')?.value || 'Інше';
  const date = $('#transaction-date')?.value || today();
  const note = $('#transaction-note')?.value.trim() || '';

  if (!Number.isFinite(amount) || amount <= 0) {
    return alert('Введи суму більшу за нуль.');
  }

  data.transactions.unshift({
    id: uid(), type, amount, category, date, note
  });

  setValue('#transaction-amount', '');
  setValue('#transaction-note', '');
  await save();
  renderFinance();
});

bind('#transaction-type', 'change', () => {
  const type = $('#transaction-type')?.value || 'expense';
  const select = $('#transaction-category');
  if (!select) return;

  const categories = type === 'income'
    ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  select.innerHTML = categories.map(c =>
    `<option value="${esc(c)}">${esc(c)}</option>`
  ).join('');
});

bind('#budget-form', 'submit', async event => {
  event.preventDefault();

  const amount = Number($('#budget-amount')?.value);
  if (!Number.isFinite(amount) || amount < 0) {
    return alert('Введи коректну суму бюджету.');
  }

  data.monthlyBudgets[monthKey()] = amount;
  await save();
  renderFinance();
});

bind('#savings-form', 'submit', async event => {
  event.preventDefault();

  const title = $('#savings-title')?.value.trim();
  const target = Number($('#savings-target')?.value);
  const current = Number($('#savings-current')?.value || 0);

  if (!title || !Number.isFinite(target) || target <= 0 ||
      !Number.isFinite(current) || current < 0) {
    return alert('Перевір назву та суми накопичення.');
  }

  data.savingsGoals.push({
    id: uid(), title, target, current
  });

  setValue('#savings-title', '');
  setValue('#savings-target', '');
  setValue('#savings-current', '');

  await save();
  renderFinance();
});

function renderFinance() {
  const month = monthKey();
  const items = data.transactions.filter(t => monthKey(t.date) === month);
  const income = items.filter(t => t.type === 'income')
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const expenses = items.filter(t => t.type === 'expense')
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const balance = income - expenses;
  const budget = Number(data.monthlyBudgets[month] || 0);
  const spentPercent = budget ? Math.min(100, expenses / budget * 100) : 0;

  if ($('#finance-summary')) {
    $('#finance-summary').innerHTML = `
      <div class="stats-summary">
        <div class="stat-box"><strong>${money(income)}</strong><span>Доходи</span></div>
        <div class="stat-box"><strong>${money(expenses)}</strong><span>Витрати</span></div>
        <div class="stat-box"><strong>${money(balance)}</strong><span>Баланс</span></div>
        <div class="stat-box"><strong>${items.length}</strong><span>Операцій</span></div>
      </div>
      <p class="muted">Поточний місяць: ${esc(month)}</p>
    `;
  }

  if ($('#budget-summary')) {
    $('#budget-summary').innerHTML = budget
      ? `<p>Витрачено ${money(expenses)} із ${money(budget)}</p>
         <div class="bar"><i style="width:${spentPercent}%"></i></div>
         <p class="muted">${money(Math.max(0, budget - expenses))} залишилося</p>`
      : '<p class="muted">Встанови місячний бюджет, щоб стежити за витратами.</p>';
  }

  const list = $('#transactions-list');
  if (list) {
    list.innerHTML = items.map(t => `
      <div class="item">
        <div class="content">
          <strong>${t.type === 'income' ? '＋' : '−'} ${money(t.amount)}</strong>
          <div>${esc(t.category)} ${t.note ? '· ' + esc(t.note) : ''}</div>
          <small>${esc(t.date)}</small>
        </div>
        <button data-delete-transaction="${esc(t.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Поки немає фінансових записів.</p>';

    list.querySelectorAll('[data-delete-transaction]').forEach(button => {
      button.onclick = async () => {
        if (!confirm('Видалити цю операцію?')) return;
        data.transactions = data.transactions.filter(t => t.id !== button.dataset.deleteTransaction);
        await save();
        renderFinance();
      };
    });
  }

  const savings = $('#savings-list');
  if (savings) {
    savings.innerHTML = data.savingsGoals.map(goal => {
      const percent = Math.min(100, goal.current / goal.target * 100);
      return `
        <div class="item">
          <div class="content">
            <strong>${esc(goal.title)}</strong>
            <p>${money(goal.current)} із ${money(goal.target)}</p>
            <div class="bar"><i style="width:${percent}%"></i></div>
          </div>
          <button data-add-savings="${esc(goal.id)}">＋</button>
          <button data-delete-savings="${esc(goal.id)}">✕</button>
        </div>
      `;
    }).join('') || '<p class="muted">Додай свою першу ціль накопичення 🌱</p>';

    savings.querySelectorAll('[data-add-savings]').forEach(button => {
      button.onclick = async () => {
        const goal = data.savingsGoals.find(g => g.id === button.dataset.addSavings);
        if (!goal) return;

        const value = Number(prompt('Скільки додати до накопичення (€)?'));
        if (!Number.isFinite(value) || value <= 0) return;

        goal.current += value;
        await save();
        renderFinance();
      };
    });

    savings.querySelectorAll('[data-delete-savings]').forEach(button => {
      button.onclick = async () => {
        if (!confirm('Видалити ціль накопичення?')) return;
        data.savingsGoals = data.savingsGoals.filter(g => g.id !== button.dataset.deleteSavings);
        await save();
        renderFinance();
      };
    });
  }
}

/* TRAVEL PLANNER */

bind('#trip-form', 'submit', async event => {
  event.preventDefault();

  const title = $('#trip-title')?.value.trim();
  const destination = $('#trip-destination')?.value.trim();
  const start = $('#trip-start')?.value;
  const end = $('#trip-end')?.value;
  const notes = $('#trip-notes')?.value.trim() || '';

  if (!title || !destination || !start) {
    return alert('Заповни назву, місце та дату початку.');
  }

  if (end && end < start) {
    return alert('Дата завершення не може бути раніше дати початку.');
  }

  data.trips.unshift({
    id: uid(), title, destination, start, end, notes,
    checklist: []
  });

  setValue('#trip-title', '');
  setValue('#trip-destination', '');
  setValue('#trip-start', today());
  setValue('#trip-end', '');
  setValue('#trip-notes', '');

  await save();
  renderTrips();
});

function renderTrips() {
  const list = $('#trips-list');
  if (!list) return;

  const trips = [...data.trips].sort((a, b) =>
    (a.start || '').localeCompare(b.start || '')
  );

  list.innerHTML = trips.map(trip => `
    <article class="card">
      <h3>✈️ ${esc(trip.title)}</h3>
      <p><strong>${esc(trip.destination)}</strong></p>
      <p class="muted">${esc(trip.start || '')}${trip.end ? ' — ' + esc(trip.end) : ''}</p>
      <p>${esc(trip.notes || '')}</p>
      <div class="stack">
        ${(trip.checklist || []).map((item, index) => `
          <label class="habit">
            <input type="checkbox" data-trip-check="${esc(trip.id)}" data-trip-index="${index}" ${item.done ? 'checked' : ''}>
            <span>${esc(item.text)}</span>
          </label>
        `).join('')}
      </div>
      <form class="inline-form" data-trip-item-form="${esc(trip.id)}">
        <input name="item" placeholder="Додати пункт у список речей">
        <button class="secondary" type="submit">＋</button>
      </form>
      <button class="secondary" data-delete-trip="${esc(trip.id)}">Видалити подорож</button>
    </article>
  `).join('') || '<p class="muted">Тут з’являться твої майбутні подорожі 🌍</p>';

  list.querySelectorAll('[data-trip-item-form]').forEach(form => {
    form.onsubmit = async event => {
      event.preventDefault();
      const trip = data.trips.find(t => t.id === form.dataset.tripItemForm);
      const input = form.elements.namedItem('item');
      const text = input?.value.trim() || '';
      if (!trip || !text) return;

      trip.checklist = trip.checklist || [];
      trip.checklist.push({ text, done: false });
      await save();
      renderTrips();
    };
  });

  list.querySelectorAll('[data-trip-check]').forEach(input => {
    input.onchange = async () => {
      const trip = data.trips.find(t => t.id === input.dataset.tripCheck);
      const item = trip?.checklist?.[Number(input.dataset.tripIndex)];
      if (!item) return;

      item.done = input.checked;
      await save();
    };
  });

  list.querySelectorAll('[data-delete-trip]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('Видалити цю подорож?')) return;
      data.trips = data.trips.filter(t => t.id !== button.dataset.deleteTrip);
      await save();
      renderTrips();
    };
  });
}

/* PHOTO MEMORIES GALLERY */

/* Створення альбомів */

bind('#gallery-album-form', 'submit', async event => {
  event.preventDefault();

  const input = $('#gallery-album-name');
  const name = input?.value.trim();
  if (!name) return;

  const exists = data.galleryAlbums.some(
    album => album.name.toLowerCase() === name.toLowerCase()
  );

  if (exists) {
    alert('Альбом із такою назвою вже існує.');
    return;
  }

  data.galleryAlbums.push({
    id: uid(),
    name,
    created: today()
  });

  input.value = '';
  await save();
  renderMemories();
});

bind('#gallery-filter', 'change', renderMemories);
bind('#gallery-sort', 'change', renderMemories);

bind('#gallery-viewer-close', 'click', () => {
  const viewer = $('#gallery-viewer');
  if (viewer?.open) viewer.close();
});

function getGalleryPhotos() {
  const photos = [];

  data.entries.forEach(entry => {
    (entry.photos || []).forEach((photo, index) => {
      const id = `${entry.id}__${index}`;
      const meta = data.galleryPhotoMeta[id] || {};

      photos.push({
        id,
        photo,
        entryId: entry.id,
        date: entry.date || '',
        title: entry.title || 'Мій спогад',
        mood: entry.mood || '',
        albumId: meta.albumId || ''
      });
    });
  });

  return photos;
}

function renderMemories() {
  const list = $('#memories-list');
  if (!list) return;

  const filter = $('#gallery-filter')?.value || 'all';
  const sort = $('#gallery-sort')?.value || 'newest';

  const filterSelect = $('#gallery-filter');
  if (filterSelect) {
    const current = filterSelect.value || 'all';
    filterSelect.innerHTML = `
      <option value="all">Усі фотографії</option>
      <option value="none">Без альбому</option>
      ${data.galleryAlbums.map(album => `
        <option value="${esc(album.id)}">${esc(album.name)}</option>
      `).join('')}
    `;
    filterSelect.value = current;
    if (![...filterSelect.options].some(option => option.value === current)) {
      filterSelect.value = 'all';
    }
  }

  const allPhotos = getGalleryPhotos();

  let photos = allPhotos.filter(item => {
    if (filter === 'all') return true;
    if (filter === 'none') return !item.albumId;
    return item.albumId === filter;
  });

  photos.sort((a, b) => {
    const result = (a.date || '').localeCompare(b.date || '');
    return sort === 'oldest' ? result : -result;
  });

  const count = $('#gallery-count');
  if (count) {
    count.textContent = `Фотографій: ${photos.length} · Альбомів: ${data.galleryAlbums.length}`;
  }

  list.innerHTML = photos.map(item => `
    <article class="gallery-card" data-gallery-card="${esc(item.id)}">
      <button type="button" class="gallery-photo"
        data-gallery-open="${esc(item.id)}"
        aria-label="Відкрити фотографію">
        <img src="${esc(item.photo)}" alt="Фотоспогад"
          style="width:100%;max-height:320px;object-fit:cover;border-radius:16px">
      </button>
      <strong>${esc(item.title)}</strong>
      <p class="muted">${esc(item.date)} · ${esc(item.mood)}</p>
      <label>Альбом</label>
      <select data-gallery-album="${esc(item.id)}">
        <option value="">Без альбому</option>
        ${data.galleryAlbums.map(album => `
          <option value="${esc(album.id)}" ${item.albumId === album.id ? 'selected' : ''}>
            ${esc(album.name)}
          </option>
        `).join('')}
      </select>
    </article>
  `).join('') || '<p class="muted">Фотографії з твоїх записів з’являться тут 📸</p>';

  list.querySelectorAll('[data-gallery-album]').forEach(select => {
    select.onchange = async () => {
      const id = select.dataset.galleryAlbum;
      data.galleryPhotoMeta[id] = data.galleryPhotoMeta[id] || {};
      data.galleryPhotoMeta[id].albumId = select.value;
      await save();
      renderMemories();
    };
  });

  list.querySelectorAll('[data-gallery-open]').forEach(button => {
    button.onclick = () => {
      const item = photos.find(photo => photo.id === button.dataset.galleryOpen);
      const viewer = $('#gallery-viewer');
      const image = $('#gallery-viewer-image');

      if (!item || !viewer || !image) return;

      image.src = item.photo;
      image.alt = `${item.title} — ${item.date}`;

      if (typeof viewer.showModal === 'function') {
        viewer.showModal();
      } else {
        viewer.setAttribute('open', '');
      }
    };
  });

  if (filterSelect) filterSelect.value = filter;
}

/* GRATITUDE, WISHES, PROMPTS */

bind('#add-gratitude', 'click', async () => {
  const input = $('#gratitude-input');
  const text = input?.value.trim();
  if (!text) return;

  data.gratitude.unshift({ id: uid(), text, date: today() });
  input.value = '';
  await save();
  renderExtras();
});

bind('#wish-form', 'submit', async event => {
  event.preventDefault();
  const input = $('#wish-input');
  const text = input?.value.trim();
  if (!text) return;

  data.wishes.push({ id: uid(), text, done: false });
  input.value = '';
  await save();
  renderExtras();
});

bind('#new-prompt', 'click', () => {
  if ($('#prompt-text')) {
    $('#prompt-text').textContent =
      PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
  }
});

function renderExtras() {
  renderReminders();

  const gratitude = $('#gratitude-list');
  if (gratitude) {
    gratitude.innerHTML = data.gratitude.map(item => `
      <div class="item">
        <div class="content">${esc(item.text)}<br><small>${esc(item.date)}</small></div>
        <button data-del-grat="${esc(item.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Тут будуть твої моменти вдячності 🤍</p>';

    gratitude.querySelectorAll('[data-del-grat]').forEach(button => {
      button.onclick = async () => {
        data.gratitude = data.gratitude.filter(i => i.id !== button.dataset.delGrat);
        await save();
        renderExtras();
      };
    });
  }

  const wishes = $('#wishes-list');
  if (wishes) {
    wishes.innerHTML = data.wishes.map(wish => `
      <div class="item">
        <input type="checkbox" data-wish="${esc(wish.id)}" ${wish.done ? 'checked' : ''}>
        <div class="content">${esc(wish.text)}</div>
        <button data-del-wish="${esc(wish.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Запиши свою першу мрію ✨</p>';

    wishes.querySelectorAll('[data-wish]').forEach(input => {
      input.onchange = async () => {
        const wish = data.wishes.find(w => w.id === input.dataset.wish);
        if (!wish) return;
        wish.done = input.checked;
        await save();
      };
    });

    wishes.querySelectorAll('[data-del-wish]').forEach(button => {
      button.onclick = async () => {
        data.wishes = data.wishes.filter(w => w.id !== button.dataset.delWish);
        await save();
        renderExtras();
      };
    });
  }
}

/* BACKUP AND RESTORE */

bind('#export-data', 'click', async () => {
  try {
    const vault = await get('vault');
    const salt = await get('salt');

    const backup = {
      app: 'Mon Journal',
      version: 2,
      salt,
      vault
    };

    const blob = new Blob([JSON.stringify(backup)], {
      type: 'application/json'
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mon-journal-backup-${today()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    alert('Не вдалося створити резервну копію.');
  }
});

bind('#import-file', 'change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const backup = JSON.parse(await file.text());
    if (!backup.salt || !backup.vault?.iv || !backup.vault?.cipher) {
      throw new Error('Некоректна копія.');
    }

    if (!confirm('Відновлення замінить поточні дані на дані з копії. Продовжити?')) {
      event.target.value = '';
      return;
    }

    const pin = prompt('Введи PIN-код, яким було захищено цю резервну копію:');
    if (!/^\d{4}$/.test(pin || '')) throw new Error('Некоректний PIN.');

    const restoreKey = await derive(pin, new Uint8Array(backup.salt));
    const restored = normalizeData(await decrypt(backup.vault, restoreKey));

    const oldKey = key;
    key = restoreKey;

    await put('salt', backup.salt);
    await saveRestored(restored);

    data = restored;
    alert('Резервну копію успішно відновлено 🤍');
    render();
    key = restoreKey;
  } catch (error) {
    console.error(error);
    alert('Не вдалося відновити копію. Перевір файл і PIN-код.');
  } finally {
    event.target.value = '';
  }
});

async function saveRestored(restored) {
  await put('vault', await encrypt(restored));
}

/* CHANGE PIN */

bind('#change-pin', 'click', async () => {
  const oldPin = prompt('Введи поточний PIN-код:');
  if (!/^\d{4}$/.test(oldPin || '')) return;

  const storedSalt = await get('salt');
  const oldKey = await derive(oldPin, new Uint8Array(storedSalt));
  const vault = await get('vault');

  try {
    await decrypt(vault, oldKey);
  } catch {
    return alert('Неправильний PIN-код.');
  }

  const newPin = prompt('Введи новий PIN-код із 4 цифр:');
  if (!/^\d{4}$/.test(newPin || '')) return alert('PIN має містити 4 цифри.');

  const confirmPin = prompt('Повтори новий PIN-код:');
  if (confirmPin !== newPin) return alert('PIN-коди не збігаються.');

  const newSalt = crypto.getRandomValues(new Uint8Array(16));
  key = await derive(newPin, newSalt);

  await put('salt', Array.from(newSalt));
  await save();

  alert('PIN-код успішно змінено 🤍');
});

bind('#print-pdf', 'click', () => window.print());

/* MAIN RENDER */

function render() {
  renderEntries();
  renderGoals();
  renderHabits();
  renderExtras();
  renderCalendar();
  renderStats();
  renderPages();
  renderFinance();
  renderTrips();
  renderMemories();
  checkReminders();
}

/* START */

boot().catch(error => {
  console.error(error);
  showError('Не вдалося відкрити сховище. Спробуй відкрити сайт у Safari.');
});
