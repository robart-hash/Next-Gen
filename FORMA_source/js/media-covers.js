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