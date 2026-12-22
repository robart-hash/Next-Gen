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
