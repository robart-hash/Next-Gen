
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