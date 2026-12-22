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
