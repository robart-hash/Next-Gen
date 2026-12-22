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