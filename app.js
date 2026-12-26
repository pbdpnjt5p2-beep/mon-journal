
'use strict';

const $ = s => document.querySelector(s);

const DB = 'mon-journal-db';
const STORE = 'vault';

let db;
let key = null;
let editingEntryId = null;
let editingPageId = null;
let pendingPhotos = [];

let data = {
  entries: [],
  goals: [],
  habits: {},
  gratitude: [],
  wishes: [],
  reminders: [],
  pages: []
};

let calendarMonth = new Date();
let selectedCalendarDate = localDate();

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

const enc = new TextEncoder();
const dec = new TextDecoder();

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
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);
}

function normalizeData(obj) {
  return {
    entries: Array.isArray(obj.entries) ? obj.entries : [],
    goals: Array.isArray(obj.goals) ? obj.goals : [],
    habits: obj.habits && typeof obj.habits === 'object' ? obj.habits : {},
    gratitude: Array.isArray(obj.gratitude) ? obj.gratitude : [],
    wishes: Array.isArray(obj.wishes) ? obj.wishes : [],
    reminders: Array.isArray(obj.reminders) ? obj.reminders : [],
    pages: Array.isArray(obj.pages) ? obj.pages : []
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
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).put(value, id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/* ENCRYPTION */

async function derive(pin, salt) {
  const material = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 310000,
      hash: 'SHA-256'
    },
    material,
    {
      name: 'AES-GCM',
      length: 256
    },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encrypt(obj, encryptionKey = key) {
  if (!encryptionKey) throw new Error('Немає ключа шифрування.');

  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    encryptionKey,
    enc.encode(JSON.stringify(obj))
  );

  return {
    iv: Array.from(iv),
    cipher: Array.from(new Uint8Array(encrypted))
  };
}

async function decrypt(blob, encryptionKey) {
  const decrypted = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: new Uint8Array(blob.iv)
    },
    encryptionKey,
    new Uint8Array(blob.cipher)
  );

  return JSON.parse(dec.decode(decrypted));
}

async function save() {
  if (!key) throw new Error('Щоденник заблокований.');
  await put('vault', await encrypt(data));
}

function showError(message) {
  $('#pin-error').textContent = message;
}

/* LOGIN */

async function boot() {
  if (!window.crypto?.subtle || !window.indexedDB) {
    throw new Error('Браузер не підтримує необхідні функції безпеки.');
  }

  await openDB();

  const vault = await get('vault');

  $('#pin-label').textContent = vault
    ? 'Введи свій PIN-код'
    : 'Створи PIN-код із 4 цифр';

  $('#pin-submit').textContent = vault
    ? 'Увійти'
    : 'Створити щоденник';

  $('#lock-copy').textContent = vault
    ? 'Твій щоденник чекає на тебе 🤍'
    : 'Твій маленький світ 🤍';

  $('#entry-date').value = today();
  $('#reminder-date').value = today();
}

$('#pin-form').addEventListener('submit', async event => {
  event.preventDefault();

  const pin = $('#pin-input').value;

  if (!/^\d{4}$/.test(pin)) {
    showError('Потрібно ввести рівно 4 цифри.');
    return;
  }

  $('#pin-submit').disabled = true;
  showError('Зачекай, відкриваємо щоденник…');

  try {
    const vault = await get('vault');

    if (!vault) {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      key = await derive(pin, salt);

      data = normalizeData(data);

      await put('salt', Array.from(salt));
      await save();
    } else {
      const storedSalt = await get('salt');

      if (!storedSalt) throw new Error('Відсутня сіль шифрування.');

      key = await derive(pin, new Uint8Array(storedSalt));
      data = normalizeData(await decrypt(vault, key));

      await save();
    }

    $('#lock').hidden = true;
    $('#journal').hidden = false;

    $('#entry-date').value = today();
    $('#reminder-date').value = today();

    render();
    showError('');

  } catch (error) {
    key = null;
    showError('Неправильний PIN або пошкоджені дані.');
  } finally {
    $('#pin-input').value = '';
    $('#pin-submit').disabled = false;
  }
});

/* LOCK */

$('#lock-now').onclick = () => {
  if (editingEntryId) cancelEntryEdit();
  if (editingPageId) cancelPageEdit();

  key = null;
  pendingPhotos = [];

  data = normalizeData({});

  $('#journal').hidden = true;
  $('#lock').hidden = false;
  $('#pin-input').value = '';
  showError('');
};

/* TABS */

document.querySelectorAll('[data-tab]').forEach(button => {
  button.onclick = () => {
    const tab = button.dataset.tab;

    document.querySelectorAll('[data-tab]').forEach(item => {
      item.classList.toggle('active', item === button);
    });

    ['diary', 'calendar', 'stats', 'goals', 'habits', 'extras', 'pages']
      .forEach(name => {
        $('#tab-' + name).hidden = name !== tab;
      });

    if (tab === 'calendar') renderCalendar();
    if (tab === 'stats') renderStats();
    if (tab === 'habits') renderHabits();
    if (tab === 'extras') renderExtras();
    if (tab === 'pages') renderPages();
  };
});

/* PHOTO HANDLING */

function fileToData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

$('#photo-input').onchange = async event => {
  pendingPhotos = [];

  for (const file of [...event.target.files].slice(0, 6)) {
    if (file.size > 2 * 1024 * 1024) {
      alert('Кожне фото має бути менше 2 МБ.');
      continue;
    }

    if (!file.type.startsWith('image/')) continue;

    pendingPhotos.push(await fileToData(file));
  }

  renderPhotoPreview();
};

function renderPhotoPreview(existing = []) {
  const photos = [...existing, ...pendingPhotos];

  $('#photo-preview').innerHTML = photos.map(photo =>
    `<img src="${esc(photo)}" alt="Фото запису">`
  ).join('');
}

/* DIARY */

$('#save-entry').onclick = async () => {
  const title = $('#entry-title').value.trim();
  const text = $('#entry-text').value.trim();
  const date = $('#entry-date').value;
  const mood = $('#entry-mood').value;

  if (!date) {
    alert('Обери дату запису.');
    return;
  }

  if (!title && !text && !pendingPhotos.length && !editingEntryId) {
    alert('Додай текст, назву або фото.');
    return;
  }

  if (!title && !text && !pendingPhotos.length && editingEntryId) {
    alert('Запис не може бути повністю порожнім.');
    return;
  }

  if (editingEntryId) {
    const entry = data.entries.find(item => item.id === editingEntryId);

    if (!entry) return;

    entry.title = title;
    entry.text = text;
    entry.date = date;
    entry.mood = mood;

    if (pendingPhotos.length) {
      entry.photos = pendingPhotos;
    }

    cancelEntryEdit(false);
  } else {
    data.entries.unshift({
      id: uid(),
      date,
      mood,
      title,
      text,
      photos: pendingPhotos
    });
  }

  await save();

  $('#entry-title').value = '';
  $('#entry-text').value = '';
  $('#entry-date').value = today();
  $('#photo-input').value = '';
  pendingPhotos = [];
  renderPhotoPreview();

  renderEntries();
  renderCalendar();
  renderStats();
};

function editEntry(id) {
  const entry = data.entries.find(item => item.id === id);
  if (!entry) return;

  editingEntryId = id;

  $('#entry-date').value = entry.date;
  $('#entry-mood').value = entry.mood;
  $('#entry-title').value = entry.title || '';
  $('#entry-text').value = entry.text || '';

  pendingPhotos = [];
  $('#photo-input').value = '';

  renderPhotoPreview(entry.photos || []);

  $('#save-entry').textContent = 'Зберегти зміни';

  $('#entry-title').scrollIntoView({
    behavior: 'smooth',
    block: 'center'
  });
}

function cancelEntryEdit(clear = true) {
  editingEntryId = null;
  pendingPhotos = [];

  $('#save-entry').textContent = 'Зберегти запис';

  if (clear) {
    $('#entry-title').value = '';
    $('#entry-text').value = '';
    $('#entry-date').value = today();
    $('#photo-input').value = '';
    renderPhotoPreview();
  }
}

function renderEntries() {
  const list = $('#entries-list');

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
        <button data-edit-entry="${esc(entry.id)}" aria-label="Редагувати">✎</button>
        <button data-delete-entry="${esc(entry.id)}" aria-label="Видалити">✕</button>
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

      if (editingEntryId === button.dataset.deleteEntry) {
        cancelEntryEdit();
      }

      await save();
      renderEntries();
      renderCalendar();
      renderStats();
    };
  });
}

/* GOALS */

$('#goal-form').onsubmit = async event => {
  event.preventDefault();

  const input = $('#goal-input');
  const text = input.value.trim();

  if (!text) return;

  data.goals.push({
    id: uid(),
    text,
    done: false,
    created: today()
  });

  input.value = '';

  await save();
  renderGoals();
};

function renderGoals() {
  const list = $('#goals-list');

  const completed = data.goals.filter(goal => goal.done).length;
  const total = data.goals.length;

  list.innerHTML = `
    <p class="muted">Виконано ${completed} із ${total} цілей.</p>
    ${data.goals.map(goal => `
      <div class="item">
        <input type="checkbox"
          data-goal="${esc(goal.id)}"
          ${goal.done ? 'checked' : ''}>
        <div class="content">
          ${esc(goal.text)}
          ${goal.done ? '<small> · Виконано ✓</small>' : ''}
        </div>
        <button data-del-goal="${esc(goal.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Додай свою першу ціль 🌷</p>'}
  `;

  list.querySelectorAll('[data-goal]').forEach(input => {
    input.onchange = async () => {
      const goal = data.goals.find(
        item => item.id === input.dataset.goal
      );

      if (!goal) return;

      goal.done = input.checked;
      await save();
      renderGoals();
    };
  });

  list.querySelectorAll('[data-del-goal]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('Видалити ціль?')) return;

      data.goals = data.goals.filter(
        goal => goal.id !== button.dataset.delGoal
      );

      await save();
      renderGoals();
    };
  });
}

/* HABITS */

function renderHabits() {
  const day = today();
  const done = data.habits[day] || [];

  $('#habits-list').innerHTML = `
    ${HABITS.map((habit, index) => `
      <label class="habit">
        <input type="checkbox"
          data-habit="${index}"
          ${done.includes(index) ? 'checked' : ''}>
        <span>${esc(habit)}</span>
      </label>
    `).join('')}

    <div class="card">
      <h3>Мій результат сьогодні 🌿</h3>
      <strong>${done.length} / ${HABITS.length}</strong>
      <div class="bar">
        <i style="width:${done.length / HABITS.length * 100}%"></i>
      </div>
      <p class="muted">
        ${done.length === HABITS.length
          ? 'Усі звички виконано! Ти молодець 🤍'
          : 'Кожен маленький крок має значення.'}
      </p>
    </div>
  `;

  $('#habits-list').querySelectorAll('[data-habit]').forEach(input => {
    input.onchange = async () => {
      const index = Number(input.dataset.habit);
      const current = data.habits[day] || [];

      data.habits[day] = input.checked
        ? [...new Set([...current, index])]
        : current.filter(item => item !== index);

      await save();
      renderHabits();
    };
  });
}

/* GRATITUDE AND WISHES */

$('#add-gratitude').onclick = async () => {
  const input = $('#gratitude-input');
  const text = input.value.trim();

  if (!text) return;

  data.gratitude.unshift({
    id: uid(),
    text,
    date: today()
  });

  input.value = '';

  await save();
  renderExtras();
};

$('#wish-form').onsubmit = async event => {
  event.preventDefault();

  const input = $('#wish-input');
  const text = input.value.trim();

  if (!text) return;

  data.wishes.push({
    id: uid(),
    text,
    done: false
  });

  input.value = '';

  await save();
  renderExtras();
};

$('#new-prompt').onclick = () => {
  $('#prompt-text').textContent =
    PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
};

function renderExtras() {
  renderReminders();

  $('#gratitude-list').innerHTML = data.gratitude.map(item => `
    <div class="item">
      <div class="content">
        ${esc(item.text)}
        <br><small>${esc(item.date)}</small>
      </div>
      <button data-del-grat="${esc(item.id)}">✕</button>
    </div>
  `).join('') || '<p class="muted">Тут будуть твої моменти вдячності 🤍</p>';

  $('#gratitude-list').querySelectorAll('[data-del-grat]').forEach(button => {
    button.onclick = async () => {
      data.gratitude = data.gratitude.filter(
        item => item.id !== button.dataset.delGrat
      );

      await save();
      renderExtras();
    };
  });

  $('#wishes-list').innerHTML = data.wishes.map(wish => `
    <div class="item">
      <input type="checkbox"
        data-wish="${esc(wish.id)}"
        ${wish.done ? 'checked' : ''}>
      <div class="content">${esc(wish.text)}</div>
      <button data-del-wish="${esc(wish.id)}">✕</button>
    </div>
  `).join('') || '<p class="muted">Запиши свою першу мрію ✨</p>';

  $('#wishes-list').querySelectorAll('[data-wish]').forEach(input => {
    input.onchange = async () => {
      const wish = data.wishes.find(
        item => item.id === input.dataset.wish
      );

      if (!wish) return;

      wish.done = input.checked;
      await save();
    };
  });

  $('#wishes-list').querySelectorAll('[data-del-wish]').forEach(button => {
    button.onclick = async () => {
      data.wishes = data.wishes.filter(
        item => item.id !== button.dataset.delWish
      );

      await save();
      renderExtras();
    };
  });
}

/* REMINDERS */

$('#reminder-form').onsubmit = async event => {
  event.preventDefault();

  const text = $('#reminder-text').value.trim();
  const date = $('#reminder-date').value;
  const time = $('#reminder-time').value;

  if (!text || !date || !time) return;

  data.reminders.push({
    id: uid(),
    text,
    date,
    time,
    done: false
  });

  $('#reminder-text').value = '';

  await save();
  renderReminders();
};

function renderReminders() {
  const list = $('#reminders-list');

  list.innerHTML = data.reminders
    .slice()
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .map(reminder => `
      <div class="item">
        <div class="content">
          <strong>${esc(reminder.text)}</strong>
          <br>
          <small>
            ${esc(reminder.date)} · ${esc(reminder.time)}
            ${reminder.done ? ' · Виконано ✓' : ''}
          </small>
        </div>
        <button data-done-reminder="${esc(reminder.id)}">
          ${reminder.done ? '↶' : '✓'}
        </button>
        <button data-del-reminder="${esc(reminder.id)}">✕</button>
      </div>
    `).join('') || '<p class="muted">Поки немає нагадувань.</p>';

  list.querySelectorAll('[data-done-reminder]').forEach(button => {
    button.onclick = async () => {
      const reminder = data.reminders.find(
        item => item.id === button.dataset.doneReminder
      );

      if (!reminder) return;

      reminder.done = !reminder.done;
      await save();
      renderReminders();
    };
  });

  list.querySelectorAll('[data-del-reminder]').forEach(button => {
    button.onclick = async () => {
      data.reminders = data.reminders.filter(
        item => item.id !== button.dataset.delReminder
      );

      await save();
      renderReminders();
    };
  });
}

function checkReminders() {
  const now = new Date();
  const currentDate = localDate(now);
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const due = data.reminders.filter(reminder =>
    !reminder.done &&
    (reminder.date < currentDate ||
      (reminder.date === currentDate && reminder.time <= currentTime))
  );

  if (!due.length) return;

  const names = due.map(item => '• ' + item.text).join('\n');

  if (confirm('Твої нагадування:\n\n' + names + '\n\nПозначити виконаними?')) {
    due.forEach(item => item.done = true);

    save().then(renderReminders).catch(console.error);
  }
}

/* CALENDAR */

function renderCalendar() {
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();

  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();

  $('#calendar-title').textContent =
    new Intl.DateTimeFormat('uk-UA', {
      month: 'long',
      year: 'numeric'
    }).format(first);

  const entryDays = new Set(data.entries.map(entry => entry.date));

  let html = '';

  for (let i = 0; i < offset; i++) {
    html += '<span class="calendar-empty"></span>';
  }

  for (let day = 1; day <= days; day++) {
    const date = [
      year,
      String(month + 1).padStart(2, '0'),
      String(day).padStart(2, '0')
    ].join('-');

    html += `
      <button class="calendar-day
        ${date === today() ? 'today' : ''}
        ${date === selectedCalendarDate ? 'selected' : ''}
        ${entryDays.has(date) ? 'has-entry' : ''}"
        data-calendar-date="${date}">
        ${day}
      </button>
    `;
  }

  $('#calendar-grid').innerHTML = html;

  $('#calendar-grid').querySelectorAll('[data-calendar-date]').forEach(button => {
    button.onclick = () => {
      selectedCalendarDate = button.dataset.calendarDate;
      renderCalendar();
    };
  });

  const entries = data.entries.filter(
    entry => entry.date === selectedCalendarDate
  );

  $('#calendar-day-title').textContent =
    new Date(selectedCalendarDate + 'T12:00:00').toLocaleDateString(
      'uk-UA',
      { day: 'numeric', month: 'long', year: 'numeric' }
    );

  $('#calendar-day-entries').innerHTML = entries.map(entry => `
    <div class="item">
      <div class="content">
        <strong>${esc(entry.title || 'Мій день')}</strong>
        <br><small>${esc(entry.mood)}</small>
        <p>${esc(entry.text || '')}</p>
      </div>
    </div>
  `).join('') || '<p class="muted">За цей день записів немає.</p>';
}

$('#calendar-prev').onclick = () => {
  calendarMonth = new Date(
    calendarMonth.getFullYear(),
    calendarMonth.getMonth() - 1,
    1
  );
  renderCalendar();
};

$('#calendar-next').onclick = () => {
  calendarMonth = new Date(
    calendarMonth.getFullYear(),
    calendarMonth.getMonth() + 1,
    1
  );
  renderCalendar();
};

/* STATISTICS */

function renderStats() {
  const entries = data.entries;
  const total = entries.length;

  $('#stats-summary').innerHTML = `
    <div class="stat-box">
      <strong>${total}</strong>
      <span>записів усього</span>
    </div>
    <div class="stat-box">
      <strong>${new Set(entries.map(entry => entry.date)).size}</strong>
      <span>днів із записами</span>
    </div>
  `;

  const counts = {};

  entries.forEach(entry => {
    const mood = entry.mood || 'Без настрою';
    counts[mood] = (counts[mood] || 0) + 1;
  });

  const max = Math.max(1, ...Object.values(counts));

  $('#mood-stats').innerHTML = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([mood, count]) => `
      <div class="mood-row">
        <span>${esc(mood)}</span>
        <div class="bar">
          <i style="width:${Math.round(count / max * 100)}%"></i>
        </div>
        <strong>${count}</strong>
      </div>
    `).join('') || '<p class="muted">Додай записи з настроєм 🌷</p>';

  const days = [];

  for (let i = 6; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);

    const iso = localDate(date);

    days.push({
      label: date.toLocaleDateString('uk-UA', { weekday: 'short' }),
      count: entries.filter(entry => entry.date === iso).length
    });
  }

  $('#week-stats').innerHTML = days.map(day => `
    <div class="week-day">
      <strong>${day.count}</strong>
      <div class="week-track">
        <i style="height:${Math.max(4, Math.min(100, day.count * 28))}%"></i>
      </div>
      <small>${esc(day.label)}</small>
    </div>
  `).join('');
}

/* PERSONAL PAGES */

function resetPageForm() {
  editingPageId = null;

  $('#page-title').value = '';
  $('#page-body').value = '';
  $('#page-icon').selectedIndex = 0;

  $('#page-form-title').textContent = 'Нова сторінка';
  $('#save-page').textContent = 'Зберегти сторінку';
  $('#cancel-page-edit').hidden = true;
}

$('#save-page').onclick = async () => {
  const title = $('#page-title').value.trim();
  const body = $('#page-body').value.trim();
  const icon = $('#page-icon').value;

  if (!title) {
    alert('Введи назву сторінки.');
    return;
  }

  if (editingPageId) {
    const page = data.pages.find(item => item.id === editingPageId);

    if (!page) return;

    page.title = title;
    page.body = body;
    page.icon = icon;
    page.updated = today();
  } else {
    data.pages.unshift({
      id: uid(),
      title,
      body,
      icon,
      created: today(),
      updated: today()
    });
  }

  await save();
  resetPageForm();
  renderPages();
};

$('#cancel-page-edit').onclick = () => resetPageForm();

function editPage(id) {
  const page = data.pages.find(item => item.id === id);
  if (!page) return;

  editingPageId = id;

  $('#page-title').value = page.title;
  $('#page-body').value = page.body;
  $('#page-icon').value = page.icon;

  $('#page-form-title').textContent = 'Редагувати сторінку';
  $('#save-page').textContent = 'Зберегти зміни';
  $('#cancel-page-edit').hidden = false;

  $('#page-form-title').scrollIntoView({
    behavior: 'smooth',
    block: 'center'
  });
}

function renderPages() {
  const list = $('#pages-list');

  list.innerHTML = data.pages.map(page => `
    <article class="item">
      <div class="content">
        <h3>${esc(page.icon)} ${esc(page.title)}</h3>
        <p>${esc(page.body || 'Поки що тут немає нотаток.')}</p>
        <small>Створено: ${esc(page.created || '')}</small>
      </div>
      <div>
        <button data-edit-page="${esc(page.id)}" aria-label="Редагувати">✎</button>
        <button data-delete-page="${esc(page.id)}" aria-label="Видалити">✕</button>
      </div>
    </article>
  `).join('') || '<p class="muted">Тут з’являтимуться твої власні сторінки 🤍</p>';

  list.querySelectorAll('[data-edit-page]').forEach(button => {
    button.onclick = () => editPage(button.dataset.editPage);
  });

  list.querySelectorAll('[data-delete-page]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('Видалити цю сторінку?')) return;

      const id = button.dataset.deletePage;

      data.pages = data.pages.filter(page => page.id !== id);

      if (editingPageId === id) resetPageForm();

      await save();
      renderPages();
    };
  });
}

/* BACKUP EXPORT */

$('#export-data').onclick = async () => {
  try {
    const backup = {
      format: 'MonJournalEncryptedBackup',
      version: 1,
      salt: await get('salt'),
      vault: await encrypt(data)
    };

    download(
      JSON.stringify(backup),
      `mon-journal-backup-${today()}.json`,
      'application/json'
    );

    alert('Зашифровану резервну копію створено 🤍');
  } catch (error) {
    alert('Не вдалося створити резервну копію.');
  }
};

/* BACKUP IMPORT */

$('#import-file').onchange = async event => {
  const file = event.target.files[0];

  if (!file) return;

  try {
    const backup = JSON.parse(await file.text());

    if (
      backup.format !== 'MonJournalEncryptedBackup' ||
      backup.version !== 1 ||
      !backup.salt ||
      !backup.vault
    ) {
      throw new Error('Неправильний формат.');
    }

    const pin = prompt('Введи PIN-код, яким було створено цю копію.');

    if (pin === null || !/^\d{4}$/.test(pin)) {
      throw new Error('Неправильний PIN.');
    }

    const restoredKey = await derive(
      pin,
      new Uint8Array(backup.salt)
    );

    const restoredData = normalizeData(
      await decrypt(backup.vault, restoredKey)
    );

    if (!confirm(
      'УВАГА! Поточні дані будуть замінені даними з резервної копії. Продовжити?'
    )) {
      return;
    }

    const oldKey = key;

    try {
      key = restoredKey;
      data = restoredData;

      await put('salt', backup.salt);
      await save();

      render();

      alert('Резервну копію успішно відновлено 🤍');
    } catch (error) {
      key = oldKey;
      throw error;
    }

  } catch (error) {
    alert('Не вдалося відкрити копію. Перевір файл і PIN-код.');
  } finally {
    event.target.value = '';
  }
};

/* DOWNLOAD */

function download(content, name, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = name;

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* CHANGE PIN */

$('#change-pin').onclick = async () => {
  const oldPin = prompt('Введи поточний PIN-код.');

  if (oldPin === null) return;

  if (!/^\d{4}$/.test(oldPin)) {
    alert('PIN має складатися з 4 цифр.');
    return;
  }

  try {
    const vault = await get('vault');
    const oldSalt = await get('salt');

    const oldKey = await derive(
      oldPin,
      new Uint8Array(oldSalt)
    );

    const currentData = normalizeData(
      await decrypt(vault, oldKey)
    );

    const nextPin = prompt('Введи новий PIN-код із 4 цифр.');

    if (nextPin === null) return;

    if (!/^\d{4}$/.test(nextPin)) {
      alert('Новий PIN має складатися рівно з 4 цифр.');
      return;
    }

    if (nextPin === oldPin) {
      alert('Новий PIN має відрізнятися від старого.');
      return;
    }

    const newSalt = crypto.getRandomValues(new Uint8Array(16));
    const newKey = await derive(nextPin, newSalt);

    const newVault = await encrypt(currentData, newKey);

    await put('salt', Array.from(newSalt));
    await put('vault', newVault);

    key = newKey;
    data = currentData;

    alert('PIN-код успішно змінено 🤍');

  } catch (error) {
    alert('Не вдалося змінити PIN. Перевір старий код.');
  }
};

/* PRINT */

$('#print-pdf').onclick = () => {
  window.print();
};

/* SERVICE WORKER */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch(error => console.warn('Service worker:', error));
  });
}

/* START */

function render() {
  renderEntries();
  renderGoals();
  renderHabits();
  renderExtras();
  renderCalendar();
  renderStats();
  renderPages();
  checkReminders();
}

boot().catch(error => {
  console.error(error);
  showError(
    'Не вдалося відкрити сховище. Перевір підключення та спробуй Safari.'
  );
});
