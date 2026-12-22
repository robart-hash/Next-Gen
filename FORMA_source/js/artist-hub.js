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