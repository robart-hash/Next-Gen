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