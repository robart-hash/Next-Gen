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