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
        display: none !important;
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
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: clamp(9px, 3%, 17px);
  padding: 0 34px;
  min-height: 42px;
  width: 100%;
  box-sizing: border-box;
  flex-shrink: 0;
}

.fmp-transport .fmp-ctrl {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  line-height: 1;
  font-size: 15px;
}

.fmp-transport .fmp-ctrl.is-play {
  flex-basis: 42px;
  width: 42px;
  height: 42px;
  border-radius: 50%;
  font-size: 16px;
  margin: 0;
  transform: none;
}

.fmp-transport .fmp-ctrl.is-play:hover {
  transform: scale(1.06);
}

/* Keep queue at the far right */
#fmpQueueBtn {
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
}

/* Spotify / embedded playback */
.fmp-transport.is-embedded-nav {
  gap: 20px;
}

.fmp-transport.is-embedded-nav #fmpShuffleBtn,
.fmp-transport.is-embedded-nav #fmpRepeatBtn {
  display: none !important;
}

/* Smaller popup */
#fmpRoot.is-compact .fmp-transport {
  gap: 8px;
  padding: 0 30px;
}

#fmpRoot.is-compact .fmp-transport .fmp-ctrl {
  flex-basis: 32px;
  width: 32px;
  height: 32px;
}

#fmpRoot.is-compact .fmp-transport .fmp-ctrl.is-play {
  flex-basis: 36px;
  width: 36px;
  height: 36px;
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

.fmp-ctrl:focus-visible,
.fmp-tbtn:focus-visible {
  outline: 2px solid #86efac;
  outline-offset: 3px;
}

.fmp-ctrl:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.fmp-transport .fmp-ctrl:not(.is-play):active {
  transform: scale(0.92);
}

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

    // Keep the volume row visible for every source. Only enable controls
    // when the active player exposes a real volume API to this page.
    volRow.hidden = false;
    volRow.style.display = 'flex';

    const t = fmpState.track;
    const isSpotify = t?.source === 'spotify';
    const isYtFallback = t?.source === 'youtube' && (!ytPlayer || !ytReady || fmpState.ytApiUnsupported);
    const canControlVolume = Boolean(!t || t.source === 'cloud' || t.source === 'preview' || (t.source === 'youtube' && ytPlayer && ytReady));

    slider.disabled = !canControlVolume;
    muteBtn.disabled = !canControlVolume;

    const pct = prefs.muted
      ? 0
      : Math.round(clamp(prefs.volume, 0, 1) * 100);
    slider.value = String(pct);
    paintSliderFill(slider, pct, '#22c55e');

    if (isSpotify) {
      pctEl.textContent = 'In Spotify';
      pctEl.title = 'Spotify embeds do not expose volume control to FORMA. Use the volume control inside the Spotify player.';
    } else if (isYtFallback) {
      pctEl.textContent = 'In YouTube';
      pctEl.title = 'YouTube API controls are unavailable. Use the volume control inside the YouTube player.';
    } else {
      pctEl.textContent = `${pct}%`;
      pctEl.title = 'FORMA player volume';
    }

    muteBtn.textContent = (prefs.muted || pct === 0) ? '🔇' : pct < 45 ? '🔉' : '🔊';
    muteBtn.title = canControlVolume
      ? (prefs.muted ? 'Unmute' : 'Mute')
      : (isSpotify ? 'Control volume inside the Spotify player' : 'Control volume inside the YouTube player');
    slider.title = canControlVolume
      ? 'Adjust playback volume'
      : (isSpotify ? 'Spotify embed volume is controlled inside Spotify' : 'YouTube fallback volume is controlled inside YouTube');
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
