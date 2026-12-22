const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
// Local calendar date. toISOString() is UTC, which in India is "yesterday" until 5:30 am.
const dateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => dateKey();

const CLOUD_SYNC_KEYS = ['transactions', 'music', 'notes', 'habits', 'checks', 'intention', 'mode', 'theme', 'bg',
  'musicAlbums', 'cloudTrackMeta', 'focusLog'];
const cloudSaveTimers = {};

const load = (k, d) => {
  try {
    const raw = localStorage.getItem('forma_' + k);
    return raw === null ? d : (JSON.parse(raw) ?? d);
  } catch {
    return d;
  }
};

// Keys edited while signed in that the cloud has not confirmed yet (e.g. offline).
function dirtyKeys() {
  const d = load('dirty', null);
  return d && cloudUser && d.uid === cloudUser.id ? d.keys : [];
}

function setDirty(k, on) {
  const keys = new Set(dirtyKeys());
  on ? keys.add(k) : keys.delete(k);
  localStorage.setItem('forma_dirty', JSON.stringify({ uid: cloudUser.id, keys: [...keys] }));
}

async function pushKey(k) {
  if (!cloudClient || !cloudUser) return;
  const raw = localStorage.getItem('forma_' + k);
  if (raw === null) return;
  const { error } = await cloudClient
    .from('forma_workspace')
    .upsert(
      { user_id: cloudUser.id, data_key: k, data_value: JSON.parse(raw), updated_at: new Date().toISOString() },
      { onConflict: 'user_id,data_key' }
    );
  if (error) {
    if ($('#sbStatus')) $('#sbStatus').textContent = 'Cloud sync issue: ' + error.message;
  } else if (cloudUser && localStorage.getItem('forma_' + k) === raw) {
    setDirty(k, false);
  }
}

window.addEventListener('online', () => dirtyKeys().forEach(pushKey));

const save = (k, v) => {
  try {
    localStorage.setItem('forma_' + k, JSON.stringify(v));
  } catch (err) {
    console.warn('localStorage save failed for', k, err);
    return;
  }
  if (cloudClient && cloudUser && CLOUD_SYNC_KEYS.includes(k)) {
    setDirty(k, true);
    clearTimeout(cloudSaveTimers[k]);
    cloudSaveTimers[k] = setTimeout(() => pushKey(k), 450);
  }
};

let transactions = load('transactions', []);
let music = load('music', []);
let notes = load('notes', []);
let habits = load('habits', ['Drink water', 'Read for 10 minutes', 'Move your body']);
let checks = load('checks', {});

function money(n) {
  return (n < 0 ? '−₹' : '₹') + Math.abs(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

let toastTimer = null;
function toast(msg, opts = null) {
  const t = $('#toast');
  if (!t) return;
  clearTimeout(toastTimer);
  t.innerHTML = '';
  t.classList.remove('has-action');

  if (opts && opts.actionLabel && typeof opts.onAction === 'function') {
    const span = document.createElement('span');
    span.textContent = msg;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = opts.actionLabel;
    btn.onclick = () => {
      clearTimeout(toastTimer);
      t.classList.remove('show', 'has-action');
      opts.onAction();
    };
    t.appendChild(span);
    t.appendChild(btn);
    t.classList.add('has-action');
  } else {
    t.textContent = msg;
  }

  t.classList.add('show');
  const duration = (opts && opts.duration) ? opts.duration : 2300;
  toastTimer = setTimeout(() => {
    t.classList.remove('show', 'has-action');
  }, duration);
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function safeImgUrl(u) {
  const s = String(u ?? '').trim();
  if (!s) return '';
  if (/^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(s)) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch { }
  return '';
}

function safeHttpUrl(u) {
  try {
    const parsed = new URL(String(u ?? '').trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch { }
  return '';
}

function showPage(p) {
  $$('.page').forEach(x => x.classList.toggle('active', x.id === 'page-' + p));
  $$('.nav button').forEach(x => x.classList.toggle('active', x.dataset.page === p));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (p === 'timer') drawClock();
  if (p === 'music') {
    renderCoverGallery();
    renderMusic();
  }
  if (p === 'home') requestAnimationFrame(() => renderCoverMarquee(false));
}

$$('.nav button').forEach(b => {
  b.onclick = () => showPage(b.dataset.page);
});

$$('[data-go]').forEach(el => {
  el.addEventListener('click', () => showPage(el.dataset.go));
  if (el.getAttribute('role') === 'link') {
    el.addEventListener('keydown', e => {
      if (e.target === el && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        showPage(el.dataset.go);
      }
    });
  }
});

// Header dates
const nowFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
$('#todayLabel').textContent = nowFmt.toUpperCase();
$('#datePill').textContent = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date());

// Daily intention with subtle saved indicator
let intentionSaveTimer = null;
$('#intention').value = load('intention', '');
$('#intention').oninput = e => {
  const badge = $('#intentionSavedState');
  if (badge) badge.textContent = 'Saving…';
  save('intention', e.target.value);
  clearTimeout(intentionSaveTimer);
  intentionSaveTimer = setTimeout(() => {
    if (badge) badge.textContent = 'Saved';
  }, 420);
};

$('#txDate').value = today();

// ============================================================================
// OVERVIEW RENDERING (REACTIVE DATA-DRIVEN CARDS)
// ============================================================================
function renderOverview() {
  const musicTotal = music.length + cloudTracks.length;
  $('#overviewMusicCount').textContent = musicTotal + ' saved';
  $('#overviewMusicMeta').textContent = musicTotal
    ? `${musicTotal} favourite${musicTotal === 1 ? '' : 's'} in your library.`
    : 'Your soundtrack, on repeat.';

  $('#overviewExpenseCount').textContent = transactions.length + ' entr' + (transactions.length === 1 ? 'y' : 'ies');
  $('#overviewExpenseMeta').textContent = transactions.length
    ? 'Your money, a little more organised.'
    : 'Keep track without the stress.';

  const barEls = $$('#overviewExpenseBars i');
  if (barEls.length) {
    const expOnly = transactions.filter(t => t.type === 'expense');
    if (expOnly.length) {
      const catMap = {};
      expOnly.forEach(t => { catMap[t.category] = (catMap[t.category] || 0) + t.amount; });
      const vals = Object.values(catMap).sort((a, b) => b - a);
      const maxVal = Math.max(...vals, 1);
      const shape = [0.42, 0.68, 0.54, 0.94, 0.72, 0.86, 0.6];
      barEls.forEach((bar, i) => {
        const pct = vals.length >= barEls.length
          ? Math.max(24, Math.min(98, Math.round((vals[i] / maxVal) * 96)))
          : i < vals.length
            ? Math.max(30, Math.min(98, Math.round((vals[i] / maxVal) * 96)))
            : Math.round(shape[i] * 78);
        bar.style.setProperty('--bar-h', pct + '%');
      });
    } else {
      const defaults = [36, 60, 44, 88, 64, 96, 72];
      barEls.forEach((bar, i) => bar.style.setProperty('--bar-h', defaults[i] + '%'));
    }
  }

  $('#overviewNotesCount').textContent = notes.length + ' note' + (notes.length === 1 ? '' : 's');
  const notePreview = $('#overviewNotePreview');
  if (notePreview) {
    notePreview.textContent = notes.length && notes[0].title ? notes[0].title : 'dear future me,';
  }

  const done = habits.filter((h, i) => checks[today() + '_' + i]).length;
  $('#overviewHabitsCount').textContent = done + ' / ' + habits.length + ' done today';
  $('#habitProgressFill').style.width = (habits.length ? (done / habits.length) * 100 : 0) + '%';

  const tilesEl = $('#overviewHabitTiles');
  if (tilesEl) {
    const shown = habits.length ? habits.slice(0, 5) : ['1', '2', '3', '4'];
    tilesEl.innerHTML = shown.map((h, i) => {
      const isDone = habits.length ? Boolean(checks[today() + '_' + i]) : false;
      const title = habits.length ? escapeHTML(h) : 'Add a habit';
      return `<div class="habit-check ${isDone ? 'checked' : ''}" title="${title}">${isDone ? '✓' : '·'}</div>`;
    }).join('');
  }

  $('#overviewDate').textContent = new Intl.DateTimeFormat('en-IN', {
    weekday: 'long', day: 'numeric', month: 'short'
  }).format(new Date());
}

// ============================================================================
// EXPENSES
// ============================================================================
function renderTransactions() {
  const inc = transactions.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const out = transactions.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  $('#incomeTotal').textContent = money(inc);
  $('#expenseTotal').textContent = money(out);
  $('#netTotal').textContent = money(inc - out);

  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const icons = {
    Food: '🍜', Transport: '🚌', Shopping: '🛍️', Bills: '⌂',
    Entertainment: '♫', Education: '✎', Health: '✚'
  };
  const row = (t, idx) => `
    <div class="transaction" data-tx-id="${t.id}" style="animation-delay:${Math.min(idx * 35, 280)}ms">
      <div class="avatar">${t.type === 'income' ? '↙' : (icons[t.category] || '•')}</div>
      <div class="grow">
        <div class="tname">${escapeHTML(t.name)}</div>
        <div class="tmeta">${escapeHTML(t.category)} · ${escapeHTML(t.date)}</div>
      </div>
      <div class="amount ${t.type === 'income' ? 'positive' : 'negative'}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</div>
      <button type="button" class="iconbtn" data-delete-tx="${t.id}" title="Delete" aria-label="Delete transaction">×</button>
    </div>`;

  const q = ($('#txSearch').value || '').toLowerCase();
  const filtered = sorted.filter(t => (t.name + ' ' + t.category).toLowerCase().includes(q));
  $('#transactionList').innerHTML = filtered.map(row).join('') || '<div class="empty">Nothing here yet.</div>';

  const cats = {};
  transactions.filter(t => t.type === 'expense').forEach(t => {
    cats[t.category] = (cats[t.category] || 0) + t.amount;
  });
  const max = Math.max(1, ...Object.values(cats));
  $('#categoryBars').innerHTML = Object.entries(cats)
    .sort((a, b) => b[1] - a[1])
    .map(([c, v], idx) => `
      <div class="barrow">
        <span>${escapeHTML(c)}</span>
        <div class="bar"><span style="width:${(v / max) * 100}%;animation-delay:${idx * 60}ms"></span></div>
        <b>${money(v)}</b>
      </div>`)
    .join('') || '<div class="empty">Your category breakdown will appear here.</div>';

  $$('[data-delete-tx]').forEach(b => {
    b.onclick = () => {
      const id = Number(b.dataset.deleteTx);
      const removed = transactions.find(t => t.id === id);
      const rowEl = b.closest('.transaction');
      if (!removed || rowEl.classList.contains('is-removing')) return;
      rowEl.classList.add('is-removing');
      setTimeout(() => {
        transactions = transactions.filter(t => t.id !== id);
        save('transactions', transactions);
        renderTransactions();
        offerUndo('Transaction removed', () => {
          transactions.push(removed);
          save('transactions', transactions);
          renderTransactions();
        });
      }, 210);
    };
  });

  renderOverview();
}

$('#expenseForm').onsubmit = e => {
  e.preventDefault();
  transactions.push({
    id: Date.now(),
    name: $('#txName').value.trim(),
    amount: Number($('#txAmount').value),
    type: $('#txType').value,
    category: $('#txCategory').value,
    date: $('#txDate').value
  });
  save('transactions', transactions);
  e.target.reset();
  $('#txDate').value = today();
  renderTransactions();
  toast('Transaction added');
};
$('#txSearch').oninput = renderTransactions;

// ============================================================================
// FOCUS TIMER — 60FPS SVG PROGRESS RING + LIVE OVERVIEW SYNC
// ============================================================================
const TIMER_CIRCUMFERENCE = 2 * Math.PI * 154;
const MINI_CIRCUMFERENCE = 2 * Math.PI * 54;

(function buildTimerTicks() {
  const g = $('#timerTicks');
  if (!g) return;
  let markup = '';
  for (let i = 0; i < 60; i++) {
    const angle = (i * 6) - 90;
    const isMajor = i % 5 === 0;
    const rOuter = 171;
    const rInner = isMajor ? 162 : 166;
    const rad = (angle * Math.PI) / 180;
    const x1 = (180 + Math.cos(rad) * rInner).toFixed(2);
    const y1 = (180 + Math.sin(rad) * rInner).toFixed(2);
    const x2 = (180 + Math.cos(rad) * rOuter).toFixed(2);
    const y2 = (180 + Math.sin(rad) * rOuter).toFixed(2);
    markup += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${isMajor ? 'major' : ''}"></line>`;
  }
  g.innerHTML = markup;
})();

const timerProgressEl = $('#timerProgress');
const timerProgressGlowEl = $('#timerProgressGlow');
if (timerProgressEl) {
  timerProgressEl.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
  timerProgressEl.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE);
}
if (timerProgressGlowEl) {
  timerProgressGlowEl.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
  timerProgressGlowEl.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE);
}

let mode = 'stopwatch';
let running = false;
let startAt = 0;
let elapsed = 0;
let rafId = null;
let fallbackInterval = null;
let target = 25 * 60 * 1000;
let laps = [];
let pomo = { phase: 'focus', round: 0 };

function format(ms, centi = true) {
  const x = Math.max(0, ms);
  const h = Math.floor(x / 3600000);
  const m = Math.floor(x / 60000) % 60;
  const s = Math.floor(x / 1000) % 60;
  const cs = Math.floor((x % 1000) / 10);
  return h
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${centi ? '.' + String(cs).padStart(2, '0') : ''}`;
}

function current() {
  return elapsed + (running ? Date.now() - startAt : 0);
}

function drawClock() {
  const cur = current();
  const isStopwatch = mode === 'stopwatch';
  const remaining = Math.max(0, target - cur);
  const displayMs = isStopwatch ? cur : remaining;

  $('#clock').textContent = format(isStopwatch ? displayMs : Math.ceil(displayMs / 1000) * 1000, isStopwatch);
  document.title = running ? `${format(isStopwatch ? cur : Math.ceil(remaining / 1000) * 1000, false)} · Forma` : 'Forma — Your personal space';
  $('#timerCaption').textContent = isStopwatch ? 'STOPWATCH' : mode === 'pomodoro' ? pomoLabel() : 'COUNTDOWN';

  const isComplete = !isStopwatch && cur >= target && target > 0;
  $('#timerHint').textContent = isStopwatch
    ? 'Every minute is a fresh start.'
    : isComplete
      ? 'Session complete. Take a breath.'
      : 'Stay with one thing at a time.';

  const statusPill = $('#timerStatusPill');
  if (statusPill) {
    statusPill.textContent = running ? 'FOCUS ACTIVE' : isComplete ? 'COMPLETE' : cur > 0 ? 'PAUSED' : 'READY';
  }

  $('#timerRing').classList.toggle('running', running);
  const glow = $('#timerAmbientGlow');
  if (glow) glow.classList.toggle('running', running);
  $('#startTimer').textContent = running ? 'Pause' : 'Start';

  const frac = isStopwatch
    ? (cur % 60000) / 60000
    : (target > 0 ? Math.min(1, cur / target) : 0);
  const offset = TIMER_CIRCUMFERENCE * (1 - frac);

  if (timerProgressEl) timerProgressEl.style.strokeDashoffset = offset.toFixed(2);
  if (timerProgressGlowEl) timerProgressGlowEl.style.strokeDashoffset = offset.toFixed(2);
  const orbGroup = $('#timerOrbGroup');
  if (orbGroup) orbGroup.setAttribute('transform', `rotate(${(frac * 360).toFixed(2)} 180 180)`);

  const miniArc = $('#overviewTimerArc');
  const miniDigits = $('#overviewTimerDigits');
  const miniLabel = $('#overviewTimerLabel');
  const miniChip = $('#overviewTimerChip');
  const miniVisual = $('#overviewFocusVisual');
  if (miniArc && miniDigits && miniLabel && miniChip && miniVisual) {
    const miniFrac = cur > 0 || running ? frac : 0.72;
    miniArc.style.strokeDasharray = String(MINI_CIRCUMFERENCE);
    miniArc.style.strokeDashoffset = (MINI_CIRCUMFERENCE * (1 - miniFrac)).toFixed(2);
    if (isStopwatch && (running || cur > 0)) {
      const secs = Math.floor(cur / 1000);
      miniDigits.textContent = secs >= 60 ? Math.floor(secs / 60) : String(secs).padStart(2, '0');
      miniLabel.textContent = secs >= 60 ? 'MIN' : 'SEC';
    } else {
      const minsLeft = Math.max(0, Math.ceil((isStopwatch ? target : remaining) / 60000));
      miniDigits.textContent = String(minsLeft);
      miniLabel.textContent = 'MIN';
    }
    miniVisual.classList.toggle('is-running', running);
    miniChip.textContent = running ? 'In focus' : isComplete ? 'Complete' : cur > 0 ? 'Paused' : 'Ready';
  }
}

function stop() {
  running = false;
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  if (fallbackInterval) { clearInterval(fallbackInterval); fallbackInterval = null; }
  drawClock();
}

function reset() {
  stop();
  elapsed = 0;
  laps = [];
  $('#laps').innerHTML = '';
  if (mode !== 'stopwatch') target = phaseMinutes() * 60000;
  drawClock();
  saveTimerState();
}

function tickFrame() {
  if (!running) return;
  drawClock();
  if (mode !== 'stopwatch' && current() >= target) {
    finishTimer();
    return;
  }
  rafId = requestAnimationFrame(tickFrame);
}

function setMode(m) {
  stop();
  mode = m;
  elapsed = 0;
  pomo = { phase: 'focus', round: 0 };
  $('#minutes').value = 25;
  target = 25 * 60000;
  $$('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  $('#timerCustom').style.display = m === 'stopwatch' ? 'none' : 'flex';
  $('#presets').style.display = m === 'stopwatch' ? 'none' : 'flex';
  $('#lapTimer').style.display = m === 'stopwatch' ? '' : 'none';
  drawClock();
}

$$('[data-mode]').forEach(b => { b.onclick = () => { setMode(b.dataset.mode); saveTimerState(); }; });

function runClock() {
    running = true;
    rafId = requestAnimationFrame(tickFrame);
    fallbackInterval = setInterval(() => {
      if (running && mode !== 'stopwatch' && current() >= target) {
        finishTimer();
      } else if (running && document.hidden) {
        drawClock();
      }
    }, 500);
    drawClock();
}

$('#startTimer').onclick = () => {
  if (running) {
    elapsed = current();
    stop();
  } else {
    if (mode !== 'stopwatch' && current() >= target) elapsed = 0;
    if (mode !== 'stopwatch') primeAlerts();
    startAt = Date.now();
    runClock();
  }
  saveTimerState();
};

$('#resetTimer').onclick = reset;

$('#lapTimer').onclick = () => {
  if (mode === 'stopwatch' && running) {
    laps.unshift(format(current()));
    $('#laps').innerHTML = laps
      .map((x, i) => `<div class="lap-row"><span>Lap ${laps.length - i}</span><b>${x}</b></div>`)
      .join('');
  }
};

function setLength(min) {
  stop();
  const m = Math.min(999, Math.max(1, Math.round(Number(min)) || 25));
  $('#minutes').value = m;
  pomo.phase = 'focus';
  elapsed = 0;
  target = m * 60000;
  drawClock();
  saveTimerState();
}

$('#minutes').onchange = () => setLength($('#minutes').value);
$$('[data-min]').forEach(b => { b.onclick = () => setLength(b.dataset.min); });

setMode('stopwatch');

// ============================================================================
// INDEXEDDB MEDIA STORAGE (Artist Covers + Song/Album Covers, Version 2)
// ============================================================================
const COVER_DB_NAME = 'forma_media_db';
const COVER_DB_VERSION = 2;
const COVER_STORE_NAME = 'music_covers';
const SONG_COVER_STORE_NAME = 'song_covers';

let songCoverCache = new Map();

function openCoverDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(COVER_DB_NAME, COVER_DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(COVER_STORE_NAME)) {
        db.createObjectStore(COVER_STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SONG_COVER_STORE_NAME)) {
        db.createObjectStore(SONG_COVER_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked by another tab'));
  });
}

async function idbGetAllCovers() {
  try {
    const db = await openCoverDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(COVER_STORE_NAME, 'readonly');
      const req = tx.objectStore(COVER_STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return load('customCoversFallback', []);
  }
}

async function idbPutCover(record) {
  try {
    const db = await openCoverDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(COVER_STORE_NAME, 'readwrite');
      tx.objectStore(COVER_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const fallback = load('customCoversFallback', []).filter(c => c.id !== record.id);
    fallback.unshift(record);
    try {
      localStorage.setItem('forma_customCoversFallback', JSON.stringify(fallback.slice(0, 6)));
    } catch {
      toast('Storage limit reached — try a smaller image');
    }
  }
}

async function idbDeleteCover(id) {
  try {
    const db = await openCoverDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(COVER_STORE_NAME, 'readwrite');
      tx.objectStore(COVER_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const fallback = load('customCoversFallback', []).filter(c => c.id !== id);
    localStorage.setItem('forma_customCoversFallback', JSON.stringify(fallback));
  }
}

async function idbClearCovers() {
  try {
    const db = await openCoverDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([COVER_STORE_NAME, SONG_COVER_STORE_NAME], 'readwrite');
      tx.objectStore(COVER_STORE_NAME).clear();
      tx.objectStore(SONG_COVER_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    songCoverCache.clear();
  } catch {
    localStorage.removeItem('forma_customCoversFallback');
  }
}

async function idbGetAllSongCovers() {
  try {
    const db = await openCoverDB();
    if (!db.objectStoreNames.contains(SONG_COVER_STORE_NAME)) return [];
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SONG_COVER_STORE_NAME, 'readonly');
      const req = tx.objectStore(SONG_COVER_STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function idbPutSongCover(id, dataUrl) {
  songCoverCache.set(id, dataUrl);
  try {
    const db = await openCoverDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SONG_COVER_STORE_NAME, 'readwrite');
      tx.objectStore(SONG_COVER_STORE_NAME).put({ id, dataUrl, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('Could not persist song cover in IndexedDB', err);
  }
}

async function idbDeleteSongCover(id) {
  if (!id) return;
  songCoverCache.delete(id);
  try {
    const db = await openCoverDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SONG_COVER_STORE_NAME, 'readwrite');
      tx.objectStore(SONG_COVER_STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { }
}

// ============================================================================
// ARTIST PHOTOGRAPH COVER SYSTEM (JS-Driven Endless Right-to-Left Marquee)
// ============================================================================
const BUILTIN_COVERS = [];
const MARQUEE_CARD_WIDTH = 244;
const MARQUEE_SPEED_PX = 52;       // higher = faster right-to-left scroll
const DISC_SPIN_DEG_PER_SEC = 58;  // higher = faster counter-clockwise vinyl spin

let customCovers = [];
let selectedCoverId = load('selectedCoverId', '');
let autoRotateCovers = load('autoRotateCovers', true);
let vinylSpinning = load('marqueeSpinning', true);
let artistRotateTimer = null;
let lastMarqueeSignature = '';
let marqueeResizeTimer = null;

let marqueeRafId = null;
let marqueeLastTime = 0;
let marqueeOffsetX = 0;
let marqueeDiscAngle = 0;
let marqueeHalfWidth = 0;
let marqueeIsSingle = false;
let marqueeTrackEl = null;
let marqueeGroupAEl = null;
let marqueeViewportEl = null;
let marqueeDiscEls = [];

function injectMarqueeStyles() {
  if ($('#formaMarqueeStyles')) return;
  const style = document.createElement('style');
  style.id = 'formaMarqueeStyles';
  style.textContent = `
    .music-overview {
      min-width: 0 !important;
      overflow: hidden !important;
    }
    .music-art-wrap {
      display: block !important;
      width: 100% !important;
      max-width: 100% !important;
      min-width: 0 !important;
      overflow: hidden !important;
      box-sizing: border-box !important;
    }
    .music-art-wrap.is-marquee-active #musicArt {
      display: none !important;
    }
    .vinyl-marquee-viewport {
      position: relative !important;
      z-index: 2 !important;
      display: block !important;
      width: 100% !important;
      max-width: 100% !important;
      min-width: 0 !important;
      overflow: hidden !important;
      padding: 16px 0 12px !important;
      box-sizing: border-box !important;
      -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 7%, #000 93%, transparent 100%);
      mask-image: linear-gradient(90deg, transparent 0%, #000 7%, #000 93%, transparent 100%);
    }
    .vinyl-marquee-track,
    .vinyl-marquee-viewport.is-single .vinyl-marquee-track,
    .mcard-disc {
      animation: none !important;
    }
    .vinyl-marquee-track {
      display: flex !important;
      flex-direction: row !important;
      flex-wrap: nowrap !important;
      align-items: center !important;
      width: max-content !important;
      will-change: transform;
      transform: translate3d(0, 0, 0);
    }
    .vinyl-marquee-group {
      display: flex !important;
      flex-direction: row !important;
      flex-wrap: nowrap !important;
      align-items: center !important;
      flex-shrink: 0 !important;
    }
    .mcard {
      flex: 0 0 244px !important;
      width: 244px !important;
      padding-right: 28px !important;
      box-sizing: border-box !important;
      cursor: pointer;
      user-select: none;
    }
    .mcard-stage {
      position: relative !important;
      width: 196px !important;
      height: 120px !important;
      margin: 0 auto 10px !important;
    }
    .mcard-disc {
      position: absolute !important;
      right: 0 !important;
      top: 4px !important;
      width: 112px !important;
      height: 112px !important;
      border-radius: 50% !important;
      z-index: 1 !important;
      background:
        repeating-radial-gradient(
          circle at center,
          rgba(255, 255, 255, 0.06) 0px,
          rgba(255, 255, 255, 0.06) 1px,
          transparent 2px,
          transparent 4px
        ),
        radial-gradient(circle at center, #1b1b1f 0%, #09090b 68%, #232329 100%) !important;
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.42) !important;
      will-change: transform;
    }
    .mcard-disc::before {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: 50%;
      background: conic-gradient(
        from 18deg,
        transparent 0deg 35deg,
        rgba(255, 255, 255, 0.16) 52deg,
        transparent 70deg 210deg,
        rgba(255, 255, 255, 0.11) 228deg,
        transparent 246deg 360deg
      );
      pointer-events: none;
    }
    .mcard-label {
      position: absolute !important;
      inset: 32% !important;
      border-radius: 50% !important;
      overflow: hidden !important;
      background-color: #27272a;
      background-size: cover !important;
      background-position: center !important;
      border: 2px solid rgba(255, 255, 255, 0.3) !important;
      box-shadow: inset 0 0 8px rgba(0, 0, 0, 0.45) !important;
    }
    .mcard-hole {
      position: absolute !important;
      left: 50% !important;
      top: 50% !important;
      width: 9px !important;
      height: 9px !important;
      transform: translate(-50%, -50%) !important;
      border-radius: 50% !important;
      background: #111 !important;
      border: 1.5px solid rgba(255, 255, 255, 0.58) !important;
      z-index: 3 !important;
    }
    .mcard-sleeve {
      position: absolute !important;
      left: 0 !important;
      top: 0 !important;
      width: 116px !important;
      height: 120px !important;
      border-radius: 12px !important;
      overflow: hidden !important;
      z-index: 2 !important;
      background: linear-gradient(145deg, #27272a, #18181b);
      border: 1px solid rgba(255, 255, 255, 0.22);
      box-shadow: 0 12px 26px rgba(0, 0, 0, 0.36);
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      color: #fff;
      font-weight: 800;
      font-size: 28px;
      letter-spacing: 0.06em;
    }
    .mcard.is-active .mcard-sleeve {
      border-color: rgba(255, 255, 255, 0.72) !important;
      box-shadow: 0 14px 30px rgba(0, 0, 0, 0.48), 0 0 0 2px rgba(255, 255, 255, 0.22) !important;
    }
    .mcard-sleeve::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(135deg, rgba(255,255,255,0.16) 0%, transparent 44%, rgba(0,0,0,0.24) 100%);
      pointer-events: none;
    }
    .mcard-photo {
      width: 100% !important;
      height: 100% !important;
      object-fit: cover !important;
      object-position: center top !important;
      display: block !important;
    }
    .mcard-meta {
      width: 196px !important;
      margin: 0 auto !important;
      text-align: center !important;
    }
    .mcard-name {
      font-size: 12px !important;
      font-weight: 800 !important;
      letter-spacing: 0.1em !important;
      color: #fff !important;
      text-shadow: 0 1px 8px rgba(0, 0, 0, 0.55);
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .mcard-mood {
      font-size: 9.5px !important;
      font-weight: 600 !important;
      letter-spacing: 0.14em !important;
      color: rgba(255, 255, 255, 0.76) !important;
      text-shadow: 0 1px 6px rgba(0, 0, 0, 0.45);
      text-transform: uppercase !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      margin-top: 2px !important;
    }
  `;
  document.head.appendChild(style);
}

function getAllCovers() {
  return [...customCovers, ...BUILTIN_COVERS];
}

function getActiveCover() {
  const all = getAllCovers();
  return all.find(c => c.id === selectedCoverId) || all[0] || null;
}

function makeInitials(name) {
  const parts = String(name || 'F').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'F';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function labelFromFilename(fileName) {
  const base = String(fileName || 'ARTIST').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (base || 'MY COVER').toUpperCase().slice(0, 28);
}

function compressImageToDataUrl(file, maxEdge = 1080, quality = 0.86) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupt image'));
      img.onload = () => {
        let { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h) {
          resolve(reader.result);
          return;
        }
        const scale = Math.min(1, maxEdge / Math.max(w, h));
        const cw = Math.round(w * scale);
        const ch = Math.round(h * scale);
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        try {
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(reader.result);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function ensureMarqueeViewport() {
  injectMarqueeStyles();
  const wrap = $('.music-art-wrap');
  if (!wrap) return null;
  let viewport = $('#vinylMarqueeViewport');
  if (!viewport) {
    viewport = document.createElement('div');
    viewport.id = 'vinylMarqueeViewport';
    viewport.className = 'vinyl-marquee-viewport';
    wrap.appendChild(viewport);
  }
  return viewport;
}

function buildMarqueeCard(cover, isClone = false) {
  const isActive = cover.id === selectedCoverId;
  const safeUrl = cover.dataUrl ? String(cover.dataUrl).replace(/'/g, '%27') : '';
  const sleeveMedia = safeUrl
    ? `<img class="mcard-photo" src="${cover.dataUrl}" alt="${escapeHTML(cover.name)}" draggable="false">`
    : `<span>${escapeHTML(cover.initial || makeInitials(cover.name))}</span>`;
  const labelStyle = safeUrl ? `style="background-image:url('${safeUrl}')"` : '';
  return `
    <div class="mcard ${isActive ? 'is-active' : ''}" data-marquee-cover="${escapeHTML(cover.id)}" ${isClone ? 'aria-hidden="true"' : ''}>
      <div class="mcard-stage">
        <div class="mcard-disc">
          <div class="mcard-label" ${labelStyle}></div>
          <div class="mcard-hole"></div>
        </div>
        <div class="mcard-sleeve">${sleeveMedia}</div>
      </div>
      <div class="mcard-meta">
        <div class="mcard-name">${escapeHTML(cover.name)}</div>
        <div class="mcard-mood">${escapeHTML(cover.mood || 'PERSONAL EDITION')}</div>
      </div>
    </div>`;
}

function updateActiveMarqueeHighlight() {
  $$('#vinylMarqueeViewport .mcard').forEach(el => {
    el.classList.toggle('is-active', el.dataset.marqueeCover === selectedCoverId);
  });
}

function stopMarqueeLoop() {
  if (marqueeRafId !== null) {
    cancelAnimationFrame(marqueeRafId);
    marqueeRafId = null;
  }
  marqueeLastTime = 0;
}

function stepMarquee(now) {
  if (!marqueeLastTime) marqueeLastTime = now;
  const dt = Math.min(0.05, Math.max(0, (now - marqueeLastTime) / 1000));
  marqueeLastTime = now;

  if (vinylSpinning && marqueeTrackEl && marqueeViewportEl) {
    const vpW = marqueeViewportEl.clientWidth;
    if (vpW > 0) {
      if (marqueeIsSingle) {
        marqueeOffsetX -= MARQUEE_SPEED_PX * dt;
        if (marqueeOffsetX < -MARQUEE_CARD_WIDTH) {
          marqueeOffsetX = vpW;
        }
      } else {
        const measured = marqueeGroupAEl ? marqueeGroupAEl.offsetWidth : 0;
        if (measured > 0) marqueeHalfWidth = measured;
        if (marqueeHalfWidth > 0) {
          marqueeOffsetX -= MARQUEE_SPEED_PX * dt;
          while (marqueeOffsetX <= -marqueeHalfWidth) {
            marqueeOffsetX += marqueeHalfWidth;
          }
        }
      }
      marqueeTrackEl.style.transform = `translate3d(${marqueeOffsetX.toFixed(2)}px, 0, 0)`;

      marqueeDiscAngle = (marqueeDiscAngle - DISC_SPIN_DEG_PER_SEC * dt + 360) % 360;
      const rot = `rotate(${marqueeDiscAngle.toFixed(1)}deg)`;
      for (let i = 0; i < marqueeDiscEls.length; i++) {
        marqueeDiscEls[i].style.transform = rot;
      }
    }
  }

  marqueeRafId = requestAnimationFrame(stepMarquee);
}

function startMarqueeLoop() {
  if (marqueeRafId === null) {
    marqueeLastTime = 0;
    marqueeRafId = requestAnimationFrame(stepMarquee);
  }
}

function renderCoverMarquee(force = false) {
  const wrap = $('.music-art-wrap');
  const viewport = ensureMarqueeViewport();
  if (!wrap || !viewport) return;

  const all = getAllCovers();
  if (!all.length) {
    stopMarqueeLoop();
    wrap.classList.remove('is-marquee-active');
    viewport.innerHTML = '';
    marqueeTrackEl = null;
    marqueeGroupAEl = null;
    marqueeViewportEl = null;
    marqueeDiscEls = [];
    lastMarqueeSignature = '';
    return;
  }

  wrap.classList.add('is-marquee-active');
  const isSingle = all.length === 1;
  const vpWidth = Math.max(viewport.clientWidth || wrap.clientWidth || 720, 320);
  const copiesPerHalf = isSingle ? 1 : Math.max(1, Math.ceil(vpWidth / (all.length * MARQUEE_CARD_WIDTH)) + 1);
  const sig = `${isSingle ? 'S' : 'M'}|${copiesPerHalf}|` + all.map(c =>
    `${c.id}:${c.name}:${c.mood || ''}:${(c.dataUrl || '').length}`
  ).join('~');

  if (!force && sig === lastMarqueeSignature && marqueeTrackEl) {
    updateActiveMarqueeHighlight();
    applyVinylSpinState();
    startMarqueeLoop();
    return;
  }
  lastMarqueeSignature = sig;
  marqueeIsSingle = isSingle;
  marqueeViewportEl = viewport;

  if (isSingle) {
    viewport.innerHTML = `
      <div class="vinyl-marquee-track" id="vinylMarqueeTrack">
        <div class="vinyl-marquee-group" id="vinylMarqueeGroupA">${buildMarqueeCard(all[0], false)}</div>
      </div>`;
    marqueeTrackEl = $('#vinylMarqueeTrack');
    marqueeGroupAEl = $('#vinylMarqueeGroupA');
    marqueeOffsetX = Math.max(0, (vpWidth - MARQUEE_CARD_WIDTH) * 0.35);
    marqueeHalfWidth = MARQUEE_CARD_WIDTH;
  } else {
    const halfItems = [];
    for (let k = 0; k < copiesPerHalf; k++) {
      halfItems.push(...all);
    }
    const firstHalf = halfItems.map((c, idx) => buildMarqueeCard(c, idx >= all.length)).join('');
    const secondHalf = halfItems.map(c => buildMarqueeCard(c, true)).join('');
    viewport.innerHTML = `
      <div class="vinyl-marquee-track" id="vinylMarqueeTrack">
        <div class="vinyl-marquee-group" id="vinylMarqueeGroupA">${firstHalf}</div>
        <div class="vinyl-marquee-group" aria-hidden="true">${secondHalf}</div>
      </div>`;
    marqueeTrackEl = $('#vinylMarqueeTrack');
    marqueeGroupAEl = $('#vinylMarqueeGroupA');
    marqueeHalfWidth = marqueeGroupAEl.offsetWidth || (halfItems.length * MARQUEE_CARD_WIDTH);
    marqueeOffsetX = 0;
  }

  marqueeTrackEl.style.transform = `translate3d(${marqueeOffsetX.toFixed(2)}px, 0, 0)`;
  marqueeDiscEls = [...viewport.querySelectorAll('.mcard-disc')];

  $$('#vinylMarqueeViewport .mcard').forEach(card => {
    card.onclick = e => {
      e.stopPropagation();
      selectedCoverId = card.dataset.marqueeCover;
      save('selectedCoverId', selectedCoverId);
      renderActiveCover();
    };
  });

  applyVinylSpinState();
  startMarqueeLoop();
}

function applyVinylSpinState() {
  const art = $('#musicArt');
  const toggleBtn = $('#overviewVinylToggle');
  if (art) art.classList.toggle('spinning', vinylSpinning);
  if (toggleBtn) {
    toggleBtn.textContent = vinylSpinning ? '❚❚' : '▶';
    toggleBtn.title = vinylSpinning ? 'Pause vinyl & scroll' : 'Spin vinyl & scroll';
  }
}

function renderActiveCover() {
  const all = getAllCovers();
  const cover = getActiveCover();

  const art = $('#musicArt');
  const sleeve = $('#artistPortrait');
  const photoEl = $('#artistPhoto');
  const bgBlur = $('#musicBgBlur');
  const labelImg = $('#vinylLabelImg');
  const labelText = $('#vinylLabelText');
  const nameIn = $('#coverArtistNameInput');
  const moodIn = $('#coverMoodInput');
  const dotsEl = $('#artDots');

  if (!cover) {
    $('#artistName').textContent = 'YOUR COVER';
    $('#artistInitial').textContent = '♪';
    $('#artistMood').textContent = 'UPLOAD ARTWORK';
    if (art) art.dataset.artist = '';
    if (sleeve) {
      sleeve.setAttribute('aria-label', 'Album cover artwork');
      sleeve.classList.remove('has-photo');
    }
    if (labelText) labelText.textContent = 'SIDE A · 33⅓';
    if (photoEl) {
      photoEl.hidden = true;
      photoEl.removeAttribute('src');
      photoEl.alt = '';
    }
    if (bgBlur) {
      bgBlur.style.backgroundImage = '';
      bgBlur.classList.remove('has-photo');
    }
    if (labelImg) {
      labelImg.style.backgroundImage = '';
      labelImg.classList.remove('has-photo');
    }
    if (nameIn && document.activeElement !== nameIn) nameIn.value = '';
    if (moodIn && document.activeElement !== moodIn) moodIn.value = '';
    if (document.activeElement !== nameIn && document.activeElement !== moodIn) {
      window._coverCaptionEdited = false;
    }
    if (dotsEl) dotsEl.innerHTML = '';
    renderCoverMarquee(false);
    applyVinylSpinState();
    return;
  }

  $('#artistName').textContent = cover.name;
  $('#artistInitial').textContent = cover.initial || makeInitials(cover.name);
  $('#artistMood').textContent = cover.mood || 'PERSONAL EDITION';
  if (art) art.dataset.artist = cover.skin || 'custom';
  if (sleeve) sleeve.setAttribute('aria-label', cover.name + ' album cover');
  if (labelText) labelText.textContent = cover.dataUrl ? 'EDITION · LP' : 'SIDE A · 33⅓';

  if (cover.dataUrl) {
    if (photoEl) {
      photoEl.src = cover.dataUrl;
      photoEl.alt = cover.name + ' photograph';
      photoEl.hidden = false;
    }
    if (sleeve) sleeve.classList.add('has-photo');
    if (bgBlur) {
      bgBlur.style.backgroundImage = `url("${cover.dataUrl}")`;
      bgBlur.classList.add('has-photo');
    }
    if (labelImg) {
      labelImg.style.backgroundImage = `url("${cover.dataUrl}")`;
      labelImg.classList.add('has-photo');
    }
  } else {
    if (photoEl) {
      photoEl.hidden = true;
      photoEl.removeAttribute('src');
    }
    if (sleeve) sleeve.classList.remove('has-photo');
    if (bgBlur) {
      bgBlur.style.backgroundImage = '';
      bgBlur.classList.remove('has-photo');
    }
    if (labelImg) {
      labelImg.style.backgroundImage = '';
      labelImg.classList.remove('has-photo');
    }
  }

  if (nameIn && document.activeElement !== nameIn) nameIn.value = cover.name;
  if (moodIn && document.activeElement !== moodIn) moodIn.value = cover.mood || '';
  if (document.activeElement !== nameIn && document.activeElement !== moodIn) {
    window._coverCaptionEdited = false;
  }

  if (dotsEl) {
    const visible = all.slice(0, 7);
    dotsEl.innerHTML = visible.map(c =>
      `<button type="button" class="art-dot ${c.id === cover.id ? 'active' : ''}" data-select-dot="${escapeHTML(c.id)}" aria-label="Show ${escapeHTML(c.name)}"></button>`
    ).join('');
    $$('[data-select-dot]').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        selectCover(btn.dataset.selectDot, true);
      };
    });
  }

  renderCoverMarquee(false);
  applyVinylSpinState();
}

function renderCoverGallery() {
  const gallery = $('#coverGallery');
  if (!gallery) return;
  const all = getAllCovers();
  if (!all.length) {
    gallery.innerHTML = '<div class="empty">No covers uploaded yet. Click “Upload artist photo” to add your own.</div>';
    return;
  }
  gallery.innerHTML = all.map(c => {
    const isActive = c.id === selectedCoverId;
    const media = c.dataUrl
      ? `<img src="${c.dataUrl}" alt="${escapeHTML(c.name)}">`
      : `<div class="cover-thumb-builtin" style="background:${c.gradient || 'linear-gradient(135deg,#3c1e42,#bf625a)'}"><small style="font-size:8px;letter-spacing:1.4px;opacity:.75">EDITION</small><span>${escapeHTML(c.initial || makeInitials(c.name))}</span></div>`;
    return `
      <div class="cover-thumb ${isActive ? 'active' : ''}" data-pick-cover="${escapeHTML(c.id)}" role="button" tabindex="0" aria-label="Select ${escapeHTML(c.name)} cover">
        ${media}
        ${isActive ? '<span class="cover-thumb-badge">ACTIVE</span>' : ''}
        <button type="button" class="cover-thumb-del" data-del-cover="${escapeHTML(c.id)}" title="Remove cover" aria-label="Remove ${escapeHTML(c.name)}">×</button>
        <div class="cover-thumb-label">${escapeHTML(c.name)}</div>
      </div>`;
  }).join('');

  $$('[data-pick-cover]').forEach(el => {
    const pick = () => selectCover(el.dataset.pickCover, true);
    el.onclick = pick;
    el.onkeydown = e => {
      if (e.target === el && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        pick();
      }
    };
  });

  $$('[data-del-cover]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      const id = btn.dataset.delCover;
      await idbDeleteCover(id);
      customCovers = customCovers.filter(c => c.id !== id);
      if (selectedCoverId === id) {
        selectedCoverId = getAllCovers()[0]?.id || '';
        save('selectedCoverId', selectedCoverId);
      }
      renderActiveCover();
      renderCoverGallery();
      toast('Cover removed');
    };
  });
}

function selectCover(id, userPinned = false) {
  selectedCoverId = id;
  save('selectedCoverId', selectedCoverId);
  if (userPinned) {
    autoRotateCovers = false;
    save('autoRotateCovers', false);
    const chk = $('#autoRotateCovers');
    if (chk) chk.checked = false;
    restartCoverRotation();
  }
  renderActiveCover();
  renderCoverGallery();
}

function stepCover(delta) {
  const all = getAllCovers();
  if (!all.length) return;
  const idx = Math.max(0, all.findIndex(c => c.id === selectedCoverId));
  const next = (idx + delta + all.length) % all.length;
  selectCover(all[next].id, true);
}

function restartCoverRotation() {
  if (artistRotateTimer) {
    clearInterval(artistRotateTimer);
    artistRotateTimer = null;
  }
  if (autoRotateCovers) {
    artistRotateTimer = setInterval(() => {
      const all = getAllCovers();
      if (all.length < 2) return;
      const idx = all.findIndex(c => c.id === selectedCoverId);
      const next = (idx + 1) % all.length;
      selectedCoverId = all[next].id;
      save('selectedCoverId', selectedCoverId);
      renderActiveCover();
      if ($('#page-music').classList.contains('active')) renderCoverGallery();
    }, 7000);
  }
}

async function handleCoverFiles(fileList) {
  const files = [...(fileList || [])].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name));
  if (!files.length) {
    toast('Choose a JPEG, PNG, or WebP artist photo');
    return;
  }
  let added = 0;
  let lastId = null;
  for (const file of files) {
    try {
      const dataUrl = await compressImageToDataUrl(file, 1080, 0.86);
      const typedArtist = ($('#coverArtistNameInput')?.value || '').trim();
      const typedMood = ($('#coverMoodInput')?.value || '').trim();
      const useTyped = files.length === 1 && window._coverCaptionEdited && typedArtist;
      const name = useTyped ? typedArtist.toUpperCase() : labelFromFilename(file.name);
      const mood = (useTyped && typedMood ? typedMood : 'PERSONAL COVER').toUpperCase();
      window._coverCaptionEdited = false;
      const record = {
        id: 'cover-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        name,
        mood,
        initial: makeInitials(name),
        dataUrl,
        createdAt: Date.now()
      };
      await idbPutCover(record);
      customCovers.unshift(record);
      lastId = record.id;
      added++;
    } catch (err) {
      toast('Could not load ' + file.name);
      console.error(err);
    }
  }
  if (added > 0 && lastId) {
    vinylSpinning = true;
    save('marqueeSpinning', true);
    selectCover(lastId, true);
    toast(added === 1 ? 'Artist cover saved & scrolling' : `${added} artist covers saved & scrolling`);
  }
}

window.addEventListener('resize', () => {
  clearTimeout(marqueeResizeTimer);
  marqueeResizeTimer = setTimeout(() => renderCoverMarquee(false), 150);
});

const coverInput = $('#coverUploadInput');
if ($('#overviewCoverUploadBtn')) {
  $('#overviewCoverUploadBtn').onclick = e => {
    e.stopPropagation();
    coverInput.value = '';
    coverInput.click();
  };
}
if ($('#musicPageUploadCoverBtn')) {
  $('#musicPageUploadCoverBtn').onclick = () => {
    coverInput.value = '';
    coverInput.click();
  };
}
if (coverInput) {
  coverInput.onchange = e => handleCoverFiles(e.target.files);
}
if ($('#overviewVinylToggle')) {
  $('#overviewVinylToggle').onclick = e => {
    e.stopPropagation();
    vinylSpinning = !vinylSpinning;
    save('marqueeSpinning', vinylSpinning);
    applyVinylSpinState();
  };
}
if ($('#prevCoverBtn')) {
  $('#prevCoverBtn').onclick = e => { e.stopPropagation(); stepCover(-1); };
}
if ($('#nextCoverBtn')) {
  $('#nextCoverBtn').onclick = e => { e.stopPropagation(); stepCover(1); };
}
if ($('#autoRotateCovers')) {
  $('#autoRotateCovers').checked = Boolean(autoRotateCovers);
  $('#autoRotateCovers').onchange = e => {
    autoRotateCovers = e.target.checked;
    save('autoRotateCovers', autoRotateCovers);
    restartCoverRotation();
    toast(autoRotateCovers ? 'Auto-cycle enabled' : 'Active cover pinned');
  };
}
['coverArtistNameInput', 'coverMoodInput'].forEach(id => {
  const el = $('#' + id);
  if (el) el.addEventListener('input', () => { window._coverCaptionEdited = true; });
});
if ($('#saveCoverMetaBtn')) {
  $('#saveCoverMetaBtn').onclick = async () => {
    const cover = getActiveCover();
    if (!cover) {
      toast('Upload a cover photo first');
      return;
    }
    const newName = ($('#coverArtistNameInput').value || '').trim().toUpperCase() || cover.name;
    const newMood = ($('#coverMoodInput').value || '').trim().toUpperCase() || 'PERSONAL EDITION';
    window._coverCaptionEdited = false;
    const idx = customCovers.findIndex(c => c.id === cover.id);
    if (idx !== -1) {
      customCovers[idx] = { ...customCovers[idx], name: newName, mood: newMood, initial: makeInitials(newName) };
      await idbPutCover(customCovers[idx]);
    }
    renderActiveCover();
    renderCoverGallery();
    toast('Cover caption updated');
  };
}

// Hydrate saved uploaded covers + song covers immediately on boot
(async function initCovers() {
  injectMarqueeStyles();
  const [stored, songStored] = await Promise.all([idbGetAllCovers(), idbGetAllSongCovers()]);
  customCovers = stored.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  songCoverCache = new Map(songStored.map(x => [x.id, x.dataUrl]));
  const all = getAllCovers();
  if (!all.some(c => c.id === selectedCoverId)) {
    selectedCoverId = all[0]?.id || '';
    save('selectedCoverId', selectedCoverId);
  }
  renderActiveCover();
  renderCoverGallery();
  renderMusic();
  restartCoverRotation();
})();

// ============================================================================
// MUSIC LIBRARY PRO — ALBUMS, COVER ART, 3-DOT MENU, QUEUE & PAGINATION
// ============================================================================
let cloudClient = null;
let cloudUser = null;
let cloudTracks = [];
let cloudAuthSubscription = null;
let cloudSyncInFlight = null;

const SUPABASE_STORAGE_KEY = 'sb-vnkhyqrrsfjuzekkqvuj-auth-token';

// Extra library metadata persisted cleanly
let musicAlbums = load('musicAlbums', []);           // [{ id, name, description, coverUrl, coverId, createdAt }]
let cloudTrackMeta = load('cloudTrackMeta', {});     // { [cloudId]: { title, artist, album, coverUrl, coverId, favorite, plays, lastPlayedAt, note } }
let musicViewPrefs = load('musicViewPrefs', { layout: 'list', pageSize: 25, sortBy: 'newest' });

// Runtime UI state
let mlState = {
  tab: 'all',            // 'all' | 'albums' | 'favorites' | 'recent' | 'cloud'
  selectedAlbum: null,   // null or normalized album name ('__singles__' for unsorted)
  search: '',
  albumFilter: '__all__',// '__all__' | '__singles__' | exact album name
  sortBy: musicViewPrefs.sortBy || 'newest',
  layout: musicViewPrefs.layout || 'list',
  pageSize: Number(musicViewPrefs.pageSize) || 25,
  page: 1,
  queueOpen: false
};

let currentTrackUid = null;
let playQueue = []; // array of uid strings
let pendingFormCoverDataUrl = '';
let pendingFormCoverPreviewUrl = '';
let urlAutoFetchTimer = null;
let activeMenuTrackUid = null;
let musicSaveDebounce = null;

// Background oEmbed cover backfill state
const oembedFailed = new Set();
const oembedPending = new Set();
let oembedInFlight = 0;

function makeTrackId() {
  return 'trk-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

function makeAlbumId() {
  return 'alb-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

function hashHue(str) {
  let h = 0;
  const s = String(str || 'FORMA');
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h % 360;
}

function fallbackGradient(seed) {
  const h1 = hashHue(seed);
  const h2 = (h1 + 42) % 360;
  return `linear-gradient(135deg, hsl(${h1}, 58%, 36%), hsl(${h2}, 62%, 22%))`;
}

function extractYouTubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let id = '';
    if (host === 'youtu.be') {
      id = u.pathname.slice(1).split('/')[0];
    } else if (host.endsWith('youtube.com')) {
      id = u.searchParams.get('v') || '';
      if (!id && u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2];
      if (!id && u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2];
      if (!id && u.pathname.startsWith('/live/')) id = u.pathname.split('/')[2];
    }
    id = String(id || '').trim();
    return /^[A-Za-z0-9_-]{6,16}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function getEmbed(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const ytId = extractYouTubeId(url);
    if (ytId) {
      return {
        kind: 'youtube',
        id: ytId,
        src: 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(ytId),
        thumb: `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`
      };
    }
    if (host === 'open.spotify.com' || host === 'spotify.com') {
      let parts = u.pathname.split('/').filter(Boolean);
      if (/^intl-[a-z-]+$/i.test(parts[0])) parts = parts.slice(1);
      if (['track', 'album', 'playlist', 'episode', 'show'].includes(parts[0]) && parts[1]) {
        return {
          kind: 'spotify',
          id: parts[1],
          spotifyType: parts[0],
          src: 'https://open.spotify.com/embed/' + parts[0] + '/' + encodeURIComponent(parts[1]),
          canonical: `https://open.spotify.com/${parts[0]}/${parts[1]}`
        };
      }
    }
  } catch { }
  return null;
}

function normalizeMusicLibrary() {
  if (!Array.isArray(music)) music = [];
  music.forEach((m, idx) => {
    if (!m || typeof m !== 'object') return;
    if (!m.id) m.id = `trk-legacy-${idx}-${Math.abs(hashHue((m.name || '') + (m.url || '')))}`;
    if (typeof m.album !== 'string') m.album = '';
    if (typeof m.favorite !== 'boolean') m.favorite = false;
    if (typeof m.plays !== 'number') m.plays = 0;
    if (typeof m.addedAt !== 'number') m.addedAt = Date.now() - (music.length - idx) * 1000;
    if (typeof m.lastPlayedAt !== 'number') m.lastPlayedAt = 0;
    if (typeof m.note !== 'string') m.note = '';
    if (!m.coverUrl) {
      const ytId = extractYouTubeId(m.url);
      if (ytId) m.coverUrl = `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`;
    }
  });
}

function scheduleMusicSave() {
  clearTimeout(musicSaveDebounce);
  musicSaveDebounce = setTimeout(() => {
    save('music', music);
  }, 900);
}

function saveViewPrefs() {
  musicViewPrefs = { layout: mlState.layout, pageSize: mlState.pageSize, sortBy: mlState.sortBy };
  save('musicViewPrefs', musicViewPrefs);
}

function saveAlbums() {
  save('musicAlbums', musicAlbums);
}

function saveCloudMeta() {
  save('cloudTrackMeta', cloudTrackMeta);
}

function getResolvedCoverUrl(item) {
  if (!item) return '';
  if (item.coverId && songCoverCache.has(item.coverId)) {
    return safeImgUrl(songCoverCache.get(item.coverId));
  }
  if (item.coverUrl) {
    const clean = safeImgUrl(item.coverUrl);
    if (clean) return clean;
  }
  if (item.source === 'youtube' && item.url) {
    const ytId = extractYouTubeId(item.url);
    if (ytId) return `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`;
  }
  return '';
}

function renderCoverArtHTML(item, cls = 'ml-cover') {
  const src = getResolvedCoverUrl(item);
  const label = makeInitials(item?.name || item?.artist || '♫');
  const grad = fallbackGradient((item?.name || '') + (item?.artist || ''));
  if (src) {
    return `<div class="${cls}" style="background:${grad}">
      <img src="${escapeHTML(src)}" alt="${escapeHTML(item?.name || 'Cover')}" loading="lazy" decoding="async" data-ml-img="1" data-initials="${escapeHTML(label)}">
    </div>`;
  }
  return `<div class="${cls} is-fallback" style="background:${grad}"><span>${escapeHTML(label)}</span></div>`;
}

function getUnifiedTracks() {
  normalizeMusicLibrary();
  const linkItems = music.map((m, idx) => {
    const em = getEmbed(m.url);
    return {
      kind: 'link',
      uid: 'l:' + m.id,
      id: m.id,
      index: idx,
      name: m.name || 'Untitled track',
      artist: m.artist || 'Unknown artist',
      album: (m.album || '').trim(),
      url: m.url || '',
      source: em?.kind || 'link',
      coverUrl: m.coverUrl || '',
      coverId: m.coverId || '',
      favorite: Boolean(m.favorite),
      plays: Number(m.plays) || 0,
      addedAt: Number(m.addedAt) || 0,
      lastPlayedAt: Number(m.lastPlayedAt) || 0,
      note: m.note || '',
      raw: m
    };
  });

  const cloudItems = cloudTracks.map(ct => {
    const meta = cloudTrackMeta[ct.id] || {};
    return {
      kind: 'cloud',
      uid: 'c:' + ct.id,
      id: ct.id,
      storage_path: ct.storage_path,
      name: (meta.title || ct.title || 'Uploaded audio').trim(),
      artist: (meta.artist || 'Cloud audio').trim(),
      album: (meta.album || '').trim(),
      url: '',
      source: 'cloud',
      coverUrl: meta.coverUrl || '',
      coverId: meta.coverId || '',
      favorite: Boolean(meta.favorite),
      plays: Number(meta.plays) || 0,
      addedAt: ct.created_at ? new Date(ct.created_at).getTime() : 0,
      lastPlayedAt: Number(meta.lastPlayedAt) || 0,
      note: meta.note || '',
      raw: ct
    };
  });

  return [...linkItems, ...cloudItems];
}

function findUnifiedTrack(uid) {
  return getUnifiedTracks().find(t => t.uid === uid) || null;
}

function getAllAlbumEntries() {
  const tracks = getUnifiedTracks();
  const map = new Map();

  // Seed manually created albums
  musicAlbums.forEach(a => {
    const key = a.name.trim().toLowerCase();
    if (!key) return;
    map.set(key, {
      id: a.id,
      name: a.name.trim(),
      description: a.description || '',
      coverUrl: a.coverUrl || '',
      coverId: a.coverId || '',
      createdAt: a.createdAt || 0,
      tracks: [],
      manual: true
    });
  });

  // Group tracks into albums
  const singles = [];
  tracks.forEach(t => {
    if (!t.album) {
      singles.push(t);
      return;
    }
    const key = t.album.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        id: 'auto-' + key,
        name: t.album,
        description: '',
        coverUrl: '',
        coverId: '',
        createdAt: t.addedAt || 0,
        tracks: [],
        manual: false
      });
    }
    map.get(key).tracks.push(t);
  });

  const albums = [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return { albums, singles };
}

function getAlbumCoverHTML(album) {
  if (album.coverId && songCoverCache.has(album.coverId)) {
    const src = safeImgUrl(songCoverCache.get(album.coverId));
    if (src) {
      return `<div class="ml-album-art" style="background:${fallbackGradient(album.name)}"><img src="${escapeHTML(src)}" alt="${escapeHTML(album.name)}" loading="lazy" decoding="async" data-ml-img="1" data-initials="${escapeHTML(makeInitials(album.name))}"></div>`;
    }
  }
  if (album.coverUrl) {
    const src = safeImgUrl(album.coverUrl);
    if (src) {
      return `<div class="ml-album-art" style="background:${fallbackGradient(album.name)}"><img src="${escapeHTML(src)}" alt="${escapeHTML(album.name)}" loading="lazy" decoding="async" data-ml-img="1" data-initials="${escapeHTML(makeInitials(album.name))}"></div>`;
    }
  }

  // Unique track cover collage (up to 4)
  const covers = [];
  const seen = new Set();
  for (const t of album.tracks) {
    const u = getResolvedCoverUrl(t);
    if (u && !seen.has(u)) {
      seen.add(u);
      covers.push({ url: u, name: t.name });
      if (covers.length === 4) break;
    }
  }

  if (covers.length >= 4) {
    return `<div class="ml-album-art is-collage">${covers.map(c => `<img src="${escapeHTML(c.url)}" alt="" loading="lazy" decoding="async" data-ml-img="1" data-initials="♫">`).join('')}</div>`;
  }
  if (covers.length >= 1) {
    return `<div class="ml-album-art" style="background:${fallbackGradient(album.name)}"><img src="${escapeHTML(covers[0].url)}" alt="${escapeHTML(album.name)}" loading="lazy" decoding="async" data-ml-img="1" data-initials="${escapeHTML(makeInitials(album.name))}"></div>`;
  }
  return `<div class="ml-album-art is-fallback" style="background:${fallbackGradient(album.name)}"><span>${escapeHTML(makeInitials(album.name))}</span></div>`;
}

// Fetch oEmbed metadata (Spotify / YouTube) with timeout
async function fetchOEmbedMeta(url) {
  const em = getEmbed(url);
  if (!em) return null;
  const endpoint = em.kind === 'spotify'
    ? `https://open.spotify.com/oembed?url=${encodeURIComponent(em.canonical || url)}`
    : `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${em.id}`)}&format=json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  try {
    const res = await fetch(endpoint, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      title: data.title || '',
      author: data.author_name || '',
      thumbnail: data.thumbnail_url || em.thumb || ''
    };
  } catch {
    clearTimeout(timer);
    return em.thumb ? { title: '', author: '', thumbnail: em.thumb } : null;
  }
}

function queueSpotifyCoverBackfill(items) {
  for (const item of items) {
    if (item.kind !== 'link' || item.source !== 'spotify') continue;
    if (item.coverUrl || item.coverId) continue;
    if (oembedFailed.has(item.id) || oembedPending.has(item.id)) continue;
    oembedPending.add(item.id);
  }
  drainSpotifyCoverQueue();
}

function drainSpotifyCoverQueue() {
  if (oembedInFlight >= 2 || oembedPending.size === 0) return;
  const nextId = oembedPending.values().next().value;
  oembedPending.delete(nextId);
  const track = music.find(m => m.id === nextId);
  if (!track || track.coverUrl) {
    drainSpotifyCoverQueue();
    return;
  }
  oembedInFlight++;
  fetchOEmbedMeta(track.url).then(meta => {
    oembedInFlight--;
    if (meta && meta.thumbnail) {
      track.coverUrl = meta.thumbnail;
      scheduleMusicSave();
      updateVisibleTrackCoverDom('l:' + track.id, meta.thumbnail);
    } else {
      oembedFailed.add(nextId);
    }
    setTimeout(drainSpotifyCoverQueue, 180);
  }).catch(() => {
    oembedInFlight--;
    oembedFailed.add(nextId);
    setTimeout(drainSpotifyCoverQueue, 250);
  });
}

function updateVisibleTrackCoverDom(uid, src) {
  const safe = safeImgUrl(src);
  if (!safe) return;
  $$(`[data-track-row="${CSS.escape(uid)}"] .ml-cover, [data-track-card="${CSS.escape(uid)}"] .ml-grid-cover`).forEach(box => {
    if (!box.querySelector('img')) {
      box.classList.remove('is-fallback');
      box.innerHTML = `<img src="${escapeHTML(safe)}" alt="" loading="lazy" decoding="async" data-ml-img="1" data-initials="♫">`;
    }
  });
}

function injectMusicLibraryStyles() {
  if ($('#formaMusicLibraryStyles')) return;
  const style = document.createElement('style');
  style.id = 'formaMusicLibraryStyles';
  style.textContent = `
    /* Toast action support (Undo) */
    #toast.has-action {
      pointer-events: auto !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 12px !important;
    }
    .toast-action-btn {
      border: 0;
      background: rgba(255, 255, 255, 0.2);
      color: inherit;
      font-weight: 700;
      font-size: 12px;
      letter-spacing: 0.04em;
      padding: 4px 10px;
      border-radius: 999px;
      cursor: pointer;
    }
    .toast-action-btn:hover { background: rgba(255, 255, 255, 0.34); }

    /* Reset parent list shell cleanly so library breathes */
    #musicList {
      display: block !important;
      width: 100% !important;
      min-width: 0 !important;
      padding: 0 !important;
      background: transparent !important;
      border: 0 !important;
      box-shadow: none !important;
    }

    /* Extra form row inside #musicForm */
    .ml-form-extra-wrap {
      grid-column: 1 / -1;
      width: 100%;
      margin-top: 4px;
    }
    .ml-extra-toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px dashed var(--line, rgba(0,0,0,0.18));
      background: transparent;
      color: var(--muted, #666);
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 999px;
      cursor: pointer;
      transition: border-color .16s, color .16s, background .16s;
    }
    .ml-extra-toggle:hover {
      color: var(--text, #111);
      border-color: var(--text, #333);
    }
    body.dark .ml-extra-toggle {
      border-color: rgba(255,255,255,0.2);
      color: rgba(255,255,255,0.72);
    }
    body.dark .ml-extra-toggle:hover {
      color: #fff;
      border-color: rgba(255,255,255,0.5);
    }
    .ml-extra-panel {
      display: grid;
      grid-template-columns: 56px 1fr 1fr auto;
      gap: 10px;
      align-items: center;
      margin-top: 10px;
      padding: 12px;
      border-radius: 14px;
      border: 1px solid var(--line, rgba(0,0,0,0.1));
      background: rgba(127,127,127,0.06);
    }
    .ml-extra-panel[hidden] { display: none !important; }
    .ml-form-preview {
      width: 56px;
      height: 56px;
      border-radius: 10px;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      font-weight: 700;
      color: #fff;
      background: linear-gradient(135deg, #2b2b36, #18181f);
      border: 1px solid rgba(255,255,255,0.16);
      flex-shrink: 0;
    }
    .ml-form-preview img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ml-url-status {
      grid-column: 1 / -1;
      font-size: 11.5px;
      color: var(--muted, #6f727d);
      margin-top: 2px;
      min-height: 14px;
    }

    /* Library shell */
    .ml-shell {
      display: flex;
      flex-direction: column;
      gap: 14px;
      width: 100%;
      min-width: 0;
    }
    .ml-tabs-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--line, rgba(0,0,0,0.09));
    }
    body.dark .ml-tabs-row { border-bottom-color: rgba(255,255,255,0.1); }
    .ml-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .ml-tab {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid transparent;
      background: rgba(127,127,127,0.09);
      color: var(--muted, #5d606a);
      font-size: 12.5px;
      font-weight: 600;
      padding: 7px 13px;
      border-radius: 999px;
      cursor: pointer;
      transition: all .16s ease;
    }
    .ml-tab:hover { color: var(--text, #111); background: rgba(127,127,127,0.15); }
    .ml-tab.is-active {
      background: var(--text, #141418);
      color: var(--panel, #fff);
    }
    body.dark .ml-tab { color: rgba(255,255,255,0.72); background: rgba(255,255,255,0.07); }
    body.dark .ml-tab:hover { color: #fff; background: rgba(255,255,255,0.13); }
    body.dark .ml-tab.is-active { background: #fff; color: #111; }
    .ml-tab-badge {
      font-size: 11px;
      opacity: .72;
      font-variant-numeric: tabular-nums;
    }
    .ml-head-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      align-items: center;
    }
    .ml-pill-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid var(--line, rgba(0,0,0,0.12));
      background: var(--panel, #fff);
      color: var(--text, #1a1a1f);
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 999px;
      cursor: pointer;
      transition: all .15s ease;
      white-space: nowrap;
    }
    .ml-pill-btn:hover { transform: translateY(-1px); border-color: var(--text, #222); }
    body.dark .ml-pill-btn {
      background: rgba(255,255,255,0.08);
      border-color: rgba(255,255,255,0.14);
      color: #f4f4f5;
    }
    body.dark .ml-pill-btn:hover { border-color: rgba(255,255,255,0.42); }
    .ml-pill-btn.is-primary {
      background: var(--text, #141418);
      color: var(--panel, #fff);
      border-color: transparent;
    }
    body.dark .ml-pill-btn.is-primary {
      background: #fff;
      color: #111;
    }

    /* Search / Filter / Sort Toolbar */
    .ml-toolbar {
      display: grid;
      grid-template-columns: minmax(180px, 1fr) auto auto auto;
      gap: 8px;
      align-items: center;
    }
    .ml-search-wrap {
      position: relative;
      display: flex;
      align-items: center;
      min-width: 0;
    }
    .ml-search-icon {
      position: absolute;
      left: 12px;
      font-size: 13px;
      opacity: .55;
      pointer-events: none;
    }
    .ml-search {
      width: 100%;
      padding: 9px 32px 9px 34px !important;
      font-size: 13px !important;
      border-radius: 12px !important;
      border: 1px solid var(--line, rgba(0,0,0,0.12)) !important;
      background: rgba(127,127,127,0.06) !important;
      color: var(--text, #18181b) !important;
      outline: none;
      box-sizing: border-box;
    }
    body.dark .ml-search {
      color: #f4f4f5 !important;
      border-color: rgba(255,255,255,0.14) !important;
      background: rgba(255,255,255,0.06) !important;
    }
    .ml-search:focus { border-color: var(--accent, var(--text, #333)) !important; }
    .ml-search-clear {
      position: absolute;
      right: 8px;
      width: 22px;
      height: 22px;
      border: 0;
      border-radius: 50%;
      background: rgba(127,127,127,0.2);
      color: inherit;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
      display: none;
      align-items: center;
      justify-content: center;
    }
    .ml-search-clear.visible { display: flex; }
    .ml-select {
      padding: 8.5px 10px !important;
      font-size: 12.5px !important;
      font-weight: 500;
      border-radius: 11px !important;
      border: 1px solid var(--line, rgba(0,0,0,0.12)) !important;
      background: var(--panel, #fff) !important;
      color: var(--text, #18181b) !important;
      cursor: pointer;
      max-width: 170px;
    }
    body.dark .ml-select {
      background: #1f1f24 !important;
      border-color: rgba(255,255,255,0.14) !important;
      color: #f4f4f5 !important;
    }
    .ml-layout-toggle {
      display: inline-flex;
      border: 1px solid var(--line, rgba(0,0,0,0.12));
      border-radius: 11px;
      overflow: hidden;
      background: rgba(127,127,127,0.06);
    }
    body.dark .ml-layout-toggle { border-color: rgba(255,255,255,0.14); }
    .ml-layout-toggle button {
      border: 0;
      background: transparent;
      color: var(--muted, #666);
      padding: 7px 11px;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
    }
    .ml-layout-toggle button.is-active {
      background: var(--text, #141418);
      color: var(--panel, #fff);
    }
    body.dark .ml-layout-toggle button.is-active { background: #fff; color: #111; }

    .ml-stats-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: var(--muted, #6f727d);
      padding: 0 2px;
      flex-wrap: wrap;
      gap: 8px;
    }

    /* Album Detail Banner */
    .ml-album-hero {
      display: flex;
      align-items: center;
      gap: 18px;
      padding: 18px;
      border-radius: 18px;
      border: 1px solid var(--line, rgba(0,0,0,0.09));
      background: rgba(127,127,127,0.06);
      flex-wrap: wrap;
    }
    body.dark .ml-album-hero {
      border-color: rgba(255,255,255,0.12);
      background: rgba(255,255,255,0.04);
    }
    .ml-album-hero .ml-album-art {
      width: 96px;
      height: 96px;
      border-radius: 14px;
      flex-shrink: 0;
    }
    .ml-album-hero-info { flex: 1; min-width: 180px; }
    .ml-album-eyebrow {
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--muted, #6f727d);
    }
    .ml-album-title {
      font-size: 22px;
      font-weight: 800;
      margin: 4px 0 4px;
      letter-spacing: -0.02em;
    }
    .ml-album-desc {
      font-size: 12.5px;
      color: var(--muted, #6f727d);
      margin-bottom: 10px;
    }
    .ml-album-actions { display: flex; flex-wrap: wrap; gap: 7px; }

    /* Album Grid */
    .ml-album-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(176px, 1fr));
      gap: 14px;
    }
    .ml-album-card {
      border: 1px solid var(--line, rgba(0,0,0,0.09));
      border-radius: 16px;
      padding: 12px;
      background: var(--panel, #fff);
      cursor: pointer;
      transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease;
      display: flex;
      flex-direction: column;
      gap: 10px;
      min-width: 0;
    }
    body.dark .ml-album-card {
      background: rgba(255,255,255,0.045);
      border-color: rgba(255,255,255,0.1);
    }
    .ml-album-card:hover {
      transform: translateY(-2px);
      box-shadow: 0 12px 26px rgba(0,0,0,0.12);
      border-color: var(--text, rgba(0,0,0,0.28));
    }
    body.dark .ml-album-card:hover { border-color: rgba(255,255,255,0.34); }
    .ml-album-art {
      position: relative;
      width: 100%;
      aspect-ratio: 1 / 1;
      border-radius: 12px;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      font-size: 30px;
      font-weight: 800;
      letter-spacing: 0.05em;
      box-shadow: 0 6px 18px rgba(0,0,0,0.16);
    }
    .ml-album-art img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .ml-album-art.is-collage {
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
    }
    .ml-album-card-name {
      font-size: 14px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ml-album-card-meta {
      font-size: 11.5px;
      color: var(--muted, #6f727d);
      margin-top: 2px;
    }

    /* Group Headers (Artist / Album sorting) */
    .ml-group-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--muted, #6f727d);
      padding: 12px 6px 4px;
      border-bottom: 1px solid var(--line, rgba(0,0,0,0.08));
      margin-top: 6px;
    }
    body.dark .ml-group-header { border-bottom-color: rgba(255,255,255,0.09); }

    /* Spacious Song Rows (List View) */
    .ml-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ml-row {
      display: grid;
      grid-template-columns: 52px minmax(0, 1fr) auto auto auto;
      gap: 14px;
      align-items: center;
      padding: 10px 12px;
      border-radius: 15px;
      border: 1px solid var(--line, rgba(0,0,0,0.08));
      background: var(--panel, #fff);
      transition: transform .14s ease, border-color .14s ease, background .14s ease, box-shadow .14s ease;
    }
    body.dark .ml-row {
      background: rgba(255,255,255,0.04);
      border-color: rgba(255,255,255,0.09);
    }
    .ml-row:hover {
      border-color: var(--line-strong, rgba(0,0,0,0.22));
      box-shadow: 0 6px 18px rgba(0,0,0,0.07);
    }
    body.dark .ml-row:hover {
      background: rgba(255,255,255,0.07);
      border-color: rgba(255,255,255,0.22);
    }
    .ml-row.is-playing {
      border-color: var(--accent, var(--text, #111));
      box-shadow: 0 0 0 1px var(--accent, var(--text, #111)), 0 8px 20px rgba(0,0,0,0.1);
    }
    body.dark .ml-row.is-playing {
      border-color: rgba(255,255,255,0.72);
      box-shadow: 0 0 0 1px rgba(255,255,255,0.45);
    }
    .ml-cover {
      position: relative;
      width: 52px;
      height: 52px;
      border-radius: 10px;
      overflow: hidden;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      font-weight: 800;
      font-size: 15px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.2);
      cursor: pointer;
    }
    .ml-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ml-row-main { min-width: 0; cursor: pointer; }
    .ml-row-title {
      font-size: 14px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .ml-playing-dot {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #22c55e;
      flex-shrink: 0;
      box-shadow: 0 0 8px rgba(34,197,94,0.8);
    }
    .ml-row-meta {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 12px;
      color: var(--muted, #6f727d);
      margin-top: 3px;
    }
    .ml-chip {
      display: inline-flex;
      align-items: center;
      font-size: 10.5px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(127,127,127,0.12);
      color: inherit;
      max-width: 150px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    button.ml-chip {
      border: 0;
      cursor: pointer;
      transition: background .14s;
    }
    button.ml-chip:hover { background: rgba(127,127,127,0.24); }
    .ml-chip.is-spotify { background: rgba(29, 185, 84, 0.14); color: #16a34a; }
    .ml-chip.is-youtube { background: rgba(239, 68, 68, 0.13); color: #dc2626; }
    .ml-chip.is-cloud { background: rgba(59, 130, 246, 0.14); color: #2563eb; }
    body.dark .ml-chip.is-spotify { color: #4ade80; }
    body.dark .ml-chip.is-youtube { color: #f87171; }
    body.dark .ml-chip.is-cloud { color: #60a5fa; }

    .ml-fav-btn {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: 0;
      background: transparent;
      color: var(--muted, #71717a);
      font-size: 16px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background .14s, color .14s, transform .14s;
    }
    .ml-fav-btn:hover { background: rgba(239, 68, 68, 0.1); color: #ef4444; transform: scale(1.08); }
    .ml-fav-btn.is-fav { color: #ef4444; }

    .ml-play-btn {
      border: 0;
      background: var(--text, #141418);
      color: var(--panel, #fff);
      font-size: 12px;
      font-weight: 700;
      padding: 8px 14px;
      border-radius: 999px;
      cursor: pointer;
      white-space: nowrap;
      transition: opacity .14s, transform .14s;
    }
    .ml-play-btn:hover { opacity: .88; transform: scale(1.03); }
    body.dark .ml-play-btn { background: #fff; color: #111; }

    .ml-dots-btn {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted, #6f727d);
      font-size: 19px;
      line-height: 1;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background .14s, color .14s, border-color .14s;
    }
    .ml-dots-btn:hover,
    .ml-dots-btn[aria-expanded="true"] {
      background: rgba(127,127,127,0.14);
      color: var(--text, #111);
      border-color: var(--line, rgba(0,0,0,0.12));
    }
    body.dark .ml-dots-btn:hover,
    body.dark .ml-dots-btn[aria-expanded="true"] {
      color: #fff;
      border-color: rgba(255,255,255,0.2);
    }

    /* Card Grid View */
    .ml-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 14px;
    }
    .ml-grid-card {
      position: relative;
      border-radius: 16px;
      border: 1px solid var(--line, rgba(0,0,0,0.09));
      background: var(--panel, #fff);
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 9px;
      transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease;
      min-width: 0;
    }
    body.dark .ml-grid-card {
      background: rgba(255,255,255,0.045);
      border-color: rgba(255,255,255,0.1);
    }
    .ml-grid-card:hover { transform: translateY(-2px); box-shadow: 0 10px 24px rgba(0,0,0,0.12); }
    .ml-grid-card.is-playing { border-color: var(--text, #111); }
    body.dark .ml-grid-card.is-playing { border-color: rgba(255,255,255,0.7); }
    .ml-grid-cover {
      position: relative;
      width: 100%;
      aspect-ratio: 1 / 1;
      border-radius: 11px;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      font-size: 28px;
      font-weight: 800;
      cursor: pointer;
    }
    .ml-grid-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ml-grid-play-fab {
      position: absolute;
      right: 8px;
      bottom: 8px;
      width: 38px;
      height: 38px;
      border-radius: 50%;
      border: 0;
      background: rgba(17,17,22,0.86);
      color: #fff;
      font-size: 13px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 6px 16px rgba(0,0,0,0.36);
      transition: transform .15s;
    }
    .ml-grid-play-fab:hover { transform: scale(1.08); }
    .ml-grid-foot {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 4px;
      min-width: 0;
    }
    .ml-grid-info { min-width: 0; flex: 1; }
    .ml-grid-title {
      font-size: 13.5px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ml-grid-sub {
      font-size: 11.5px;
      color: var(--muted, #6f727d);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }

    /* Pagination */
    .ml-pager {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--line, rgba(0,0,0,0.08));
      font-size: 12.5px;
      color: var(--muted, #6f727d);
    }
    body.dark .ml-pager { border-top-color: rgba(255,255,255,0.09); }
    .ml-pager-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

    /* Enhanced Player Header & Queue Drawer */
    .ml-now-bar {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;
      flex-wrap: wrap;
    }
    .ml-now-bar .ml-cover { width: 54px; height: 54px; border-radius: 12px; }
    .ml-now-info { flex: 1; min-width: 150px; }
    .ml-now-title { font-size: 15px; font-weight: 800; line-height: 1.25; }
    .ml-now-sub { font-size: 12px; color: var(--muted, #6f727d); margin-top: 2px; }
    .ml-now-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .ml-queue-drawer {
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--line, rgba(0,0,0,0.1));
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 240px;
      overflow-y: auto;
    }
    body.dark .ml-queue-drawer { border-top-color: rgba(255,255,255,0.1); }
    .ml-queue-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--muted, #6f727d);
      margin-bottom: 4px;
    }
    .ml-queue-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 6px 8px;
      border-radius: 10px;
      background: rgba(127,127,127,0.07);
      font-size: 12.5px;
    }
    .ml-queue-item.is-current {
      background: rgba(34,197,94,0.14);
      font-weight: 700;
    }

    /* Floating 3-Dot Context Menu */
    #formaMusicMenu {
      position: fixed;
      z-index: 9999;
      min-width: 215px;
      max-width: 260px;
      padding: 6px;
      border-radius: 14px;
      background: var(--panel, #ffffff);
      color: var(--text, #18181b);
      border: 1px solid var(--line, rgba(0,0,0,0.12));
      box-shadow: 0 18px 42px rgba(0,0,0,0.22), 0 4px 12px rgba(0,0,0,0.08);
      display: none;
      flex-direction: column;
      gap: 2px;
      animation: mlPopIn .12s ease;
    }
    body.dark #formaMusicMenu {
      background: #1e1e24;
      color: #f4f4f5;
      border-color: rgba(255,255,255,0.14);
      box-shadow: 0 22px 48px rgba(0,0,0,0.56);
    }
    #formaMusicMenu.is-open { display: flex; }
    .ml-menu-item {
      width: 100%;
      border: 0;
      background: transparent;
      color: inherit;
      text-align: left;
      font-size: 13px;
      font-weight: 500;
      padding: 9px 11px;
      border-radius: 9px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 10px;
      transition: background .12s;
    }
    .ml-menu-item:hover { background: rgba(127,127,127,0.14); }
    .ml-menu-item .ml-mi-icon { width: 16px; text-align: center; opacity: .78; font-size: 13.5px; }
    .ml-menu-sep {
      height: 1px;
      background: var(--line, rgba(0,0,0,0.09));
      margin: 4px 6px;
    }
    body.dark .ml-menu-sep { background: rgba(255,255,255,0.1); }
    .ml-menu-item.is-danger { color: #dc2626; font-weight: 600; }
    body.dark .ml-menu-item.is-danger { color: #f87171; }
    .ml-menu-item.is-danger:hover { background: rgba(239, 68, 68, 0.12); }

    /* Reusable Modal */
    #formaMusicModal {
      position: fixed;
      inset: 0;
      z-index: 10000;
      background: rgba(10, 10, 14, 0.56);
      backdrop-filter: blur(6px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    #formaMusicModal.is-open { display: flex; }
    .ml-modal-card {
      width: 100%;
      max-width: 480px;
      max-height: 88vh;
      overflow-y: auto;
      background: var(--panel, #ffffff);
      color: var(--text, #18181b);
      border: 1px solid var(--line, rgba(0,0,0,0.14));
      border-radius: 20px;
      padding: 20px;
      box-shadow: 0 26px 64px rgba(0,0,0,0.34);
      animation: mlPopIn .15s ease;
    }
    body.dark .ml-modal-card {
      background: #1c1c22;
      color: #f4f4f5;
      border-color: rgba(255,255,255,0.14);
    }
    .ml-modal-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
    }
    .ml-modal-title { font-size: 17px; font-weight: 800; }
    .ml-modal-close {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      border: 0;
      background: rgba(127,127,127,0.14);
      color: inherit;
      cursor: pointer;
      font-size: 17px;
      line-height: 1;
    }
    .ml-field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; }
    .ml-field label { font-size: 12px; font-weight: 700; color: var(--muted, #6f727d); }
    .ml-field input, .ml-field textarea, .ml-field select {
      width: 100%;
      box-sizing: border-box;
      padding: 9.5px 12px;
      border-radius: 11px;
      border: 1px solid var(--line, rgba(0,0,0,0.15));
      background: rgba(127,127,127,0.06);
      color: inherit;
      font-size: 13px;
      font-family: inherit;
    }
    body.dark .ml-field input, body.dark .ml-field textarea, body.dark .ml-field select {
      background: rgba(255,255,255,0.06);
      border-color: rgba(255,255,255,0.16);
      color: #fff;
    }
    .ml-modal-foot {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 16px;
      flex-wrap: wrap;
    }
    .ml-cover-edit-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;
    }
    .ml-cover-edit-row .ml-cover { width: 64px; height: 64px; border-radius: 12px; }

    .ml-empty {
      text-align: center;
      padding: 36px 18px;
      border-radius: 16px;
      border: 1px dashed var(--line, rgba(0,0,0,0.16));
      color: var(--muted, #6f727d);
      font-size: 13.5px;
    }
    body.dark .ml-empty { border-color: rgba(255,255,255,0.16); }

    @keyframes mlPopIn {
      from { opacity: 0; transform: scale(0.96) translateY(-4px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }

    @media (max-width: 720px) {
      .ml-toolbar { grid-template-columns: 1fr 1fr; }
      .ml-search-wrap { grid-column: 1 / -1; }
      .ml-extra-panel { grid-template-columns: 52px 1fr; }
      .ml-row {
        grid-template-columns: 46px minmax(0, 1fr) auto auto;
        gap: 10px;
      }
      .ml-row .ml-fav-btn { display: none; }
      .ml-cover { width: 46px; height: 46px; }
    }
  `;
  document.head.appendChild(style);
}

// Global image error fallback (graceful monogram if remote thumbnail fails/offline)
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.mlImg) return;
  const parent = img.parentElement;
  if (!parent) return;
  const initials = img.dataset.initials || '♫';
  if (parent.classList.contains('is-collage')) {
    img.style.visibility = 'hidden';
    return;
  }
  parent.classList.add('is-fallback');
  parent.innerHTML = `<span>${escapeHTML(initials)}</span>`;
}, true);

// Reusable Floating 3-Dot Menu
function ensureMusicMenu() {
  let menu = $('#formaMusicMenu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'formaMusicMenu';
    menu.setAttribute('role', 'menu');
    document.body.appendChild(menu);

    document.addEventListener('click', e => {
      if (!menu.classList.contains('is-open')) return;
      if (menu.contains(e.target) || e.target.closest('[data-menu-track]')) return;
      closeMusicMenu();
    });
    window.addEventListener('scroll', closeMusicMenu, true);
    window.addEventListener('resize', closeMusicMenu);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeMusicMenu();
    });
  }
  return menu;
}

function closeMusicMenu() {
  const menu = $('#formaMusicMenu');
  if (menu) {
    menu.classList.remove('is-open');
    menu.innerHTML = '';
  }
  $$('[data-menu-track][aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  activeMenuTrackUid = null;
}

function openTrackMenu(btn, uid) {
  const menu = ensureMusicMenu();
  if (activeMenuTrackUid === uid && menu.classList.contains('is-open')) {
    closeMusicMenu();
    return;
  }
  closeMusicMenu();
  const track = findUnifiedTrack(uid);
  if (!track) return;

  activeMenuTrackUid = uid;
  btn.setAttribute('aria-expanded', 'true');

  const safeLink = safeHttpUrl(track.url);
  const items = [
    { key: 'play', icon: '▶', label: 'Play now' },
    { key: 'next', icon: '⤴', label: 'Play next' },
    { key: 'queue', icon: '＋', label: 'Add to queue' },
    { key: 'fav', icon: track.favorite ? '♥' : '♡', label: track.favorite ? 'Remove from favorites' : 'Add to favorites' },
    { sep: true },
    { key: 'album', icon: '▣', label: 'Move to album…' },
    { key: 'edit', icon: '✎', label: 'Edit details & cover…' },
    ...(safeLink ? [
      { key: 'copy', icon: '⧉', label: 'Copy song link' },
      { key: 'open', icon: '↗', label: `Open on ${track.source === 'spotify' ? 'Spotify' : 'YouTube'}` }
    ] : []),
    { sep: true },
    { key: 'delete', icon: '🗑', label: 'Remove song', danger: true }
  ];

  menu.innerHTML = items.map(it => it.sep
    ? `<div class="ml-menu-sep"></div>`
    : `<button type="button" class="ml-menu-item ${it.danger ? 'is-danger' : ''}" data-menu-act="${it.key}" role="menuitem">
         <span class="ml-mi-icon">${it.icon}</span>
         <span>${escapeHTML(it.label)}</span>
       </button>`
  ).join('');

  menu.classList.add('is-open');

  // Measure & clamp inside viewport
  const rect = btn.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  let top = rect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - 10) {
    top = Math.max(10, rect.top - menuRect.height - 6);
  }
  let left = rect.right - menuRect.width;
  left = Math.max(10, Math.min(left, window.innerWidth - menuRect.width - 10));
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(left)}px`;

  $$('[data-menu-act]').forEach(el => {
    el.onclick = () => {
      const act = el.dataset.menuAct;
      closeMusicMenu();
      handleTrackAction(act, track);
    };
  });
}

// Reusable Modal Host
function ensureMusicModal() {
  let modal = $('#formaMusicModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'formaMusicModal';
    modal.innerHTML = `<div class="ml-modal-card" role="dialog" aria-modal="true" id="formaMusicModalCard"></div>`;
    modal.addEventListener('click', e => {
      if (e.target === modal) closeMusicModal();
    });
    document.body.appendChild(modal);
  }
  return modal;
}

function openMusicModal(html, onReady) {
  const modal = ensureMusicModal();
  const card = $('#formaMusicModalCard');
  card.innerHTML = html;
  modal.classList.add('is-open');
  card.querySelectorAll('[data-modal-close]').forEach(b => { b.onclick = closeMusicModal; });
  if (typeof onReady === 'function') onReady(card);
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeMusicModal();
});

function closeMusicModal() {
  const modal = $('#formaMusicModal');
  if (modal) modal.classList.remove('is-open');
}

function handleTrackAction(act, track) {
  if (!track) return;
  if (act === 'play') {
    playUnifiedTrack(track);
  } else if (act === 'next') {
    playNext(track);
  } else if (act === 'queue') {
    if (!playQueue.includes(track.uid)) {
      playQueue.push(track.uid);
      toast(`Added "${track.name}" to queue`);
    } else {
      toast('Already in queue');
    }
    renderNowPlayingHeader();
  } else if (act === 'fav') {
    toggleTrackFavorite(track);
  } else if (act === 'album') {
    openMoveToAlbumModal(track);
  } else if (act === 'edit') {
    openEditTrackModal(track);
  } else if (act === 'copy') {
    const safeLink = safeHttpUrl(track.url);
    if (safeLink && navigator.clipboard) {
      navigator.clipboard.writeText(safeLink).then(() => toast('Link copied'), () => toast('Could not copy link'));
    }
  } else if (act === 'open') {
    const safeLink = safeHttpUrl(track.url);
    if (safeLink) window.open(safeLink, '_blank', 'noopener,noreferrer');
  } else if (act === 'delete') {
    openConfirmDeleteTrackModal(track);
  }
}

function toggleTrackFavorite(track) {
  if (track.kind === 'link') {
    const m = music.find(x => x.id === track.id);
    if (!m) return;
    m.favorite = !m.favorite;
    save('music', music);
    toast(m.favorite ? 'Added to favorites' : 'Removed from favorites');
  } else {
    const meta = cloudTrackMeta[track.id] || {};
    meta.favorite = !meta.favorite;
    cloudTrackMeta[track.id] = meta;
    saveCloudMeta();
    toast(meta.favorite ? 'Added to favorites' : 'Removed from favorites');
  }
  renderMusic();
  renderNowPlayingHeader();
}

function openConfirmDeleteTrackModal(track) {
  const isCloud = track.kind === 'cloud';
  openMusicModal(`
    <div class="ml-modal-head">
      <div class="ml-modal-title">Remove song?</div>
      <button type="button" class="ml-modal-close" data-modal-close aria-label="Close">×</button>
    </div>
    <p style="margin:0 0 12px;font-size:13.5px;line-height:1.5;color:var(--muted,#6f727d)">
      ${isCloud
        ? `This permanently deletes <strong>${escapeHTML(track.name)}</strong> from your Supabase cloud storage.`
        : `Remove <strong>${escapeHTML(track.name)}</strong> from your library? You’ll have 6 seconds to undo right after.`
      }
    </p>
    <div class="ml-modal-foot">
      <button type="button" class="ml-pill-btn" data-modal-close>Cancel</button>
      <button type="button" class="ml-pill-btn" id="mlConfirmDeleteBtn" style="background:#dc2626;color:#fff;border-color:transparent">Remove song</button>
    </div>
  `, card => {
    card.querySelector('#mlConfirmDeleteBtn').onclick = async () => {
      closeMusicModal();
      if (isCloud) {
        if (!cloudClient || !cloudUser) {
          toast('Sign in to delete cloud audio');
          return;
        }
        const { error } = await cloudClient.storage.from('forma-audio').remove([track.storage_path]);
        if (!error) {
          await cloudClient.from('music_tracks').delete().eq('id', track.id);
          if (cloudTrackMeta[track.id]?.coverId) await idbDeleteSongCover(cloudTrackMeta[track.id].coverId);
          delete cloudTrackMeta[track.id];
          saveCloudMeta();
          playQueue = playQueue.filter(u => u !== track.uid);
          stopIfPlaying(track.uid);
          await loadCloudTracks();
          toast('Cloud audio deleted');
        } else {
          toast(error.message);
        }
      } else {
        const idx = music.findIndex(x => x.id === track.id);
        if (idx === -1) return;
        const removed = { ...music[idx] };
        music.splice(idx, 1);
        save('music', music);
        playQueue = playQueue.filter(u => u !== track.uid);
        stopIfPlaying(track.uid);
        renderMusic();
        toast(`Removed "${removed.name}"`, {
          actionLabel: 'Undo',
          duration: 6000,
          onAction: () => {
            music.splice(Math.min(idx, music.length), 0, removed);
            save('music', music);
            renderMusic();
            toast(`Restored "${removed.name}"`);
          }
        });
      }
    };
  });
}

function openMoveToAlbumModal(track) {
  const { albums } = getAllAlbumEntries();
  openMusicModal(`
    <div class="ml-modal-head">
      <div class="ml-modal-title">Move to album</div>
      <button type="button" class="ml-modal-close" data-modal-close aria-label="Close">×</button>
    </div>
    <p style="margin:0 0 12px;font-size:12.5px;color:var(--muted,#6f727d)">
      Song: <strong>${escapeHTML(track.name)}</strong>
    </p>
    <div class="ml-field">
      <label for="mlMoveAlbumSelect">Choose existing album</label>
      <select id="mlMoveAlbumSelect">
        <option value="">Singles & Unsorted (no album)</option>
        ${albums.map(a => `<option value="${escapeHTML(a.name)}" ${track.album.toLowerCase() === a.name.toLowerCase() ? 'selected' : ''}>${escapeHTML(a.name)} (${a.tracks.length})</option>`).join('')}
      </select>
    </div>
    <div class="ml-field">
      <label for="mlMoveAlbumNew">…or create a new album</label>
      <input id="mlMoveAlbumNew" type="text" placeholder="e.g. Late Night Drives">
    </div>
    <div class="ml-modal-foot">
      <button type="button" class="ml-pill-btn" data-modal-close>Cancel</button>
      <button type="button" class="ml-pill-btn is-primary" id="mlSaveMoveAlbum">Save</button>
    </div>
  `, card => {
    card.querySelector('#mlSaveMoveAlbum').onclick = () => {
      const typed = card.querySelector('#mlMoveAlbumNew').value.trim();
      const picked = card.querySelector('#mlMoveAlbumSelect').value;
      const targetAlbum = typed || picked;
      if (typed && !musicAlbums.some(a => a.name.toLowerCase() === typed.toLowerCase())) {
        musicAlbums.push({ id: makeAlbumId(), name: typed, description: '', coverUrl: '', coverId: '', createdAt: Date.now() });
        saveAlbums();
      }
      if (track.kind === 'link') {
        const m = music.find(x => x.id === track.id);
        if (m) m.album = targetAlbum;
        save('music', music);
      } else {
        cloudTrackMeta[track.id] = { ...(cloudTrackMeta[track.id] || {}), album: targetAlbum };
        saveCloudMeta();
      }
      closeMusicModal();
      renderMusic();
      toast(targetAlbum ? `Moved to "${targetAlbum}"` : 'Moved to Singles');
    };
  });
}

function openEditTrackModal(track) {
  const { albums } = getAllAlbumEntries();
  let newCoverDataUrl = '';
  let clearCustomCover = false;

  openMusicModal(`
    <div class="ml-modal-head">
      <div class="ml-modal-title">Edit song & cover</div>
      <button type="button" class="ml-modal-close" data-modal-close aria-label="Close">×</button>
    </div>
    <div class="ml-cover-edit-row">
      <div id="mlEditCoverPreview">${renderCoverArtHTML(track, 'ml-cover')}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        <input id="mlEditCoverFile" type="file" accept="image/*" hidden>
        <button type="button" class="ml-pill-btn" id="mlEditCoverUploadBtn">↑ Upload cover</button>
        <button type="button" class="ml-pill-btn" id="mlEditCoverResetBtn">Reset cover</button>
      </div>
    </div>
    <div class="ml-field">
      <label for="mlEditTitle">Title</label>
      <input id="mlEditTitle" type="text" value="${escapeHTML(track.name)}">
    </div>
    <div class="ml-field">
      <label for="mlEditArtist">Artist</label>
      <input id="mlEditArtist" type="text" value="${escapeHTML(track.artist === 'Unknown artist' ? '' : track.artist)}">
    </div>
    <div class="ml-field">
      <label for="mlEditAlbum">Album / section</label>
      <input id="mlEditAlbum" type="text" list="mlEditAlbumDatalist" value="${escapeHTML(track.album)}" placeholder="Leave blank for Singles">
      <datalist id="mlEditAlbumDatalist">
        ${albums.map(a => `<option value="${escapeHTML(a.name)}"></option>`).join('')}
      </datalist>
    </div>
    <div class="ml-field">
      <label for="mlEditCoverUrl">Cover image URL (optional)</label>
      <input id="mlEditCoverUrl" type="url" value="${escapeHTML(track.coverUrl)}" placeholder="https://...">
    </div>
    <div class="ml-field">
      <label for="mlEditNote">Notes / vibe (add #tags to filter by mood)</label>
      <textarea id="mlEditNote" rows="2" placeholder="#gym #latenight">${escapeHTML(track.note)}</textarea>
    </div>
    <div class="ml-modal-foot">
      <button type="button" class="ml-pill-btn" data-modal-close>Cancel</button>
      <button type="button" class="ml-pill-btn is-primary" id="mlSaveEditTrack">Save changes</button>
    </div>
  `, card => {
    const fileInput = card.querySelector('#mlEditCoverFile');
    const previewWrap = card.querySelector('#mlEditCoverPreview');
    const urlInput = card.querySelector('#mlEditCoverUrl');

    card.querySelector('#mlEditCoverUploadBtn').onclick = () => {
      fileInput.value = '';
      fileInput.click();
    };
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        newCoverDataUrl = await compressImageToDataUrl(f, 400, 0.84);
        clearCustomCover = false;
        previewWrap.innerHTML = `<div class="ml-cover"><img src="${escapeHTML(newCoverDataUrl)}" alt="Preview"></div>`;
      } catch {
        toast('Could not read that image');
      }
    };
    urlInput.oninput = () => {
      const safe = safeImgUrl(urlInput.value);
      if (safe) {
        newCoverDataUrl = '';
        clearCustomCover = true;
        previewWrap.innerHTML = `<div class="ml-cover"><img src="${escapeHTML(safe)}" alt="Preview" data-ml-img="1" data-initials="♫"></div>`;
      }
    };
    card.querySelector('#mlEditCoverResetBtn').onclick = () => {
      newCoverDataUrl = '';
      clearCustomCover = true;
      urlInput.value = '';
      const ytId = extractYouTubeId(track.url);
      const ytThumb = ytId ? `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg` : '';
      if (ytThumb) {
        urlInput.value = ytThumb;
        previewWrap.innerHTML = `<div class="ml-cover"><img src="${escapeHTML(ytThumb)}" alt="Preview"></div>`;
      } else {
        previewWrap.innerHTML = `<div class="ml-cover is-fallback" style="background:${fallbackGradient(track.name)}"><span>${escapeHTML(makeInitials(track.name))}</span></div>`;
      }
    };

    card.querySelector('#mlSaveEditTrack').onclick = async () => {
      const name = card.querySelector('#mlEditTitle').value.trim() || track.name;
      const artist = card.querySelector('#mlEditArtist').value.trim();
      const album = card.querySelector('#mlEditAlbum').value.trim();
      const coverUrl = urlInput.value.trim();
      const note = card.querySelector('#mlEditNote').value.trim();

      let coverId = track.coverId || '';
      if (clearCustomCover && coverId) {
        await idbDeleteSongCover(coverId);
        coverId = '';
      }
      if (newCoverDataUrl) {
        if (!coverId) coverId = 'sc-' + makeTrackId();
        await idbPutSongCover(coverId, newCoverDataUrl);
      }

      if (album && !musicAlbums.some(a => a.name.toLowerCase() === album.toLowerCase())) {
        musicAlbums.push({ id: makeAlbumId(), name: album, description: '', coverUrl: '', coverId: '', createdAt: Date.now() });
        saveAlbums();
      }

      if (track.kind === 'link') {
        const m = music.find(x => x.id === track.id);
        if (m) {
          m.name = name;
          m.artist = artist;
          m.album = album;
          m.coverUrl = safeImgUrl(coverUrl);
          m.coverId = coverId;
          m.note = note;
        }
        save('music', music);
      } else {
        cloudTrackMeta[track.id] = {
          ...(cloudTrackMeta[track.id] || {}),
          title: name,
          artist: artist || 'Cloud audio',
          album,
          coverUrl: safeImgUrl(coverUrl),
          coverId,
          note
        };
        saveCloudMeta();
      }
      closeMusicModal();
      renderMusic();
      renderNowPlayingHeader();
      toast('Song updated');
    };
  });
}

function openAlbumEditorModal(existingAlbum = null) {
  let newCoverDataUrl = '';
  let clearCustomCover = false;
  const isEdit = Boolean(existingAlbum);

  openMusicModal(`
    <div class="ml-modal-head">
      <div class="ml-modal-title">${isEdit ? 'Edit album' : 'New album section'}</div>
      <button type="button" class="ml-modal-close" data-modal-close aria-label="Close">×</button>
    </div>
    <div class="ml-cover-edit-row">
      <div id="mlAlbCoverPreview" style="width:68px;height:68px">${existingAlbum ? getAlbumCoverHTML(existingAlbum) : `<div class="ml-album-art is-fallback" style="background:${fallbackGradient('NEW')}"><span>♪</span></div>`}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        <input id="mlAlbCoverFile" type="file" accept="image/*" hidden>
        <button type="button" class="ml-pill-btn" id="mlAlbUploadBtn">↑ Upload cover</button>
        ${isEdit ? `<button type="button" class="ml-pill-btn" id="mlAlbResetBtn">Auto collage</button>` : ''}
      </div>
    </div>
    <div class="ml-field">
      <label for="mlAlbName">Album name</label>
      <input id="mlAlbName" type="text" value="${escapeHTML(existingAlbum?.name || '')}" placeholder="e.g. Gym PRs, Late Night, Classics">
    </div>
    <div class="ml-field">
      <label for="mlAlbDesc">Description (optional)</label>
      <input id="mlAlbDesc" type="text" value="${escapeHTML(existingAlbum?.description || '')}" placeholder="Short note about this collection">
    </div>
    <div class="ml-field">
      <label for="mlAlbCoverUrl">Cover image URL (optional)</label>
      <input id="mlAlbCoverUrl" type="url" value="${escapeHTML(existingAlbum?.coverUrl || '')}" placeholder="https://...">
    </div>
    <div class="ml-modal-foot">
      <button type="button" class="ml-pill-btn" data-modal-close>Cancel</button>
      <button type="button" class="ml-pill-btn is-primary" id="mlSaveAlbumBtn">${isEdit ? 'Save album' : 'Create album'}</button>
    </div>
  `, card => {
    const fileInput = card.querySelector('#mlAlbCoverFile');
    const preview = card.querySelector('#mlAlbCoverPreview');
    card.querySelector('#mlAlbUploadBtn').onclick = () => { fileInput.value = ''; fileInput.click(); };
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        newCoverDataUrl = await compressImageToDataUrl(f, 480, 0.84);
        clearCustomCover = false;
        preview.innerHTML = `<div class="ml-album-art"><img src="${escapeHTML(newCoverDataUrl)}" alt="Preview"></div>`;
      } catch {
        toast('Could not load that image');
      }
    };
    const resetBtn = card.querySelector('#mlAlbResetBtn');
    if (resetBtn) {
      resetBtn.onclick = () => {
        newCoverDataUrl = '';
        clearCustomCover = true;
        card.querySelector('#mlAlbCoverUrl').value = '';
        toast('Will use auto collage on save');
      };
    }

    card.querySelector('#mlSaveAlbumBtn').onclick = async () => {
      const name = card.querySelector('#mlAlbName').value.trim();
      const description = card.querySelector('#mlAlbDesc').value.trim();
      const coverUrl = safeImgUrl(card.querySelector('#mlAlbCoverUrl').value.trim());
      if (!name) {
        toast('Enter an album name');
        return;
      }

      if (isEdit) {
        const oldName = existingAlbum.name;
        if (name.toLowerCase() !== oldName.toLowerCase() &&
            getAllAlbumEntries().albums.some(a => a.name.toLowerCase() === name.toLowerCase())) {
          toast('An album with that name already exists');
          return;
        }
        let coverId = existingAlbum.coverId || '';
        if ((clearCustomCover || (coverUrl && coverUrl !== existingAlbum.coverUrl)) && coverId) {
          await idbDeleteSongCover(coverId);
          coverId = '';
        }
        if (newCoverDataUrl) {
          if (!coverId) coverId = 'ac-' + makeAlbumId();
          await idbPutSongCover(coverId, newCoverDataUrl);
        }
        let rec = musicAlbums.find(a => a.name.toLowerCase() === oldName.toLowerCase());
        if (!rec) {
          rec = { id: makeAlbumId(), name, description, coverUrl, coverId, createdAt: Date.now() };
          musicAlbums.push(rec);
        } else {
          rec.name = name;
          rec.description = description;
          rec.coverUrl = coverUrl;
          rec.coverId = coverId;
        }
        if (oldName.toLowerCase() !== name.toLowerCase()) {
          music.forEach(m => {
            if ((m.album || '').trim().toLowerCase() === oldName.toLowerCase()) m.album = name;
          });
          Object.keys(cloudTrackMeta).forEach(cid => {
            if ((cloudTrackMeta[cid].album || '').trim().toLowerCase() === oldName.toLowerCase()) {
              cloudTrackMeta[cid].album = name;
            }
          });
          save('music', music);
          saveCloudMeta();
          if (mlState.selectedAlbum && mlState.selectedAlbum.toLowerCase() === oldName.toLowerCase()) {
            mlState.selectedAlbum = name;
          }
        }
        saveAlbums();
        toast('Album updated');
      } else {
        if (musicAlbums.some(a => a.name.toLowerCase() === name.toLowerCase())) {
          toast('An album with that name already exists');
          return;
        }
        let coverId = '';
        if (newCoverDataUrl) {
          coverId = 'ac-' + makeAlbumId();
          await idbPutSongCover(coverId, newCoverDataUrl);
        }
        musicAlbums.push({ id: makeAlbumId(), name, description, coverUrl, coverId, createdAt: Date.now() });
        saveAlbums();
        toast(`Created album "${name}"`);
      }
      closeMusicModal();
      renderMusic();
    };
  });
}

function openDeleteAlbumModal(album) {
  const count = album.tracks.length;
  openMusicModal(`
    <div class="ml-modal-head">
      <div class="ml-modal-title">Remove album "${escapeHTML(album.name)}"?</div>
      <button type="button" class="ml-modal-close" data-modal-close aria-label="Close">×</button>
    </div>
    <p style="margin:0 0 12px;font-size:13.5px;color:var(--muted,#6f727d);line-height:1.5">
      This album contains <strong>${count}</strong> song${count === 1 ? '' : 's'}. You can safely remove the album section while keeping all your songs in <em>Singles & Unsorted</em>.
    </p>
    <div class="ml-modal-foot">
      <button type="button" class="ml-pill-btn" data-modal-close>Cancel</button>
      <button type="button" class="ml-pill-btn is-primary" id="mlDelAlbumKeepSongs">Remove section only (keep songs)</button>
      ${album.tracks.some(t => t.kind === 'link') ? `<button type="button" class="ml-pill-btn" id="mlDelAlbumWithSongs" style="background:#dc2626;color:#fff;border-color:transparent">Delete album + ${album.tracks.filter(t => t.kind === 'link').length} link songs</button>` : ''}
    </div>
  `, card => {
    card.querySelector('#mlDelAlbumKeepSongs').onclick = async () => {
      musicAlbums = musicAlbums.filter(a => a.name.toLowerCase() !== album.name.toLowerCase());
      if (album.coverId) await idbDeleteSongCover(album.coverId);
      music.forEach(m => {
        if ((m.album || '').trim().toLowerCase() === album.name.toLowerCase()) m.album = '';
      });
      Object.keys(cloudTrackMeta).forEach(cid => {
        if ((cloudTrackMeta[cid].album || '').trim().toLowerCase() === album.name.toLowerCase()) {
          cloudTrackMeta[cid].album = '';
        }
      });
      saveAlbums();
      save('music', music);
      saveCloudMeta();
      mlState.selectedAlbum = null;
      closeMusicModal();
      renderMusic();
      toast('Album removed; songs kept safely');
    };
    const delAllBtn = card.querySelector('#mlDelAlbumWithSongs');
    if (delAllBtn) {
      delAllBtn.onclick = async () => {
        musicAlbums = musicAlbums.filter(a => a.name.toLowerCase() !== album.name.toLowerCase());
        if (album.coverId) await idbDeleteSongCover(album.coverId);
        const gone = music.filter(m => (m.album || '').trim().toLowerCase() === album.name.toLowerCase());
        const beforeCount = music.length;
        music = music.filter(m => (m.album || '').trim().toLowerCase() !== album.name.toLowerCase());
        const removedLinks = beforeCount - music.length;
        Object.keys(cloudTrackMeta).forEach(cid => {
          if ((cloudTrackMeta[cid].album || '').trim().toLowerCase() === album.name.toLowerCase()) {
            cloudTrackMeta[cid].album = '';
          }
        });
        saveAlbums();
        save('music', music);
        saveCloudMeta();
        mlState.selectedAlbum = null;
        closeMusicModal();
        renderMusic();
        gone.forEach(m => stopIfPlaying('l:' + m.id));
        offerUndo(`Album removed (${removedLinks} song${removedLinks === 1 ? '' : 's'})`, () => {
          music.unshift(...gone);
          save('music', music);
          renderMusic();
        });
      };
    }
  });
}

function openBulkAddModal(defaultAlbum = '') {
  const { albums } = getAllAlbumEntries();
  openMusicModal(`
    <div class="ml-modal-head">
      <div class="ml-modal-title">Bulk add songs</div>
      <button type="button" class="ml-modal-close" data-modal-close aria-label="Close">×</button>
    </div>
    <p style="margin:0 0 10px;font-size:12.5px;color:var(--muted,#6f727d);line-height:1.45">
      Paste Spotify or YouTube links — <strong>one per line</strong>. You can also use:<br>
      <code>Song Name | Artist | Album | URL</code>
    </p>
    <div class="ml-field">
      <label for="mlBulkAlbum">Assign album to lines without one (optional)</label>
      <input id="mlBulkAlbum" type="text" list="mlBulkAlbumList" value="${escapeHTML(defaultAlbum)}" placeholder="Leave blank for Singles">
      <datalist id="mlBulkAlbumList">
        ${albums.map(a => `<option value="${escapeHTML(a.name)}"></option>`).join('')}
      </datalist>
    </div>
    <div class="ml-field">
      <label for="mlBulkText">Links list</label>
      <textarea id="mlBulkText" rows="7" placeholder="https://open.spotify.com/track/...\nStarboy | The Weeknd | After Hours | https://youtu.be/..."></textarea>
    </div>
    <div class="ml-modal-foot">
      <button type="button" class="ml-pill-btn" data-modal-close>Cancel</button>
      <button type="button" class="ml-pill-btn is-primary" id="mlBulkSubmitBtn">Import songs</button>
    </div>
  `, card => {
    card.querySelector('#mlBulkSubmitBtn').onclick = () => {
      const defAlbum = card.querySelector('#mlBulkAlbum').value.trim();
      const lines = card.querySelector('#mlBulkText').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (!lines.length) {
        toast('Paste at least one link');
        return;
      }
      let added = 0;
      let skipped = 0;
      const existingUrls = new Set(music.map(m => songKey(m.url)));
      const unnamed = [];
      const newSpotifyTracks = [];

      lines.forEach((line, i) => {
        let name = '';
        let artist = '';
        let album = defAlbum;
        let url = '';
        if (line.includes('|')) {
          const parts = line.split('|').map(p => p.trim());
          url = parts.pop() || '';
          name = parts[0] || '';
          artist = parts[1] || '';
          if (parts[2]) album = parts[2];
        } else {
          url = line;
        }
        const em = getEmbed(url);
        if (!em || existingUrls.has(songKey(url))) {
          skipped++;
          return;
        }
        existingUrls.add(songKey(url));
        const placeholder = !name;
        if (!name) name = em.kind === 'spotify' ? `Spotify Track ${music.length + 1}` : `YouTube Track ${music.length + 1}`;
        const rec = {
          id: makeTrackId() + i,
          name,
          artist,
          album,
          url,
          coverUrl: em.thumb || '',
          coverId: '',
          favorite: false,
          plays: 0,
          addedAt: Date.now() - i,
          lastPlayedAt: 0,
          note: ''
        };
        music.unshift(rec);
        if (placeholder) unnamed.push(rec);
        if (em.kind === 'spotify') newSpotifyTracks.push(rec);
        added++;
      });

      if (defAlbum && added > 0 && !musicAlbums.some(a => a.name.toLowerCase() === defAlbum.toLowerCase())) {
        musicAlbums.push({ id: makeAlbumId(), name: defAlbum, description: '', coverUrl: '', coverId: '', createdAt: Date.now() });
        saveAlbums();
      }
      save('music', music);
      closeMusicModal();
      renderMusic();
      if (newSpotifyTracks.length) {
        queueSpotifyCoverBackfill(newSpotifyTracks.map(m => ({ kind: 'link', source: 'spotify', id: m.id, url: m.url, coverUrl: m.coverUrl })));
      }
      toast(`Imported ${added} song${added === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped/duplicate)` : ''}`);
      fillSongTitles(unnamed);
    };
  });
}

// Enhance existing #musicForm cleanly (optional Album + Cover URL / upload + auto-detect)
function enhanceMusicForm() {
  const form = $('#musicForm');
  if (!form || $('#mlFormExtraWrap')) return;
  injectMusicLibraryStyles();

  const extra = document.createElement('div');
  extra.id = 'mlFormExtraWrap';
  extra.className = 'ml-form-extra-wrap';
  extra.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <button type="button" class="ml-extra-toggle" id="mlExtraToggleBtn">＋ Album & cover art options</button>
      <span class="ml-url-status" id="mlFormStatus" style="margin:0;flex:1"></span>
    </div>
    <div class="ml-extra-panel" id="mlExtraPanel" hidden>
      <div class="ml-form-preview" id="mlFormCoverPreview">♪</div>
      <input id="musicAlbum" type="text" list="musicAlbumDatalist" placeholder="Album / section (optional)">
      <datalist id="musicAlbumDatalist"></datalist>
      <input id="musicCoverUrl" type="url" placeholder="Cover image URL (auto for YT/Spotify)">
      <div style="display:flex;gap:6px">
        <input id="musicCoverFileInput" type="file" accept="image/*" hidden>
        <button type="button" class="ml-pill-btn" id="musicCoverUploadBtn">↑ Cover</button>
      </div>
    </div>
  `;

  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) {
    form.insertBefore(extra, submitBtn);
  } else {
    form.appendChild(extra);
  }

  const toggleBtn = $('#mlExtraToggleBtn');
  const panel = $('#mlExtraPanel');
  toggleBtn.onclick = () => {
    panel.hidden = !panel.hidden;
    toggleBtn.textContent = panel.hidden ? '＋ Album & cover art options' : '− Hide album & cover options';
  };

  const fileInput = $('#musicCoverFileInput');
  const preview = $('#mlFormCoverPreview');
  const coverUrlIn = $('#musicCoverUrl');
  const statusEl = $('#mlFormStatus');

  $('#musicCoverUploadBtn').onclick = () => { fileInput.value = ''; fileInput.click(); };
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      pendingFormCoverDataUrl = await compressImageToDataUrl(f, 400, 0.84);
      preview.innerHTML = `<img src="${escapeHTML(pendingFormCoverDataUrl)}" alt="Cover preview">`;
      if (panel.hidden) { panel.hidden = false; toggleBtn.textContent = '− Hide album & cover options'; }
    } catch {
      toast('Could not read that image file');
    }
  };

  coverUrlIn.oninput = () => {
    const safe = safeImgUrl(coverUrlIn.value);
    if (safe) {
      pendingFormCoverDataUrl = '';
      preview.innerHTML = `<img src="${escapeHTML(safe)}" alt="Cover preview">`;
    }
  };

  const urlInput = $('#musicUrl');
  if (urlInput) {
    const onUrlChange = () => {
      clearTimeout(urlAutoFetchTimer);
      const raw = urlInput.value.trim();
      const em = getEmbed(raw);
      pendingFormCoverPreviewUrl = '';
      if (!pendingFormCoverDataUrl && !coverUrlIn.value.trim()) preview.innerHTML = '♪';
      if (!em) {
        statusEl.textContent = '';
        return;
      }
      if (em.thumb && !pendingFormCoverDataUrl && !coverUrlIn.value.trim()) {
        pendingFormCoverPreviewUrl = em.thumb;
        preview.innerHTML = `<img src="${escapeHTML(em.thumb)}" alt="Auto cover">`;
        statusEl.textContent = 'Cover detected automatically';
      }
      urlAutoFetchTimer = setTimeout(async () => {
        statusEl.textContent = 'Fetching song cover & details…';
        const meta = await fetchOEmbedMeta(raw);
        if (urlInput.value.trim() !== raw) return;
        if (!meta) {
          statusEl.textContent = em.thumb ? 'Cover detected automatically' : '';
          return;
        }
        if (meta.thumbnail && !pendingFormCoverDataUrl && !coverUrlIn.value.trim()) {
          pendingFormCoverPreviewUrl = meta.thumbnail;
          preview.innerHTML = `<img src="${escapeHTML(meta.thumbnail)}" alt="Auto cover">`;
        }
        if (meta.title && $('#musicName') && !$('#musicName').value.trim()) {
          $('#musicName').value = meta.title.slice(0, 100);
        }
        if (meta.author && $('#musicArtist') && !$('#musicArtist').value.trim()) {
          $('#musicArtist').value = meta.author.slice(0, 80);
        }
        statusEl.textContent = meta.thumbnail ? 'Cover & info auto-filled' : '';
      }, 420);
    };
    urlInput.addEventListener('input', onUrlChange);
    urlInput.addEventListener('paste', () => setTimeout(onUrlChange, 20));
  }
}

// Persistent Music Library Shell inside #musicList (preserves search input focus!)
function ensureMusicLibraryShell() {
  injectMusicLibraryStyles();
  const root = $('#musicList');
  if (!root) return false;
  if ($('#mlShell')) return true;

  root.innerHTML = `
    <div class="ml-shell" id="mlShell">
      <div class="ml-tabs-row">
        <div class="ml-tabs" id="mlTabBar"></div>
        <div class="ml-head-actions">
          <button type="button" class="ml-pill-btn" id="mlNewAlbumBtn">＋ New album</button>
          <button type="button" class="ml-pill-btn" id="mlBulkAddBtn">⇧ Bulk add</button>
          <button type="button" class="ml-pill-btn is-primary" id="mlShuffleAllBtn">⇄ Shuffle</button>
        </div>
      </div>

      <div class="ml-toolbar" id="mlToolbar">
        <div class="ml-search-wrap">
          <span class="ml-search-icon">⌕</span>
          <input id="mlSearchInput" class="ml-search" type="search" placeholder="Search songs, artists, albums, notes…" autocomplete="off">
          <button type="button" class="ml-search-clear" id="mlSearchClear" aria-label="Clear search">×</button>
        </div>
        <select id="mlAlbumFilter" class="ml-select" aria-label="Filter by album"></select>
        <select id="mlSortSelect" class="ml-select" aria-label="Sort songs">
          <option value="newest">Newest added</option>
          <option value="title">Title (A–Z)</option>
          <option value="artist">Artist (A–Z)</option>
          <option value="album">Album (A–Z)</option>
          <option value="plays">Most played</option>
          <option value="recent">Recently played</option>
          <option value="source">Source</option>
        </select>
        <div class="ml-layout-toggle" role="group" aria-label="View layout">
          <button type="button" data-ml-layout="list" title="List view">☰</button>
          <button type="button" data-ml-layout="grid" title="Cover grid view">⊞</button>
        </div>
      </div>

      <div class="ml-stats-bar" id="mlStatsBar"></div>
      <div id="mlBody"></div>
      <div class="ml-pager" id="mlPager" hidden></div>
    </div>
  `;

  $('#mlNewAlbumBtn').onclick = () => openAlbumEditorModal(null);
  $('#mlBulkAddBtn').onclick = () => openBulkAddModal(
    mlState.selectedAlbum && mlState.selectedAlbum !== '__singles__' ? mlState.selectedAlbum : ''
  );
  $('#mlShuffleAllBtn').onclick = () => {
    const filtered = getFilteredSortedTracks();
    if (!filtered.length) {
      toast('No songs to shuffle');
      return;
    }
    const shuffled = shuffleArray(filtered.map(t => t.uid));
    playQueue = shuffled;
    const first = findUnifiedTrack(shuffled[0]);
    if (first) playUnifiedTrack(first, true);
    toast(`Shuffling ${shuffled.length} songs`);
  };

  const searchIn = $('#mlSearchInput');
  const clearBtn = $('#mlSearchClear');
  searchIn.oninput = () => {
    mlState.search = searchIn.value;
    mlState.page = 1;
    clearBtn.classList.toggle('visible', Boolean(mlState.search));
    renderMusicBody();
  };
  clearBtn.onclick = () => {
    searchIn.value = '';
    mlState.search = '';
    mlState.page = 1;
    clearBtn.classList.remove('visible');
    renderMusicBody();
    searchIn.focus();
  };

  $('#mlAlbumFilter').onchange = e => {
    mlState.albumFilter = e.target.value;
    mlState.page = 1;
    renderMusicBody();
  };

  $('#mlSortSelect').value = mlState.sortBy;
  $('#mlSortSelect').onchange = e => {
    mlState.sortBy = e.target.value;
    mlState.page = 1;
    saveViewPrefs();
    renderMusicBody();
  };

  $$('[data-ml-layout]').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.mlLayout === mlState.layout);
    btn.onclick = () => {
      mlState.layout = btn.dataset.mlLayout;
      $$('[data-ml-layout]').forEach(b => b.classList.toggle('is-active', b.dataset.mlLayout === mlState.layout));
      saveViewPrefs();
      renderMusicBody();
    };
  });

  return true;
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getFilteredSortedTracks() {
  let list = getUnifiedTracks();

  if (mlState.tab === 'albums' && mlState.selectedAlbum !== null) {
    if (mlState.selectedAlbum === '__singles__') {
      list = list.filter(t => !t.album);
    } else {
      const target = mlState.selectedAlbum.toLowerCase();
      list = list.filter(t => t.album.toLowerCase() === target);
    }
  } else if (mlState.tab === 'favorites') {
    list = list.filter(t => t.favorite);
  } else if (mlState.tab === 'recent') {
    list = list.filter(t => t.lastPlayedAt > 0);
  } else if (mlState.tab === 'cloud') {
    list = list.filter(t => t.kind === 'cloud');
  }

  if (mlState.tab !== 'albums' && mlState.albumFilter !== '__all__') {
    if (mlState.albumFilter === '__singles__') {
      list = list.filter(t => !t.album);
    } else {
      const target = mlState.albumFilter.toLowerCase();
      list = list.filter(t => t.album.toLowerCase() === target);
    }
  }

  if (mlState.vibe) list = list.filter(t => vibesOf(t).includes(mlState.vibe));

  const q = mlState.search.trim().toLowerCase();
  if (q) {
    list = list.filter(t =>
      (t.name + ' ' + t.artist + ' ' + t.album + ' ' + t.source + ' ' + t.note).toLowerCase().includes(q)
    );
  }

  const sortMode = mlState.tab === 'recent' ? 'recent' : mlState.sortBy;
  list.sort((a, b) => {
    switch (sortMode) {
      case 'title': return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      case 'artist': return a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name);
      case 'album': return (a.album || 'ZZZ').localeCompare(b.album || 'ZZZ', undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name);
      case 'plays': return (b.plays - a.plays) || (b.lastPlayedAt - a.lastPlayedAt);
      case 'recent': return (b.lastPlayedAt - a.lastPlayedAt) || (b.addedAt - a.addedAt);
      case 'source': return a.source.localeCompare(b.source) || a.name.localeCompare(b.name);
      default: return (b.addedAt - a.addedAt);
    }
  });

  return list;
}

function renderMusicBody() {
  const body = $('#mlBody');
  const stats = $('#mlStatsBar');
  const pager = $('#mlPager');
  const toolbar = $('#mlToolbar');
  if (!body || !stats || !pager) return;

  const { albums, singles } = getAllAlbumEntries();
  const isAlbumOverview = mlState.tab === 'albums' && mlState.selectedAlbum === null;

  // Hide sort/layout dropdowns only when browsing album cards
  // Keep search visible everywhere; only sort and layout don't apply to album cards
  ['#mlSortSelect', '.ml-layout-toggle'].forEach(sel => {
    const el = toolbar?.querySelector(sel);
    if (el) el.style.display = isAlbumOverview ? 'none' : '';
  });
  const albumFilterEl = $('#mlAlbumFilter');
  if (albumFilterEl) {
    albumFilterEl.style.display = (mlState.tab === 'albums') ? 'none' : '';
  }

  if (isAlbumOverview) {
    const q = mlState.search.trim().toLowerCase();
    const cards = [
      ...albums.map(a => ({ ...a, key: a.name })),
      ...(singles.length ? [{
        id: '__singles__',
        key: '__singles__',
        name: 'Singles & Unsorted',
        description: 'Songs not assigned to an album yet',
        tracks: singles,
        isSingles: true
      }] : [])
    ].filter(a => !q || a.name.toLowerCase().includes(q));

    stats.innerHTML = `<span>${albums.length} album${albums.length === 1 ? '' : 's'}${singles.length ? ` · ${singles.length} single${singles.length === 1 ? '' : 's'}` : ''}</span>`;
    pager.hidden = true;

    if (!cards.length) {
      body.innerHTML = `<div class="ml-empty">No albums yet. Click <strong>＋ New album</strong> to group your songs into sections.</div>`;
      return;
    }

    body.innerHTML = `
      <div class="ml-album-grid">
        ${cards.map(a => `
          <div class="ml-album-card" data-open-album="${escapeHTML(a.key)}" role="button" tabindex="0">
            ${getAlbumCoverHTML(a)}
            <div>
              <div class="ml-album-card-name">${escapeHTML(a.name)}</div>
              <div class="ml-album-card-meta">${a.tracks.length} song${a.tracks.length === 1 ? '' : 's'}</div>
            </div>
          </div>
        `).join('')}
      </div>
    `;

    $$('[data-open-album]').forEach(el => {
      const open = () => {
        mlState.selectedAlbum = el.dataset.openAlbum;
        mlState.page = 1;
        renderMusicBody();
      };
      el.onclick = open;
      el.onkeydown = e => {
        if (e.target === el && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          open();
        }
      };
    });
    return;
  }

  // Optional Album Drill-down Header
  let albumHeroHtml = '';
  let activeAlbumObj = null;
  if (mlState.tab === 'albums' && mlState.selectedAlbum !== null) {
    if (mlState.selectedAlbum === '__singles__') {
      activeAlbumObj = {
        name: 'Singles & Unsorted',
        description: 'Tracks without an album tag yet. Use the ⋮ menu on any song to move it into an album.',
        tracks: singles,
        isSingles: true
      };
    } else {
      activeAlbumObj = albums.find(a => a.name.toLowerCase() === mlState.selectedAlbum.toLowerCase()) || null;
      if (!activeAlbumObj) {
        mlState.selectedAlbum = null;
        renderMusicBody();
        return;
      }
    }
    albumHeroHtml = `
      <div class="ml-album-hero">
        ${getAlbumCoverHTML(activeAlbumObj)}
        <div class="ml-album-hero-info">
          <div class="ml-album-eyebrow">ALBUM · ${activeAlbumObj.tracks.length} SONG${activeAlbumObj.tracks.length === 1 ? '' : 'S'}</div>
          <div class="ml-album-title">${escapeHTML(activeAlbumObj.name)}</div>
          ${activeAlbumObj.description ? `<div class="ml-album-desc">${escapeHTML(activeAlbumObj.description)}</div>` : ''}
          <div class="ml-album-actions">
            <button type="button" class="ml-pill-btn" id="mlBackToAlbumsBtn">← All albums</button>
            <button type="button" class="ml-pill-btn is-primary" id="mlPlayAlbumBtn">▶ Play all</button>
            <button type="button" class="ml-pill-btn" id="mlShuffleAlbumBtn">⇄ Shuffle</button>
            ${!activeAlbumObj.isSingles ? `
              <button type="button" class="ml-pill-btn" id="mlEditAlbumBtn">✎ Edit album</button>
              <button type="button" class="ml-pill-btn" id="mlDelAlbumBtn">Delete album</button>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  const allMatching = getFilteredSortedTracks();
  const total = allMatching.length;
  const pageSize = mlState.pageSize;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (mlState.page > totalPages) mlState.page = totalPages;
  const start = (mlState.page - 1) * pageSize;
  const pageItems = allMatching.slice(start, start + pageSize);

  stats.innerHTML = total
    ? `<span>Showing <strong>${start + 1}–${Math.min(start + pageSize, total)}</strong> of <strong>${total}</strong> song${total === 1 ? '' : 's'}</span>
       ${total > 1 ? `<button type="button" class="ml-pill-btn" id="mlQueueAllBtn" style="padding:3px 10px;font-size:11.5px">＋ Queue shown</button>` : ''}`
    : `<span>0 songs found</span>`;

  if (!pageItems.length) {
    const msg = mlState.search
      ? `No songs match "<strong>${escapeHTML(mlState.search)}</strong>".`
      : mlState.tab === 'favorites'
        ? 'No favorite songs yet — tap the ♡ icon on any track to star it.'
        : mlState.tab === 'recent'
          ? 'Songs you play will appear here.'
          : mlState.tab === 'cloud'
            ? 'No cloud audio files uploaded yet.'
            : 'Your library starts here. Add a Spotify or YouTube link above, or click <strong>Bulk add</strong>.';
    body.innerHTML = albumHeroHtml + `<div class="ml-empty">${msg}</div>`;
    pager.hidden = true;
    wireAlbumHeroButtons(activeAlbumObj);
    return;
  }

  // Trigger lazy Spotify cover fetch for currently visible page first!
  queueSpotifyCoverBackfill(pageItems);

  const sourceBadge = s => s === 'spotify'
    ? `<span class="ml-chip is-spotify">Spotify</span>`
    : s === 'youtube'
      ? `<span class="ml-chip is-youtube">YouTube</span>`
      : `<span class="ml-chip is-cloud">Cloud</span>`;

  let contentHtml = '';
  if (mlState.layout === 'grid') {
    contentHtml = `<div class="ml-grid">
      ${pageItems.map(t => {
        const playing = currentTrackUid === t.uid;
        return `
          <div class="ml-grid-card ${playing ? 'is-playing' : ''}" data-track-card="${escapeHTML(t.uid)}">
            <div style="position:relative">
              ${renderCoverArtHTML(t, 'ml-grid-cover')}
              <button type="button" class="ml-grid-play-fab" data-play-uid="${escapeHTML(t.uid)}" title="Play">▶</button>
            </div>
            <div class="ml-grid-foot">
              <div class="ml-grid-info">
                <div class="ml-grid-title">${playing ? '<span class="ml-playing-dot"></span> ' : ''}${escapeHTML(t.name)}</div>
                <div class="ml-grid-sub">${escapeHTML(t.artist)}${t.album ? ` · ${escapeHTML(t.album)}` : ''}</div>
              </div>
              <button type="button" class="ml-dots-btn" data-menu-track="${escapeHTML(t.uid)}" aria-label="More actions" aria-haspopup="menu" aria-expanded="false">⋮</button>
            </div>
          </div>`;
      }).join('')}
    </div>`;
  } else {
    const showGroups = (mlState.sortBy === 'artist' || mlState.sortBy === 'album') && mlState.tab !== 'albums' && mlState.tab !== 'recent';
    let lastGroup = null;
    contentHtml = `<div class="ml-list">` + pageItems.map(t => {
      let groupHtml = '';
      if (showGroups) {
        const groupKey = mlState.sortBy === 'artist' ? t.artist : (t.album || 'Singles & Unsorted');
        if (groupKey !== lastGroup) {
          lastGroup = groupKey;
          groupHtml = `<div class="ml-group-header"><span>${escapeHTML(groupKey)}</span></div>`;
        }
      }
      const playing = currentTrackUid === t.uid;
      return `${groupHtml}
        <div class="ml-row ${playing ? 'is-playing' : ''}" data-track-row="${escapeHTML(t.uid)}">
          <div data-play-uid="${escapeHTML(t.uid)}">${renderCoverArtHTML(t, 'ml-cover')}</div>
          <div class="ml-row-main" data-play-uid="${escapeHTML(t.uid)}">
            <div class="ml-row-title">
              ${playing ? '<span class="ml-playing-dot" title="Now playing"></span>' : ''}
              <span>${escapeHTML(t.name)}</span>
            </div>
            <div class="ml-row-meta">
              <span>${escapeHTML(t.artist)}</span>
              ${t.album ? `<button type="button" class="ml-chip" data-jump-album="${escapeHTML(t.album)}" title="Open album">${escapeHTML(t.album)}</button>` : ''}
              ${sourceBadge(t.source)}
              ${t.plays > 0 ? `<span>· ${t.plays} play${t.plays === 1 ? '' : 's'}</span>` : ''}
            </div>
          </div>
          <button type="button" class="ml-fav-btn ${t.favorite ? 'is-fav' : ''}" data-fav-uid="${escapeHTML(t.uid)}" title="${t.favorite ? 'Remove from favorites' : 'Favorite'}" aria-label="Toggle favorite">${t.favorite ? '♥' : '♡'}</button>
          <button type="button" class="ml-play-btn" data-play-uid="${escapeHTML(t.uid)}">${playing ? 'Playing' : 'Play'}</button>
          <button type="button" class="ml-dots-btn" data-menu-track="${escapeHTML(t.uid)}" title="More options" aria-label="More options for ${escapeHTML(t.name)}" aria-haspopup="menu" aria-expanded="false">⋮</button>
        </div>`;
    }).join('') + `</div>`;
  }

  body.innerHTML = albumHeroHtml + contentHtml;

  // Pagination footer
  if (total > 25) {
    pager.hidden = false;
    pager.innerHTML = `
      <div class="ml-pager-controls">
        <span>Per page:</span>
        <select id="mlPageSizeSelect" class="ml-select" style="padding:4px 8px!important;font-size:12px!important">
          <option value="25" ${mlState.pageSize === 25 ? 'selected' : ''}>25</option>
          <option value="50" ${mlState.pageSize === 50 ? 'selected' : ''}>50</option>
          <option value="100" ${mlState.pageSize === 100 ? 'selected' : ''}>100</option>
        </select>
      </div>
      <div class="ml-pager-controls">
        <button type="button" class="ml-pill-btn" id="mlPrevPageBtn" ${mlState.page <= 1 ? 'disabled style="opacity:.45;cursor:not-allowed"' : ''}>← Prev</button>
        <span>Page <strong>${mlState.page}</strong> of <strong>${totalPages}</strong></span>
        <button type="button" class="ml-pill-btn" id="mlNextPageBtn" ${mlState.page >= totalPages ? 'disabled style="opacity:.45;cursor:not-allowed"' : ''}>Next →</button>
      </div>
    `;
    $('#mlPageSizeSelect').onchange = e => {
      mlState.pageSize = Number(e.target.value) || 25;
      mlState.page = 1;
      saveViewPrefs();
      renderMusicBody();
    };
    const prevBtn = $('#mlPrevPageBtn');
    const nextBtn = $('#mlNextPageBtn');
    if (prevBtn && mlState.page > 1) {
      prevBtn.onclick = () => { mlState.page--; renderMusicBody(); body.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
    }
    if (nextBtn && mlState.page < totalPages) {
      nextBtn.onclick = () => { mlState.page++; renderMusicBody(); body.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
    }
  } else {
    pager.hidden = true;
  }

  // Wire row/card interactions
  const queueAllBtn = $('#mlQueueAllBtn');
  if (queueAllBtn) {
    queueAllBtn.onclick = () => {
      playQueue = allMatching.map(t => t.uid);
      toast(`Queued ${playQueue.length} songs`);
      renderNowPlayingHeader();
    };
  }

  wireAlbumHeroButtons(activeAlbumObj);

  $$('[data-play-uid]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      const t = findUnifiedTrack(el.dataset.playUid);
      if (t) playUnifiedTrack(t);
    };
  });
  $$('[data-fav-uid]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      const t = findUnifiedTrack(el.dataset.favUid);
      if (t) toggleTrackFavorite(t);
    };
  });
  $$('[data-menu-track]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      openTrackMenu(btn, btn.dataset.menuTrack);
    };
  });
  $$('[data-jump-album]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      mlState.tab = 'albums';
      mlState.selectedAlbum = btn.dataset.jumpAlbum;
      mlState.page = 1;
      renderMusic();
    };
  });
}

function wireAlbumHeroButtons(album) {
  const back = $('#mlBackToAlbumsBtn');
  if (back) back.onclick = () => { mlState.selectedAlbum = null; renderMusicBody(); };
  if (!album) return;
  const playBtn = $('#mlPlayAlbumBtn');
  if (playBtn) {
    playBtn.onclick = () => {
      if (!album.tracks.length) { toast('Album is empty'); return; }
      playQueue = album.tracks.map(t => t.uid);
      playUnifiedTrack(album.tracks[0], true);
    };
  }
  const shufBtn = $('#mlShuffleAlbumBtn');
  if (shufBtn) {
    shufBtn.onclick = () => {
      if (!album.tracks.length) { toast('Album is empty'); return; }
      playQueue = shuffleArray(album.tracks.map(t => t.uid));
      const first = findUnifiedTrack(playQueue[0]);
      if (first) playUnifiedTrack(first, true);
    };
  }
  const editBtn = $('#mlEditAlbumBtn');
  if (editBtn) editBtn.onclick = () => openAlbumEditorModal(album);
  const delBtn = $('#mlDelAlbumBtn');
  if (delBtn) delBtn.onclick = () => openDeleteAlbumModal(album);
}

// Playback & Queue Engine
function stepQueue(delta) {
  if (!playQueue.length) {
    const fallbackList = getFilteredSortedTracks();
    if (!fallbackList.length) return;
    playQueue = fallbackList.map(t => t.uid);
  }
  let idx = playQueue.indexOf(currentTrackUid);
  if (idx === -1) idx = 0;
  else idx = (idx + delta + playQueue.length) % playQueue.length;
  const nextTrack = findUnifiedTrack(playQueue[idx]);
  if (nextTrack) playUnifiedTrack(nextTrack, true);
}

function renderNowPlayingHeader() {
  const holder = $('#mlNowBarHolder');
  if (!holder || !currentTrackUid) return;
  const track = findUnifiedTrack(currentTrackUid);
  if (!track) return;

  holder.innerHTML = `
    <div class="ml-now-bar">
      ${renderCoverArtHTML(track, 'ml-cover')}
      <div class="ml-now-info">
        <div class="ml-now-title">${escapeHTML(track.name)}</div>
        <div class="ml-now-sub">${escapeHTML(track.artist)}${track.album ? ` · ${escapeHTML(track.album)}` : ''}</div>
      </div>
      <div class="ml-now-controls">
        <button type="button" class="ml-pill-btn" id="mlPrevTrackBtn" title="Previous track">⏮</button>
        <button type="button" class="ml-pill-btn" id="mlNextTrackBtn" title="Next track">⏭</button>
        <button type="button" class="ml-pill-btn" id="mlQueueToggleBtn">Queue (${playQueue.length})</button>
        <button type="button" class="ml-fav-btn ${track.favorite ? 'is-fav' : ''}" id="mlNowFavBtn" title="Favorite">${track.favorite ? '♥' : '♡'}</button>
        <button type="button" class="ml-dots-btn" data-menu-track="${escapeHTML(track.uid)}" aria-label="Track options">⋮</button>
      </div>
    </div>
    <div id="mlQueueDrawerHolder"></div>
  `;

  $('#mlPrevTrackBtn').onclick = () => stepQueue(-1);
  $('#mlNextTrackBtn').onclick = () => stepQueue(1);
  $('#mlNowFavBtn').onclick = () => toggleTrackFavorite(track);
  $('#mlQueueToggleBtn').onclick = () => {
    mlState.queueOpen = !mlState.queueOpen;
    renderQueueDrawer();
  };
  holder.querySelector('[data-menu-track]').onclick = e => {
    e.stopPropagation();
    openTrackMenu(e.currentTarget, track.uid);
  };
  renderQueueDrawer();
}

function renderQueueDrawer() {
  const drawerHost = $('#mlQueueDrawerHolder');
  if (!drawerHost) return;
  if (!mlState.queueOpen) {
    drawerHost.innerHTML = '';
    return;
  }
  const resolved = playQueue.map(uid => findUnifiedTrack(uid)).filter(Boolean);
  drawerHost.innerHTML = `
    <div class="ml-queue-drawer">
      <div class="ml-queue-head">
        <span>Play Queue (${resolved.length})</span>
        ${resolved.length ? `<button type="button" class="ml-pill-btn" id="mlClearQueueBtn" style="padding:2px 9px;font-size:11px">Clear</button>` : ''}
      </div>
      ${resolved.length
        ? resolved.map((t, i) => `
          <div class="ml-queue-item ${t.uid === currentTrackUid ? 'is-current' : ''}">
            <span style="opacity:.55;font-size:11px;min-width:16px">${i + 1}</span>
            <span style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer" data-qplay="${escapeHTML(t.uid)}">${escapeHTML(t.name)} <span style="opacity:.6">· ${escapeHTML(t.artist)}</span></span>
            <button type="button" class="ml-pill-btn" style="padding:2px 7px;font-size:11px" data-qrem="${escapeHTML(t.uid)}" aria-label="Remove from queue">×</button>
          </div>`).join('')
        : `<div style="font-size:12px;opacity:.65;padding:6px">Queue is empty. Click ⋮ on any song to queue it.</div>`
      }
    </div>
  `;
  const clr = $('#mlClearQueueBtn');
  if (clr) clr.onclick = () => { playQueue = []; renderQueueDrawer(); renderNowPlayingHeader(); };
  $$('[data-qplay]').forEach(el => {
    el.onclick = () => {
      const t = findUnifiedTrack(el.dataset.qplay);
      if (t) playUnifiedTrack(t, true);
    };
  });
  $$('[data-qrem]').forEach(el => {
    el.onclick = () => {
      playQueue = playQueue.filter(u => u !== el.dataset.qrem);
      renderNowPlayingHeader();
    };
  });
}

function recordTrackPlay(track) {
  save('lastTrack', track.uid);
  const now = Date.now();
  if (track.kind === 'link') {
    const m = music.find(x => x.id === track.id);
    if (m) {
      m.plays = (Number(m.plays) || 0) + 1;
      m.lastPlayedAt = now;
      scheduleMusicSave();
    }
  } else {
    const meta = cloudTrackMeta[track.id] || {};
    meta.plays = (Number(meta.plays) || 0) + 1;
    meta.lastPlayedAt = now;
    cloudTrackMeta[track.id] = meta;
    saveCloudMeta();
  }
}

function playUnifiedTrack(track, keepQueue = false) {
  currentTrackUid = track.uid;
  if (!keepQueue && !playQueue.includes(track.uid)) {
    const list = getFilteredSortedTracks();
    playQueue = list.length ? list.map(t => t.uid) : [track.uid];
  }
  recordTrackPlay(track);

  if (track.kind === 'link') {
    playLink(track);
  } else {
    playCloud(track.raw, track);
  }
  renderMusicBody();
}

function playLink(m) {
  const em = getEmbed(m.url);
  if (!em) { toast('Please use a Spotify or YouTube link'); return; }
  $('#playerSource').textContent = em.kind === 'spotify' ? 'Spotify official player' : 'YouTube official player';
  $('#musicPlayer').className = '';
  $('#musicPlayer').innerHTML = `
    <div id="mlNowBarHolder"></div>
    <iframe title="Music player" src="${em.src}" width="100%" height="${em.kind === 'spotify' ? 180 : 315}" style="border:0;border-radius:13px;max-width:100%" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
  renderNowPlayingHeader();
}

function playCloud(track, unified = null) {
  if (!cloudClient || !cloudUser) { toast('Sign in to your cloud library first'); return; }
  cloudClient.storage.from('forma-audio').createSignedUrl(track.storage_path, 3600).then(({ data, error }) => {
    if (error) { toast('Could not open audio: ' + error.message); return; }
    $('#playerSource').textContent = 'Your uploaded audio · cloud';
    $('#musicPlayer').className = '';
    $('#musicPlayer').innerHTML = `
      <div id="mlNowBarHolder"></div>
      <audio id="mlCloudAudioEl" controls autoplay style="width:100%" src="${data.signedUrl}"></audio>`;
    renderNowPlayingHeader();
    const audioEl = $('#mlCloudAudioEl');
    if (audioEl) {
      audioEl.onended = () => {
        if (playQueue.length > 1) stepQueue(1);
      };
    }
  });
}

function renderMusic() {
  enhanceMusicForm();
  if (!ensureMusicLibraryShell()) return;

  const allTracks = getUnifiedTracks();
  const { albums, singles } = getAllAlbumEntries();
  const favCount = allTracks.filter(t => t.favorite).length;
  const recentCount = allTracks.filter(t => t.lastPlayedAt > 0).length;
  const cloudCount = allTracks.filter(t => t.kind === 'cloud').length;

  $('#musicCount').textContent = `${allTracks.length} song${allTracks.length === 1 ? '' : 's'}${albums.length ? ` · ${albums.length} album${albums.length === 1 ? '' : 's'}` : ''}`;

  // Update album datalists for form autocomplete
  const dl = $('#musicAlbumDatalist');
  if (dl) {
    dl.innerHTML = albums.map(a => `<option value="${escapeHTML(a.name)}"></option>`).join('');
  }

  // Update Tab Bar
  const tabs = [
    { id: 'all', label: 'All Songs', count: allTracks.length },
    { id: 'albums', label: 'Albums', count: albums.length },
    { id: 'favorites', label: 'Favorites', count: favCount },
    { id: 'recent', label: 'Recent', count: recentCount },
    ...(cloudCount > 0 ? [{ id: 'cloud', label: 'Cloud Audio', count: cloudCount }] : [])
  ];
  $('#mlTabBar').innerHTML = tabs.map(tb => `
    <button type="button" class="ml-tab ${mlState.tab === tb.id ? 'is-active' : ''}" data-ml-tab="${tb.id}">
      <span>${escapeHTML(tb.label)}</span>
      <span class="ml-tab-badge">${tb.count}</span>
    </button>
  `).join('');

  $$('[data-ml-tab]').forEach(btn => {
    btn.onclick = () => {
      mlState.tab = btn.dataset.mlTab;
      if (mlState.tab !== 'albums') mlState.selectedAlbum = null;
      mlState.page = 1;
      renderMusic();
    };
  });

  // Update Album Filter Dropdown
  const filterSel = $('#mlAlbumFilter');
  if (filterSel) {
    const prev = mlState.albumFilter;
    filterSel.innerHTML = `
      <option value="__all__">All albums</option>
      ${singles.length ? `<option value="__singles__">Singles (${singles.length})</option>` : ''}
      ${albums.map(a => `<option value="${escapeHTML(a.name)}">${escapeHTML(a.name)} (${a.tracks.length})</option>`).join('')}
    `;
    const valid = prev === '__all__' || prev === '__singles__' || albums.some(a => a.name === prev);
    mlState.albumFilter = valid ? prev : '__all__';
    filterSel.value = mlState.albumFilter;
  }

  renderVibes();
  renderMusicBody();
  renderOverview();
  updateAuthUI();
}

$('#musicForm').onsubmit = async e => {
  e.preventDefault();
  const url = $('#musicUrl').value.trim();
  const em = getEmbed(url);
  if (!em) { toast('That link is not a supported Spotify or YouTube URL'); return; }
  const twin = music.find(m => songKey(m.url) === songKey(url));
  if (twin) { toast(`Already in your library as "${twin.name}"`); return; }

  const name = $('#musicName').value.trim();
  const artist = $('#musicArtist').value.trim();
  const album = ($('#musicAlbum')?.value || '').trim();
  const typedCover = safeImgUrl($('#musicCoverUrl')?.value || '');
  const id = makeTrackId();

  let coverId = '';
  if (pendingFormCoverDataUrl) {
    coverId = 'sc-' + id;
    await idbPutSongCover(coverId, pendingFormCoverDataUrl);
  }
  const coverUrl = typedCover || (!coverId ? (pendingFormCoverPreviewUrl || em.thumb || '') : '');

  if (album && !musicAlbums.some(a => a.name.toLowerCase() === album.toLowerCase())) {
    musicAlbums.push({ id: makeAlbumId(), name: album, description: '', coverUrl: '', coverId: '', createdAt: Date.now() });
    saveAlbums();
  }

  const record = {
    id,
    name,
    artist,
    album,
    url,
    coverUrl,
    coverId,
    favorite: false,
    plays: 0,
    addedAt: Date.now(),
    lastPlayedAt: 0,
    note: ''
  };

  music.unshift(record);
  save('music', music);

  // Reset form & extra cover preview
  e.target.reset();
  pendingFormCoverDataUrl = '';
  pendingFormCoverPreviewUrl = '';
  if ($('#mlFormCoverPreview')) $('#mlFormCoverPreview').innerHTML = '♪';
  if ($('#mlFormStatus')) $('#mlFormStatus').textContent = '';

  renderMusic();
  toast(album ? `Saved to "${album}"` : 'Added to library');

  // If Spotify link without cover yet, fetch it silently right after saving
  if (em.kind === 'spotify' && !coverUrl && !coverId) {
    queueSpotifyCoverBackfill([{ kind: 'link', source: 'spotify', id, url, coverUrl: '' }]);
  }
};

// ============================================================================
// SUPABASE CLOUD STORAGE + PERSISTENT AUTH
// ============================================================================
function updateAuthUI() {
  const signedIn = Boolean(cloudUser);
  const email = cloudUser?.email || '';
  const shortName = email ? email.split('@')[0] : 'Account';
  const initial = email ? email[0].toUpperCase() : '○';

  const signedOutView = $('#sbSignedOutView');
  const signedInView = $('#sbSignedInView');
  if (signedOutView) signedOutView.hidden = signedIn;
  if (signedInView) signedInView.hidden = !signedIn;

  if ($('#sbUserEmail')) $('#sbUserEmail').textContent = email;
  if ($('#sbUserAvatar')) $('#sbUserAvatar').textContent = initial;
  if ($('#sbUserMeta')) {
    $('#sbUserMeta').textContent = `Persistent session active · ${cloudTracks.length} cloud audio file${cloudTracks.length === 1 ? '' : 's'}`;
  }

  const badge = $('#accountStateBadge');
  if (badge) {
    badge.textContent = signedIn ? 'Signed in' : 'Signed out';
    badge.classList.toggle('is-signed-in', signedIn);
  }

  const topBtn = $('#authTopBtn');
  const topLabel = $('#authTopLabel');
  if (topBtn && topLabel) {
    topBtn.classList.toggle('is-signed-in', signedIn);
    topLabel.textContent = signedIn ? shortName : 'Sign in';
    topBtn.title = signedIn ? `Signed in as ${email}` : 'Sign in to sync your workspace';
  }

  const sideBtn = $('#sidebarAccountBtn');
  if (sideBtn) {
    sideBtn.classList.toggle('is-signed-in', signedIn);
    $('#sidebarAvatar').textContent = signedIn ? initial : '○';
    $('#sidebarAccountTitle').textContent = signedIn ? shortName : 'Sign in';
    $('#sidebarAccountSub').textContent = signedIn ? 'Cloud synced' : 'Sync your workspace';
  }

  const txHint = $('#txSyncHint');
  if (txHint) txHint.textContent = signedIn ? 'Synced to cloud' : 'Stored locally';
}

function goToAccount() {
  showPage('settings');
  setTimeout(() => {
    const card = $('#accountCard');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (!cloudUser && $('#sbEmail')) $('#sbEmail').focus({ preventScroll: true });
  }, 180);
}

if ($('#authTopBtn')) $('#authTopBtn').onclick = goToAccount;
if ($('#sidebarAccountBtn')) $('#sidebarAccountBtn').onclick = goToAccount;

function initializeCloudClient(url, key) {
  if (cloudClient) return cloudClient;
  if (!window.supabase || !window.supabase.createClient) {
    throw new Error('Supabase library failed to load. Check your internet connection.');
  }
  cloudClient = window.supabase.createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storage: window.localStorage,
      storageKey: SUPABASE_STORAGE_KEY
    }
  });
  const { data } = cloudClient.auth.onAuthStateChange((event, session) => {
    Promise.resolve().then(async () => {
      cloudUser = session?.user || null;
      updateAuthUI();
      if (cloudUser) {
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') {
          $('#sbStatus').textContent = 'Restoring your FORMA session…';
          await loadCloudTracks();
        }
      } else {
        cloudTracks = [];
        renderMusic();
        if (event === 'SIGNED_OUT') $('#sbStatus').textContent = 'Signed out of cloud storage.';
      }
    });
  });
  cloudAuthSubscription = data.subscription;
  return cloudClient;
}

async function connectSupabase(silent = false) {
  const url = $('#sbUrl').value.trim();
  const key = $('#sbKey').value.trim();
  if (!url || !key) {
    $('#sbStatus').textContent = 'Enter your Supabase Project URL and publishable key.';
    return;
  }
  try {
    initializeCloudClient(url, key);
    save('sbConfig', { url, key });
    $('#sbStatus').textContent = 'Checking your saved login…';
    const { data, error } = await cloudClient.auth.getSession();
    if (error) throw error;
    cloudUser = data.session?.user || null;
    updateAuthUI();
    if (cloudUser) {
      await loadCloudTracks();
      if (!silent) toast('FORMA session restored');
    } else {
      $('#sbStatus').textContent = 'Project connected. No saved session found in this browser. Sign in once to save it.';
      if (!silent) toast('Supabase connected');
    }
  } catch (err) {
    $('#sbStatus').textContent = 'Connection error: ' + (err?.message || String(err));
    updateAuthUI();
  }
}

async function loadCloudTracks() {
  if (!cloudClient || !cloudUser) return;
  if (cloudSyncInFlight) return cloudSyncInFlight;

  cloudSyncInFlight = (async () => {
    try {
      const { data, error } = await cloudClient.from('music_tracks').select('*').order('created_at', { ascending: false });
      if (error) {
        $('#sbStatus').textContent = 'Cloud connected, but music table setup is missing or blocked: ' + error.message;
        return;
      }
      cloudTracks = data || [];

      const { data: rows, error: workspaceError } = await cloudClient
        .from('forma_workspace')
        .select('data_key,data_value')
        .eq('user_id', cloudUser.id);

      if (workspaceError) {
        $('#sbStatus').textContent = 'Cloud workspace sync issue: ' + workspaceError.message;
        return;
      }

      const unsent = dirtyKeys();
      const inCloud = new Set((rows || []).map(r => r.data_key));
      for (const row of rows || []) {
        if (CLOUD_SYNC_KEYS.includes(row.data_key) && !unsent.includes(row.data_key)) {
          localStorage.setItem('forma_' + row.data_key, JSON.stringify(row.data_value));
        }
      }
      for (const k of CLOUD_SYNC_KEYS) {
        if (unsent.includes(k) || !inCloud.has(k)) await pushKey(k);
      }
      reloadFromStorage();

      renderMusic();
      $('#sbStatus').textContent = `Signed in as ${cloudUser.email} · workspace synced · ${cloudTracks.length} cloud audio file(s)`;
    } finally {
      cloudSyncInFlight = null;
    }
  })();

  return cloudSyncInFlight;
}

function reloadFromStorage() {
  transactions = load('transactions', []);
  music = load('music', []);
  musicAlbums = load('musicAlbums', []);
  cloudTrackMeta = load('cloudTrackMeta', {});
  normalizeMusicLibrary();
  notes = load('notes', []);
  habits = load('habits', ['Drink water', 'Read for 10 minutes', 'Move your body']);
  checks = load('checks', {});
  $('#intention').value = load('intention', '');
  applyTheme();
  renderTransactions();
  renderNotes();
  renderHabits();
  drawClock();
  renderFocusToday();
}

const sbCfg = load('sbConfig', null);
if (sbCfg) {
  $('#sbUrl').value = sbCfg.url;
  $('#sbKey').value = sbCfg.key;
} else {
  $('#sbUrl').value = 'https://vnkhyqrrsfjuzekkqvuj.supabase.co';
  $('#sbKey').value = 'sb_publishable_lowNRzQqD42myRo5Fjjtyg_kbt0Rboc';
}

updateAuthUI();
connectSupabase(true);

$('#sbConnect').onclick = () => connectSupabase(false);
if ($('#sbSyncNow')) {
  $('#sbSyncNow').onclick = async () => {
    await loadCloudTracks();
    toast('Workspace synced');
  };
}

$('#sbSignup').onclick = async () => {
  if (!cloudClient) await connectSupabase(true);
  if (!cloudClient) return;
  const email = $('#sbEmail').value.trim();
  const password = $('#sbPassword').value;
  if (!email || !password) { $('#sbStatus').textContent = 'Enter your email and password first.'; return; }
  const { data, error } = await cloudClient.auth.signUp({ email, password });
  $('#sbStatus').textContent = error
    ? error.message
    : (data.session ? 'Account created and signed in.' : 'Account created. Check your email to confirm, then sign in once.');
  if (data.session) {
    cloudUser = data.user;
    updateAuthUI();
    await loadCloudTracks();
  }
};

$('#sbLogin').onclick = async () => {
  if (!cloudClient) await connectSupabase(true);
  if (!cloudClient) return;
  const email = $('#sbEmail').value.trim();
  const password = $('#sbPassword').value;
  if (!email || !password) { $('#sbStatus').textContent = 'Enter your email and password to sign in.'; return; }
  const { data, error } = await cloudClient.auth.signInWithPassword({ email, password });
  if (error) { $('#sbStatus').textContent = error.message; return; }
  cloudUser = data.user;
  updateAuthUI();
  await loadCloudTracks();
  $('#sbPassword').value = '';
  toast('Signed in — this browser will remember you');
};

['sbEmail', 'sbPassword'].forEach(id => {
  const el = $('#' + id);
  if (el) {
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('#sbLogin').click();
      }
    });
  }
});

$('#sbLogout').onclick = async () => {
  if (cloudClient) await cloudClient.auth.signOut();
  cloudUser = null;
  cloudTracks = [];
  renderMusic();
  $('#sbStatus').textContent = 'Signed out of cloud storage.';
  toast('Signed out');
};

$('#uploadAudio').onclick = async () => {
  const files = [...($('#audioFiles').files || [])];
  if (!files.length) { toast('Choose one or more audio files first'); return; }
  if (!cloudClient || !cloudUser) { toast('Connect Supabase and sign in from Appearance first'); return; }
  const audioTypes = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac' };
  let uploaded = 0;
  const failures = [];
  for (const file of files) {
    if (file.size > 50 * 1024 * 1024) {
      failures.push(file.name + ' is over 50 MB');
      continue;
    }
    const ext = (file.name.split('.').pop() || 'mp3').toLowerCase();
    const path = cloudUser.id + '/' + crypto.randomUUID() + '.' + ext;
    $('#uploadStatus').textContent = 'Uploading ' + file.name + '…';
    const { error: upErr } = await cloudClient.storage.from('forma-audio').upload(path, file, {
      contentType: audioTypes[ext] || file.type || 'audio/mpeg', upsert: false
    });
    if (upErr) { failures.push(file.name + ': ' + upErr.message); continue; }
    const { error: dbErr } = await cloudClient.from('music_tracks').insert({
      user_id: cloudUser.id,
      title: file.name.replace(/\.[^.]+$/, ''),
      storage_path: path,
      mime_type: audioTypes[ext] || file.type || 'audio/mpeg',
      size_bytes: file.size
    });
    if (dbErr) {
      await cloudClient.storage.from('forma-audio').remove([path]);
      failures.push(file.name + ': ' + dbErr.message);
      continue;
    }
    uploaded++;
  }
  await loadCloudTracks();
  $('#audioFiles').value = '';
  $('#uploadStatus').textContent = failures.length
    ? `${uploaded} of ${files.length} uploaded. ${failures.join(' · ')}`
    : 'Upload complete.';
  toast(uploaded ? 'Audio saved to cloud' : 'Upload failed');
};

// ============================================================================
// NOTES
// ============================================================================
function renderNotes() {
  $('#noteList').innerHTML = notes.map((n, i) => `
    <div class="card note-item" style="animation-delay:${Math.min(i * 45, 300)}ms">
      <div class="grow">
        <div class="cardtitle">${escapeHTML(n.title)}</div>
        <p class="muted" style="font-size:13px;white-space:pre-wrap;margin:8px 0 10px">${escapeHTML(n.body)}</p>
        <div class="tmeta">${escapeHTML(n.date)}</div>
      </div>
      <button type="button" class="iconbtn" data-del-note="${i}" title="Delete note" aria-label="Delete note">×</button>
    </div>`).join('') || '<div class="empty">A blank page can become anything. Add a note.</div>';

  $$('[data-del-note]').forEach(b => {
    b.onclick = () => {
      const note = notes[Number(b.dataset.delNote)];
      const card = b.closest('.note-item');
      if (!note || card.classList.contains('is-removing')) return;
      card.classList.add('is-removing');
      setTimeout(() => {
        const idx = notes.indexOf(note);
        if (idx === -1) return;
        notes.splice(idx, 1);
        save('notes', notes);
        renderNotes();
        offerUndo('Note deleted', () => {
          notes.splice(idx, 0, note);
          save('notes', notes);
          renderNotes();
        });
      }, 210);
    };
  });

  renderOverview();
}

$('#noteForm').onsubmit = e => {
  e.preventDefault();
  notes.unshift({ title: $('#noteTitle').value.trim(), body: $('#noteBody').value.trim(), date: today() });
  save('notes', notes);
  e.target.reset();
  renderNotes();
  toast('Note saved');
};

// ============================================================================
// HABITS (ANIMATED SVG CHECKMARKS & COMPLETION METER)
// ============================================================================
function renderHabits() {
  $('#habitDate').textContent = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short'
  }).format(new Date());

  const doneCount = habits.filter((h, i) => checks[today() + '_' + i]).length;
  const pct = habits.length ? (doneCount / habits.length) * 100 : 0;
  if ($('#habitSummaryLine')) {
    $('#habitSummaryLine').textContent = habits.length
      ? `${doneCount} of ${habits.length} completed (${Math.round(pct)}%)`
      : 'Add your first habit below';
  }
  if ($('#habitPageMeterFill')) {
    $('#habitPageMeterFill').style.width = pct + '%';
  }

  $('#habitList').innerHTML = habits.map((h, i) => {
    const isDone = Boolean(checks[today() + '_' + i]);
    return `
      <label class="habit-row ${isDone ? 'is-done' : ''}" style="animation-delay:${Math.min(i * 40, 260)}ms">
        <input class="habit-checkbox-input" type="checkbox" data-habit="${i}" ${isDone ? 'checked' : ''}>
        <span class="habit-custom-box" aria-hidden="true">
          <svg viewBox="0 0 18 18"><polyline points="3.5 9.5 7.5 13.5 14.5 5"></polyline></svg>
        </span>
        <div class="grow">
          <div class="tname habit-title">${escapeHTML(h)}</div>
          <div class="tmeta">${streakText(i)}</div>
        </div>
        ${weekDots(i)}
        <button type="button" class="iconbtn" data-del-habit="${i}" title="Remove habit" aria-label="Remove habit">×</button>
      </label>`;
  }).join('') || '<div class="empty">Add a habit to get started.</div>';

  $$('[data-habit]').forEach(c => {
    c.onchange = () => {
      checks[today() + '_' + c.dataset.habit] = c.checked;
      save('checks', checks);
      renderHabits();
      if (c.checked && habits.every((_, i) => checks[today() + '_' + i])) {
        toast('All habits done today!');
      }
    };
  });

  $$('[data-del-habit]').forEach(b => {
    b.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      const idx = Number(b.dataset.delHabit);
      const list = $('#habitList');
      list.style.pointerEvents = 'none';
      b.closest('.habit-row').classList.add('is-removing');
      setTimeout(() => {
        list.style.pointerEvents = '';
        const removed = removeHabit(idx);
        renderHabits();
        offerUndo('Habit removed', () => {
          insertHabit(idx, removed);
          renderHabits();
        });
      }, 200);
    };
  });

  renderOverview();
}

$('#habitForm').onsubmit = e => {
  e.preventDefault();
  habits.push($('#habitName').value.trim());
  save('habits', habits);
  e.target.reset();
  renderHabits();
  toast('Habit added');
};

// ============================================================================
// THEME, MODE & TEXTURE (PRESERVING AMBIENT GRADIENTS)
// ============================================================================
function applyTheme() {
  const t = load('theme', 'default');
  const m = load('mode', 'light');
  const bg = load('bg', 'plain');

  document.body.classList.remove('dark', 'ocean', 'rose', 'sand');
  if (m === 'dark') document.body.classList.add('dark');
  if (t !== 'default') document.body.classList.add(t);

  const tex = $('#bgTexture');
  const patterns = {
    plain: 'none',
    dots: 'radial-gradient(var(--line-strong) 1px, transparent 1px)',
    grid: 'linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px)',
    lines: 'repeating-linear-gradient(135deg, transparent, transparent 8px, var(--line) 9px, transparent 10px)'
  };
  if (tex) {
    tex.style.backgroundImage = patterns[bg] || 'none';
    tex.style.backgroundSize = bg === 'dots' ? '14px 14px' : bg === 'grid' ? '26px 26px' : 'auto';
  }

  $$('[data-bg]').forEach(b => b.classList.toggle('selected', b.dataset.bg === bg));
  $$('[data-mode-theme]').forEach(b => b.classList.toggle('is-active', b.dataset.modeTheme === m));
  $$('[data-theme]').forEach(b => b.classList.toggle('is-active', b.dataset.theme === t));
}

$$('[data-mode-theme]').forEach(b => {
  b.onclick = () => { save('mode', b.dataset.modeTheme); applyTheme(); toast('Appearance updated'); };
});
$$('[data-theme]').forEach(b => {
  b.onclick = () => { save('theme', b.dataset.theme); applyTheme(); toast('Palette changed'); };
});
$$('[data-bg]').forEach(b => {
  b.onclick = () => { save('bg', b.dataset.bg); applyTheme(); };
});
$('#quickTheme').onclick = () => {
  save('mode', load('mode', 'light') === 'light' ? 'dark' : 'light');
  applyTheme();
};

// ============================================================================
// EXPORT & CLEAR DATA
// ============================================================================
$('#exportData').onclick = () => {
  const data = {
    transactions,
    music,
    musicAlbums,
    cloudTrackMeta,
    notes,
    habits,
    checks,
    focusLog: load('focusLog', {}),
    intention: load('intention', ''),
    cloud_music: cloudTracks.map(t => ({ title: t.title, storage_path: t.storage_path })),
    theme: load('theme', 'default'),
    mode: load('mode', 'light'),
    bg: load('bg', 'plain'),
    selectedCoverId
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = 'forma-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
};

$('#clearData').onclick = async () => {
  if (!confirm(cloudUser
    ? 'Clear all Forma data in this browser and sign out? Your synced cloud copy is kept.'
    : 'Clear all Forma data saved in this browser? This cannot be undone.')) return;
  Object.values(cloudSaveTimers).forEach(clearTimeout);
  if (cloudClient && cloudUser) {
    await cloudClient.auth.signOut();
    cloudUser = null;
    cloudTracks = [];
  }
  setMode('stopwatch');
  Object.keys(localStorage).filter(k => k.startsWith('forma_')).forEach(k => localStorage.removeItem(k));
  await idbClearCovers();
  transactions = [];
  music = [];
  musicAlbums = [];
  cloudTrackMeta = {};
  notes = [];
  habits = [];
  checks = {};
  customCovers = [];
  selectedCoverId = '';
  currentTrackUid = null;
  playQueue = [];
  mlState.selectedAlbum = null;
  vinylSpinning = true;
  autoRotateCovers = true;
  if ($('#autoRotateCovers')) $('#autoRotateCovers').checked = true;
  if ($('#intention')) $('#intention').value = '';
  renderTransactions();
  renderMusic();
  renderNotes();
  renderHabits();
  renderActiveCover();
  renderCoverGallery();
  renderFocusToday();
  toast('Workspace cleared');
};

// Initial render
normalizeMusicLibrary();
renderTransactions();
renderMusic();
renderNotes();
renderHabits();
applyTheme();
// ============================================================================
// ARTIST MARQUEE MANUAL SCROLL + ARTIST SONGS DISCOVERY HUB
// Paste at the very bottom of FORMA_source/app.js
// ============================================================================
(function initArtistHubAddon() {
  const API_KEYS_STORAGE = 'forma_artist_api_keys';
  const CACHE_STORAGE = 'forma_artist_cache_v1';
  const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
  const MAX_CACHED_ARTISTS = 12;

  // Manual scroll state
  let mqHovering = false;
  let mqDragActive = false;
  let mqDragMoved = false;
  let mqStartX = 0;
  let mqStartY = 0;
  let mqLastX = 0;
  let mqLastMoveTs = 0;
  let mqStartOffset = 0;
  let mqVelocity = 0;
  let mqGlideRemaining = 0;
  let mqPauseAutoUntil = 0;
  let mqSuppressClickUntil = 0;

  // Artist modal runtime state
  let ahPreviewAudio = null;
  let ahCurrentPreviewUrl = '';
  let ahState = {
    open: false,
    artist: '',
    cover: null,
    tab: 'all',          // 'all' | 'youtube' | 'itunes' | 'lastfm' | 'saved'
    sort: 'views_desc',  // 'views_desc' | 'views_asc' | 'date_desc' | 'date_asc' | 'likes_desc' | 'title_asc'
    filter: '',
    musicOnly: true,
    loading: false,
    ytError: '',
    itError: '',
    lfmError: '',
    ytTracks: [],
    ytNextPageToken: '',
    itTracks: [],
    lfmTracks: [],
    settingsOpen: false,
    targetAlbum: ''
  };

  function getApiKeys() {
    const def = { ytKey: '', lastfmKey: '', country: 'IN' };
    try {
      const saved = JSON.parse(localStorage.getItem(API_KEYS_STORAGE) || 'null');
      return saved ? { ...def, ...saved } : def;
    } catch {
      return def;
    }
  }

  function saveApiKeys(keys) {
    try {
      localStorage.setItem(API_KEYS_STORAGE, JSON.stringify(keys));
    } catch { }
  }

  function readArtistCache() {
    try {
      return JSON.parse(localStorage.getItem(CACHE_STORAGE) || '{}') || {};
    } catch {
      return {};
    }
  }

  function writeArtistCache(map) {
    try {
      const entries = Object.entries(map).sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0)).slice(0, MAX_CACHED_ARTISTS);
      localStorage.setItem(CACHE_STORAGE, JSON.stringify(Object.fromEntries(entries)));
    } catch { }
  }

  function normText(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  function cleanArtistQuery(raw) {
    let s = String(raw || '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    // Convert ALL CAPS filename labels into clean Title Case
    if (s === s.toUpperCase() && /[A-Z]/.test(s)) {
      s = s.toLowerCase().replace(/\b([a-z])/g, m => m.toUpperCase());
    }
    return s;
  }

  function formatCompact(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '0';
    if (num >= 1e9) return (num / 1e9).toFixed(num >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
    if (num >= 1e6) return (num / 1e6).toFixed(num >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (num >= 1e3) return (num / 1e3).toFixed(num >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return num.toLocaleString('en-IN');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  }

  function parseIsoDuration(iso) {
    const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(String(iso || ''));
    if (!m) return '';
    const h = Number(m[1] || 0);
    const min = Number(m[2] || 0);
    const sec = Number(m[3] || 0);
    if (h > 0) return `${h}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    return `${min}:${String(sec).padStart(2, '0')}`;
  }

  function formatMs(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '';
    const totalSec = Math.floor(n / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, '0')}`;
  }

  function injectAddonStyles() {
    if ($('#formaArtistHubStyles')) return;
    const style = document.createElement('style');
    style.id = 'formaArtistHubStyles';
    style.textContent = `
      #toast { z-index: 10030 !important; }

      .music-art-wrap {
        position: relative !important;
      }
      .vinyl-marquee-viewport {
        cursor: grab !important;
        touch-action: pan-y !important;
        outline: none !important;
      }
      .vinyl-marquee-viewport.is-dragging {
        cursor: grabbing !important;
      }
      .vinyl-marquee-viewport .mcard:hover .mcard-sleeve {
        transform: translateY(-2px) scale(1.02);
        border-color: rgba(255, 255, 255, 0.72) !important;
      }
      .mcard-sleeve { transition: transform .16s ease, border-color .16s ease; }

      .mq-nav-btn {
        position: absolute;
        top: 50%;
        transform: translateY(-58%);
        z-index: 6;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.28);
        background: rgba(14, 14, 18, 0.56);
        color: #fff;
        font-size: 20px;
        line-height: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        backdrop-filter: blur(8px);
        opacity: 0.78;
        transition: opacity .16s ease, transform .16s ease, background .16s ease;
      }
      .mq-nav-btn:hover {
        opacity: 1;
        background: rgba(14, 14, 18, 0.82);
        transform: translateY(-58%) scale(1.07);
      }
      .mq-nav-btn.is-prev { left: 8px; }
      .mq-nav-btn.is-next { right: 8px; }
      .mq-hint-pill {
        position: relative;
        z-index: 3;
        text-align: center;
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.08em;
        color: rgba(255, 255, 255, 0.74);
        text-shadow: 0 1px 6px rgba(0, 0, 0, 0.55);
        margin: -2px 0 4px;
        pointer-events: none;
        user-select: none;
      }

      /* Artist Discovery Modal */
      #formaArtistModal {
        position: fixed;
        inset: 0;
        z-index: 10010;
        background: rgba(8, 8, 12, 0.62);
        backdrop-filter: blur(8px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      #formaArtistModal.is-open { display: flex; }

      .ah-card {
        width: 100%;
        max-width: 920px;
        max-height: 90vh;
        display: flex;
        flex-direction: column;
        background: var(--panel, #ffffff);
        color: var(--text, #18181b);
        border: 1px solid var(--line, rgba(0, 0, 0, 0.14));
        border-radius: 22px;
        overflow: hidden;
        box-shadow: 0 30px 72px rgba(0, 0, 0, 0.42);
      }
      body.dark .ah-card {
        background: #17171c;
        color: #f4f4f5;
        border-color: rgba(255, 255, 255, 0.14);
      }

      .ah-header {
        display: flex;
        align-items: center;
        gap: 16px;
        padding: 18px 20px 14px;
        border-bottom: 1px solid var(--line, rgba(0, 0, 0, 0.09));
        flex-wrap: wrap;
      }
      body.dark .ah-header { border-bottom-color: rgba(255, 255, 255, 0.1); }

      .ah-avatar {
        width: 64px;
        height: 64px;
        border-radius: 50%;
        overflow: hidden;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        font-size: 22px;
        font-weight: 800;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.25);
        border: 2px solid rgba(255, 255, 255, 0.28);
      }
      .ah-avatar img { width: 100%; height: 100%; object-fit: cover; object-position: center top; display: block; }

      .ah-head-main { flex: 1; min-width: 220px; }
      .ah-search-row {
        display: flex;
        gap: 8px;
        align-items: center;
        margin-top: 6px;
        flex-wrap: wrap;
      }
      .ah-artist-input {
        flex: 1;
        min-width: 170px;
        padding: 8px 12px;
        border-radius: 11px;
        border: 1px solid var(--line, rgba(0, 0, 0, 0.15));
        background: rgba(127, 127, 127, 0.07);
        color: inherit;
        font-size: 14px;
        font-weight: 700;
      }
      body.dark .ah-artist-input {
        border-color: rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.06);
        color: #fff;
      }
      .ah-eyebrow {
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: var(--muted, #6f727d);
      }
      .ah-ext-links {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 8px;
      }
      .ah-link-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        text-decoration: none;
        font-size: 11.5px;
        font-weight: 700;
        padding: 5px 10px;
        border-radius: 999px;
        background: rgba(127, 127, 127, 0.11);
        color: inherit;
        transition: opacity .14s, transform .14s;
      }
      .ah-link-chip:hover { opacity: .88; transform: translateY(-1px); }
      .ah-link-chip.is-spotify { background: rgba(29, 185, 84, 0.16); color: #16a34a; }
      .ah-link-chip.is-yt { background: rgba(239, 68, 68, 0.14); color: #dc2626; }
      .ah-link-chip.is-google { background: rgba(59, 130, 246, 0.14); color: #2563eb; }
      body.dark .ah-link-chip.is-spotify { color: #4ade80; }
      body.dark .ah-link-chip.is-yt { color: #f87171; }
      body.dark .ah-link-chip.is-google { color: #60a5fa; }

      .ah-head-right { display: flex; align-items: center; gap: 6px; align-self: flex-start; }

      /* Collapsible API key panel */
      .ah-settings {
        padding: 12px 20px;
        background: rgba(127, 127, 127, 0.06);
        border-bottom: 1px solid var(--line, rgba(0, 0, 0, 0.09));
        display: grid;
        grid-template-columns: 1fr 1fr 90px auto;
        gap: 8px;
        align-items: end;
      }
      .ah-settings[hidden] { display: none !important; }
      .ah-settings label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 11px;
        font-weight: 700;
        color: var(--muted, #6f727d);
      }
      .ah-settings input, .ah-settings select {
        padding: 7px 10px;
        border-radius: 10px;
        border: 1px solid var(--line, rgba(0, 0, 0, 0.14));
        background: var(--panel, #fff);
        color: inherit;
        font-size: 12.5px;
      }
      body.dark .ah-settings input, body.dark .ah-settings select {
        background: #23232a;
        border-color: rgba(255, 255, 255, 0.16);
        color: #fff;
      }
      .ah-settings-note {
        grid-column: 1 / -1;
        font-size: 11.5px;
        color: var(--muted, #6f727d);
        line-height: 1.45;
      }

      /* Controls strip */
      .ah-controls {
        padding: 11px 20px;
        border-bottom: 1px solid var(--line, rgba(0, 0, 0, 0.08));
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        justify-content: space-between;
      }
      body.dark .ah-controls { border-bottom-color: rgba(255, 255, 255, 0.09); }
      .ah-tabs { display: flex; flex-wrap: wrap; gap: 5px; }
      .ah-tab {
        border: 0;
        background: rgba(127, 127, 127, 0.1);
        color: var(--muted, #5d606a);
        font-size: 12px;
        font-weight: 700;
        padding: 6px 11px;
        border-radius: 999px;
        cursor: pointer;
      }
      .ah-tab.is-active { background: var(--text, #111); color: var(--panel, #fff); }
      body.dark .ah-tab { color: rgba(255, 255, 255, 0.72); background: rgba(255, 255, 255, 0.08); }
      body.dark .ah-tab.is-active { background: #fff; color: #111; }

      .ah-filters { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; }
      .ah-filter-in, .ah-select {
        padding: 6.5px 10px;
        border-radius: 10px;
        border: 1px solid var(--line, rgba(0, 0, 0, 0.12));
        background: var(--panel, #fff);
        color: inherit;
        font-size: 12px;
      }
      body.dark .ah-filter-in, body.dark .ah-select {
        background: #222229;
        border-color: rgba(255, 255, 255, 0.14);
        color: #f4f4f5;
      }

      .ah-embed-slot:empty { display: none; }
      .ah-embed-slot {
        padding: 12px 20px 0;
      }
      .ah-embed-frame-wrap {
        position: relative;
        border-radius: 14px;
        overflow: hidden;
        background: #000;
        border: 1px solid rgba(255, 255, 255, 0.12);
      }
      .ah-embed-close {
        position: absolute;
        top: 8px;
        right: 8px;
        z-index: 3;
        width: 28px;
        height: 28px;
        border-radius: 50%;
        border: 0;
        background: rgba(0, 0, 0, 0.72);
        color: #fff;
        font-size: 16px;
        cursor: pointer;
      }

      .ah-body {
        flex: 1;
        overflow-y: auto;
        padding: 14px 20px 20px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .ah-notice {
        font-size: 12px;
        padding: 9px 12px;
        border-radius: 12px;
        background: rgba(127, 127, 127, 0.08);
        color: var(--muted, #555);
        line-height: 1.45;
      }
      body.dark .ah-notice { color: rgba(255, 255, 255, 0.74); background: rgba(255, 255, 255, 0.06); }

      .ah-row {
        display: grid;
        grid-template-columns: 28px 56px minmax(0, 1fr) auto auto;
        gap: 12px;
        align-items: center;
        padding: 9px 11px;
        border-radius: 14px;
        border: 1px solid var(--line, rgba(0, 0, 0, 0.08));
        background: var(--panel, #fff);
        transition: border-color .14s, background .14s;
      }
      body.dark .ah-row {
        background: rgba(255, 255, 255, 0.04);
        border-color: rgba(255, 255, 255, 0.09);
      }
      .ah-row:hover { border-color: var(--text, rgba(0, 0, 0, 0.25)); }
      body.dark .ah-row:hover { border-color: rgba(255, 255, 255, 0.28); background: rgba(255, 255, 255, 0.065); }

      .ah-rank {
        font-size: 12px;
        font-weight: 800;
        color: var(--muted, #71717a);
        text-align: center;
        font-variant-numeric: tabular-nums;
      }
      .ah-thumb {
        position: relative;
        width: 56px;
        height: 44px;
        border-radius: 9px;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        font-weight: 800;
        font-size: 14px;
        cursor: pointer;
        flex-shrink: 0;
      }
      .ah-thumb.is-square { width: 46px; height: 46px; margin: 0 auto; }
      .ah-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }

      .ah-info { min-width: 0; }
      .ah-title {
        font-size: 13.5px;
        font-weight: 700;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .ah-meta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        font-size: 11.5px;
        color: var(--muted, #6f727d);
        margin-top: 3px;
      }
      .ah-metrics {
        text-align: right;
        min-width: 96px;
        font-variant-numeric: tabular-nums;
      }
      .ah-views { font-size: 13px; font-weight: 800; }
      .ah-date { font-size: 11px; color: var(--muted, #6f727d); margin-top: 2px; }
      .ah-actions { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; justify-content: flex-end; }
      .ah-btn {
        border: 1px solid var(--line, rgba(0, 0, 0, 0.13));
        background: transparent;
        color: inherit;
        font-size: 11.5px;
        font-weight: 700;
        padding: 5px 9px;
        border-radius: 999px;
        cursor: pointer;
        text-decoration: none;
        white-space: nowrap;
      }
      .ah-btn:hover { border-color: var(--text, #222); background: rgba(127, 127, 127, 0.12); }
      .ah-btn.is-primary { background: var(--text, #111); color: var(--panel, #fff); border-color: transparent; }
      body.dark .ah-btn.is-primary { background: #fff; color: #111; }
      .ah-btn.is-saved { color: #16a34a; border-color: rgba(22, 163, 74, 0.45); }
      body.dark .ah-btn.is-saved { color: #4ade80; }

      .ah-pill {
        font-size: 10px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(127, 127, 127, 0.12);
      }
      .ah-pill.is-yt { background: rgba(239, 68, 68, 0.13); color: #dc2626; }
      .ah-pill.is-apple { background: rgba(168, 85, 247, 0.13); color: #7e22ce; }
      .ah-pill.is-lfm { background: rgba(249, 115, 22, 0.14); color: #c2410c; }
      .ah-pill.is-saved { background: rgba(34, 197, 94, 0.15); color: #15803d; }
      body.dark .ah-pill.is-yt { color: #f87171; }
      body.dark .ah-pill.is-apple { color: #d8b4fe; }
      body.dark .ah-pill.is-lfm { color: #fdba74; }
      body.dark .ah-pill.is-saved { color: #4ade80; }

      .ah-empty {
        text-align: center;
        padding: 28px 16px;
        color: var(--muted, #6f727d);
        font-size: 13px;
        border: 1px dashed var(--line, rgba(0, 0, 0, 0.15));
        border-radius: 14px;
      }

      @media (max-width: 720px) {
        .ah-settings { grid-template-columns: 1fr; }
        .ah-row {
          grid-template-columns: 24px 48px minmax(0, 1fr);
          gap: 9px;
        }
        .ah-metrics, .ah-actions { grid-column: 1 / -1; justify-content: flex-start; text-align: left; }
        .mq-nav-btn { width: 30px; height: 30px; font-size: 18px; }
      }
    `;
    document.head.appendChild(style);
  }

  // --------------------------------------------------------------------------
  // 1) MANUAL SCROLLABLE MARQUEE (Drag, Swipe, Trackpad, Shift+Wheel, Arrows)
  // --------------------------------------------------------------------------
  function wrapMarqueeOffset(x) {
    const vpW = marqueeViewportEl ? marqueeViewportEl.clientWidth : 0;
    if (marqueeIsSingle) {
      if (x < -MARQUEE_CARD_WIDTH) return vpW;
      if (x > vpW) return -MARQUEE_CARD_WIDTH;
      return x;
    }
    const measured = marqueeGroupAEl ? marqueeGroupAEl.offsetWidth : 0;
    if (measured > 0) marqueeHalfWidth = measured;
    if (marqueeHalfWidth <= 0) return x;
    while (x <= -marqueeHalfWidth) x += marqueeHalfWidth;
    while (x > 0) x -= marqueeHalfWidth;
    return x;
  }

  function nudgeMarquee(deltaPx) {
    mqGlideRemaining += deltaPx;
    mqVelocity = 0;
    mqPauseAutoUntil = performance.now() + 3000;
    startMarqueeLoop();
  }

  // Replace global stepMarquee with interactive momentum + auto-scroll loop
  stepMarquee = function (now) {
    if (!marqueeLastTime) marqueeLastTime = now;
    const dt = Math.min(0.05, Math.max(0, (now - marqueeLastTime) / 1000));
    marqueeLastTime = now;

    if (marqueeTrackEl && marqueeViewportEl && marqueeViewportEl.clientWidth > 0) {
      if (!mqDragActive) {
        if (Math.abs(mqGlideRemaining) > 0.4) {
          const step = mqGlideRemaining * Math.min(1, dt * 9.5);
          marqueeOffsetX = wrapMarqueeOffset(marqueeOffsetX + step);
          mqGlideRemaining -= step;
        } else if (Math.abs(mqVelocity) > 8) {
          marqueeOffsetX = wrapMarqueeOffset(marqueeOffsetX + mqVelocity * dt);
          mqVelocity *= Math.pow(0.06, dt);
        } else if (vinylSpinning && !mqHovering && now > mqPauseAutoUntil) {
          marqueeOffsetX = wrapMarqueeOffset(marqueeOffsetX - MARQUEE_SPEED_PX * dt);
        }
        marqueeTrackEl.style.transform = `translate3d(${marqueeOffsetX.toFixed(2)}px, 0, 0)`;
      }

      if (vinylSpinning && !mqDragActive) {
        marqueeDiscAngle = (marqueeDiscAngle - DISC_SPIN_DEG_PER_SEC * dt + 360) % 360;
        const rot = `rotate(${marqueeDiscAngle.toFixed(1)}deg)`;
        for (let i = 0; i < marqueeDiscEls.length; i++) {
          marqueeDiscEls[i].style.transform = rot;
        }
      }
    }

    marqueeRafId = requestAnimationFrame(stepMarquee);
  };

  function bindMarqueeInteractions() {
    const wrap = $('.music-art-wrap');
    const viewport = $('#vinylMarqueeViewport');
    if (!wrap || !viewport) return;

    const hasCovers = getAllCovers().length > 0;

    // Prev / Next edge arrows (created once outside viewport so innerHTML rebuilds keep them)
    let prevBtn = $('#mqNavPrev');
    let nextBtn = $('#mqNavNext');
    let hintEl = $('#mqHintPill');
    if (!prevBtn) {
      prevBtn = document.createElement('button');
      prevBtn.id = 'mqNavPrev';
      prevBtn.type = 'button';
      prevBtn.className = 'mq-nav-btn is-prev';
      prevBtn.textContent = '‹';
      prevBtn.title = 'Scroll left';
      prevBtn.setAttribute('aria-label', 'Scroll artists left');
      prevBtn.onclick = e => {
        e.stopPropagation();
        nudgeMarquee(MARQUEE_CARD_WIDTH * 1.15);
      };
      wrap.appendChild(prevBtn);
    }
    if (!nextBtn) {
      nextBtn = document.createElement('button');
      nextBtn.id = 'mqNavNext';
      nextBtn.type = 'button';
      nextBtn.className = 'mq-nav-btn is-next';
      nextBtn.textContent = '›';
      nextBtn.title = 'Scroll right';
      nextBtn.setAttribute('aria-label', 'Scroll artists right');
      nextBtn.onclick = e => {
        e.stopPropagation();
        nudgeMarquee(-MARQUEE_CARD_WIDTH * 1.15);
      };
      wrap.appendChild(nextBtn);
    }
    if (!hintEl) {
      hintEl = document.createElement('div');
      hintEl.id = 'mqHintPill';
      hintEl.className = 'mq-hint-pill';
      hintEl.textContent = 'Drag or swipe to scroll · Click an artist for all songs';
      wrap.appendChild(hintEl);
    }

    prevBtn.style.display = hasCovers ? 'flex' : 'none';
    nextBtn.style.display = hasCovers ? 'flex' : 'none';
    hintEl.style.display = hasCovers ? 'block' : 'none';

    if (viewport.dataset.mqBound !== '1') {
      viewport.dataset.mqBound = '1';
      viewport.setAttribute('tabindex', '0');

      viewport.addEventListener('pointerenter', () => { mqHovering = true; });
      viewport.addEventListener('pointerleave', () => { mqHovering = false; });

      viewport.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        mqDragActive = true;
        mqDragMoved = false;
        mqGlideRemaining = 0;
        mqVelocity = 0;
        mqStartX = e.clientX;
        mqStartY = e.clientY;
        mqLastX = e.clientX;
        mqLastMoveTs = performance.now();
        mqStartOffset = marqueeOffsetX;
      });

      viewport.addEventListener('pointermove', e => {
        if (!mqDragActive) return;
        const dx = e.clientX - mqStartX;
        const dy = e.clientY - mqStartY;

        if (!mqDragMoved) {
          if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
            mqDragActive = false; // allow vertical page scroll on touch
            return;
          }
          if (Math.abs(dx) < 6) return;
          mqDragMoved = true;
          viewport.classList.add('is-dragging');
          try { viewport.setPointerCapture(e.pointerId); } catch { }
        }

        const nowTs = performance.now();
        const elapsed = Math.max(8, nowTs - mqLastMoveTs);
        mqVelocity = ((e.clientX - mqLastX) / elapsed) * 1000;
        mqLastX = e.clientX;
        mqLastMoveTs = nowTs;

        marqueeOffsetX = wrapMarqueeOffset(mqStartOffset + dx);
        if (marqueeTrackEl) {
          marqueeTrackEl.style.transform = `translate3d(${marqueeOffsetX.toFixed(2)}px, 0, 0)`;
        }
      });

      const endDrag = e => {
        if (!mqDragActive) return;
        mqDragActive = false;
        viewport.classList.remove('is-dragging');
        if (mqDragMoved) {
          mqSuppressClickUntil = Date.now() + 260;
          mqPauseAutoUntil = performance.now() + 3000;
          mqVelocity = Math.max(-1400, Math.min(1400, mqVelocity));
          try { viewport.releasePointerCapture(e.pointerId); } catch { }
        }
      };
      viewport.addEventListener('pointerup', endDrag);
      viewport.addEventListener('pointercancel', endDrag);

      // Horizontal trackpad scroll or Shift + Mouse Wheel
      viewport.addEventListener('wheel', e => {
        if (!marqueeTrackEl) return;
        const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
        if (!horiz && !e.shiftKey) return;
        e.preventDefault();
        const delta = horiz ? e.deltaX : e.deltaY;
        mqVelocity = 0;
        mqGlideRemaining = 0;
        marqueeOffsetX = wrapMarqueeOffset(marqueeOffsetX - delta * 1.15);
        marqueeTrackEl.style.transform = `translate3d(${marqueeOffsetX.toFixed(2)}px, 0, 0)`;
        mqPauseAutoUntil = performance.now() + 3000;
      }, { passive: false });

      // Keyboard navigation when carousel is focused
      viewport.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); nudgeMarquee(MARQUEE_CARD_WIDTH); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); nudgeMarquee(-MARQUEE_CARD_WIDTH); }
      });

      // Prevent drag-release from bubbling up and navigating away
      viewport.addEventListener('click', e => {
        if (Date.now() < mqSuppressClickUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      }, true);
    }

    // Bind artist card clicks → open Artist Songs Hub
    $$('#vinylMarqueeViewport .mcard').forEach(card => {
      card.title = 'Click to explore all songs by this artist · Drag to scroll';
      card.onclick = e => {
        e.stopPropagation();
        if (Date.now() < mqSuppressClickUntil) return;
        const coverId = card.dataset.marqueeCover;
        const cover = getAllCovers().find(c => c.id === coverId);
        if (!cover) return;
        if (typeof selectCover === 'function') selectCover(coverId, true);
        openArtistSongsModal(cover);
      };
    });
  }

  // Wrap existing renderCoverMarquee so every re-render keeps manual controls & click handlers
  const _origRenderCoverMarquee = renderCoverMarquee;
  renderCoverMarquee = function (force = false) {
    _origRenderCoverMarquee(force);
    bindMarqueeInteractions();
  };

  // --------------------------------------------------------------------------
  // 2) MULTI-SOURCE ARTIST FETCHERS (YouTube v3, Apple/iTunes, Last.fm)
  // --------------------------------------------------------------------------
  async function fetchYouTubeForArtist(artist, ytKey, pageToken = '') {
    const q = ahState.musicOnly ? `${artist} official song` : artist;
    const params = new URLSearchParams({
      part: 'snippet',
      type: 'video',
      order: 'viewCount',
      maxResults: '50',
      q,
      key: ytKey
    });
    if (ahState.musicOnly) params.set('videoCategoryId', '10'); // Music category
    if (pageToken) params.set('pageToken', pageToken);

    const searchRes = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`);
    const searchJson = await searchRes.json();
    if (!searchRes.ok || searchJson.error) {
      throw new Error(searchJson.error?.message || `YouTube HTTP ${searchRes.status}`);
    }

    const items = searchJson.items || [];
    const videoIds = items.map(it => it.id?.videoId).filter(id => /^[A-Za-z0-9_-]{6,16}$/.test(id || ''));
    if (!videoIds.length) {
      return { tracks: [], nextPageToken: '' };
    }

    // Batch fetch statistics + exact publish date + duration (1 quota unit)
    const vParams = new URLSearchParams({
      part: 'statistics,snippet,contentDetails',
      id: videoIds.join(','),
      key: ytKey
    });
    const vidRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${vParams}`);
    const vidJson = await vidRes.json();
    if (!vidRes.ok || vidJson.error) {
      throw new Error(vidJson.error?.message || `YouTube stats HTTP ${vidRes.status}`);
    }

    const tracks = (vidJson.items || []).map(v => {
      const sn = v.snippet || {};
      const st = v.statistics || {};
      const cd = v.contentDetails || {};
      const thumbs = sn.thumbnails || {};
      const cover = thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`;
      return {
        uid: 'yt:' + v.id,
        source: 'youtube',
        videoId: v.id,
        title: sn.title || 'Untitled',
        artist: sn.channelTitle || artist,
        album: '',
        views: Number(st.viewCount) || 0,
        likes: Number(st.likeCount) || 0,
        date: sn.publishedAt || '',
        dateMs: sn.publishedAt ? new Date(sn.publishedAt).getTime() : 0,
        duration: parseIsoDuration(cd.duration),
        cover,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
        metricLabel: 'views'
      };
    });

    return { tracks, nextPageToken: searchJson.nextPageToken || '' };
  }

  async function fetchItunesForArtist(artist, country = 'IN') {
    const params = new URLSearchParams({
      term: artist,
      media: 'music',
      entity: 'song',
      limit: '200',
      country: (country || 'IN').toUpperCase()
    });
    const res = await fetch(`https://itunes.apple.com/search?${params}`);
    if (!res.ok) throw new Error(`Apple catalog HTTP ${res.status}`);
    const text = await res.text();
    const json = JSON.parse(text);
    const results = Array.isArray(json.results) ? json.results : [];

    const targetNorm = normText(artist);
    const matching = results.filter(r => {
      const an = normText(r.artistName || '');
      return an && targetNorm && (an.includes(targetNorm) || targetNorm.includes(an));
    });
    const usable = matching.length >= 3 ? matching : results;

    const seen = new Set();
    const tracks = [];
    for (const r of usable) {
      const key = normText(r.trackName || '') + '|' + normText(r.artistName || '');
      if (!r.trackName || seen.has(key)) continue;
      seen.add(key);
      const art = r.artworkUrl100 ? String(r.artworkUrl100).replace('100x100bb', '400x400bb') : '';
      tracks.push({
        uid: 'it:' + (r.trackId || key),
        source: 'itunes',
        title: r.trackName,
        artist: r.artistName || artist,
        album: r.collectionName || '',
        views: 0,
        likes: 0,
        date: r.releaseDate || '',
        dateMs: r.releaseDate ? new Date(r.releaseDate).getTime() : 0,
        duration: formatMs(r.trackTimeMillis),
        cover: safeImgUrl(art),
        previewUrl: safeHttpUrl(r.previewUrl || ''),
        url: safeHttpUrl(r.trackViewUrl || ''),
        genre: r.primaryGenreName || ''
      });
    }
    return tracks;
  }

  async function fetchLastFmForArtist(artist, lfmKey) {
    const params = new URLSearchParams({
      method: 'artist.gettoptracks',
      artist,
      api_key: lfmKey,
      autocorrect: '1',
      limit: '100',
      format: 'json'
    });
    const res = await fetch(`https://ws.audioscrobbler.com/2.0/?${params}`);
    const json = await res.json();
    if (!res.ok || json.error) {
      throw new Error(json.message || `Last.fm error ${json.error || res.status}`);
    }
    const rawTracks = json.toptracks?.track || [];
    const list = Array.isArray(rawTracks) ? rawTracks : [rawTracks];
    return list.map(t => ({
      uid: 'lfm:' + normText(t.name) + '|' + normText(t.artist?.name || artist),
      source: 'lastfm',
      title: t.name || 'Untitled',
      artist: t.artist?.name || artist,
      album: '',
      views: Number(t.playcount) || 0,
      listeners: Number(t.listeners) || 0,
      likes: 0,
      date: '',
      dateMs: 0,
      duration: t.duration && Number(t.duration) > 0 ? formatMs(Number(t.duration) * 1000) : '',
      cover: '',
      url: safeHttpUrl(t.url || ''),
      metricLabel: 'Last.fm plays'
    }));
  }

  function getSavedTracksForArtist(artist) {
    const target = normText(artist);
    if (!target || !Array.isArray(music)) return [];
    return music
      .filter(m => {
        const hay = normText(`${m.artist || ''} ${m.name || ''} ${m.album || ''}`);
        return hay.includes(target);
      })
      .map(m => {
        const ytId = typeof extractYouTubeId === 'function' ? extractYouTubeId(m.url) : null;
        return {
          uid: 'saved:' + (m.id || m.url),
          source: 'saved',
          videoId: ytId || '',
          title: m.name || 'Untitled',
          artist: m.artist || artist,
          album: m.album || '',
          views: 0,
          likes: 0,
          date: m.addedAt ? new Date(m.addedAt).toISOString() : '',
          dateMs: Number(m.addedAt) || 0,
          duration: '',
          cover: safeImgUrl(m.coverUrl || ''),
          url: safeHttpUrl(m.url || ''),
          raw: m
        };
      });
  }

  function isTrackAlreadySaved(item) {
    if (!Array.isArray(music)) return false;
    if (item.source === 'saved') return true;
    const normTitle = normText(item.title);
    return music.some(m => {
      if (item.videoId && typeof extractYouTubeId === 'function' && extractYouTubeId(m.url) === item.videoId) {
        return true;
      }
      return Boolean(normTitle) && normText(m.name) === normTitle && normText(m.artist) === normText(ahState.artist || item.artist);
    });
  }

  // Enrich Last.fm tracks with cover & release date from Apple catalog matches
  function enrichLastFmWithItunes() {
    if (!ahState.lfmTracks.length || !ahState.itTracks.length) return;
    const map = new Map();
    ahState.itTracks.forEach(it => {
      const k = normText(it.title);
      if (k && !map.has(k)) map.set(k, it);
    });
    ahState.lfmTracks.forEach(lfm => {
      const hit = map.get(normText(lfm.title));
      if (hit) {
        if (!lfm.cover && hit.cover) lfm.cover = hit.cover;
        if (!lfm.date && hit.date) { lfm.date = hit.date; lfm.dateMs = hit.dateMs; }
        if (!lfm.album && hit.album) lfm.album = hit.album;
        if (!lfm.previewUrl && hit.previewUrl) lfm.previewUrl = hit.previewUrl;
      }
    });
  }

  async function loadArtistData(artist, forceRefresh = false) {
    const clean = cleanArtistQuery(artist);
    if (!clean) return;
    ahState.artist = clean;
    ahState.loading = true;
    ahState.ytError = '';
    ahState.itError = '';
    ahState.lfmError = '';
    stopMedia();

    const keys = getApiKeys();
    const cacheKey = `${normText(clean)}|${ahState.musicOnly ? 'm' : 'a'}|${(keys.country || 'IN').toUpperCase()}`;
    const cache = readArtistCache();
    const cached = cache[cacheKey];

    if (!forceRefresh && cached && (Date.now() - cached.ts < CACHE_TTL_MS)) {
      const needYt = Boolean(keys.ytKey) && !cached.hasYt;
      const needLfm = Boolean(keys.lastfmKey) && !cached.hasLfm;
      if (!needYt && !needLfm) {
        ahState.ytTracks = cached.ytTracks || [];
        ahState.ytNextPageToken = cached.ytNextPageToken || '';
        ahState.itTracks = cached.itTracks || [];
        ahState.lfmTracks = cached.lfmTracks || [];
        enrichLastFmWithItunes();
        ahState.loading = false;
        renderArtistModalBody();
        return;
      }
    }

    renderArtistModalBody();

    const jobs = [];
    // Always fetch keyless Apple/iTunes catalog
    jobs.push(
      fetchItunesForArtist(clean, keys.country)
        .then(list => { ahState.itTracks = list; })
        .catch(err => { ahState.itError = err.message || 'Catalog lookup failed'; ahState.itTracks = []; })
    );

    // Fetch YouTube Data API v3 if key is configured
    if (keys.ytKey) {
      jobs.push(
        fetchYouTubeForArtist(clean, keys.ytKey)
          .then(({ tracks, nextPageToken }) => {
            ahState.ytTracks = tracks;
            ahState.ytNextPageToken = nextPageToken;
          })
          .catch(err => { ahState.ytError = err.message || 'YouTube API error'; ahState.ytTracks = []; })
      );
    } else {
      ahState.ytTracks = [];
      ahState.ytNextPageToken = '';
    }

    // Fetch Last.fm top tracks if key is configured
    if (keys.lastfmKey) {
      jobs.push(
        fetchLastFmForArtist(clean, keys.lastfmKey)
          .then(list => { ahState.lfmTracks = list; })
          .catch(err => { ahState.lfmError = err.message || 'Last.fm API error'; ahState.lfmTracks = []; })
      );
    } else {
      ahState.lfmTracks = [];
    }

    await Promise.allSettled(jobs);
    enrichLastFmWithItunes();
    ahState.loading = false;

    // Cache valid results
    cache[cacheKey] = {
      ts: Date.now(),
      ytTracks: ahState.ytTracks,
      ytNextPageToken: ahState.ytNextPageToken,
      itTracks: ahState.itTracks,
      lfmTracks: ahState.lfmTracks,
      hasYt: Boolean(keys.ytKey) && !ahState.ytError,
      hasLfm: Boolean(keys.lastfmKey) && !ahState.lfmError
    };
    writeArtistCache(cache);
    renderArtistModalBody();
  }

  async function loadMoreYouTube() {
    const keys = getApiKeys();
    if (!keys.ytKey || !ahState.ytNextPageToken) return;
    const btn = $('#ahLoadMoreYtBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
    try {
      const { tracks, nextPageToken } = await fetchYouTubeForArtist(ahState.artist, keys.ytKey, ahState.ytNextPageToken);
      const seen = new Set(ahState.ytTracks.map(t => t.videoId));
      tracks.forEach(t => { if (!seen.has(t.videoId)) ahState.ytTracks.push(t); });
      ahState.ytNextPageToken = nextPageToken;

      const cacheKey = `${normText(ahState.artist)}|${ahState.musicOnly ? 'm' : 'a'}|${(keys.country || 'IN').toUpperCase()}`;
      const cache = readArtistCache();
      if (cache[cacheKey]) {
        cache[cacheKey].ytTracks = ahState.ytTracks;
        cache[cacheKey].ytNextPageToken = nextPageToken;
        writeArtistCache(cache);
      }
      renderArtistModalBody();
      toast(`Loaded ${tracks.length} more YouTube results`);
    } catch (err) {
      toast('Could not load more: ' + err.message);
      renderArtistModalBody();
    }
  }

  // --------------------------------------------------------------------------
  // 3) MEDIA CONTROLS (Preview Audio & Inline YouTube Player)
  // --------------------------------------------------------------------------
  function stopMedia() {
    if (ahPreviewAudio) {
      try { ahPreviewAudio.pause(); ahPreviewAudio.src = ''; } catch { }
      ahPreviewAudio = null;
      ahCurrentPreviewUrl = '';
    }
    const slot = $('#ahEmbedSlot');
    if (slot) slot.innerHTML = '';
  }

  function playYouTubeInline(videoId) {
    if (!/^[A-Za-z0-9_-]{6,16}$/.test(videoId || '')) return;
    if (ahPreviewAudio) { try { ahPreviewAudio.pause(); } catch { } ahCurrentPreviewUrl = ''; }
    const slot = $('#ahEmbedSlot');
    if (!slot) return;
    slot.innerHTML = `
      <div class="ah-embed-frame-wrap">
        <button type="button" class="ah-embed-close" id="ahCloseEmbedBtn" title="Close video" aria-label="Close video">×</button>
        <iframe title="YouTube player" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1" width="100%" height="260" style="border:0;display:block" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
      </div>`;
    $('#ahCloseEmbedBtn').onclick = () => { slot.innerHTML = ''; };
  }

  function togglePreviewAudio(url) {
    if (!url) return;
    const slot = $('#ahEmbedSlot');
    if (slot) slot.innerHTML = '';
    if (ahPreviewAudio && ahCurrentPreviewUrl === url) {
      ahPreviewAudio.pause();
      ahPreviewAudio = null;
      ahCurrentPreviewUrl = '';
      renderArtistModalBody();
      return;
    }
    stopMedia();
    ahPreviewAudio = new Audio(url);
    ahCurrentPreviewUrl = url;
    ahPreviewAudio.onended = () => {
      ahCurrentPreviewUrl = '';
      renderArtistModalBody();
    };
    ahPreviewAudio.play().catch(() => {
      ahCurrentPreviewUrl = '';
      toast('Browser blocked audio preview');
    });
    renderArtistModalBody();
  }

  // --------------------------------------------------------------------------
  // 4) ARTIST MODAL UI
  // --------------------------------------------------------------------------
  function ensureArtistModal() {
    let modal = $('#formaArtistModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'formaArtistModal';
      modal.innerHTML = `<div class="ah-card" role="dialog" aria-modal="true" aria-label="Artist Songs" id="ahCard"></div>`;
      modal.addEventListener('click', e => {
        if (e.target === modal) closeArtistSongsModal();
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && ahState.open) closeArtistSongsModal();
      });
      document.body.appendChild(modal);
    }
    return modal;
  }

  function closeArtistSongsModal() {
    stopMedia();
    ahState.open = false;
    const modal = $('#formaArtistModal');
    if (modal) modal.classList.remove('is-open');
  }

  function openArtistSongsModal(cover) {
    injectAddonStyles();
    const modal = ensureArtistModal();
    ahState.open = true;
    ahState.cover = cover || null;
    ahState.artist = cleanArtistQuery(cover?.name || 'Artist');
    ahState.filter = '';
    ahState.tab = 'all';
    ahState.sort = 'views_desc';
    ahState.targetAlbum = '';
    modal.classList.add('is-open');
    renderArtistModalShell();
    loadArtistData(ahState.artist, false);
  }

  function renderArtistModalShell() {
    const card = $('#ahCard');
    if (!card) return;
    const keys = getApiKeys();
    const cov = ahState.cover;
    const q = encodeURIComponent(ahState.artist);
    const avatarHtml = cov?.dataUrl
      ? `<div class="ah-avatar"><img src="${cov.dataUrl}" alt="${escapeHTML(ahState.artist)}"></div>`
      : `<div class="ah-avatar" style="background:${fallbackGradient(ahState.artist)}">${escapeHTML(makeInitials(ahState.artist))}</div>`;

    card.innerHTML = `
      <div class="ah-header">
        ${avatarHtml}
        <div class="ah-head-main">
          <div class="ah-eyebrow">ARTIST DISCOVERY · MULTI-SOURCE</div>
          <form class="ah-search-row" id="ahSearchForm">
            <input id="ahArtistInput" class="ah-artist-input" type="text" value="${escapeHTML(ahState.artist)}" placeholder="Type any artist name…">
            <button type="submit" class="ah-btn is-primary">Search</button>
            <button type="button" class="ah-btn" id="ahRefreshBtn" title="Bypass 6-hour cache">↻ Refresh</button>
          </form>
          <div class="ah-ext-links" id="ahExtLinks">
            <a class="ah-link-chip is-spotify" href="https://open.spotify.com/search/${q}" target="_blank" rel="noopener noreferrer">↗ Spotify</a>
            <a class="ah-link-chip is-yt" href="https://www.youtube.com/results?search_query=${encodeURIComponent(ahState.artist + ' songs')}" target="_blank" rel="noopener noreferrer">↗ YouTube</a>
            <a class="ah-link-chip is-yt" href="https://music.youtube.com/search?q=${q}" target="_blank" rel="noopener noreferrer">↗ YT Music</a>
            <a class="ah-link-chip is-google" href="https://www.google.com/search?q=${encodeURIComponent(ahState.artist + ' all songs list')}" target="_blank" rel="noopener noreferrer">↗ Google</a>
          </div>
        </div>
        <div class="ah-head-right">
          <button type="button" class="ah-btn" id="ahToggleSettingsBtn">⚙ API keys</button>
          <button type="button" class="ah-btn" id="ahCloseBtn" aria-label="Close">×</button>
        </div>
      </div>

      <div class="ah-settings" id="ahSettingsPanel" ${ahState.settingsOpen ? '' : 'hidden'}>
        <label>
          YouTube Data API v3 Key (for live views + upload dates)
          <input id="ahYtKeyIn" type="password" value="${escapeHTML(keys.ytKey)}" placeholder="AIzaSy… (optional, stored only in this browser)">
        </label>
        <label>
          Last.fm API Key (for global playcount & listeners)
          <input id="ahLfmKeyIn" type="password" value="${escapeHTML(keys.lastfmKey)}" placeholder="optional 32-char key">
        </label>
        <label>
          Storefront
          <select id="ahCountryIn">
            ${['IN', 'US', 'GB', 'CA', 'AU'].map(c => `<option value="${c}" ${keys.country === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </label>
        <button type="button" class="ah-btn is-primary" id="ahSaveKeysBtn">Save & fetch</button>
        <div class="ah-settings-note">
          Keys stay strictly in your browser’s <code>localStorage</code> (never uploaded to Supabase). If you host FORMA publicly, restrict your YouTube key by HTTP referrer in Google Cloud Console. Apple/iTunes catalog works with zero keys.
        </div>
      </div>

      <div class="ah-controls">
        <div class="ah-tabs" id="ahTabs"></div>
        <div class="ah-filters">
          <input id="ahFilterIn" class="ah-filter-in" type="search" value="${escapeHTML(ahState.filter)}" placeholder="Filter results…">
          <select id="ahSortSel" class="ah-select" aria-label="Sort tracks">
            <option value="views_desc" ${ahState.sort === 'views_desc' ? 'selected' : ''}>Most viewed first</option>
            <option value="views_asc" ${ahState.sort === 'views_asc' ? 'selected' : ''}>Least viewed first</option>
            <option value="date_desc" ${ahState.sort === 'date_desc' ? 'selected' : ''}>Newest uploaded/released</option>
            <option value="date_asc" ${ahState.sort === 'date_asc' ? 'selected' : ''}>Oldest uploaded/released</option>
            <option value="likes_desc" ${ahState.sort === 'likes_desc' ? 'selected' : ''}>Most liked (YouTube)</option>
            <option value="title_asc" ${ahState.sort === 'title_asc' ? 'selected' : ''}>Title (A–Z)</option>
          </select>
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--muted,#6f727d);cursor:pointer">
            <input type="checkbox" id="ahMusicOnlyChk" ${ahState.musicOnly ? 'checked' : ''}> Music only (YT)
          </label>
        </div>
      </div>

      <div class="ah-embed-slot" id="ahEmbedSlot"></div>
      <div class="ah-body" id="ahBody"></div>
    `;

    $('#ahCloseBtn').onclick = closeArtistSongsModal;
    $('#ahToggleSettingsBtn').onclick = () => {
      ahState.settingsOpen = !ahState.settingsOpen;
      $('#ahSettingsPanel').hidden = !ahState.settingsOpen;
    };
    $('#ahSaveKeysBtn').onclick = () => {
      const nextKeys = {
        ytKey: $('#ahYtKeyIn').value.trim(),
        lastfmKey: $('#ahLfmKeyIn').value.trim(),
        country: $('#ahCountryIn').value || 'IN'
      };
      saveApiKeys(nextKeys);
      ahState.settingsOpen = false;
      $('#ahSettingsPanel').hidden = true;
      toast('API keys saved locally');
      loadArtistData(ahState.artist, true);
    };
    $('#ahSearchForm').onsubmit = e => {
      e.preventDefault();
      const val = $('#ahArtistInput').value.trim();
      if (!val) return;
      ahState.artist = cleanArtistQuery(val);
      renderArtistModalShell();
      loadArtistData(ahState.artist, false);
    };
    $('#ahRefreshBtn').onclick = () => loadArtistData(ahState.artist, true);
    $('#ahFilterIn').oninput = e => { ahState.filter = e.target.value; renderArtistModalBody(); };
    $('#ahSortSel').onchange = e => { ahState.sort = e.target.value; renderArtistModalBody(); };
    $('#ahMusicOnlyChk').onchange = e => {
      ahState.musicOnly = e.target.checked;
      loadArtistData(ahState.artist, false);
    };
  }

  function getMergedArtistRows() {
    const saved = getSavedTracksForArtist(ahState.artist);
    let rows = [];
    if (ahState.tab === 'youtube') rows = [...ahState.ytTracks];
    else if (ahState.tab === 'itunes') rows = [...ahState.itTracks];
    else if (ahState.tab === 'lastfm') rows = [...ahState.lfmTracks];
    else if (ahState.tab === 'saved') rows = [...saved];
    else rows = [...ahState.ytTracks, ...ahState.lfmTracks, ...ahState.itTracks, ...saved];

    const q = normText(ahState.filter);
    if (q) {
      rows = rows.filter(r => normText(`${r.title} ${r.artist} ${r.album}`).includes(q));
    }

    rows.sort((a, b) => {
      switch (ahState.sort) {
        case 'views_asc': {
          const av = a.views > 0 ? a.views : Number.MAX_SAFE_INTEGER;
          const bv = b.views > 0 ? b.views : Number.MAX_SAFE_INTEGER;
          return av - bv || (b.dateMs - a.dateMs);
        }
        case 'date_desc': return (b.dateMs - a.dateMs) || (b.views - a.views);
        case 'date_asc': {
          const ad = a.dateMs > 0 ? a.dateMs : Number.MAX_SAFE_INTEGER;
          const bd = b.dateMs > 0 ? b.dateMs : Number.MAX_SAFE_INTEGER;
          return ad - bd;
        }
        case 'likes_desc': return (b.likes - a.likes) || (b.views - a.views);
        case 'title_asc': return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        default: {
          // Most viewed first; tracks with real view/play counts always float above catalog items
          const aHas = a.views > 0 ? 1 : 0;
          const bHas = b.views > 0 ? 1 : 0;
          if (aHas !== bHas) return bHas - aHas;
          return (b.views - a.views) || (b.dateMs - a.dateMs);
        }
      }
    });

    return { rows, savedCount: saved.length };
  }

  function sourcePill(s) {
    if (s === 'youtube') return '<span class="ah-pill is-yt">YouTube</span>';
    if (s === 'itunes') return '<span class="ah-pill is-apple">Catalog</span>';
    if (s === 'lastfm') return '<span class="ah-pill is-lfm">Last.fm</span>';
    return '<span class="ah-pill is-saved">In Library</span>';
  }

  function saveItemToLibrary(item) {
    if (isTrackAlreadySaved(item)) {
      toast('Already in your library');
      return;
    }
    const id = makeTrackId();
    const record = {
      id,
      name: item.title,
      artist: ahState.artist || item.artist,
      album: ahState.targetAlbum || item.album || '',
      url: item.url,
      coverUrl: safeImgUrl(item.cover || ''),
      coverId: '',
      favorite: false,
      plays: 0,
      addedAt: Date.now(),
      lastPlayedAt: 0,
      note: `${item.views ? formatCompact(item.views) + ' views · ' : ''}${item.date ? 'Uploaded ' + formatDate(item.date) : ''}`.trim()
    };
    if (record.album && Array.isArray(musicAlbums) && !musicAlbums.some(a => a.name.toLowerCase() === record.album.toLowerCase())) {
      musicAlbums.push({ id: makeAlbumId(), name: record.album, description: '', coverUrl: '', coverId: '', createdAt: Date.now() });
      if (typeof saveAlbums === 'function') saveAlbums();
    }
    music.unshift(record);
    save('music', music);
    if (typeof renderMusic === 'function') renderMusic();
    renderArtistModalBody();
    toast(`Saved "${item.title}"`);
  }

  function renderArtistModalBody() {
    const tabsEl = $('#ahTabs');
    const bodyEl = $('#ahBody');
    if (!tabsEl || !bodyEl) return;

    const keys = getApiKeys();
    const { rows, savedCount } = getMergedArtistRows();
    const totalAll = ahState.ytTracks.length + ahState.itTracks.length + ahState.lfmTracks.length + savedCount;

    const tabs = [
      { id: 'all', label: `All (${totalAll})` },
      { id: 'youtube', label: `YouTube (${ahState.ytTracks.length})` },
      { id: 'itunes', label: `Catalog (${ahState.itTracks.length})` },
      ...(ahState.lfmTracks.length || keys.lastfmKey ? [{ id: 'lastfm', label: `Last.fm (${ahState.lfmTracks.length})` }] : []),
      { id: 'saved', label: `Saved (${savedCount})` }
    ];
    tabsEl.innerHTML = tabs.map(t =>
      `<button type="button" class="ah-tab ${ahState.tab === t.id ? 'is-active' : ''}" data-ah-tab="${t.id}">${escapeHTML(t.label)}</button>`
    ).join('');
    tabsEl.querySelectorAll('[data-ah-tab]').forEach(b => {
      b.onclick = () => { ahState.tab = b.dataset.ahTab; renderArtistModalBody(); };
    });

    if (ahState.loading) {
      bodyEl.innerHTML = `<div class="ah-empty">Searching catalogs for <strong>${escapeHTML(ahState.artist)}</strong>…</div>`;
      return;
    }

    const notices = [];
    if (!keys.ytKey) {
      notices.push(`<strong>Want exact YouTube view counts & upload dates?</strong> Click <strong>⚙ API keys</strong> above and paste a free YouTube Data API v3 key. Showing instant keyless catalog + your saved tracks right now.`);
    }
    if (ahState.ytError) notices.push(`<strong>YouTube error:</strong> ${escapeHTML(ahState.ytError)}`);
    if (ahState.itError) notices.push(`<strong>Apple Catalog error:</strong> ${escapeHTML(ahState.itError)}`);
    if (ahState.lfmError) notices.push(`<strong>Last.fm error:</strong> ${escapeHTML(ahState.lfmError)}`);

    const noticesHtml = notices.map(n => `<div class="ah-notice">${n}</div>`).join('');

    if (!rows.length) {
      bodyEl.innerHTML = noticesHtml + `<div class="ah-empty">No results matched in this tab. Try editing the artist name above or clicking the Spotify / YouTube / Google chips.</div>`;
      return;
    }

    const rowMap = new Map();
    const listHtml = rows.map((r, idx) => {
      rowMap.set(r.uid, r);
      const saved = isTrackAlreadySaved(r);
      const isPreviewPlaying = Boolean(r.previewUrl && ahCurrentPreviewUrl === r.previewUrl);
      const thumbCls = r.source === 'youtube' ? 'ah-thumb' : 'ah-thumb is-square';
      const thumbMedia = r.cover
        ? `<img src="${escapeHTML(r.cover)}" alt="" loading="lazy">`
        : `<span>${escapeHTML(makeInitials(r.title))}</span>`;

      let metricHtml = `<div class="ah-views" style="opacity:.55">—</div>`;
      if (r.views > 0) {
        const label = r.source === 'lastfm' ? 'plays' : 'views';
        metricHtml = `<div class="ah-views" title="${r.views.toLocaleString('en-IN')} ${label}">${formatCompact(r.views)} ${label}</div>`;
      } else if (r.source === 'itunes') {
        metricHtml = `<div class="ah-views" style="font-size:11px;opacity:.62">Release only</div>`;
      }
      const dateHtml = `<div class="ah-date">${formatDate(r.date)}</div>`;

      const ytSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(r.title + ' ' + ahState.artist)}`;
      const spSearchUrl = `https://open.spotify.com/search/${encodeURIComponent(r.title + ' ' + ahState.artist)}`;

      return `
        <div class="ah-row">
          <div class="ah-rank">${idx + 1}</div>
          <div class="${thumbCls}" style="background:${fallbackGradient(r.title + r.artist)}" ${r.videoId ? `data-ah-yt="${escapeHTML(r.videoId)}" title="Play inline"` : r.previewUrl ? `data-ah-prev="${escapeHTML(r.previewUrl)}" title="Play 30s preview"` : ''}>
            ${thumbMedia}
          </div>
          <div class="ah-info">
            <div class="ah-title" title="${escapeHTML(r.title)}">${escapeHTML(r.title)}</div>
            <div class="ah-meta">
              ${sourcePill(r.source)}
              <span>${escapeHTML(r.artist)}</span>
              ${r.album ? `<span>· ${escapeHTML(r.album)}</span>` : ''}
              ${r.duration ? `<span>· ${escapeHTML(r.duration)}</span>` : ''}
              ${r.listeners ? `<span>· ${formatCompact(r.listeners)} listeners</span>` : ''}
            </div>
          </div>
          <div class="ah-metrics">
            ${metricHtml}
            ${dateHtml}
          </div>
          <div class="ah-actions">
            ${r.videoId ? `<button type="button" class="ah-btn is-primary" data-ah-yt="${escapeHTML(r.videoId)}">▶ Play</button>` : ''}
            ${!r.videoId && r.previewUrl ? `<button type="button" class="ah-btn is-primary" data-ah-prev="${escapeHTML(r.previewUrl)}">${isPreviewPlaying ? '❚❚ Stop' : '▶ 30s'}</button>` : ''}
            ${r.source === 'youtube' || r.source === 'saved'
              ? `<button type="button" class="ah-btn ${saved ? 'is-saved' : ''}" data-ah-save="${escapeHTML(r.uid)}" ${saved ? 'disabled' : ''}>${saved ? '✓ Saved' : '＋ Save'}</button>`
              : `<a class="ah-btn" href="${ytSearchUrl}" target="_blank" rel="noopener noreferrer" title="Find on YouTube">YT</a>`
            }
            <a class="ah-btn" href="${spSearchUrl}" target="_blank" rel="noopener noreferrer" title="Find on Spotify">Spotify</a>
          </div>
        </div>
      `;
    }).join('');

    const loadMoreHtml = (ahState.ytNextPageToken && (ahState.tab === 'all' || ahState.tab === 'youtube'))
      ? `<div style="text-align:center;padding:8px 0 2px">
           <button type="button" class="ah-btn is-primary" id="ahLoadMoreYtBtn">Load 50 more YouTube results</button>
         </div>`
      : '';

    bodyEl.innerHTML = noticesHtml + listHtml + loadMoreHtml;

    bodyEl.querySelectorAll('[data-ah-yt]').forEach(el => {
      el.onclick = () => playYouTubeInline(el.dataset.ahYt);
    });
    bodyEl.querySelectorAll('[data-ah-prev]').forEach(el => {
      el.onclick = () => togglePreviewAudio(el.dataset.ahPrev);
    });
    bodyEl.querySelectorAll('[data-ah-save]').forEach(el => {
      el.onclick = () => {
        const item = rowMap.get(el.dataset.ahSave);
        if (item) saveItemToLibrary(item);
      };
    });
    const moreBtn = $('#ahLoadMoreYtBtn');
    if (moreBtn) moreBtn.onclick = loadMoreYouTube;
  }

  // Boot the upgraded marquee immediately
  injectAddonStyles();
  stopMarqueeLoop();
  startMarqueeLoop();
  renderCoverMarquee(false);
})();
// ============================================================================
// RAVEPLAYS — FLOATING RESIZABLE SQUARE MINI-PLAYER
// REPLACE the previous initFloatingMiniPlayer block at the bottom of app.js
// ============================================================================
(function initRavePlaysMiniPlayer() {
  const PREFS_KEY = 'raveplays_miniplayer_prefs_v2';
  const MIN_SIZE = 240;
  const MAX_SIZE = 680;
  const PAD = 10;

  const defaultPrefs = {
    width: 300,
    height: 300,
    left: Math.max(PAD, window.innerWidth - 320),
    top: Math.max(PAD, window.innerHeight - 324),
    squareLock: true,
    volume: 0.8,
    muted: false,
    repeatMode: 'off', // 'off' | 'all' | 'one'
    shuffle: false,
    ytView: 'cover',   // 'cover' | 'video'
    embedView: 'compact' // 'compact' | 'full'
  };

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || localStorage.getItem('forma_miniplayer_prefs_v1') || 'null');
      return saved ? { ...defaultPrefs, ...saved } : { ...defaultPrefs };
    } catch {
      return { ...defaultPrefs };
    }
  }

  let prefs = loadPrefs();
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { }
  }

  // Runtime state
  let fmpState = {
    open: false,
    minimized: false,
    queueOpen: false,
    track: null,
    isPlaying: false,
    duration: 0,
    currentTime: 0,
    ytControlReady: false,
    ytApiUnsupported: false,
    ytErrorText: '',
    customQueue: null
  };

  let fmpRootEl = null;
  let fmpShieldEl = null;
  let fmpAudioSinkEl = null;
  let fmpEmbedHostEl = null;
  let pipWindow = null;

  // Scoped selector so UI updates work both in main tab and Document PiP window
  const q = sel => (fmpRootEl ? fmpRootEl.querySelector(sel) : null);

  let bypassMiniPlayer = false;
  let activeSessionId = 0;
  let isSeeking = false;
  let isInteracting = false;

  // Shared HTMLAudioElement (lives in main window so audio survives PiP/tab changes)
  const fmpAudio = new Audio();
  fmpAudio.preload = 'metadata';

  // YouTube IFrame Player API state
  let ytApiPromise = null;
  let ytPlayer = null;
  let ytReady = false;
  let ytPollTimer = null;
  let activeEmbedKind = ''; // 'youtube' | 'spotify' | ''

  const canUseYtJsApi = () => (location.protocol === 'http:' || location.protocol === 'https:');
  const hasDocPiP = () => typeof window.documentPictureInPicture?.requestWindow === 'function';

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function clampBounds() {
    const maxW = Math.max(MIN_SIZE, Math.min(MAX_SIZE, window.innerWidth - PAD * 2));
    const maxH = Math.max(MIN_SIZE, Math.min(MAX_SIZE, window.innerHeight - PAD * 2));
    prefs.width = clamp(Number(prefs.width) || 300, MIN_SIZE, maxW);
    prefs.height = clamp(Number(prefs.height) || 300, MIN_SIZE, maxH);
    if (prefs.squareLock) {
      const sq = clamp(Math.min(prefs.width, prefs.height), MIN_SIZE, Math.min(maxW, maxH));
      prefs.width = sq;
      prefs.height = sq;
    }
    const visW = fmpState.minimized ? Math.min(288, window.innerWidth - PAD * 2) : prefs.width;
    const visH = fmpState.minimized ? 66 : prefs.height;
    prefs.left = clamp(Number(prefs.left) || (window.innerWidth - visW - 18), PAD, Math.max(PAD, window.innerWidth - visW - PAD));
    prefs.top = clamp(Number(prefs.top) || (window.innerHeight - visH - 18), PAD, Math.max(PAD, window.innerHeight - visH - PAD));
  }

  // --------------------------------------------------------------------------
  // STYLES
  // --------------------------------------------------------------------------
  function injectMiniPlayerStyles() {
    document.getElementById('formaMiniPlayerStyles')?.remove();
    const style = document.createElement('style');
    style.id = 'formaMiniPlayerStyles';
    style.textContent = `
      #fmpRoot [hidden],
      #fmpEmbedHost[hidden],
      #fmpShield[hidden] { display: none !important; }

      #fmpShield {
        position: fixed;
        inset: 0;
        z-index: 2147483020;
        display: none;
        background: transparent;
        user-select: none;
        touch-action: none;
      }
      #fmpShield.is-active { display: block; }

      /* Separate audio sink on main document so YouTube audio never reloads during PiP or Cover/Video switches */
      #fmpAudioSink {
        position: fixed;
        left: 0;
        top: 0;
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none;
        z-index: 2147483005;
      }

      #fmpEmbedHost {
        position: fixed;
        border-radius: 12px;
        overflow: hidden;
        background: #000;
        pointer-events: auto;
        z-index: 2147483005;
      }
      #fmpEmbedHost.is-bg-audio {
        position: fixed !important;
        left: 0 !important;
        bottom: 0 !important;
        top: auto !important;
        width: 200px !important;
        height: 150px !important;
        opacity: 0.001 !important;
        pointer-events: none !important;
        z-index: -1 !important;
      }
      #fmpEmbedHost.is-inline-pip {
        position: relative !important;
        left: auto !important;
        top: auto !important;
        width: 100% !important;
        height: 100% !important;
        opacity: 1 !important;
        z-index: 4 !important;
      }
      #fmpEmbedHost.is-embed-strip {
        background: transparent;
      }
      #fmpEmbedHost iframe,
      #fmpEmbedHost #fmpYtTarget {
        width: 100% !important;
        height: 100% !important;
        border: 0;
        display: block;
      }

      #fmpRoot {
        position: fixed;
        z-index: 2147483000;
        display: none;
        flex-direction: column;
        border-radius: 18px;
        overflow: hidden;
        color: #f8fafc;
        background: #141418;
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.52), 0 4px 16px rgba(0, 0, 0, 0.28);
        font-family: inherit;
        user-select: none;
        transition: width .16s ease, height .16s ease, left .16s ease, top .16s ease, border-radius .16s ease;
      }
      #fmpRoot.fmp-visible { display: flex !important; }
      #fmpRoot.is-interacting { transition: none !important; }
      #fmpRoot.is-minimized {
        width: 288px !important;
        height: 66px !important;
        border-radius: 999px !important;
      }
      #fmpRoot.is-pip {
        position: fixed !important;
        inset: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        left: 0 !important;
        top: 0 !important;
        border-radius: 0 !important;
        border: 0 !important;
        box-shadow: none !important;
      }
      #fmpRoot.is-pip .fmp-handle,
      #fmpRoot.is-pip #fmpMinBtn,
      #fmpRoot.is-pip #fmpDockBtn,
      #fmpRoot.is-pip #fmpLockBtn,
      #fmpRoot.is-pip #fmpViewToggleBtn { display: none !important; }

      .fmp-bg-blur {
        position: absolute;
        inset: 0;
        background-size: cover;
        background-position: center;
        filter: blur(26px) saturate(1.38);
        transform: scale(1.22);
        opacity: 0.72;
        pointer-events: none;
        z-index: 0;
      }
      .fmp-bg-scrim {
        position: absolute;
        inset: 0;
        background: linear-gradient(180deg, rgba(12, 12, 16, 0.62) 0%, rgba(12, 12, 16, 0.84) 55%, rgba(10, 10, 14, 0.94) 100%);
        pointer-events: none;
        z-index: 1;
      }

      .fmp-topbar {
        position: relative;
        z-index: 4;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        height: 32px;
        padding: 0 8px 0 10px;
        cursor: grab;
        flex-shrink: 0;
        background: rgba(0, 0, 0, 0.24);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        touch-action: none;
      }
      .fmp-topbar:active { cursor: grabbing; }
      #fmpRoot.is-pip .fmp-topbar { cursor: default; }
      #fmpRoot.is-minimized .fmp-topbar,
      #fmpRoot.is-minimized .fmp-body,
      #fmpRoot.is-minimized .fmp-handle,
      #fmpRoot.is-minimized .fmp-queue-panel { display: none !important; }

      .fmp-brand {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        color: rgba(255, 255, 255, 0.88);
      }
      .fmp-grip { opacity: 0.58; font-size: 12px; letter-spacing: -1px; }
      #fmpRoot.is-pip .fmp-grip { display: none; }
      .fmp-src-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #22c55e;
        flex-shrink: 0;
      }
      .fmp-src-dot.is-yt { background: #ef4444; }
      .fmp-src-dot.is-cloud { background: #3b82f6; }
      .fmp-src-dot.is-preview { background: #a855f7; }

      .fmp-top-btns { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
      .fmp-tbtn {
        height: 22px;
        min-width: 22px;
        padding: 0 5px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: rgba(255, 255, 255, 0.8);
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background .14s, color .14s;
      }
      .fmp-tbtn:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
      .fmp-tbtn.is-active { background: rgba(34, 197, 94, 0.28); color: #86efac; }
      .fmp-tbtn.is-close:hover { background: rgba(239, 68, 68, 0.8); color: #fff; }

      .fmp-body {
        position: relative;
        z-index: 3;
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        padding: 10px 12px 11px;
        gap: 8px;
      }

      .fmp-stage {
        position: relative;
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 7px;
        overflow: hidden;
      }

      .fmp-cover-view {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        width: 100%;
        flex: 1;
        min-height: 0;
      }
      .fmp-art-box {
        position: relative;
        flex: 1;
        min-height: 48px;
        aspect-ratio: 1 / 1;
        max-height: 100%;
        max-width: 100%;
        border-radius: 13px;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        font-size: 30px;
        font-weight: 800;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.44);
        border: 1px solid rgba(255, 255, 255, 0.14);
        transition: transform .25s ease;
      }
      .fmp-art-box.is-playing { transform: scale(1.015); }
      .fmp-art-box img { width: 100%; height: 100%; object-fit: cover; display: block; }

      /* Invisible sizing placeholder; fmpEmbedHost tracks its exact rect via position:fixed */
      .fmp-video-slot {
        width: 100%;
        flex: 1;
        min-height: 118px;
        border-radius: 12px;
        background: rgba(0, 0, 0, 0.35);
      }
      .fmp-video-slot.is-strip {
        flex: 0 0 80px;
        min-height: 80px;
        height: 80px;
        background: transparent;
      }
      .fmp-video-slot.is-full {
        flex: 1;
        min-height: 152px;
        background: transparent;
      }

      .fmp-err-note {
        font-size: 11px;
        color: #fca5a5;
        text-align: center;
        background: rgba(239, 68, 68, 0.14);
        border: 1px solid rgba(239, 68, 68, 0.28);
        border-radius: 9px;
        padding: 5px 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .fmp-err-note a { color: #fff; font-weight: 700; text-decoration: underline; }

      .fmp-meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-shrink: 0;
      }
      .fmp-meta-text { min-width: 0; flex: 1; }
      .fmp-title {
        font-size: 13px;
        font-weight: 800;
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        color: #fff;
      }
      .fmp-artist {
        font-size: 11px;
        color: rgba(255, 255, 255, 0.72);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 1px;
      }
      .fmp-action-mini {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        border: 0;
        background: transparent;
        color: rgba(255, 255, 255, 0.82);
        font-size: 15px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .fmp-action-mini:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
      .fmp-action-mini.is-fav { color: #f43f5e; }
      .fmp-action-mini.is-save-pill {
        width: auto;
        border-radius: 999px;
        padding: 0 9px;
        height: 24px;
        font-size: 10.5px;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.14);
      }

      .fmp-seek-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .fmp-time {
        font-size: 10px;
        font-variant-numeric: tabular-nums;
        color: rgba(255, 255, 255, 0.72);
        min-width: 28px;
      }
      .fmp-time.is-end { text-align: right; }

      .fmp-range {
        -webkit-appearance: none;
        appearance: none;
        flex: 1;
        height: 4px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.24);
        outline: none;
        cursor: pointer;
        margin: 0;
      }
      .fmp-range::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 11px;
        height: 11px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
        cursor: pointer;
      }
      .fmp-range::-moz-range-thumb {
        width: 11px;
        height: 11px;
        border-radius: 50%;
        border: 0;
        background: #fff;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
        cursor: pointer;
      }

      .fmp-transport {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        flex-shrink: 0;
      }
      .fmp-transport.is-embedded-nav {
        justify-content: space-around;
      }
      .fmp-ctrl {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        border: 0;
        background: transparent;
        color: rgba(255, 255, 255, 0.86);
        font-size: 13px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background .14s, color .14s, transform .14s;
      }
      .fmp-ctrl:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
      .fmp-ctrl.is-active { color: #22c55e; }
      .fmp-ctrl.is-play {
        width: 34px;
        height: 34px;
        background: #fff;
        color: #111;
        font-size: 13px;
        font-weight: 800;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
      }
      .fmp-ctrl.is-play:hover { background: #f1f5f9; transform: scale(1.06); }

      .fmp-vol-row {
        display: flex;
        align-items: center;
        gap: 7px;
        flex-shrink: 0;
      }
      .fmp-vol-pct {
        font-size: 10px;
        font-variant-numeric: tabular-nums;
        color: rgba(255, 255, 255, 0.7);
        min-width: 29px;
        text-align: right;
      }

      /* Minimized Pill */
      .fmp-pill {
        display: none;
        position: relative;
        z-index: 4;
        width: 100%;
        height: 100%;
        padding: 0 10px 0 8px;
        align-items: center;
        gap: 9px;
        cursor: grab;
        touch-action: none;
      }
      #fmpRoot.is-minimized .fmp-pill { display: flex; }
      .fmp-pill-art {
        width: 46px;
        height: 46px;
        border-radius: 50%;
        overflow: hidden;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 800;
        font-size: 14px;
        border: 1.5px solid rgba(255, 255, 255, 0.28);
      }
      .fmp-pill-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .fmp-pill-info { flex: 1; min-width: 0; }
      .fmp-pill-title { font-size: 12px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .fmp-pill-sub { font-size: 10.5px; color: rgba(255, 255, 255, 0.68); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .fmp-pill-btns { display: flex; align-items: center; gap: 2px; flex-shrink: 0; }

      /* Queue drawer */
      .fmp-queue-panel {
        position: absolute;
        inset: 32px 0 0 0;
        z-index: 6;
        background: rgba(15, 15, 20, 0.96);
        backdrop-filter: blur(18px);
        display: flex;
        flex-direction: column;
        padding: 10px 12px;
        gap: 6px;
      }
      .fmp-queue-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: rgba(255, 255, 255, 0.72);
      }
      .fmp-queue-list {
        flex: 1;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .fmp-qitem {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 8px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.06);
        cursor: pointer;
        font-size: 11.5px;
      }
      .fmp-qitem:hover { background: rgba(255, 255, 255, 0.12); }
      .fmp-qitem.is-cur { background: rgba(34, 197, 94, 0.22); font-weight: 700; }

      #fmpRoot.is-compact .fmp-hide-compact { display: none !important; }
      #fmpRoot.is-compact .fmp-body { padding: 8px 10px 9px; gap: 6px; }
      #fmpRoot.is-compact .fmp-ctrl.is-play { width: 30px; height: 30px; }

      .fmp-handle {
        position: absolute;
        width: 16px;
        height: 16px;
        z-index: 8;
        touch-action: none;
      }
      .fmp-handle.is-tl { top: 0; left: 0; cursor: nwse-resize; }
      .fmp-handle.is-tr { top: 0; right: 0; cursor: nesw-resize; }
      .fmp-handle.is-bl { bottom: 0; left: 0; cursor: nesw-resize; }
      .fmp-handle.is-br { bottom: 0; right: 0; cursor: nwse-resize; }
      .fmp-handle.is-br::after {
        content: "";
        position: absolute;
        right: 4px;
        bottom: 4px;
        width: 8px;
        height: 8px;
        border-right: 2px solid rgba(255, 255, 255, 0.55);
        border-bottom: 2px solid rgba(255, 255, 255, 0.55);
        border-bottom-right-radius: 3px;
      }
      .fmp-handle.is-tl::after {
        content: "";
        position: absolute;
        left: 4px;
        top: 4px;
        width: 7px;
        height: 7px;
        border-left: 2px solid rgba(255, 255, 255, 0.38);
        border-top: 2px solid rgba(255, 255, 255, 0.38);
        border-top-left-radius: 3px;
        opacity: 0;
        transition: opacity .16s;
      }
      #fmpRoot:hover .fmp-handle.is-tl::after { opacity: 1; }

      .fmp-docked-banner {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 12px 14px;
        border-radius: 14px;
        border: 1px dashed var(--line, rgba(127, 127, 127, 0.32));
        background: rgba(127, 127, 127, 0.08);
        flex-wrap: wrap;
      }
      .fmp-docked-banner img {
        width: 48px;
        height: 48px;
        border-radius: 10px;
        object-fit: cover;
        flex-shrink: 0;
      }
    `;
    document.head.appendChild(style);
  }

  // --------------------------------------------------------------------------
  // DOM CREATION
  // --------------------------------------------------------------------------
  function ensureMiniPlayerDom() {
    injectMiniPlayerStyles();
    if (fmpRootEl) return;

    // Clear any stale elements from older versions
    document.getElementById('fmpRoot')?.remove();
    document.getElementById('fmpShield')?.remove();
    document.getElementById('fmpAudioSink')?.remove();

    fmpShieldEl = document.createElement('div');
    fmpShieldEl.id = 'fmpShield';
    document.body.appendChild(fmpShieldEl);

    fmpAudioSinkEl = document.createElement('div');
    fmpAudioSinkEl.id = 'fmpAudioSink';
    fmpEmbedHostEl = document.createElement('div');
    fmpEmbedHostEl.id = 'fmpEmbedHost';
    fmpEmbedHostEl.hidden = true;
    fmpAudioSinkEl.appendChild(fmpEmbedHostEl);
    document.body.appendChild(fmpAudioSinkEl);

    fmpRootEl = document.createElement('aside');
    fmpRootEl.id = 'fmpRoot';
    fmpRootEl.setAttribute('aria-label', 'RavePlays Mini Player');
    fmpRootEl.setAttribute('tabindex', '-1');
    fmpRootEl.innerHTML = `
      <div class="fmp-bg-blur" id="fmpBgBlur"></div>
      <div class="fmp-bg-scrim"></div>

      <div class="fmp-topbar" id="fmpTopbar" title="Drag to move · Double-click to minimize">
        <div class="fmp-brand">
          <span class="fmp-grip">⋮⋮</span>
          <span class="fmp-src-dot" id="fmpSrcDot"></span>
          <span id="fmpSrcLabel">RAVEPLAYS</span>
        </div>
        <div class="fmp-top-btns">
          <button type="button" class="fmp-tbtn" id="fmpViewToggleBtn" title="Switch view" hidden>Video</button>
          <button type="button" class="fmp-tbtn" id="fmpPipBtn" title="Float over all browser tabs & apps" hidden>⧉</button>
          <button type="button" class="fmp-tbtn" id="fmpLockBtn" title="Toggle 1:1 square lock">⊡</button>
          <button type="button" class="fmp-tbtn" id="fmpDockBtn" title="Dock back to Music page">↙</button>
          <button type="button" class="fmp-tbtn" id="fmpMinBtn" title="Minimize to pill">—</button>
          <button type="button" class="fmp-tbtn is-close" id="fmpCloseBtn" title="Stop & close">×</button>
        </div>
      </div>

      <div class="fmp-body">
        <div class="fmp-stage">
          <div class="fmp-cover-view" id="fmpCoverView">
            <div class="fmp-art-box" id="fmpArtBox"><span>♪</span></div>
          </div>
          <div class="fmp-video-slot" id="fmpVideoSlot" hidden></div>
          <div class="fmp-err-note" id="fmpErrNote" hidden></div>
        </div>

        <div class="fmp-meta-row" id="fmpMetaRow">
          <div class="fmp-meta-text">
            <div class="fmp-title" id="fmpTitle">Not playing</div>
            <div class="fmp-artist" id="fmpArtist">—</div>
          </div>
          <button type="button" class="fmp-action-mini" id="fmpFavBtn" title="Favorite">♡</button>
        </div>

        <div class="fmp-seek-wrap" id="fmpSeekWrap">
          <span class="fmp-time" id="fmpCurTime">0:00</span>
          <input type="range" class="fmp-range" id="fmpSeek" min="0" max="100" step="0.1" value="0" aria-label="Seek">
          <span class="fmp-time is-end" id="fmpDurTime">0:00</span>
        </div>

        <div class="fmp-transport" id="fmpTransport">
          <button type="button" class="fmp-ctrl fmp-hide-compact" id="fmpShuffleBtn" title="Shuffle">⇄</button>
          <button type="button" class="fmp-ctrl" id="fmpPrevBtn" title="Previous">⏮</button>
          <button type="button" class="fmp-ctrl is-play" id="fmpPlayBtn" title="Play / Pause">▶</button>
          <button type="button" class="fmp-ctrl" id="fmpNextBtn" title="Next">⏭</button>
          <button type="button" class="fmp-ctrl fmp-hide-compact" id="fmpRepeatBtn" title="Repeat">↻</button>
          <button type="button" class="fmp-ctrl" id="fmpQueueBtn" title="Queue">≡</button>
        </div>

        <div class="fmp-vol-row" id="fmpVolRow">
          <button type="button" class="fmp-ctrl" id="fmpMuteBtn" title="Mute / Unmute" style="width:24px;height:24px;font-size:13px">🔊</button>
          <input type="range" class="fmp-range" id="fmpVolSlider" min="0" max="100" step="1" value="80" aria-label="Volume">
          <span class="fmp-vol-pct" id="fmpVolPct">80%</span>
        </div>
      </div>

      <div class="fmp-pill" id="fmpPill">
        <div class="fmp-pill-art" id="fmpPillArt">♪</div>
        <div class="fmp-pill-info">
          <div class="fmp-pill-title" id="fmpPillTitle">—</div>
          <div class="fmp-pill-sub" id="fmpPillSub">—</div>
        </div>
        <div class="fmp-pill-btns">
          <button type="button" class="fmp-tbtn" id="fmpPillPlayBtn" title="Play / Pause">▶</button>
          <button type="button" class="fmp-tbtn" id="fmpPillNextBtn" title="Next">⏭</button>
          <button type="button" class="fmp-tbtn" id="fmpPillExpandBtn" title="Expand">⤢</button>
          <button type="button" class="fmp-tbtn is-close" id="fmpPillCloseBtn" title="Close">×</button>
        </div>
      </div>

      <div class="fmp-queue-panel" id="fmpQueuePanel" hidden>
        <div class="fmp-queue-head">
          <span id="fmpQueueTitle">Queue</span>
          <button type="button" class="fmp-tbtn" id="fmpQueueCloseBtn">Close ×</button>
        </div>
        <div class="fmp-queue-list" id="fmpQueueList"></div>
      </div>

      <div class="fmp-handle is-tl" data-fmp-resize="tl" title="Drag to resize"></div>
      <div class="fmp-handle is-tr" data-fmp-resize="tr" title="Drag to resize"></div>
      <div class="fmp-handle is-bl" data-fmp-resize="bl" title="Drag to resize"></div>
      <div class="fmp-handle is-br" data-fmp-resize="br" title="Drag to resize"></div>
    `;
    document.body.appendChild(fmpRootEl);

    wireMiniPlayerEvents();
    applyBoxGeometry();
  }

  function paintSliderFill(inputEl, pct, activeColor = '#22c55e') {
    const p = clamp(pct, 0, 100);
    inputEl.style.background = `linear-gradient(to right, ${activeColor} 0%, ${activeColor} ${p}%, rgba(255,255,255,0.22) ${p}%, rgba(255,255,255,0.22) 100%)`;
  }

  function applyBoxGeometry() {
    if (!fmpRootEl) return;
    if (pipWindow && !pipWindow.closed) {
      fmpRootEl.classList.add('is-pip');
      fmpRootEl.classList.remove('is-minimized', 'is-compact');
      syncEmbedOverlayPosition();
      return;
    }
    fmpRootEl.classList.remove('is-pip');
    clampBounds();
    fmpRootEl.classList.toggle('is-minimized', fmpState.minimized);
    fmpRootEl.classList.toggle('is-compact', !fmpState.minimized && prefs.width < 275);
    fmpRootEl.style.left = `${Math.round(prefs.left)}px`;
    fmpRootEl.style.top = `${Math.round(prefs.top)}px`;
    if (!fmpState.minimized) {
      fmpRootEl.style.width = `${Math.round(prefs.width)}px`;
      fmpRootEl.style.height = `${Math.round(prefs.height)}px`;
    }
    syncEmbedOverlayPosition();
  }

  // Positions the iframe overlay over #fmpVideoSlot without ever re-parenting/reloading YouTube!
  function syncEmbedOverlayPosition() {
    if (!fmpEmbedHostEl || !fmpRootEl) return;
    const t = fmpState.track;
    const inPip = Boolean(pipWindow && !pipWindow.closed);

    if (!fmpState.open || !t || (t.source !== 'youtube' && t.source !== 'spotify')) {
      fmpEmbedHostEl.hidden = true;
      fmpEmbedHostEl.className = '';
      if (fmpAudioSinkEl && fmpEmbedHostEl.parentNode !== fmpAudioSinkEl) {
        fmpAudioSinkEl.appendChild(fmpEmbedHostEl);
      }
      return;
    }

    const slot = q('#fmpVideoSlot');

    // Embedded track inside PiP window: render inside slot
    if (inPip && t.source === 'spotify') {
      if (slot && !slot.hidden && !fmpState.queueOpen) {
        fmpEmbedHostEl.hidden = false;
        fmpEmbedHostEl.className = 'is-inline-pip is-embed-strip';
        if (fmpEmbedHostEl.parentNode !== slot) slot.appendChild(fmpEmbedHostEl);
      } else {
        fmpEmbedHostEl.hidden = true;
      }
      return;
    }

    // Always keep YouTube iframe anchored inside main document so switching tabs / PiP never reloads audio
    if (fmpAudioSinkEl && fmpEmbedHostEl.parentNode !== fmpAudioSinkEl) {
      fmpAudioSinkEl.appendChild(fmpEmbedHostEl);
    }

    const showVideoBox = !inPip
      && !fmpState.minimized
      && !fmpState.queueOpen
      && slot
      && !slot.hidden
      && (t.source === 'spotify' || prefs.ytView === 'video' || !fmpState.ytControlReady);

    if (!showVideoBox) {
      fmpEmbedHostEl.hidden = false;
      fmpEmbedHostEl.className = 'is-bg-audio';
      return;
    }

    const rect = slot.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) {
      fmpEmbedHostEl.hidden = false;
      fmpEmbedHostEl.className = 'is-bg-audio';
      return;
    }

    fmpEmbedHostEl.hidden = false;
    fmpEmbedHostEl.className = t.source === 'spotify' ? 'is-embed-strip' : '';
    fmpEmbedHostEl.style.left = `${Math.round(rect.left)}px`;
    fmpEmbedHostEl.style.top = `${Math.round(rect.top)}px`;
    fmpEmbedHostEl.style.width = `${Math.round(rect.width)}px`;
    fmpEmbedHostEl.style.height = `${Math.round(rect.height)}px`;
  }

  function scheduleOverlayResync() {
    syncEmbedOverlayPosition();
    requestAnimationFrame(syncEmbedOverlayPosition);
    setTimeout(syncEmbedOverlayPosition, 190);
  }

  // --------------------------------------------------------------------------
  // DOCUMENT PICTURE-IN-PICTURE (Always-on-top across browser tabs & apps!)
  // --------------------------------------------------------------------------
  function restoreFromPiP() {
    if (!fmpRootEl) return;
    pipWindow = null;
    if (!document.body.contains(fmpRootEl)) document.body.appendChild(fmpRootEl);
    if (fmpAudioSinkEl && fmpEmbedHostEl && fmpEmbedHostEl.parentNode !== fmpAudioSinkEl) {
      fmpAudioSinkEl.appendChild(fmpEmbedHostEl);
    }
    fmpRootEl.classList.remove('is-pip');
    if (fmpState.open) fmpRootEl.classList.add('fmp-visible');
    applyBoxGeometry();
    syncMiniPlayerUI();
    scheduleOverlayResync();
  }

  async function toggleDocPiP() {
    if (!hasDocPiP()) {
      toast('Use Chrome, Edge, or Brave to pop out across browser tabs');
      return;
    }
    if (pipWindow && !pipWindow.closed) {
      pipWindow.close(); // triggers pagehide -> restoreFromPiP()
      return;
    }
    if (!fmpState.open) return;

    try {
      const win = await window.documentPictureInPicture.requestWindow({
        width: clamp(Math.round(prefs.width), 260, 480),
        height: clamp(Math.round(prefs.height), 260, 480)
      });
      pipWindow = win;

      // Clone styles into PiP window
      const mainStyle = document.getElementById('formaMiniPlayerStyles');
      if (mainStyle) {
        const cloned = win.document.createElement('style');
        cloned.textContent = mainStyle.textContent;
        win.document.head.appendChild(cloned);
      }
      const baseStyle = win.document.createElement('style');
      baseStyle.textContent = `
        html, body {
          margin: 0; padding: 0; width: 100%; height: 100%;
          overflow: hidden; background: #141418;
          font-family: ${getComputedStyle(document.body).fontFamily};
        }
      `;
      win.document.head.appendChild(baseStyle);
      win.document.title = fmpState.track ? `RavePlays — ${fmpState.track.title}` : 'RavePlays';

      fmpState.minimized = false;
      fmpState.queueOpen = false;
      fmpRootEl.classList.add('is-pip');
      win.document.body.appendChild(fmpRootEl);

      win.addEventListener('pagehide', restoreFromPiP, { once: true });
      syncMiniPlayerUI();
      syncEmbedOverlayPosition();
    } catch (err) {
      pipWindow = null;
      toast('Could not open pop-out window: ' + (err?.message || 'blocked'));
    }
  }

  // --------------------------------------------------------------------------
  // DRAG + 4-CORNER RESIZE (main tab)
  // --------------------------------------------------------------------------
  function startDrag(e) {
    if (pipWindow && !pipWindow.closed) return;
    if (e.target.closest('button, a, input, select')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!fmpRootEl || !fmpShieldEl) return;

    isInteracting = true;
    fmpRootEl.classList.add('is-interacting');
    fmpShieldEl.style.cursor = 'grabbing';
    fmpShieldEl.classList.add('is-active');

    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = prefs.left;
    const startTop = prefs.top;

    const onMove = ev => {
      const visW = fmpState.minimized ? Math.min(288, window.innerWidth - PAD * 2) : prefs.width;
      const visH = fmpState.minimized ? 66 : prefs.height;
      prefs.left = clamp(startLeft + (ev.clientX - startX), PAD, Math.max(PAD, window.innerWidth - visW - PAD));
      prefs.top = clamp(startTop + (ev.clientY - startY), PAD, Math.max(PAD, window.innerHeight - visH - PAD));
      fmpRootEl.style.left = `${Math.round(prefs.left)}px`;
      fmpRootEl.style.top = `${Math.round(prefs.top)}px`;
      syncEmbedOverlayPosition();
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      isInteracting = false;
      fmpRootEl.classList.remove('is-interacting');
      fmpShieldEl.classList.remove('is-active');
      savePrefs();
      syncEmbedOverlayPosition();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function startResize(e, corner) {
    if (pipWindow && !pipWindow.closed) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (!fmpRootEl || !fmpShieldEl) return;

    isInteracting = true;
    fmpRootEl.classList.add('is-interacting');
    fmpShieldEl.style.cursor = (corner === 'tl' || corner === 'br') ? 'nwse-resize' : 'nesw-resize';
    fmpShieldEl.classList.add('is-active');

    const startX = e.clientX;
    const startY = e.clientY;
    const startL = prefs.left;
    const startT = prefs.top;
    const startW = prefs.width;
    const startH = prefs.height;
    const rightEdge = startL + startW;
    const bottomEdge = startT + startH;

    const onMove = ev => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let newL = startL, newT = startT, newW = startW, newH = startH;
      const maxAbsW = Math.min(MAX_SIZE, window.innerWidth - PAD * 2);
      const maxAbsH = Math.min(MAX_SIZE, window.innerHeight - PAD * 2);

      if (prefs.squareLock) {
        const useX = Math.abs(dx) >= Math.abs(dy);
        let size = startW;
        if (corner === 'br') {
          size = clamp(useX ? startW + dx : startH + dy, MIN_SIZE, Math.min(maxAbsW, maxAbsH, window.innerWidth - startL - PAD, window.innerHeight - startT - PAD));
          newW = newH = size;
        } else if (corner === 'bl') {
          size = clamp(useX ? startW - dx : startH + dy, MIN_SIZE, Math.min(maxAbsW, maxAbsH, rightEdge - PAD, window.innerHeight - startT - PAD));
          newW = newH = size;
          newL = rightEdge - size;
        } else if (corner === 'tr') {
          size = clamp(useX ? startW + dx : startH - dy, MIN_SIZE, Math.min(maxAbsW, maxAbsH, window.innerWidth - startL - PAD, bottomEdge - PAD));
          newW = newH = size;
          newT = bottomEdge - size;
        } else {
          size = clamp(useX ? startW - dx : startH - dy, MIN_SIZE, Math.min(maxAbsW, maxAbsH, rightEdge - PAD, bottomEdge - PAD));
          newW = newH = size;
          newL = rightEdge - size;
          newT = bottomEdge - size;
        }
      } else {
        if (corner === 'br' || corner === 'tr') {
          newW = clamp(startW + dx, MIN_SIZE, Math.min(maxAbsW, window.innerWidth - startL - PAD));
        } else {
          newW = clamp(startW - dx, MIN_SIZE, Math.min(maxAbsW, rightEdge - PAD));
          newL = rightEdge - newW;
        }
        if (corner === 'br' || corner === 'bl') {
          newH = clamp(startH + dy, MIN_SIZE, Math.min(maxAbsH, window.innerHeight - startT - PAD));
        } else {
          newH = clamp(startH - dy, MIN_SIZE, Math.min(maxAbsH, bottomEdge - PAD));
          newT = bottomEdge - newH;
        }
      }

      prefs.left = newL;
      prefs.top = newT;
      prefs.width = newW;
      prefs.height = newH;
      fmpRootEl.style.left = `${Math.round(newL)}px`;
      fmpRootEl.style.top = `${Math.round(newT)}px`;
      fmpRootEl.style.width = `${Math.round(newW)}px`;
      fmpRootEl.style.height = `${Math.round(newH)}px`;
      fmpRootEl.classList.toggle('is-compact', newW < 275);
      syncEmbedOverlayPosition();
    };

    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      isInteracting = false;
      fmpRootEl.classList.remove('is-interacting');
      fmpShieldEl.classList.remove('is-active');
      savePrefs();
      syncEmbedOverlayPosition();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  // --------------------------------------------------------------------------
  // YOUTUBE IFRAME API (controls:0 = ZERO duplicate play/pause or duration bar)
  // --------------------------------------------------------------------------
  function loadYtIframeApi() {
    if (window.YT && typeof window.YT.Player === 'function') return Promise.resolve(true);
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise(resolve => {
      let done = false;
      const finish = ok => { if (!done) { done = true; resolve(ok); } };
      const timer = setTimeout(() => finish(false), 4500);
      const prevCb = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        if (typeof prevCb === 'function') { try { prevCb(); } catch { } }
        finish(true);
      };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => { clearTimeout(timer); finish(false); };
      document.head.appendChild(tag);
    });
    return ytApiPromise;
  }

  function stopYtPoller() {
    if (ytPollTimer) { clearInterval(ytPollTimer); ytPollTimer = null; }
  }

  function startYtPoller() {
    stopYtPoller();
    ytPollTimer = setInterval(() => {
      if (!ytPlayer || !ytReady || activeEmbedKind !== 'youtube' || isSeeking) return;
      try {
        fmpState.currentTime = Number(ytPlayer.getCurrentTime()) || 0;
        fmpState.duration = Number(ytPlayer.getDuration()) || 0;
        syncProgressUI();
      } catch { }
    }, 300);
  }

  function destroyYtPlayer() {
    stopYtPoller();
    if (ytPlayer) {
      try { ytPlayer.destroy(); } catch { }
      ytPlayer = null;
    }
    ytReady = false;
    fmpState.ytControlReady = false;
  }

  function mountFallbackYtIframe(videoId) {
    if (!fmpEmbedHostEl) return;
    destroyYtPlayer();
    fmpState.ytApiUnsupported = true;
    fmpState.ytControlReady = false;
    fmpEmbedHostEl.innerHTML = `<iframe title="RavePlays player" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&controls=1&rel=0" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
    activeEmbedKind = 'youtube';
    syncMiniPlayerUI();
    scheduleOverlayResync();
  }

  async function loadYouTubeEmbed(videoId, sid) {
    if (!fmpEmbedHostEl || !/^[A-Za-z0-9_-]{6,16}$/.test(videoId || '')) return;
    fmpState.ytErrorText = '';
    fmpState.currentTime = 0;
    fmpState.duration = 0;

    if (!canUseYtJsApi()) {
      mountFallbackYtIframe(videoId);
      return;
    }

    if (ytPlayer && ytReady && activeEmbedKind === 'youtube') {
      try {
        ytPlayer.loadVideoById(videoId);
        applyVolumeToActiveSource();
        syncMiniPlayerUI();
        scheduleOverlayResync();
        return;
      } catch {
        destroyYtPlayer();
      }
    }

    const ok = await loadYtIframeApi();
    if (sid !== activeSessionId) return;
    if (!ok || !window.YT?.Player) {
      mountFallbackYtIframe(videoId);
      return;
    }

    fmpState.ytApiUnsupported = false;
    if (fmpAudioSinkEl && fmpEmbedHostEl.parentNode !== fmpAudioSinkEl) {
      fmpAudioSinkEl.appendChild(fmpEmbedHostEl);
    }
    fmpEmbedHostEl.innerHTML = `<div id="fmpYtTarget"></div>`;
    activeEmbedKind = 'youtube';

    ytPlayer = new window.YT.Player('fmpYtTarget', {
      host: 'https://www.youtube-nocookie.com',
      videoId,
      playerVars: {
        autoplay: 1,
        controls: 0,       // Hide YouTube's built-in Play/Pause, duration, and volume bar!
        disablekb: 1,
        fs: 0,
        iv_load_policy: 3,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        origin: location.origin
      },
      events: {
        onReady: () => {
          if (sid !== activeSessionId) return;
          ytReady = true;
          fmpState.ytControlReady = true;
          applyVolumeToActiveSource();
          try { ytPlayer.playVideo(); } catch { }
          startYtPoller();
          syncMiniPlayerUI();
          scheduleOverlayResync();
        },
        onStateChange: ev => {
          if (ev.data === 1) {
            fmpState.isPlaying = true;
            startYtPoller();
          } else if (ev.data === 2 || ev.data === -1 || ev.data === 5) {
            fmpState.isPlaying = false;
            stopYtPoller();
          } else if (ev.data === 0) {
            fmpState.isPlaying = false;
            stopYtPoller();
            handleTrackEnded();
          }
          syncTransportIcons();
          syncMediaSession();
        },
        onError: ev => {
          const code = Number(ev.data);
          fmpState.ytErrorText = (code === 101 || code === 150)
            ? 'This video blocks embedded playback.'
            : (code === 153 ? 'YouTube player blocked origin.' : `Playback error (${code}).`);
          syncMiniPlayerUI();
        }
      }
    });
  }

  function loadEmbeddedAudioPlayer(url) {
    if (!fmpEmbedHostEl) return;
    destroyYtPlayer();
    const em = typeof getEmbed === 'function' ? getEmbed(url) : null;
    if (!em || em.kind !== 'spotify') return;
    fmpState.ytControlReady = false;
    fmpState.ytApiUnsupported = false;
    fmpState.ytErrorText = '';
    activeEmbedKind = 'spotify';
    fmpEmbedHostEl.innerHTML = `<iframe title="RavePlays player" src="${em.src}?utm_source=generator" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>`;
  }

  function clearEmbedHost() {
    destroyYtPlayer();
    if (fmpEmbedHostEl) {
      fmpEmbedHostEl.innerHTML = '';
      fmpEmbedHostEl.hidden = true;
      fmpEmbedHostEl.className = '';
      if (fmpAudioSinkEl && fmpEmbedHostEl.parentNode !== fmpAudioSinkEl) {
        fmpAudioSinkEl.appendChild(fmpEmbedHostEl);
      }
    }
    activeEmbedKind = '';
  }

  // --------------------------------------------------------------------------
  // SHARED HTML AUDIO + MEDIA SESSION
  // --------------------------------------------------------------------------
  fmpAudio.addEventListener('loadedmetadata', () => {
    if (fmpState.track && (fmpState.track.source === 'cloud' || fmpState.track.source === 'preview')) {
      fmpState.duration = Number(fmpAudio.duration) || 0;
      syncProgressUI();
    }
  });
  fmpAudio.addEventListener('timeupdate', () => {
    if (!isSeeking && fmpState.track && (fmpState.track.source === 'cloud' || fmpState.track.source === 'preview')) {
      fmpState.currentTime = Number(fmpAudio.currentTime) || 0;
      fmpState.duration = Number(fmpAudio.duration) || fmpState.duration;
      syncProgressUI();
    }
  });
  fmpAudio.addEventListener('play', () => { fmpState.isPlaying = true; syncTransportIcons(); syncMediaSession(); });
  fmpAudio.addEventListener('pause', () => { fmpState.isPlaying = false; syncTransportIcons(); syncMediaSession(); });
  fmpAudio.addEventListener('ended', () => { fmpState.isPlaying = false; handleTrackEnded(); });

  function syncMediaSession() {
    try {
      if (!('mediaSession' in navigator) || !fmpState.track) return;
      const t = fmpState.track;
      const artUrl = safeImgUrl(t.cover || '');
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: t.artist,
        album: t.album || 'RavePlays',
        artwork: artUrl ? [{ src: artUrl, sizes: '512x512' }] : []
      });
      navigator.mediaSession.playbackState = fmpState.isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', togglePlayPause);
      navigator.mediaSession.setActionHandler('pause', togglePlayPause);
      navigator.mediaSession.setActionHandler('previoustrack', () => stepAnyQueue(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => stepAnyQueue(1));
    } catch { }
  }

  function applyVolumeToActiveSource() {
    const vol = clamp(prefs.volume, 0, 1);
    fmpAudio.volume = prefs.muted ? 0 : vol;
    fmpAudio.muted = Boolean(prefs.muted);

    if (ytPlayer && ytReady && activeEmbedKind === 'youtube') {
      try {
        ytPlayer.setVolume(Math.round(vol * 100));
        if (prefs.muted || vol === 0) ytPlayer.mute();
        else ytPlayer.unMute();
      } catch { }
    }
    syncVolumeUI();
  }

  // --------------------------------------------------------------------------
  // PLAYBACK LAUNCHER + QUEUE / REPEAT / SHUFFLE
  // --------------------------------------------------------------------------
  function getActiveQueueItems() {
    if (Array.isArray(fmpState.customQueue) && fmpState.customQueue.length) {
      return fmpState.customQueue;
    }
    const uids = (Array.isArray(playQueue) && playQueue.length)
      ? playQueue
      : (typeof getFilteredSortedTracks === 'function' ? getFilteredSortedTracks().map(t => t.uid) : []);
    return uids.map(u => (typeof findUnifiedTrack === 'function' ? findUnifiedTrack(u) : null)).filter(Boolean);
  }

  function stepAnyQueue(delta) {
    const list = getActiveQueueItems();
    if (!list.length) { toast('No other songs in queue'); return; }
    const curId = fmpState.track?.uid;
    let idx = list.findIndex(item => item.uid === curId);

    if (delta > 0 && prefs.shuffle && list.length > 1) {
      let nextIdx = idx;
      while (nextIdx === idx) nextIdx = Math.floor(Math.random() * list.length);
      idx = nextIdx;
    } else {
      idx = (idx === -1) ? 0 : (idx + delta + list.length) % list.length;
    }

    const chosen = list[idx];
    if (!chosen) return;
    if (chosen.kind === 'artist-yt' || chosen.kind === 'artist-preview') {
      openMiniPlayer(chosen, fmpState.customQueue);
    } else if (typeof playUnifiedTrack === 'function') {
      playUnifiedTrack(chosen, true);
    }
  }

  function handleTrackEnded() {
    const t = fmpState.track;
    if (!t) return;
    if (prefs.repeatMode === 'one') {
      if (t.source === 'cloud' || t.source === 'preview') {
        fmpAudio.currentTime = 0;
        fmpAudio.play().catch(() => { });
      } else if (ytPlayer && ytReady) {
        try { ytPlayer.seekTo(0, true); ytPlayer.playVideo(); } catch { }
      }
      return;
    }
    const list = getActiveQueueItems();
    const curIdx = list.findIndex(x => x.uid === t.uid);
    if (prefs.repeatMode === 'all' || prefs.shuffle || (curIdx >= 0 && curIdx < list.length - 1)) {
      stepAnyQueue(1);
    } else {
      syncTransportIcons();
    }
  }

  function togglePlayPause() {
    const t = fmpState.track;
    if (!t) return;
    if (t.source === 'cloud' || t.source === 'preview') {
      if (fmpAudio.paused) fmpAudio.play().catch(() => toast('Press play to resume'));
      else fmpAudio.pause();
    } else if (t.source === 'youtube' && ytPlayer && ytReady) {
      try {
        if (fmpState.isPlaying) ytPlayer.pauseVideo();
        else ytPlayer.playVideo();
      } catch { }
    } else {
      toast('Use the Play button inside the embedded player');
    }
  }

  function usesCustomControls() {
    const t = fmpState.track;
    if (!t) return true;
    if (t.source === 'cloud' || t.source === 'preview') return true;
    if (t.source === 'youtube' && !fmpState.ytApiUnsupported) return true;
    return false;
  }

  async function openMiniPlayer(trackObj, customQueue = null) {
    ensureMiniPlayerDom();
    const sid = ++activeSessionId;

    document.getElementById('ahEmbedSlot')?.replaceChildren();

    fmpState.open = true;
    fmpState.track = trackObj;
    fmpState.customQueue = Array.isArray(customQueue) ? customQueue : null;
    fmpState.currentTime = 0;
    fmpState.duration = 0;
    fmpState.isPlaying = false;
    fmpState.ytErrorText = '';
    fmpState.ytControlReady = false;

    fmpRootEl.classList.add('fmp-visible');
    if (pipWindow && !pipWindow.closed) {
      pipWindow.document.title = `RavePlays — ${trackObj.title}`;
    }
    applyBoxGeometry();

    try { fmpAudio.pause(); fmpAudio.src = ''; } catch { }

    if (trackObj.source === 'youtube') {
      syncMiniPlayerUI();
      await loadYouTubeEmbed(trackObj.videoId, sid);
    } else if (trackObj.source === 'spotify') {
      loadEmbeddedAudioPlayer(trackObj.url);
      syncMiniPlayerUI();
      scheduleOverlayResync();
    } else if (trackObj.source === 'preview') {
      clearEmbedHost();
      fmpAudio.src = trackObj.previewUrl;
      applyVolumeToActiveSource();
      fmpAudio.play().catch(() => toast('Press Play to start preview'));
      syncMiniPlayerUI();
    } else if (trackObj.source === 'cloud') {
      clearEmbedHost();
      syncMiniPlayerUI();
      if (!cloudClient || !cloudUser) { toast('Sign in to play cloud audio'); return; }
      const { data, error } = await cloudClient.storage.from('forma-audio').createSignedUrl(trackObj.rawTrack.storage_path, 3600);
      if (sid !== activeSessionId) return;
      if (error) { toast('Could not open audio: ' + error.message); return; }
      fmpAudio.src = data.signedUrl;
      applyVolumeToActiveSource();
      fmpAudio.play().catch(() => { });
      syncMiniPlayerUI();
    }

    syncMediaSession();
    renderMusicPagePlaceholder();
    renderQueuePanel();
  }

  function closeMiniPlayer() {
    activeSessionId++;
    try { fmpAudio.pause(); fmpAudio.src = ''; } catch { }
    clearEmbedHost();
    fmpState.open = false;
    fmpState.minimized = false;
    fmpState.queueOpen = false;
    fmpState.track = null;
    fmpState.isPlaying = false;
    if (pipWindow && !pipWindow.closed) {
      try { pipWindow.close(); } catch { }
    }
    if (fmpRootEl) fmpRootEl.classList.remove('fmp-visible', 'is-minimized', 'is-pip');
    currentTrackUid = null;
    const mp = $('#musicPlayer');
    if (mp) { mp.className = 'empty'; mp.textContent = 'Select a song to play.'; }
    if ($('#playerSource')) $('#playerSource').textContent = 'Ready';
    if (typeof renderMusicBody === 'function') renderMusicBody();
  }

  function dockToMusicPage() {
    const t = fmpState.track;
    if (!t) return;
    bypassMiniPlayer = true;
    const savedTrack = { ...t };
    activeSessionId++;
    try { fmpAudio.pause(); fmpAudio.src = ''; } catch { }
    clearEmbedHost();
    fmpState.open = false;
    fmpState.minimized = false;
    if (pipWindow && !pipWindow.closed) { try { pipWindow.close(); } catch { } }
    if (fmpRootEl) fmpRootEl.classList.remove('fmp-visible', 'is-minimized', 'is-pip');
    if (typeof showPage === 'function') showPage('music');
    if (savedTrack.kind === 'cloud' && savedTrack.rawTrack) {
      origPlayCloud(savedTrack.rawTrack, savedTrack.rawUnified || null);
    } else if (savedTrack.url) {
      origPlayLink({ url: savedTrack.url, name: savedTrack.title, artist: savedTrack.artist, uid: savedTrack.uid });
    }
    bypassMiniPlayer = false;
  }

  function renderMusicPagePlaceholder() {
    const mp = $('#musicPlayer');
    const t = fmpState.track;
    if (!mp || !fmpState.open || !t) return;
    if ($('#playerSource')) $('#playerSource').textContent = 'RavePlays · Floating Mini-Player';
    mp.className = '';
    const art = safeImgUrl(t.cover || '');
    mp.innerHTML = `
      <div class="fmp-docked-banner">
        ${art ? `<img src="${escapeHTML(art)}" alt="">` : ''}
        <div style="flex:1;min-width:140px">
          <div style="font-size:13.5px;font-weight:800">${escapeHTML(t.title)}</div>
          <div style="font-size:12px;opacity:.7">${escapeHTML(t.artist)} · Playing in RavePlays</div>
        </div>
        <button type="button" class="ml-pill-btn is-primary" id="fmpRefocusBtn">Show popup</button>
        <button type="button" class="ml-pill-btn" id="fmpRedockBtn">Dock here</button>
        <button type="button" class="ml-pill-btn" id="fmpStopBannerBtn">Stop</button>
      </div>`;
    $('#fmpRefocusBtn').onclick = () => {
      fmpState.minimized = false;
      applyBoxGeometry();
      syncMiniPlayerUI();
      scheduleOverlayResync();
    };
    $('#fmpRedockBtn').onclick = dockToMusicPage;
    $('#fmpStopBannerBtn').onclick = closeMiniPlayer;
  }

  // --------------------------------------------------------------------------
  // TARGETED UI SYNC (strictly ONE play/pause & duration control per track)
  // --------------------------------------------------------------------------
  function syncVolumeUI() {
    const volRow = q('#fmpVolRow');
    const slider = q('#fmpVolSlider');
    const pctEl = q('#fmpVolPct');
    const muteBtn = q('#fmpMuteBtn');
    if (!volRow || !slider || !pctEl || !muteBtn) return;

    const showCustomVol = usesCustomControls();
    volRow.hidden = !showCustomVol;
    if (!showCustomVol) return;

    const pct = prefs.muted ? 0 : Math.round(clamp(prefs.volume, 0, 1) * 100);
    slider.value = String(pct);
    paintSliderFill(slider, pct, '#22c55e');
    pctEl.textContent = `${pct}%`;
    muteBtn.textContent = (prefs.muted || pct === 0) ? '🔇' : (pct < 45 ? '🔉' : '🔊');
    slider.title = `Volume: ${pct}% (scroll wheel to adjust)`;
  }

  function syncProgressUI() {
    const wrap = q('#fmpSeekWrap');
    const seek = q('#fmpSeek');
    const curEl = q('#fmpCurTime');
    const durEl = q('#fmpDurTime');
    if (!wrap || !seek || !curEl || !durEl) return;

    const showCustomSeek = usesCustomControls();
    wrap.hidden = !showCustomSeek;
    if (!showCustomSeek) return;

    const dur = Math.max(0, fmpState.duration);
    const cur = clamp(fmpState.currentTime, 0, dur || 1);
    const pct = dur > 0 ? (cur / dur) * 100 : 0;
    seek.value = String(pct);
    paintSliderFill(seek, pct, '#22c55e');
    curEl.textContent = fmtSec(cur);
    durEl.textContent = dur > 0 ? fmtSec(dur) : '0:00';
  }

  function syncTransportIcons() {
    const transport = q('#fmpTransport');
    const playBtn = q('#fmpPlayBtn');
    const pillPlay = q('#fmpPillPlayBtn');
    const shufBtn = q('#fmpShuffleBtn');
    const repBtn = q('#fmpRepeatBtn');
    const artBox = q('#fmpArtBox');
    if (!transport || !playBtn || !fmpState.track) return;

    const showCustomPlay = usesCustomControls();
    playBtn.hidden = !showCustomPlay;
    pillPlay.hidden = !showCustomPlay;
    transport.classList.toggle('is-embedded-nav', !showCustomPlay);

    playBtn.textContent = fmpState.isPlaying ? '❚❚' : '▶';
    pillPlay.textContent = fmpState.isPlaying ? '❚❚' : '▶';
    shufBtn.classList.toggle('is-active', prefs.shuffle);
    repBtn.classList.toggle('is-active', prefs.repeatMode !== 'off');
    repBtn.textContent = prefs.repeatMode === 'one' ? '↻¹' : '↻';
    repBtn.title = `Repeat: ${prefs.repeatMode}`;
    if (artBox) artBox.classList.toggle('is-playing', fmpState.isPlaying);
  }

  function syncMiniPlayerUI() {
    const t = fmpState.track;
    if (!t || !fmpRootEl) return;

    const inPip = Boolean(pipWindow && !pipWindow.closed);
    const coverUrl = safeImgUrl(t.cover || '');
    const grad = typeof fallbackGradient === 'function' ? fallbackGradient(t.title + t.artist) : 'linear-gradient(135deg,#27272a,#111)';
    const initials = typeof makeInitials === 'function' ? makeInitials(t.title) : '♪';

    q('#fmpBgBlur').style.backgroundImage = coverUrl ? `url("${coverUrl}")` : grad;

    const dot = q('#fmpSrcDot');
    dot.className = 'fmp-src-dot ' + (t.source === 'youtube' ? 'is-yt' : t.source === 'cloud' ? 'is-cloud' : t.source === 'preview' ? 'is-preview' : '');
    q('#fmpSrcLabel').textContent = 'RAVEPLAYS';

    const pipBtn = q('#fmpPipBtn');
    pipBtn.hidden = !hasDocPiP();
    pipBtn.classList.toggle('is-active', inPip);
    pipBtn.title = inPip ? 'Return to main tab' : 'Float over all browser tabs & apps';

    const lockBtn = q('#fmpLockBtn');
    lockBtn.classList.toggle('is-active', prefs.squareLock);
    lockBtn.title = prefs.squareLock ? 'Square lock ON (click for free resize)' : 'Free resize ON (click to lock 1:1 square)';

    const viewBtn = q('#fmpViewToggleBtn');
    const coverView = q('#fmpCoverView');
    const slot = q('#fmpVideoSlot');
    const metaRow = q('#fmpMetaRow');

    if (t.source === 'youtube') {
      const showVideo = !inPip && ((prefs.ytView === 'video') || fmpState.ytApiUnsupported);
      viewBtn.hidden = inPip || !fmpState.ytControlReady;
      viewBtn.textContent = showVideo ? 'Cover' : 'Video';
      coverView.hidden = showVideo;
      slot.hidden = !showVideo;
      slot.className = 'fmp-video-slot';
      metaRow.hidden = false;
    } else if (t.source === 'spotify') {
      const isFull = prefs.embedView === 'full';
      viewBtn.hidden = false;
      viewBtn.textContent = isFull ? 'Cover' : 'Full';
      coverView.hidden = isFull;
      slot.hidden = false;
      slot.className = 'fmp-video-slot ' + (isFull ? 'is-full' : 'is-strip');
      metaRow.hidden = true; // Embedded player already displays title & artist
    } else {
      viewBtn.hidden = true;
      coverView.hidden = false;
      slot.hidden = true;
      metaRow.hidden = false;
    }

    const artBox = q('#fmpArtBox');
    artBox.style.background = grad;
    artBox.innerHTML = coverUrl ? `<img src="${escapeHTML(coverUrl)}" alt="${escapeHTML(t.title)}">` : `<span>${escapeHTML(initials)}</span>`;

    const pillArt = q('#fmpPillArt');
    pillArt.style.background = grad;
    pillArt.innerHTML = coverUrl ? `<img src="${escapeHTML(coverUrl)}" alt="">` : `<span>${escapeHTML(initials)}</span>`;

    q('#fmpTitle').textContent = t.title;
    q('#fmpTitle').title = t.title;
    q('#fmpArtist').textContent = t.artist + (t.album ? ` · ${t.album}` : '');
    q('#fmpPillTitle').textContent = t.title;
    q('#fmpPillSub').textContent = t.artist;

    const favBtn = q('#fmpFavBtn');
    const unified = (t.kind === 'link' || t.kind === 'cloud') && typeof findUnifiedTrack === 'function' ? findUnifiedTrack(t.uid) : null;
    if (unified) {
      favBtn.className = 'fmp-action-mini' + (unified.favorite ? ' is-fav' : '');
      favBtn.textContent = unified.favorite ? '♥' : '♡';
      favBtn.disabled = false;
      favBtn.title = unified.favorite ? 'Remove from favorites' : 'Add to favorites';
      favBtn.onclick = () => {
        if (typeof toggleTrackFavorite === 'function') toggleTrackFavorite(unified);
        syncMiniPlayerUI();
      };
    } else if (t.kind === 'artist-yt' && t.url) {
      const exists = Array.isArray(music) && music.some(m => typeof extractYouTubeId === 'function' && extractYouTubeId(m.url) === t.videoId);
      favBtn.className = 'fmp-action-mini is-save-pill';
      favBtn.textContent = exists ? '✓ Saved' : '＋ Save';
      favBtn.disabled = exists;
      favBtn.onclick = () => {
        if (exists) return;
        music.unshift({
          id: 'trk-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          name: t.title, artist: t.artist, album: '', url: t.url,
          coverUrl, coverId: '', favorite: false, plays: 1,
          addedAt: Date.now(), lastPlayedAt: Date.now(), note: ''
        });
        save('music', music);
        if (typeof renderMusic === 'function') renderMusic();
        toast(`Saved "${t.title}" to library`);
        syncMiniPlayerUI();
      };
    } else {
      favBtn.className = 'fmp-action-mini';
      favBtn.textContent = '♪';
      favBtn.disabled = true;
      favBtn.onclick = null;
    }

    const errEl = q('#fmpErrNote');
    if (fmpState.ytErrorText) {
      errEl.hidden = false;
      const safeUrl = safeHttpUrl(t.url || `https://www.youtube.com/watch?v=${encodeURIComponent(t.videoId || '')}`);
      errEl.innerHTML = `<span>${escapeHTML(fmpState.ytErrorText)}</span>${safeUrl ? `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">Open video ↗</a>` : ''}`;
    } else {
      errEl.hidden = true;
      errEl.innerHTML = '';
    }

    q('#fmpDockBtn').hidden = (t.kind !== 'link' && t.kind !== 'cloud');

    syncProgressUI();
    syncTransportIcons();
    syncVolumeUI();
    scheduleOverlayResync();
  }

  function renderQueuePanel() {
    const panel = q('#fmpQueuePanel');
    if (!panel) return;
    panel.hidden = !fmpState.queueOpen;
    scheduleOverlayResync();
    if (!fmpState.queueOpen) return;

    const list = getActiveQueueItems();
    q('#fmpQueueTitle').textContent = `Queue (${list.length})`;
    const host = q('#fmpQueueList');
    if (!list.length) {
      host.innerHTML = `<div style="font-size:11.5px;opacity:.65;padding:12px 4px;text-align:center">Queue is empty.</div>`;
      return;
    }
    host.innerHTML = list.map((it, idx) => `
      <div class="fmp-qitem ${it.uid === fmpState.track?.uid ? 'is-cur' : ''}" data-fmp-qidx="${idx}">
        <span style="opacity:.55;font-size:10px;min-width:16px">${idx + 1}</span>
        <div style="min-width:0;flex:1">
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHTML(it.title || it.name)}</div>
          <div style="font-size:10px;opacity:.62;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHTML(it.artist)}</div>
        </div>
      </div>`).join('');
    host.querySelectorAll('[data-fmp-qidx]').forEach(el => {
      el.onclick = () => {
        const chosen = list[Number(el.dataset.fmpQidx)];
        if (!chosen) return;
        fmpState.queueOpen = false;
        if (chosen.kind === 'artist-yt' || chosen.kind === 'artist-preview') {
          openMiniPlayer(chosen, fmpState.customQueue);
        } else if (typeof playUnifiedTrack === 'function') {
          playUnifiedTrack(chosen, true);
        }
      };
    });
  }

  function wireMiniPlayerEvents() {
    const topbar = q('#fmpTopbar');
    const pill = q('#fmpPill');

    topbar.addEventListener('pointerdown', startDrag);
    topbar.addEventListener('dblclick', e => {
      if (e.target.closest('button') || (pipWindow && !pipWindow.closed)) return;
      fmpState.minimized = !fmpState.minimized;
      applyBoxGeometry();
      scheduleOverlayResync();
    });
    pill.addEventListener('pointerdown', startDrag);

    fmpRootEl.querySelectorAll('[data-fmp-resize]').forEach(h => {
      h.addEventListener('pointerdown', e => startResize(e, h.dataset.fmpResize));
    });

    q('#fmpPipBtn').onclick = toggleDocPiP;

    q('#fmpLockBtn').onclick = () => {
      prefs.squareLock = !prefs.squareLock;
      if (prefs.squareLock) {
        const s = Math.min(prefs.width, prefs.height);
        prefs.width = s;
        prefs.height = s;
      }
      savePrefs();
      applyBoxGeometry();
      syncMiniPlayerUI();
    };

    q('#fmpViewToggleBtn').onclick = () => {
      const t = fmpState.track;
      if (!t) return;
      if (t.source === 'youtube') prefs.ytView = prefs.ytView === 'video' ? 'cover' : 'video';
      if (t.source === 'spotify') prefs.embedView = prefs.embedView === 'full' ? 'compact' : 'full';
      savePrefs();
      syncMiniPlayerUI();
    };

    q('#fmpMinBtn').onclick = () => {
      fmpState.minimized = true;
      fmpState.queueOpen = false;
      applyBoxGeometry();
      renderQueuePanel();
      scheduleOverlayResync();
    };
    q('#fmpPillExpandBtn').onclick = () => {
      fmpState.minimized = false;
      applyBoxGeometry();
      syncMiniPlayerUI();
      scheduleOverlayResync();
    };
    q('#fmpDockBtn').onclick = dockToMusicPage;
    q('#fmpCloseBtn').onclick = closeMiniPlayer;
    q('#fmpPillCloseBtn').onclick = closeMiniPlayer;

    q('#fmpPlayBtn').onclick = togglePlayPause;
    q('#fmpPillPlayBtn').onclick = togglePlayPause;
    q('#fmpPrevBtn').onclick = () => stepAnyQueue(-1);
    q('#fmpNextBtn').onclick = () => stepAnyQueue(1);
    q('#fmpPillNextBtn').onclick = () => stepAnyQueue(1);

    q('#fmpShuffleBtn').onclick = () => {
      prefs.shuffle = !prefs.shuffle;
      savePrefs();
      syncTransportIcons();
      toast(prefs.shuffle ? 'Shuffle ON' : 'Shuffle OFF');
    };
    q('#fmpRepeatBtn').onclick = () => {
      prefs.repeatMode = prefs.repeatMode === 'off' ? 'all' : prefs.repeatMode === 'all' ? 'one' : 'off';
      savePrefs();
      syncTransportIcons();
      toast(`Repeat: ${prefs.repeatMode}`);
    };

    q('#fmpQueueBtn').onclick = () => {
      fmpState.queueOpen = !fmpState.queueOpen;
      renderQueuePanel();
    };
    q('#fmpQueueCloseBtn').onclick = () => {
      fmpState.queueOpen = false;
      renderQueuePanel();
    };

    const volSlider = q('#fmpVolSlider');
    volSlider.addEventListener('input', () => {
      const v = clamp(Number(volSlider.value) / 100, 0, 1);
      prefs.volume = v;
      prefs.muted = (v === 0);
      applyVolumeToActiveSource();
      savePrefs();
    });
    q('#fmpMuteBtn').onclick = () => {
      prefs.muted = !prefs.muted;
      if (!prefs.muted && prefs.volume === 0) prefs.volume = 0.5;
      applyVolumeToActiveSource();
      savePrefs();
    };
    q('#fmpVolRow').addEventListener('wheel', e => {
      if (q('#fmpVolRow').hidden) return;
      e.preventDefault();
      prefs.volume = clamp(prefs.volume + (e.deltaY < 0 ? 0.05 : -0.05), 0, 1);
      prefs.muted = (prefs.volume === 0);
      applyVolumeToActiveSource();
      savePrefs();
    }, { passive: false });

    const seek = q('#fmpSeek');
    seek.addEventListener('pointerdown', () => { isSeeking = true; });
    seek.addEventListener('input', () => {
      paintSliderFill(seek, Number(seek.value), '#22c55e');
      if (fmpState.duration > 0) {
        q('#fmpCurTime').textContent = fmtSec((Number(seek.value) / 100) * fmpState.duration);
      }
    });
    const finishSeek = () => {
      if (!isSeeking) return;
      isSeeking = false;
      const targetSec = (Number(seek.value) / 100) * (fmpState.duration || 0);
      const t = fmpState.track;
      if (t && (t.source === 'cloud' || t.source === 'preview')) {
        fmpAudio.currentTime = targetSec;
      } else if (t && t.source === 'youtube' && ytPlayer && ytReady) {
        try { ytPlayer.seekTo(targetSec, true); } catch { }
      }
      fmpState.currentTime = targetSec;
    };
    seek.addEventListener('change', finishSeek);
    seek.addEventListener('pointerup', finishSeek);

    fmpRootEl.addEventListener('keydown', e => {
      if (e.target.closest('input, button')) return;
      if (e.key === ' ') { e.preventDefault(); togglePlayPause(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepAnyQueue(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepAnyQueue(-1); }
      else if (e.key.toLowerCase() === 'm') { q('#fmpMuteBtn').click(); }
    });

    window.addEventListener('resize', () => {
      if (fmpState.open && !isInteracting) applyBoxGeometry();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && fmpState.open) {
        syncProgressUI();
        syncTransportIcons();
        scheduleOverlayResync();
      }
    });
  }

  // --------------------------------------------------------------------------
  // KEEP ALIVE ACROSS ALL IN-APP TAB SWITCHES + HOOK ALL PLAYBACK SOURCES
  // --------------------------------------------------------------------------
  if (typeof showPage === 'function') {
    const _origShowPage = showPage;
    showPage = function (...args) {
      const res = _origShowPage.apply(this, args);
      if (fmpState.open && fmpRootEl && !(pipWindow && !pipWindow.closed)) {
        if (!document.body.contains(fmpRootEl)) document.body.appendChild(fmpRootEl);
        fmpRootEl.classList.add('fmp-visible');
        applyBoxGeometry();
        if (args[0] === 'music') renderMusicPagePlaceholder();
      }
      return res;
    };
  }

  window.formaPlayer = {
    stop: closeMiniPlayer,
    toggle: togglePlayPause,
    step: stepAnyQueue,
    uid: () => (fmpState.open ? fmpState.track?.uid : null)
  };

  const origPlayLink = playLink;
  playLink = function (m) {
    if (bypassMiniPlayer) return origPlayLink(m);
    const em = typeof getEmbed === 'function' ? getEmbed(m.url) : null;
    if (!em) { toast('Please use a supported music link'); return; }
    const cover = typeof getResolvedCoverUrl === 'function' ? getResolvedCoverUrl(m) : (em.thumb || '');
    openMiniPlayer({
      uid: m.uid || ('l:' + m.id),
      kind: 'link',
      source: em.kind,
      title: m.name || 'Untitled track',
      artist: m.artist || 'Unknown artist',
      album: m.album || '',
      cover,
      url: m.url,
      videoId: em.kind === 'youtube' ? em.id : '',
      rawTrack: m
    });
  };

  const origPlayCloud = playCloud;
  playCloud = function (track, unified = null) {
    if (bypassMiniPlayer) return origPlayCloud(track, unified);
    const u = unified || (typeof findUnifiedTrack === 'function' ? findUnifiedTrack('c:' + track.id) : null);
    const cover = u && typeof getResolvedCoverUrl === 'function' ? getResolvedCoverUrl(u) : '';
    openMiniPlayer({
      uid: 'c:' + track.id,
      kind: 'cloud',
      source: 'cloud',
      title: u?.name || track.title || 'Uploaded audio',
      artist: u?.artist || 'Cloud audio',
      album: u?.album || '',
      cover,
      url: '',
      videoId: '',
      rawTrack: track,
      rawUnified: u
    });
  };

  const origRenderNowPlayingHeader = renderNowPlayingHeader;
  renderNowPlayingHeader = function () {
    if (fmpState.open) {
      renderMusicPagePlaceholder();
      syncMiniPlayerUI();
      if (fmpState.queueOpen) renderQueuePanel();
      return;
    }
    origRenderNowPlayingHeader();
  };

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-ah-yt], [data-ah-prev]');
    if (!btn || !btn.closest('#formaArtistModal')) return;
    e.preventDefault();
    e.stopImmediatePropagation();

    const modalArtist = ($('#ahArtistInput')?.value || 'Artist').trim();
    const parseRow = rowEl => {
      if (!rowEl) return null;
      const ytEl = rowEl.querySelector('[data-ah-yt]');
      const prevEl = rowEl.querySelector('[data-ah-prev]');
      const title = rowEl.querySelector('.ah-title')?.textContent?.trim() || 'Untitled';
      const cover = rowEl.querySelector('.ah-thumb img')?.src || '';
      if (ytEl) {
        const vid = ytEl.dataset.ahYt;
        return {
          uid: 'ayt:' + vid, kind: 'artist-yt', source: 'youtube',
          title, artist: modalArtist, album: '',
          cover: cover || `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
          videoId: vid
        };
      }
      if (prevEl) {
        const purl = prevEl.dataset.ahPrev;
        return {
          uid: 'aprev:' + purl, kind: 'artist-preview', source: 'preview',
          title, artist: modalArtist, album: '', cover, url: purl, previewUrl: purl
        };
      }
      return null;
    };

    const selected = parseRow(btn.closest('.ah-row'));
    if (!selected) return;
    const allRows = [...document.querySelectorAll('#ahBody .ah-row')].map(parseRow).filter(Boolean);
    openMiniPlayer(selected, allRows.length ? allRows : [selected]);
  }, true);
})();

// ============================================================================
// UNDO, HABIT STREAKS, FOCUS CYCLES, COMMAND PALETTE, RESTORE BACKUP
// ============================================================================
function offerUndo(msg, undo) {
  toast(msg, { actionLabel: 'Undo', duration: 6000, onAction: undo });
}

// ---- Habits ----------------------------------------------------------------
// checks are stored as "YYYY-MM-DD_<position>", so removing or inserting a habit
// has to shift every later tick along with it.
function removeHabit(idx) {
  const removed = { name: habits[idx], days: [] };
  const next = {};
  for (const [key, value] of Object.entries(checks)) {
    const [day, pos] = key.split('_');
    const i = Number(pos);
    if (i === idx) { if (value) removed.days.push(day); }
    else next[`${day}_${i > idx ? i - 1 : i}`] = value;
  }
  habits.splice(idx, 1);
  checks = next;
  save('habits', habits);
  save('checks', checks);
  return removed;
}

function insertHabit(idx, removed) {
  const next = {};
  for (const [key, value] of Object.entries(checks)) {
    const [day, pos] = key.split('_');
    const i = Number(pos);
    next[`${day}_${i >= idx ? i + 1 : i}`] = value;
  }
  removed.days.forEach(day => { next[`${day}_${idx}`] = true; });
  habits.splice(idx, 0, removed.name);
  checks = next;
  save('habits', habits);
  save('checks', checks);
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return dateKey(d);
}

function streakText(i) {
  const doneToday = Boolean(checks[`${today()}_${i}`]);
  // An unticked today doesn't break the streak until the day is over.
  let n = doneToday ? 0 : 1;
  let streak = 0;
  while (checks[`${daysAgo(n)}_${i}`]) { streak++; n++; }
  if (!streak) return 'Start a streak today';
  return `🔥 ${streak}-day streak${doneToday ? '' : ' · tick to keep it'}`;
}

function weekDots(i) {
  return `<span class="week-dots" aria-hidden="true">${[6, 5, 4, 3, 2, 1, 0]
    .map(n => `<i class="${checks[`${daysAgo(n)}_${i}`] ? 'on' : ''}" title="${daysAgo(n)}"></i>`)
    .join('')}</span>`;
}

// ---- Focus timer -------------------------------------------------------------
function phaseMinutes() {
  if (mode === 'pomodoro' && pomo.phase === 'break') return 5;
  if (mode === 'pomodoro' && pomo.phase === 'long') return 15;
  return Number($('#minutes').value) || 25;
}

function pomoLabel() {
  if (pomo.phase === 'break') return 'SHORT BREAK';
  if (pomo.phase === 'long') return 'LONG BREAK';
  return `FOCUS ${(pomo.round % 4) + 1} OF 4`;
}

let audioCtx = null;
function primeAlerts() {
  // Browsers only allow sound and notification prompts from a user click.
  try {
    audioCtx = audioCtx || new AudioContext();
    audioCtx.resume();
  } catch { }
  if (window.Notification && Notification.permission === 'default') Notification.requestPermission();
}

function chime() {
  if (!audioCtx) return;
  [660, 880, 1320].forEach((freq, i) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const at = audioCtx.currentTime + i * 0.18;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.15, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(at);
    osc.stop(at + 0.6);
  });
}

function finishTimer() {
  elapsed = target;
  stop();
  const wasFocus = mode !== 'pomodoro' || pomo.phase === 'focus';
  if (wasFocus) {
    const log = load('focusLog', {});
    const day = log[today()] || { minutes: 0, sessions: 0 };
    log[today()] = { minutes: day.minutes + Math.round(target / 60000), sessions: day.sessions + 1 };
    save('focusLog', log);
  }
  let message = 'Timer complete! Nice work.';
  if (mode === 'pomodoro') {
    if (wasFocus) {
      pomo.round++;
      pomo.phase = pomo.round % 4 === 0 ? 'long' : 'break';
      message = `Focus done. Take ${pomo.phase === 'long' ? 15 : 5} minutes.`;
    } else {
      pomo.phase = 'focus';
      message = 'Break over. Press Start when ready.';
    }
    elapsed = 0;
    target = phaseMinutes() * 60000;
  }
  toast(message, { duration: 5000 });
  chime();
  if (window.Notification && Notification.permission === 'granted' && document.hidden) {
    try { new Notification('Forma', { body: message }); } catch { }
  }
  drawClock();
  renderFocusToday();
  saveTimerState();
}

function renderFocusToday() {
  const day = load('focusLog', {})[today()];
  const text = day ? `${day.minutes} min focused today` : '';
  $('#focusToday').textContent = day ? `${text} · ${day.sessions} session${day.sessions === 1 ? '' : 's'}` : '';
  $('#overviewFocusToday').textContent = text || 'Reset your mind';
}

// Survive a refresh or a closed tab. Kept on this device only.
function saveTimerState() {
  save('timerState', { mode, running, startAt, elapsed, target, pomo, minutes: $('#minutes').value });
}

(function restoreTimer() {
  const t = load('timerState', null);
  if (!t || !['stopwatch', 'timer', 'pomodoro'].includes(t.mode)) return;
  setMode(t.mode);
  $('#minutes').value = t.minutes;
  ({ startAt, elapsed, target, pomo } = t);
  if (t.running) {
    if (mode !== 'stopwatch' && elapsed + Date.now() - startAt >= target) finishTimer();
    else runClock();
  }
  drawClock();
})();
renderFocusToday();

// ---- New day while the tab stays open ---------------------------------------
let shownDay = today();
function checkNewDay() {
  if (today() === shownDay) return;
  if ($('#txDate').value === shownDay) $('#txDate').value = today();
  shownDay = today();
  const fmt = opts => new Intl.DateTimeFormat('en-IN', opts).format(new Date());
  $('#todayLabel').textContent = fmt({ weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
  $('#datePill').textContent = fmt({ day: 'numeric', month: 'short' });
  renderHabits();
  renderFocusToday();
}
setInterval(checkNewDay, 30000);
document.addEventListener('visibilitychange', checkNewDay);

// ---- Command palette ---------------------------------------------------------
const palette = $('#palette');
const paletteInput = $('#paletteInput');
let paletteItems = [];
let paletteIndex = 0;

function guessCategory(text) {
  const rules = {
    Food: /chai|tea|coffee|lunch|dinner|breakfast|snack|food|momo|canteen|pizza/i,
    Transport: /bus|auto|cab|uber|ola|train|metro|fuel|petrol|rickshaw/i,
    Education: /book|course|fee|pen|print|xerox|stationery/i,
    Bills: /recharge|rent|bill|wifi|data|electricity/i,
    Entertainment: /movie|game|spotify|netflix/i,
    Health: /medicine|doctor|gym|pharmacy/i,
    Shopping: /shirt|shoes|amazon|flipkart|clothes/i
  };
  return Object.keys(rules).find(c => rules[c].test(text)) || 'Other';
}

function paletteCommands(query) {
  const q = query.trim();
  const items = [];
  const money_ = q.match(/^(spent|earned)\s+(\d+(?:\.\d{1,2})?)\s+(.+)$/i);
  const add = q.match(/^(note|habit)\s+(.+)$/i);

  if (money_ && Number(money_[2]) > 0) {
    const type = money_[1].toLowerCase() === 'spent' ? 'expense' : 'income';
    const amount = Number(money_[2]);
    const name = money_[3];
    const category = type === 'expense' ? guessCategory(name) : 'Other';
    items.push({
      label: `Add ${type}: ${money(amount)} · ${name} (${category})`,
      run: () => {
        transactions.push({ id: Date.now(), name, amount, type, category, date: today() });
        save('transactions', transactions);
        renderTransactions();
        toast('Transaction added');
      }
    });
  }
  if (add) {
    const text = add[2];
    const isNote = add[1].toLowerCase() === 'note';
    items.push({
      label: `${isNote ? 'Save note' : 'Add habit'}: ${text}`,
      run: () => {
        if (isNote) {
          notes.unshift({ title: text, body: text, date: today() });
          save('notes', notes);
          renderNotes();
        } else {
          habits.push(text);
          save('habits', habits);
          renderHabits();
        }
        toast(isNote ? 'Note saved' : 'Habit added');
      }
    });
  }

  const pages = { home: 'Overview', expenses: 'Expenses', timer: 'Focus timer', music: 'Music library', notes: 'Notes', habits: 'Habits', settings: 'Appearance' };
  const actions = [
    ...Object.entries(pages).map(([page, label]) => ({ label: `Go to ${label}`, run: () => showPage(page) })),
    { label: running ? 'Pause timer' : 'Start timer', run: () => { showPage('timer'); $('#startTimer').click(); } },
    { label: 'Toggle light / dark', run: () => $('#quickTheme').click() }
  ];
  const needle = q.toLowerCase();
  items.push(...actions.filter(a => a.label.toLowerCase().includes(needle)));

  if (needle.length > 1) {
    items.push(...getUnifiedTracks()
      .filter(t => `${t.name} ${t.artist} ${t.album}`.toLowerCase().includes(needle))
      .slice(0, 5)
      .map(t => ({ label: `♫ Play ${t.name} · ${t.artist}`, run: () => playUnifiedTrack(t) })));
  }
  return items;
}

function renderPalette() {
  paletteItems = paletteCommands(paletteInput.value);
  paletteIndex = Math.max(0, Math.min(paletteIndex, paletteItems.length - 1));
  const list = $('#paletteList');
  list.replaceChildren(...paletteItems.map((item, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(i === paletteIndex));
    btn.textContent = item.label;
    btn.onclick = () => runPalette(i);
    return btn;
  }));
  if (!paletteItems.length) list.textContent = 'No matches';
  list.children[paletteIndex]?.scrollIntoView({ block: 'nearest' });
}

function runPalette(i) {
  const item = paletteItems[i];
  if (!item) return;
  palette.close();
  item.run();
}

function openPalette() {
  if (palette.open) return palette.close();
  paletteInput.value = '';
  paletteIndex = 0;
  renderPalette();
  palette.showModal();
}

$('#paletteBtn').onclick = openPalette;
paletteInput.oninput = () => { paletteIndex = 0; renderPalette(); };
paletteInput.onkeydown = e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = paletteItems.length || 1;
    paletteIndex = (paletteIndex + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    renderPalette();
  } else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    runPalette(paletteIndex);
  }
};
palette.addEventListener('click', e => { if (e.target === palette) palette.close(); });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
  }
});

// ---- Restore backup -----------------------------------------------------------
function cleanBackup(d) {
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  if (!isObj(d) || !Array.isArray(d.transactions) || !Array.isArray(d.notes) || !Array.isArray(d.habits)) {
    throw new Error('not a Forma backup');
  }
  const str = x => String(x ?? '');
  const out = {
    transactions: d.transactions.filter(t => isObj(t) && Number.isFinite(Number(t.amount))).map((t, i) => ({
      id: Number(t.id) || Date.now() + i,
      name: str(t.name),
      amount: Number(t.amount),
      type: t.type === 'income' ? 'income' : 'expense',
      category: str(t.category) || 'Other',
      date: str(t.date) || today()
    })),
    notes: d.notes.filter(isObj).map(n => ({ title: str(n.title), body: str(n.body), date: str(n.date) })),
    habits: d.habits.map(str)
  };
  if (Array.isArray(d.music)) out.music = d.music.filter(isObj);
  if (Array.isArray(d.musicAlbums)) out.musicAlbums = d.musicAlbums.filter(a => isObj(a) && typeof a.name === 'string');
  for (const k of ['checks', 'cloudTrackMeta', 'focusLog']) if (isObj(d[k])) out[k] = d[k];
  if (typeof d.intention === 'string') out.intention = d.intention;
  if (['default', 'ocean', 'rose', 'sand'].includes(d.theme)) out.theme = d.theme;
  if (['light', 'dark'].includes(d.mode)) out.mode = d.mode;
  if (['plain', 'dots', 'grid', 'lines'].includes(d.bg)) out.bg = d.bg;
  return out;
}

$('#importData').onclick = () => { $('#importFile').value = ''; $('#importFile').click(); };
$('#importFile').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  let data;
  try {
    data = cleanBackup(JSON.parse(await file.text()));
  } catch {
    toast('That file is not a Forma backup');
    return;
  }
  if (!confirm(`Replace your current data with this backup${cloudUser ? ', including the synced cloud copy' : ''}?`)) return;
  Object.entries(data).forEach(([k, v]) => save(k, v));
  reloadFromStorage();
  renderMusic();
  renderFocusToday();
  toast('Backup restored');
};

// ============================================================================
// MUSIC EXTRAS: play next, surprise me, vibe tags, sleep timer, resume, copy list
// ============================================================================
// Same song = same key, even with ?si= or youtu.be vs youtube.com differences.
function songKey(url) {
  const em = getEmbed(url);
  return em ? `${em.kind}:${em.spotifyType || ''}:${em.id}` : String(url || '').trim();
}

async function fillSongTitles(records) {
  for (const rec of records) {
    const meta = await fetchOEmbedMeta(rec.url);
    const m = music.find(x => x.id === rec.id);
    if (!m || m.name !== rec.name || !meta?.title) continue;
    m.name = meta.title.slice(0, 100);
    if (!m.artist && meta.author) m.artist = meta.author.slice(0, 80);
    rec.name = m.name;
    save('music', music);
    renderMusic();
  }
}

function stopIfPlaying(uid) {
  if (currentTrackUid !== uid && window.formaPlayer?.uid() !== uid) return;
  window.formaPlayer?.stop();
  currentTrackUid = null;
}

function playNext(track) {
  if (track.uid === currentTrackUid) { toast('That song is already playing'); return; }
  playQueue = playQueue.filter(u => u !== track.uid);
  playQueue.splice(playQueue.indexOf(currentTrackUid) + 1, 0, track.uid);
  renderNowPlayingHeader();
  toast(`"${track.name}" plays next`);
}

// Weighted random pick: rarely played songs and favourites come up more often.
function surpriseMe() {
  const pool = getFilteredSortedTracks().filter(t => t.uid !== currentTrackUid);
  if (!pool.length) { toast('Add a few more songs first'); return; }
  const weights = pool.map(t => (t.favorite ? 2 : 1) / (1 + t.plays));
  let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
  const pick = pool.find((_, i) => (roll -= weights[i]) <= 0) || pool[0];
  playUnifiedTrack(pick);
  toast(`Surprise: ${pick.name}`);
}

function vibesOf(track) {
  return (String(track.note || '').toLowerCase().match(/#[\p{L}\p{N}_-]+/gu) || []);
}

function renderVibes() {
  const bar = $('#mlVibes');
  if (!bar) return;
  const vibes = [...new Set(getUnifiedTracks().flatMap(vibesOf))].sort();
  if (!vibes.includes(mlState.vibe)) mlState.vibe = '';
  bar.hidden = !vibes.length;
  bar.replaceChildren(...vibes.map(v => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ml-pill-btn' + (mlState.vibe === v ? ' is-primary' : '');
    b.textContent = v;
    b.setAttribute('aria-pressed', String(mlState.vibe === v));
    b.onclick = () => {
      mlState.vibe = mlState.vibe === v ? '' : v;
      mlState.page = 1;
      // Vibes filter songs, so leave the album cards
      if (mlState.tab === 'albums') { mlState.tab = 'all'; mlState.selectedAlbum = null; }
      renderMusic();
    };
    return b;
  }));
}

let sleepTimeout = null;
function setSleepTimer(minutes) {
  clearTimeout(sleepTimeout);
  if (!minutes) { toast('Sleep timer off'); return; }
  sleepTimeout = setTimeout(() => {
    window.formaPlayer?.stop();
    const host = $('#musicPlayer');
    host.className = 'empty';
    host.textContent = 'Sleep timer finished. Sleep well.';
    $('#mlSleepSelect').value = '0';
  }, minutes * 60000);
  toast(`Music stops in ${minutes} minutes`);
}

function copySongList() {
  const links = getFilteredSortedTracks().filter(t => t.url);
  if (!links.length) { toast('No song links to copy'); return; }
  const clean = x => String(x || '').replace(/[|\n]/g, ' ').trim();
  const text = links
    .map(t => [clean(t.name), clean(t.artist === 'Unknown artist' ? '' : t.artist), clean(t.album), t.url].join(' | '))
    .join('\n');
  navigator.clipboard.writeText(text).then(
    () => toast(`Copied ${links.length} songs. Paste into Bulk add anywhere.`),
    () => toast('Could not access the clipboard')
  );
}

(function mountMusicExtras() {
  if (!ensureMusicLibraryShell()) return;
  const bar = document.createElement('div');
  bar.className = 'ml-extras';
  bar.innerHTML = `
    <button type="button" class="ml-pill-btn" id="mlResumeBtn" hidden></button>
    <button type="button" class="ml-pill-btn" id="mlSurpriseBtn">✦ Surprise me</button>
    <button type="button" class="ml-pill-btn" id="mlCopyBtn">⧉ Copy list</button>
    <select class="ml-select" id="mlSleepSelect" aria-label="Sleep timer">
      <option value="0">☾ Sleep timer off</option>
      <option value="15">☾ 15 minutes</option>
      <option value="30">☾ 30 minutes</option>
      <option value="60">☾ 60 minutes</option>
    </select>
    <div id="mlVibes" class="ml-vibes" hidden></div>`;
  $('#mlToolbar').before(bar);
  $('#mlSurpriseBtn').onclick = surpriseMe;
  $('#mlCopyBtn').onclick = copySongList;
  $('#mlSleepSelect').onchange = e => setSleepTimer(Number(e.target.value));

  const resume = $('#mlResumeBtn');
  const last = findUnifiedTrack(load('lastTrack', ''));
  if (last) {
    resume.hidden = false;
    resume.textContent = `▶ Resume ${last.name.slice(0, 32)}`;
    resume.onclick = () => {
      const track = findUnifiedTrack(last.uid);
      if (track) playUnifiedTrack(track);
      resume.hidden = true;
    };
  }
  renderVibes();
})();

// Keyboard: K play/pause, N next, P previous, / search (music page only)
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || !$('#page-music').classList.contains('active')) return;
  if (e.target.closest('input, textarea, select, dialog') || $('#formaMusicModal.is-open')) return;
  const key = e.key.toLowerCase();
  if (key === '/') { e.preventDefault(); $('#mlSearchInput').focus(); }
  else if (key === 'k') window.formaPlayer?.toggle();
  else if (key === 'n') window.formaPlayer?.step(1);
  else if (key === 'p') window.formaPlayer?.step(-1);
});
