/* =========================================================
   Crossword Clock — Crossword clock & scoreboard
   Plain JS, no build step. Works from file://
   ========================================================= */
(() => {
  'use strict';

  /* ---------- helpers ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const now = () => performance.now();
  const MINUS = '−';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  const store = {
    get(key, fallback) {
      try {
        const v = window.localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch (e) { return fallback; }
    },
    set(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage unavailable */ }
    }
  };
  const KEYS = { minutes: 'cc.minutes', theme: 'cc.theme', vaultPin: 'cc.vaultPin' };

  const LOSS_MS = -5 * 60 * 1000;
  const MINUTE_OPTIONS = [10, 12, 20, 22, 25];
  const DEFAULT_MINUTES = 20;
  const DEFAULT_NAMES = ['Player 1', 'Player 2'];
  const PAGE_SIZE = 300;

  /* ---------- state ---------- */
  const S = {
    names: DEFAULT_NAMES.slice(),
    minutes: DEFAULT_MINUTES,
    time: [DEFAULT_MINUTES * 60000, DEFAULT_MINUTES * 60000], // remaining ms (can go negative)
    score: [0, 0],
    shown: [0, 0],                   // animated display value
    hist: [[], []],                  // last 2 positive additions, newest first
    active: -1,                      // whose clock is running / would run
    started: false,
    paused: false,
    over: false
  };
  let lastTs = now();

  /* ---------- DOM ---------- */
  const app = $('#app');
  const H = $$('.half').map((el) => ({
    el,
    name: $('.name', el),
    clock: $('.clock', el),
    clockIn: $('.clock-inner', el),
    pill: $('.pill', el),
    num: $('.num', el),
    hint: $('.hint', el),
    hist: $('.hist', el),
    minus: $('.minus', el),
    plus: $('.plus', el),
    lastClock: '',
    lastPill: null,
    lastHint: null
  }));

  const btnPause = $('#btnPause');
  const btnChallenge = $('#btnChallenge');
  const btnVault = $('#btnVault');
  const btnMore = $('#btnMore');
  const menu = $('#menu');
  const newGame = $('#newGame');

  // Publish the capsule's width so CSS can keep the corner names clear of it
  const capsule = $('.capsule');
  const syncCapsuleWidth = () => {
    if (capsule.offsetWidth) document.documentElement.style.setProperty('--cap-w', capsule.offsetWidth + 'px');
  };
  if (window.ResizeObserver) new ResizeObserver(syncCapsuleWidth).observe(capsule);
  window.addEventListener('resize', syncCapsuleWidth);
  syncCapsuleWidth();

  // iPad/iPhone: the on-screen keyboard covers the page without resizing it.
  // Track the visible area so sheets (Challenge, Edit Time, …) sit above the keyboard.
  const vv = window.visualViewport;
  const syncViewport = () => {
    if (!vv) return;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--vv-h', Math.round(vv.height) + 'px');
    rootStyle.setProperty('--vv-top', Math.round(vv.offsetTop) + 'px');
  };
  if (vv) {
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    syncViewport();
  }
  // iOS may nudge the page to reveal a focused field; put it back once the keyboard closes.
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
      syncViewport();
    }, 60);
  });

  const layers = {
    numpad: $('#sheetNumpad'),
    challenge: $('#sheetChallenge'),
    tools: $('#sheetTools'),
    vault: $('#sheetVault'),
    vaultPin: $('#sheetVaultPin'),
    edit: $('#sheetEdit'),
    confirm: $('#sheetConfirm'),
    over: $('#sheetOver')
  };
  const openStack = [];
  const focusReturn = {};

  /* =========================================================
     FORMATTING
     ========================================================= */
  function mmss(totalSec) {
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  // Positive time counts down with ceil (shows 00:01 until it truly hits zero);
  // overtime counts up with floor (reaches -05:00 exactly at the loss moment).
  function clockSeconds(ms) {
    return ms >= 0 ? Math.ceil(ms / 1000 - 1e-6) : -Math.floor(-ms / 1000 + 1e-6);
  }
  function fmtClock(ms, minusChar = MINUS) {
    const sec = clockSeconds(ms);
    return (ms < 0 ? minusChar : '') + mmss(Math.abs(sec));
  }
  function overtimePts(ms) {
    return ms < 0 ? Math.ceil(-ms / 60000 - 1e-9) * 10 : 0;
  }

  /* =========================================================
     AUDIO — tiny Web Audio beep
     ========================================================= */
  let audioCtx = null;
  function ensureAudio() {
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (e) { return null; }
  }
  function tone(freq, start, dur, gain = 0.22) {
    const ctx = audioCtx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, start);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(ctx.destination);
    o.start(start);
    o.stop(start + dur + 0.02);
  }
  function beep() {
    const ctx = ensureAudio();
    if (!ctx) return;
    try { tone(1046.5, ctx.currentTime + 0.005, 0.11); } catch (e) { /* ignore */ }
  }
  function chime() {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const t = ctx.currentTime + 0.01;
      tone(784, t, 0.22, 0.18);
      tone(1046.5, t + 0.14, 0.24, 0.18);
      tone(1318.5, t + 0.28, 0.4, 0.18);
    } catch (e) { /* ignore */ }
  }

  /* =========================================================
     WAKE LOCK — keep the iPad screen on during a game
     ========================================================= */
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on) {
        if (!wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => { wakeLock = null; });
        }
      } else if (wakeLock) {
        const wl = wakeLock;
        wakeLock = null;
        await wl.release();
      }
    } catch (e) { /* not supported / not allowed */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.started && !S.over) keepAwake(true);
  });

  /* =========================================================
     RENDERING
     ========================================================= */
  function isRunning() {
    return S.started && !S.paused && !S.over && S.active >= 0;
  }

  function renderClocks() {
    for (let i = 0; i < 2; i++) {
      const h = H[i];
      const t = fmtClock(S.time[i]);
      if (t !== h.lastClock) { h.clockIn.textContent = t; h.lastClock = t; }
      const over = S.time[i] < 0;
      h.el.classList.toggle('overtime', over);
      const pill = over ? 'Overtime ' + MINUS + overtimePts(S.time[i]) + ' pts' : '';
      if (pill !== h.lastPill) { h.pill.textContent = pill; h.lastPill = pill; }
    }
    if (openStack.includes('challenge')) renderPausedPanel();
  }

  function renderState() {
    const state = S.over ? 'over' : !S.started ? 'pre' : S.paused ? 'paused' : 'running';
    app.classList.remove('state-pre', 'state-running', 'state-paused', 'state-over');
    app.classList.add('state-' + state);

    for (let i = 0; i < 2; i++) {
      const h = H[i];
      const live = state === 'running' || state === 'paused';
      h.el.classList.toggle('active', live && S.active === i);
      h.el.classList.toggle('idle', live && S.active !== i);

      let hint = '';
      if (state === 'pre') hint = "Tap your side to start your opponent's clock";
      else if (state === 'running') hint = S.active === i ? 'Tap to switch turn' : '';
      else if (state === 'paused') hint = "Paused · Tap your side to start your opponent's clock";
      if (hint !== h.lastHint) { h.hint.textContent = hint; h.lastHint = hint; }

      h.name.textContent = S.names[i];
      h.minus.setAttribute('aria-label', 'Subtract from ' + S.names[i]);
      h.plus.setAttribute('aria-label', 'Add to ' + S.names[i]);
      h.el.setAttribute('aria-label', S.names[i] + ' side. ' + (hint || ''));
    }

    btnPause.disabled = !S.started || S.over;
    btnPause.classList.toggle('is-paused', S.paused && S.started && !S.over);
    btnPause.setAttribute('aria-label', S.paused ? 'Resume' : 'Pause');
    btnPause.title = (S.paused ? 'Resume' : 'Pause') + ' (Space)';
    $('#miEdit').disabled = S.over;
    renderClocks();
  }

  function setNum(i) {
    H[i].num.textContent = String(Math.round(S.shown[i]));
  }
  function renderScoresStatic() {
    for (let i = 0; i < 2; i++) {
      S.shown[i] = S.score[i];
      setNum(i);
    }
    renderHistory();
  }
  function renderHistory() {
    for (let i = 0; i < 2; i++) {
      H[i].hist.textContent = S.hist[i].map((v) => '+' + v).join(' · ');
    }
  }

  const scoreAnim = [0, 0];
  function restartClass(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // reflow to restart the animation
    el.classList.add(cls);
  }
  function animateScore(i) {
    const from = S.shown[i];
    const to = S.score[i];
    const scoreEl = H[i].num.closest('.score');
    cancelAnimationFrame(scoreAnim[i]);
    restartClass(H[i].num, 'pop');
    if (reduceMotion.matches || from === to) {
      if (scoreEl) scoreEl.classList.remove('counting');
      S.shown[i] = to;
      setNum(i);
      return;
    }
    const t0 = now();
    const diff = Math.abs(to - from);
    const isAdd = to > from;
    const dur = isAdd ? Math.min(2800, 2000 + diff * 10) : Math.min(750, 320 + diff * 5);
    if (scoreEl && isAdd) scoreEl.classList.add('counting');
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = isAdd ? 1 - Math.pow(1 - k, 1.85) : 1 - Math.pow(1 - k, 3);
      S.shown[i] = from + (to - from) * e;
      setNum(i);
      if (k < 1) scoreAnim[i] = requestAnimationFrame(step);
      else {
        S.shown[i] = to;
        setNum(i);
        if (scoreEl) scoreEl.classList.remove('counting');
      }
    };
    scoreAnim[i] = requestAnimationFrame(step);
  }

  /* =========================================================
     CLOCK
     ========================================================= */
  function tick() {
    const t = now();
    const dt = t - lastTs;
    lastTs = t;
    if (isRunning()) {
      S.time[S.active] -= dt;
      if (S.time[S.active] <= LOSS_MS) {
        S.time[S.active] = LOSS_MS;
        renderClocks();
        endGame(S.active);
        return;
      }
    }
    renderClocks();
  }
  setInterval(tick, 100);

  /* =========================================================
     TURN SWITCHING
     ========================================================= */
  function switchBlocked() {
    return S.over || newGame.classList.contains('open') || openStack.length > 0 || verdictShowing;
  }

  function onHalfTap(i) {
    if (switchBlocked()) return;
    if (!S.started) {
      ensureAudio();
      S.started = true;
      S.paused = false;
      S.active = 1 - i;
      lastTs = now();
      keepAwake(true);
    } else if (S.paused) {
      tick();
      if (S.over) return;
      S.paused = false;
      S.active = 1 - i;
      lastTs = now();
    } else if (S.active === i) {
      tick();
      if (S.over) return;
      S.active = 1 - i;
      lastTs = now();
    } else {
      return; // tapping the side that is not running does nothing
    }
    beep();
    renderState();
  }

  H.forEach((h, i) => {
    h.el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('button, .name')) return;
      onHalfTap(i);
    });
    h.el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === h.el) {
        e.preventDefault();
        onHalfTap(i);
      }
    });
    h.minus.addEventListener('click', () => openNumpad(i, '-'));
    h.plus.addEventListener('click', () => openNumpad(i, '+'));
  });

  /* =========================================================
     PAUSE
     ========================================================= */
  function pauseClocks() {
    if (S.started && !S.over && !S.paused) {
      tick();
      S.paused = true;
    }
  }
  function togglePause() {
    if (!S.started || S.over) return;
    if (S.paused) {
      S.paused = false;
      lastTs = now();
      ensureAudio();
    } else {
      pauseClocks();
    }
    renderState();
  }
  btnPause.addEventListener('click', togglePause);

  /* =========================================================
     LAYERS (iOS-style sheets)
     ========================================================= */
  Object.values(layers).forEach((el) => {
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    const sheet = $('.sheet', el);
    if (sheet && !sheet.hasAttribute('tabindex')) sheet.setAttribute('tabindex', '-1');
  });

  function syncInert() {
    app.inert = openStack.length > 0 || newGame.classList.contains('open');
  }

  function openLayer(name, focusEl) {
    const el = layers[name];
    if (openStack.includes(name)) return;
    focusReturn[name] = document.activeElement;
    el.inert = false;
    el.removeAttribute('aria-hidden');
    el.classList.add('open');
    openStack.push(name);
    syncInert();
    const target = focusEl || $('.sheet', el);
    try { target.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function closeLayer(name) {
    const el = layers[name];
    const idx = openStack.indexOf(name);
    if (idx === -1) return;
    openStack.splice(idx, 1);
    el.classList.remove('open');
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    syncInert();
    const back = focusReturn[name];
    if (back && document.contains(back) && !back.closest('[inert]')) {
      try { back.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    } else if (document.activeElement && el.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }
  function closeAllLayers() {
    openStack.slice().forEach(closeLayer);
  }

  Object.entries(layers).forEach(([name, el]) => {
    el.addEventListener('click', (e) => {
      const c = e.target.closest('[data-close]');
      if (c && el.contains(c) && name !== 'over') closeLayer(name);
    });
  });

  /* =========================================================
     NUMPAD
     ========================================================= */
  const np = { p: 0, op: '+', val: '' };
  const npDisplay = $('#npDisplay');

  function openNumpad(p, op) {
    if (newGame.classList.contains('open')) return;
    closeMenu();
    np.p = p;
    np.op = op;
    np.val = '';
    $('#npTitle').textContent = (op === '+' ? 'Add to ' : 'Subtract from ') + S.names[p];
    renderNumpad();
    openLayer('numpad');
  }
  function renderNumpad() {
    npDisplay.classList.toggle('sub', np.op === '-');
    $('.np-sign', npDisplay).textContent = np.op === '+' ? '+' : MINUS;
    const v = $('.np-val', npDisplay);
    v.textContent = np.val || '0';
    v.classList.toggle('empty', !np.val);
  }
  function npPress(k) {
    if (/^\d$/.test(k)) {
      if (np.val.length >= 3) { restartClass(npDisplay, 'shake'); return; }
      np.val = np.val === '0' ? k : np.val + k;
      if (np.val === '0') np.val = '';
    } else if (k === 'back') {
      np.val = np.val.slice(0, -1);
    } else if (k === 'ok') {
      npConfirm();
      return;
    } else if (k === 'cancel') {
      closeLayer('numpad');
      return;
    }
    renderNumpad();
  }
  const goldTimers = [0, 0];
  function triggerGoldScore(p) {
    const numEl = H[p].num;
    const scoreEl = numEl.closest('.score');
    clearTimeout(goldTimers[p]);
    numEl.classList.remove('pop', 'gold-anim');
    if (scoreEl) scoreEl.classList.remove('gold-celebrate');
    void numEl.offsetWidth;
    if (scoreEl) scoreEl.classList.add('gold-celebrate');
    numEl.classList.add('gold-anim');
    goldTimers[p] = setTimeout(() => {
      numEl.classList.remove('gold-anim');
      if (scoreEl) scoreEl.classList.remove('gold-celebrate');
    }, 2400);
  }

  function npConfirm() {
    const v = parseInt(np.val || '0', 10) || 0;
    const p = np.p;
    const op = np.op;
    closeLayer('numpad');
    if (!v) return;
    if (op === '+') {
      S.score[p] += v;
      S.hist[p].unshift(v);
      S.hist[p].length = Math.min(S.hist[p].length, 2);
    } else {
      S.score[p] -= v;
    }
    animateScore(p);
    if (op === '+' && v >= 50) {
      triggerGoldScore(p);
    }
    renderHistory();

    // Auto-switch turn when the player adds their score on their turn (or opening play)
    if (op === '+' && !S.over) {
      if (!S.started) {
        ensureAudio();
        S.started = true;
        S.paused = false;
        S.active = 1 - p;
        lastTs = now();
        keepAwake(true);
        beep();
        renderState();
      } else if (!S.paused && S.active === p) {
        tick();
        if (!S.over) {
          S.active = 1 - p;
          lastTs = now();
          beep();
          renderState();
        }
      }
    }
  }
  layers.numpad.addEventListener('click', (e) => {
    const k = e.target.closest('[data-k]');
    if (k) npPress(k.dataset.k);
  });

  /* =========================================================
     MORE MENU
     ========================================================= */
  function menuOpen() { return menu.classList.contains('open'); }
  function openMenu(viaKeyboard) {
    updateFullscreenItem();
    menu.classList.add('open');
    btnMore.setAttribute('aria-expanded', 'true');
    if (viaKeyboard) {
      const first = $$('.menu-item', menu).find((b) => !b.disabled);
      if (first) first.focus();
    }
  }
  function closeMenu(returnFocus) {
    if (!menuOpen()) return;
    menu.classList.remove('open');
    btnMore.setAttribute('aria-expanded', 'false');
    if (returnFocus) btnMore.focus();
  }
  btnMore.addEventListener('click', (e) => {
    if (menuOpen()) closeMenu();
    else openMenu(e.detail === 0);
  });
  // close on outside tap (capture so a tap on a half only closes the menu)
  document.addEventListener('pointerdown', (e) => {
    if (!menuOpen()) return;
    if (menu.contains(e.target) || btnMore.contains(e.target)) return;
    closeMenu();
    if (e.target.closest('.half')) e.stopPropagation();
  }, true);
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.target.closest('.seg')) return; // the Appearance control handles its own arrows
    e.preventDefault();
    const items = $$('.menu-item', menu).filter((b) => !b.disabled);
    const i = items.indexOf(document.activeElement);
    const n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[n].focus();
  });
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.menu-item');
    if (!item || item.disabled) return;
    const act = item.dataset.act;
    closeMenu();
    if (act === 'tools') openTools();
    else if (act === 'edit') openEdit();
    else if (act === 'fullscreen') toggleFullscreen();
    else if (act === 'reset') openLayer('confirm', $('#sheetConfirm [data-close].alert-btn'));
  });

  /* ---------- appearance (Auto / Light / Dark) ---------- */
  const THEMES = ['auto', 'light', 'dark'];
  const themeSeg = $('#themeSeg');
  const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: false };
  const savedTheme = store.get(KEYS.theme, 'light'); // Light is the default
  let themePref = THEMES.includes(savedTheme) ? savedTheme : 'light';

  function resolvedTheme() {
    return themePref === 'dark' || (themePref === 'auto' && darkMQ.matches) ? 'dark' : 'light';
  }
  function applyTheme(animate) {
    const root = document.documentElement;
    const set = () => {
      const want = resolvedTheme();
      root.setAttribute('data-theme', want);
      const color = want === 'dark' ? '#000000' : '#F5F5F7';
      const old = $('meta[name="theme-color"]');
      if (!old || old.getAttribute('content') !== color) {
        const meta = document.createElement('meta');
        meta.name = 'theme-color';
        meta.content = color;
        if (old) old.replaceWith(meta); else document.head.appendChild(meta);
      }
    };
    if (animate && root.getAttribute('data-theme') !== resolvedTheme() && document.startViewTransition && !reduceMotion.matches) {
      try {
        const vt = document.startViewTransition(set);
        [vt.ready, vt.finished, vt.updateCallbackDone].forEach((p) => p && p.catch(() => {}));
      } catch (e) { set(); }
    } else {
      set();
    }
    setSeg(themeSeg, themePref, 'aria-checked');
  }
  function setThemePref(v) {
    if (!THEMES.includes(v)) return;
    themePref = v;
    store.set(KEYS.theme, v);
    applyTheme(true);
  }
  $$('button', themeSeg).forEach((b) => b.addEventListener('click', () => setThemePref(b.dataset.v)));
  segKeys(themeSeg, setThemePref);
  const onSystemTheme = () => { if (themePref === 'auto') applyTheme(true); };
  if (darkMQ.addEventListener) darkMQ.addEventListener('change', onSystemTheme);
  else if (darkMQ.addListener) darkMQ.addListener(onSystemTheme);

  /* ---------- fullscreen ---------- */
  const docEl = document.documentElement;
  const canFullscreen = !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen);
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function updateFullscreenItem() {
    const item = $('#miFull');
    item.disabled = !canFullscreen;
    $('#miFullLabel').textContent = fsElement() ? 'Exit Fullscreen' : 'Fullscreen';
  }
  function toggleFullscreen() {
    try {
      if (fsElement()) {
        (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } else if (docEl.requestFullscreen) {
        const p = docEl.requestFullscreen({ navigationUI: 'hide' });
        if (p && p.catch) p.catch(() => {});
      } else if (docEl.webkitRequestFullscreen) {
        docEl.webkitRequestFullscreen();
      }
    } catch (e) { /* ignore */ }
  }
  document.addEventListener('fullscreenchange', updateFullscreenItem);
  document.addEventListener('webkitfullscreenchange', updateFullscreenItem);

  /* ---------- reset ---------- */
  $('#cfOk').addEventListener('click', () => {
    closeLayer('confirm');
    resetToNewGame();
  });

  /* =========================================================
     EDIT TIME — iOS-inspired Scroll-Wheel Drum Picker
     ========================================================= */
  const WHEEL_ITEM_H = 44;
  const WHEEL_MAX_MIN = 60;
  const etPlayerSeg = $('#etPlayerSeg');
  const etWheelStage = $('#etWheelStage');
  const etWheelMin = $('#etWheelMin');
  const etWheelSec = $('#etWheelSec');
  const etPreview = $('#etPreview');
  const etOvertimeBtn = $('#etOvertimeBtn');

  let etActivePlayer = 0;
  let etSyncing = false;
  let etDraft = [
    { neg: false, min: 20, sec: 0, origMs: 20 * 60000, changed: false },
    { neg: false, min: 20, sec: 0, origMs: 20 * 60000, changed: false }
  ];

  function tickSound() {
    const ctx = audioCtx;
    if (!ctx || ctx.state !== 'running') return;
    try { tone(900, ctx.currentTime, 0.016, 0.025); } catch (e) { /* ignore */ }
  }

  function createWheel(track, maxVal, onChange) {
    const frag = document.createDocumentFragment();
    const items = [];
    for (let v = 0; v <= maxVal; v++) {
      const div = document.createElement('div');
      div.className = 'wheel-item';
      div.setAttribute('role', 'option');
      div.dataset.v = String(v);
      div.textContent = String(v).padStart(2, '0');
      frag.appendChild(div);
      items.push(div);
    }
    track.appendChild(frag);

    let current = 0;
    let raf = 0;

    function highlight(idx) {
      for (let i = 0; i < items.length; i++) {
        const d = Math.abs(i - idx);
        items[i].classList.toggle('selected', d === 0);
        items[i].classList.toggle('near', d === 1);
        items[i].setAttribute('aria-selected', d === 0 ? 'true' : 'false');
      }
    }

    function readScroll() {
      const idx = Math.max(0, Math.min(maxVal, Math.round(track.scrollTop / WHEEL_ITEM_H)));
      highlight(idx);
      if (idx !== current) {
        current = idx;
        if (!etSyncing) {
          tickSound();
          onChange(idx);
        }
      }
    }

    track.addEventListener('scroll', () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        readScroll();
      });
    }, { passive: true });

    // Click any visible neighbor item to smoothly spin to it
    let moved = false;
    track.addEventListener('click', (e) => {
      if (moved) return;
      const item = e.target.closest('.wheel-item');
      if (!item) return;
      const v = Number(item.dataset.v);
      track.scrollTo({ top: v * WHEEL_ITEM_H, behavior: 'smooth' });
    });

    // Mouse click-and-drag support (feels like dragging an iOS wheel on desktop)
    let dragStartY = 0;
    let dragStartTop = 0;
    let dragging = false;
    track.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      dragging = true;
      moved = false;
      dragStartY = e.clientY;
      dragStartTop = track.scrollTop;
      track.classList.add('dragging');
      track.setPointerCapture(e.pointerId);
    });
    track.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dy = e.clientY - dragStartY;
      if (Math.abs(dy) > 3) moved = true;
      track.scrollTop = dragStartTop - dy;
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('dragging');
      const snapIdx = Math.max(0, Math.min(maxVal, Math.round(track.scrollTop / WHEEL_ITEM_H)));
      track.scrollTo({ top: snapIdx * WHEEL_ITEM_H, behavior: 'smooth' });
      setTimeout(() => { moved = false; }, 0);
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);

    // Keyboard arrow support when wheel is focused
    track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = Math.max(0, Math.min(maxVal, current + (e.key === 'ArrowDown' ? 1 : -1)));
        track.scrollTo({ top: next * WHEEL_ITEM_H, behavior: 'smooth' });
      }
    });

    return {
      set(val, smooth) {
        const clamped = Math.max(0, Math.min(maxVal, val));
        current = clamped;
        highlight(clamped);
        if (smooth) {
          track.scrollTo({ top: clamped * WHEEL_ITEM_H, behavior: 'smooth' });
        } else {
          track.scrollTop = clamped * WHEEL_ITEM_H;
        }
      }
    };
  }

  function draftToMs(d) {
    const abs = (d.min * 60 + d.sec) * 1000;
    return d.neg && abs > 0 ? -abs : abs;
  }

  function formatDraft(d) {
    const neg = d.neg && (d.min > 0 || d.sec > 0);
    return (neg ? MINUS : '') + String(d.min).padStart(2, '0') + ':' + String(d.sec).padStart(2, '0');
  }

  function renderEditUI() {
    for (let i = 0; i < 2; i++) {
      const d = etDraft[i];
      const tEl = $('#etTabTime' + i);
      tEl.textContent = formatDraft(d);
      tEl.classList.toggle('neg', d.neg && (d.min > 0 || d.sec > 0));
    }
    const cur = etDraft[etActivePlayer];
    const isOt = cur.neg;
    etPreview.textContent = formatDraft(cur);
    etPreview.classList.toggle('neg', isOt && (cur.min > 0 || cur.sec > 0));
    etOvertimeBtn.setAttribute('aria-pressed', isOt ? 'true' : 'false');
    etWheelStage.classList.toggle('is-ot', isOt);
  }

  const wheelMin = createWheel(etWheelMin, WHEEL_MAX_MIN, (v) => {
    etDraft[etActivePlayer].min = v;
    etDraft[etActivePlayer].changed = true;
    renderEditUI();
  });
  const wheelSec = createWheel(etWheelSec, 59, (v) => {
    etDraft[etActivePlayer].sec = v;
    etDraft[etActivePlayer].changed = true;
    renderEditUI();
  });

  function selectEditPlayer(idx) {
    etActivePlayer = Number(idx) === 1 ? 1 : 0;
    setSeg(etPlayerSeg, etActivePlayer, 'aria-selected');
    const d = etDraft[etActivePlayer];
    etSyncing = true;
    wheelMin.set(d.min, false);
    wheelSec.set(d.sec, false);
    renderEditUI();
    requestAnimationFrame(() => { etSyncing = false; });
  }

  $$('button', etPlayerSeg).forEach((b) => b.addEventListener('click', () => selectEditPlayer(b.dataset.v)));
  segKeys(etPlayerSeg, (v) => selectEditPlayer(v));

  etOvertimeBtn.addEventListener('click', () => {
    const d = etDraft[etActivePlayer];
    d.neg = !d.neg;
    d.changed = true;
    if (d.neg && d.min > 5) {
      d.min = 5;
      d.sec = 0;
      etSyncing = true;
      wheelMin.set(d.min, false);
      wheelSec.set(d.sec, false);
      requestAnimationFrame(() => { etSyncing = false; });
    }
    renderEditUI();
  });

  function openEdit() {
    if (S.over) return;
    pauseClocks();
    renderState();
    for (let i = 0; i < 2; i++) {
      const secTotal = clockSeconds(S.time[i]);
      const neg = S.time[i] < 0;
      const absSec = Math.abs(secTotal);
      etDraft[i] = {
        neg,
        min: Math.min(WHEEL_MAX_MIN, Math.floor(absSec / 60)),
        sec: absSec % 60,
        origMs: S.time[i],
        changed: false
      };
      $('#etTabName' + i).textContent = S.names[i];
    }
    const startPlayer = S.active === 1 ? 1 : 0;
    openLayer('edit', etWheelMin);
    requestAnimationFrame(() => selectEditPlayer(startPlayer, false));
  }

  $('#etForm').addEventListener('submit', (e) => {
    e.preventDefault();
    for (let i = 0; i < 2; i++) {
      if (!etDraft[i].changed) continue;
      S.time[i] = draftToMs(etDraft[i]);
    }
    renderClocks();
    closeLayer('edit');
    // re-check the −5:00 rule
    const loser = S.time[0] <= LOSS_MS && S.time[1] <= LOSS_MS
      ? (S.time[0] <= S.time[1] ? 0 : 1)
      : S.time[0] <= LOSS_MS ? 0 : S.time[1] <= LOSS_MS ? 1 : -1;
    if (loser >= 0) {
      S.time[loser] = Math.max(S.time[loser], LOSS_MS);
      endGame(loser);
    }
  });

  /* =========================================================
     WORD LIST
     ========================================================= */
  const WL = { ready: false, failed: false, set: null, byLen: [], count: 0 };

  function loadWordList() {
    if (typeof window.CSW24_WORDS !== 'undefined') { setTimeout(buildWordList, 0); return; }
    const s = document.createElement('script');
    s.src = 'words.js';
    s.async = true;
    s.onload = () => setTimeout(buildWordList, 0);
    s.onerror = () => { WL.failed = true; renderWordStatus(); };
    document.body.appendChild(s);
  }

  function buildWordList() {
    try {
      const raw = window.CSW24_WORDS;
      let list;
      if (typeof raw === 'string') list = raw.split(/\s+/);
      else if (Array.isArray(raw)) list = raw;
      else throw new Error('CSW24_WORDS missing');

      const set = new Set();
      for (let k = 0; k < list.length; k++) {
        const w = String(list[k]).toUpperCase().replace(/[^A-Z]/g, '');
        if (w) set.add(w);
      }
      if (!set.size) throw new Error('empty word list');

      const arr = Array.from(set);
      let sorted = true;
      for (let k = 1; k < arr.length; k++) if (arr[k] < arr[k - 1]) { sorted = false; break; }
      if (!sorted) arr.sort();

      const byLen = [];
      for (const w of arr) (byLen[w.length] || (byLen[w.length] = [])).push(w);

      WL.set = set;
      WL.byLen = byLen;
      WL.count = set.size;
      WL.ready = true;
    } catch (e) {
      WL.failed = true;
    }
    renderWordStatus();
    if (WL.ready && openStack.includes('tools')) runTools();
  }

  function wordStatusText() {
    if (WL.ready) return 'Based on the CSW24 word list (' + WL.count.toLocaleString('en-US') + ' words)';
    if (WL.failed) return 'Word list not loaded. Make sure words.js is in the same folder as index.html.';
    return 'Loading word list…';
  }
  function renderWordStatus() {
    ['#chStatus', '#wtStatus'].forEach((sel) => {
      const el = $(sel);
      el.textContent = wordStatusText();
      el.classList.toggle('err', WL.failed);
    });
    $('#chCheck').disabled = !WL.ready;
    $('#wtForm button[type="submit"]').disabled = !WL.ready;
  }

  /* =========================================================
     CHALLENGE
     ========================================================= */
  const chInput = $('#chInput');
  const SVG_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const SVG_BAD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11m0-11-11 11"/></svg>';

  function chipsHTML(res) {
    return res.map((r) =>
      '<span class="chip ' + (r.ok ? 'ok' : 'bad') + '">' +
      (r.ok ? SVG_OK : SVG_BAD) + r.w +
      '<span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">' +
      (r.ok ? ' valid' : ' not valid') + '</span></span>'
    ).join('');
  }

  function renderPausedPanel() {
    for (let i = 0; i < 2; i++) {
      $('#ppName' + i).textContent = S.names[i];
      const t = $('#ppTime' + i);
      t.textContent = fmtClock(S.time[i]);
      t.classList.toggle('neg', S.time[i] < 0);
    }
  }

  function openChallenge() {
    if (newGame.classList.contains('open')) return;
    closeMenu();
    pauseClocks();
    renderState();
    renderPausedPanel();
    renderWordStatus();
    chInput.value = '';
    openLayer('challenge', chInput);
  }
  btnChallenge.addEventListener('click', openChallenge);

  $('#chForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!WL.ready) { renderWordStatus(); return; }
    const words = chInput.value.split(/\s+/)
      .map((w) => w.toUpperCase().replace(/[^A-Z]/g, ''))
      .filter(Boolean);
    if (!words.length) { chInput.focus(); return; }
    const res = words.map((w) => ({ w, ok: WL.set.has(w) }));
    const ok = res.every((r) => r.ok);
    chInput.value = '';
    chInput.blur(); // drop the on-screen keyboard so the reveal is visible
    showVerdict(ok, res);
    // Return to the main screen automatically: the sheet slides away behind the
    // reveal, so when the reveal fades the game is right there (clocks stay paused).
    closeLayer('challenge');
  });

  /* ---------- verdict reveal ---------- */
  const verdict = $('#verdict');
  let verdictShowing = false;
  let verdictTimer = 0;
  let verdictDone = null;

  function showVerdict(ok, res, done) {
    const html =
      '<div class="v-icon">' + (ok ? SVG_OK : SVG_BAD) + '</div>' +
      '<div class="chips v-words">' + chipsHTML(res) + '</div>';
    $('.v-main', verdict).innerHTML = html;
    verdict.classList.remove('ok', 'bad', 'show');
    verdict.classList.add(ok ? 'ok' : 'bad');
    void verdict.offsetWidth;
    verdict.classList.add('show');
    verdictShowing = true;
    verdictDone = done;
    clearTimeout(verdictTimer);
    verdictTimer = setTimeout(hideVerdict, 3200);
  }
  function hideVerdict() {
    if (!verdictShowing) return;
    clearTimeout(verdictTimer);
    verdictShowing = false;
    verdict.classList.remove('show');
    const done = verdictDone;
    verdictDone = null;
    if (done) done();
  }
  verdict.addEventListener('click', hideVerdict);

  /* =========================================================
     WORD TOOLS
     ========================================================= */
  const wtInput = $('#wtInput');
  const wtAll = $('#wtAll');
  const wtTabs = $('#wtTabs');
  const WT = { mode: 'anagram', results: [], lenCounts: {}, page: 0, query: '' };
  let wtDebounce = 0;

  function setSeg(seg, value, attr) {
    const btns = $$('button', seg);
    const idx = Math.max(0, btns.findIndex((b) => b.dataset.v === String(value)));
    btns.forEach((b, k) => {
      b.setAttribute(attr, k === idx ? 'true' : 'false');
      b.tabIndex = k === idx ? 0 : -1;
    });
    seg.style.setProperty('--i', idx);
  }
  function segKeys(seg, onPick) {
    seg.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const btns = $$('button', seg);
      const i = btns.indexOf(document.activeElement);
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
      const n = btns[(Math.max(0, i) + d + btns.length) % btns.length];
      n.focus();
      onPick(n.dataset.v);
    });
  }

  function setToolMode(mode) {
    WT.mode = mode;
    setSeg(wtTabs, mode, 'aria-selected');
    const ana = mode === 'anagram';
    wtInput.placeholder = ana ? 'Letters, e.g. RETAINS?' : 'Pattern, e.g. C?T';
    wtInput.setAttribute('aria-label', ana ? 'Letters' : 'Pattern');
    $('#wtHelp').textContent = ana ? '? or . = blank tile' : '? or . = any one letter';
    $('#wtAllWrap').classList.toggle('hidden', !ana);
    runTools();
  }
  $$('button', wtTabs).forEach((b) => b.addEventListener('click', () => setToolMode(b.dataset.v)));
  segKeys(wtTabs, setToolMode);

  function openTools() {
    closeMenu();
    renderWordStatus();
    openLayer('tools', wtInput);
    runTools();
  }

  function cleanQuery(v) {
    return v.toUpperCase().replace(/\./g, '?').replace(/[^A-Z?]/g, '');
  }

  function solveAnagram(q, mustAll) {
    const counts = new Int8Array(26);
    const tmp = new Int8Array(26);
    let blanks = 0;
    for (const c of q) {
      if (c === '?') blanks++;
      else counts[c.charCodeAt(0) - 65]++;
    }
    const total = q.length;
    const out = [];
    const maxL = Math.min(total, WL.byLen.length - 1);
    const minL = mustAll ? total : 1;
    for (let L = maxL; L >= minL; L--) {
      const bucket = WL.byLen[L];
      if (!bucket) continue;
      for (let n = 0; n < bucket.length; n++) {
        const w = bucket[n];
        tmp.set(counts);
        let b = blanks;
        let mask = 0;
        let ok = true;
        for (let k = 0; k < L; k++) {
          const x = w.charCodeAt(k) - 65;
          if (tmp[x] > 0) tmp[x]--;
          else if (b > 0) { b--; mask |= 1 << k; }
          else { ok = false; break; }
        }
        if (ok) out.push([w, mask]);
      }
    }
    return out;
  }

  function matchPattern(q) {
    const L = q.length;
    const bucket = WL.byLen[L] || [];
    let mask = 0;
    const fixed = [];
    for (let k = 0; k < L; k++) {
      if (q[k] === '?') mask |= 1 << k;
      else fixed.push([k, q[k]]);
    }
    const out = [];
    for (let n = 0; n < bucket.length; n++) {
      const w = bucket[n];
      let ok = true;
      for (let f = 0; f < fixed.length; f++) {
        if (w[fixed[f][0]] !== fixed[f][1]) { ok = false; break; }
      }
      if (ok) out.push([w, mask]);
    }
    return out;
  }

  function runTools() {
    // strip characters that can't be tiles (display is uppercased by CSS)
    const raw = wtInput.value;
    const stripped = raw.replace(/[^A-Za-z?.]/g, '');
    if (stripped !== raw) wtInput.value = stripped;
    const q = cleanQuery(stripped);
    WT.query = q;
    WT.page = 0;
    if (!WL.ready) { WT.results = []; renderTools(); return; }
    if (!q) { WT.results = []; renderTools(); return; }
    WT.results = WT.mode === 'anagram' ? solveAnagram(q, wtAll.checked) : matchPattern(q);
    WT.lenCounts = {};
    for (const r of WT.results) WT.lenCounts[r[0].length] = (WT.lenCounts[r[0].length] || 0) + 1;
    renderTools();
  }

  function wordHTML(w, mask) {
    if (!mask) return w;
    let s = '';
    for (let k = 0; k < w.length; k++) s += (mask & (1 << k)) ? '<b>' + w[k] + '</b>' : w[k];
    return s;
  }

  function renderTools() {
    const box = $('#wtResults');
    const pager = $('#wtPager');
    const total = WT.results.length;
    if (!WL.ready) {
      box.innerHTML = '';
      pager.hidden = true;
      return;
    }
    if (!WT.query) {
      box.innerHTML = '<div class="wt-empty">' + (WT.mode === 'anagram'
        ? 'Type your rack to find every playable word.'
        : 'Type a pattern to find matching words.') + '</div>';
      pager.hidden = true;
      return;
    }
    if (!total) {
      box.innerHTML = '<div class="wt-empty">No words found</div>';
      pager.hidden = true;
      return;
    }
    const pages = Math.ceil(total / PAGE_SIZE);
    WT.page = Math.min(Math.max(0, WT.page), pages - 1);
    const start = WT.page * PAGE_SIZE;
    const end = Math.min(total, start + PAGE_SIZE);
    let html = '';
    let curLen = -1;
    for (let n = start; n < end; n++) {
      const [w, mask] = WT.results[n];
      if (w.length !== curLen) {
        if (curLen !== -1) html += '</div>';
        curLen = w.length;
        const c = WT.lenCounts[curLen];
        html += '<div class="wt-group-head">' + curLen + ' letters<span>' + c.toLocaleString('en-US') + (c === 1 ? ' word' : ' words') + '</span></div><div class="wt-words">';
      }
      html += '<div class="wt-word">' + wordHTML(w, mask) + '</div>';
    }
    html += '</div>';
    box.innerHTML = html;
    box.scrollTop = 0;
    pager.hidden = false;
    $('#wtRange').textContent = 'Showing ' + (start + 1).toLocaleString('en-US') + '–' + end.toLocaleString('en-US') + ' of ' + total.toLocaleString('en-US');
    $('#wtPrev').disabled = WT.page === 0;
    $('#wtNext').disabled = WT.page >= pages - 1;
  }

  wtInput.addEventListener('input', () => {
    clearTimeout(wtDebounce);
    wtDebounce = setTimeout(runTools, 180);
  });
  $('#wtForm').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(wtDebounce);
    runTools();
    wtInput.blur();
  });
  wtAll.addEventListener('change', runTools);
  $('#wtPrev').addEventListener('click', () => { WT.page--; renderTools(); });
  $('#wtNext').addEventListener('click', () => { WT.page++; renderTools(); });

  /* =========================================================
     VAULT WORDS (Database-backed via /api/vault + CSW24 check)
     ========================================================= */
  const elCount = $('#elCount');
  const elLockBtn = $('#elLockBtn');
  const elLockIcon = $('#elLockIcon');
  const elLockLabel = $('#elLockLabel');
  const vpDots = $('#vpDots');
  const vpMsg = $('#vpMsg');
  const vpOk = $('#vpOk');
  const elAddWrap = $('#elAddWrap');
  const elAddForm = $('#elAddForm');
  const elInput = $('#elInput');
  const elAddBtn = $('#elAddBtn');
  const elStatus = $('#elStatus');
  const elFilter = $('#elFilter');
  const elSort = $('#elSort');
  const elList = $('#elList');

  const SVG_LOCK_CLOSED = '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>';
  const SVG_LOCK_OPEN = '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 7.6-1.6"/>';
  const SVG_EL_CHECK = '<svg viewBox="0 0 24 24" class="ic-check" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const SVG_EL_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12m0-12L6 18"/></svg>';

  const VAULT = {
    words: [],        // [{ word, created_at }]
    set: new Set(),
    loaded: false,
    loading: false,
    error: '',
    sort: 'new',      // 'new' | 'az'
    filter: '',
    pin: '',
    unlocked: false,
    busy: false
  };

  const VP = {
    val: '',
    busy: false,
    minDots: 6,
    maxLen: 10,
    clearTimer: 0
  };

  function setVaultStatus(msg, cls = '') {
    elStatus.textContent = msg;
    elStatus.className = 'el-status' + (cls ? ' ' + cls : '');
  }

  function setVpMsg(msg, isBusy = false) {
    vpMsg.textContent = msg || '';
    vpMsg.classList.toggle('busy', !!isBusy);
  }

  function renderVaultPin(isError = false) {
    const count = Math.max(VP.minDots, VP.val.length);
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<span class="vp-dot' + (i < VP.val.length ? ' filled' : '') + '"></span>';
    }
    vpDots.innerHTML = html;
    vpDots.classList.toggle('error', !!isError);
    vpDots.setAttribute('aria-label', VP.val.length + (VP.val.length === 1 ? ' digit entered' : ' digits entered'));
    vpOk.disabled = VP.busy;
  }

  function openVaultPin(reason = '') {
    clearTimeout(VP.clearTimer);
    VP.clearTimer = 0;
    VP.val = '';
    VP.busy = false;
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    setVpMsg(reason, false);
    renderVaultPin(false);
    openLayer('vaultPin');
  }

  function syncVaultAuthUI() {
    elLockBtn.classList.toggle('unlocked', VAULT.unlocked);
    elLockBtn.setAttribute('aria-pressed', VAULT.unlocked ? 'true' : 'false');
    elLockIcon.innerHTML = VAULT.unlocked ? SVG_LOCK_OPEN : SVG_LOCK_CLOSED;
    elLockLabel.textContent = VAULT.unlocked ? 'Lock' : 'Unlock';
    elLockBtn.title = VAULT.unlocked ? 'Lock Vault editing' : 'Unlock with PIN to add or remove words';
    elAddWrap.hidden = !VAULT.unlocked;
    if (VAULT.unlocked && openStack.includes('vaultPin')) closeLayer('vaultPin');
  }

  function clearVaultAuth(reason) {
    VAULT.pin = '';
    VAULT.unlocked = false;
    store.set(KEYS.vaultPin, '');
    syncVaultAuthUI();
    renderVaultList();
    if (reason) openVaultPin(reason);
  }

  function rebuildVaultSet() {
    VAULT.set = new Set(VAULT.words.map((r) => r.word));
  }

  function renderVaultList() {
    const total = VAULT.words.length;
    elCount.textContent = VAULT.loaded ? total.toLocaleString('en-US') : '';

    if (VAULT.loading && !VAULT.loaded) {
      elList.innerHTML = '<div class="el-empty">Loading vault words…</div>';
      return;
    }
    if (VAULT.error && !VAULT.loaded) {
      elList.innerHTML = '<div class="el-empty">' + esc(VAULT.error) + '</div>';
      return;
    }

    const q = VAULT.filter;
    let items = VAULT.words;
    if (q) items = items.filter((r) => r.word.includes(q));
    if (VAULT.sort === 'az') items = items.slice().sort((a, b) => (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));

    if (!items.length) {
      elList.innerHTML = '<div class="el-empty">' + (q ? 'No matching words' : 'No words in Vault yet') + '</div>';
      return;
    }

    elList.innerHTML = items.map((r) =>
      '<span class="el-chip">' + SVG_EL_CHECK + '<span>' + esc(r.word) + '</span>' +
      (VAULT.unlocked
        ? '<button type="button" class="el-del" data-del="' + esc(r.word) + '" aria-label="Remove ' + esc(r.word) + '">' + SVG_EL_X + '</button>'
        : '') +
      '</span>'
    ).join('');
  }

  async function loadVaultWords() {
    VAULT.loading = true;
    VAULT.error = '';
    if (!VAULT.loaded) renderVaultList();
    try {
      const res = await fetch('/api/vault', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to load words from Database.');
      VAULT.words = Array.isArray(data.words) ? data.words : [];
      rebuildVaultSet();
      VAULT.loaded = true;
    } catch (err) {
      VAULT.error = err && err.message ? err.message : 'Failed to load words from Database.';
    } finally {
      VAULT.loading = false;
      renderVaultList();
    }
  }

  async function verifyVaultPin(pin, silent) {
    const clean = String(pin || '').trim();
    if (!clean) return false;
    try {
      const res = await fetch('/api/vault', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-vault-pin': clean
        },
        body: JSON.stringify({ action: 'verify' })
      });
      if (res.ok) {
        VAULT.pin = clean;
        VAULT.unlocked = true;
        store.set(KEYS.vaultPin, clean);
        setVpMsg('', false);
        syncVaultAuthUI();
        renderVaultList();
        return true;
      }
      if (!silent) {
        setVpMsg(res.status === 401 ? 'Incorrect PIN' : 'Verification failed', false);
        renderVaultPin(true);
        restartClass(vpDots, 'shake');
        clearTimeout(VP.clearTimer);
        VP.clearTimer = setTimeout(() => {
          VP.clearTimer = 0;
          VP.val = '';
          renderVaultPin(false);
        }, 420);
      } else {
        store.set(KEYS.vaultPin, '');
      }
      return false;
    } catch {
      if (!silent) {
        setVpMsg('Database connection error', false);
        renderVaultPin(true);
        restartClass(vpDots, 'shake');
      }
      return false;
    }
  }

  async function vpSubmit() {
    if (VP.busy) return;
    if (!VP.val) {
      setVpMsg('Enter PIN', false);
      renderVaultPin(true);
      restartClass(vpDots, 'shake');
      return;
    }
    VP.busy = true;
    setVpMsg('Checking…', true);
    renderVaultPin(false);
    const ok = await verifyVaultPin(VP.val, false);
    VP.busy = false;
    vpOk.disabled = false;
    if (ok) {
      VP.val = '';
      setVaultStatus('Checked against CSW24 · Separate multiple words with spaces');
      closeLayer('vaultPin');
    }
  }

  function vpPress(k) {
    if (k === 'cancel') {
      clearTimeout(VP.clearTimer);
      VP.val = '';
      VP.busy = false;
      closeLayer('vaultPin');
      return;
    }
    if (VP.busy) return;
    if (/^\d$/.test(k)) {
      if (VP.clearTimer) {
        clearTimeout(VP.clearTimer);
        VP.clearTimer = 0;
        VP.val = '';
      }
      if (VP.val.length >= VP.maxLen) { restartClass(vpDots, 'shake'); return; }
      VP.val += k;
      setVpMsg('', false);
      renderVaultPin(false);
    } else if (k === 'back') {
      if (VP.clearTimer) {
        clearTimeout(VP.clearTimer);
        VP.clearTimer = 0;
        VP.val = '';
      } else {
        VP.val = VP.val.slice(0, -1);
      }
      setVpMsg('', false);
      renderVaultPin(false);
    } else if (k === 'ok') {
      vpSubmit();
    }
  }

  layers.vaultPin.addEventListener('click', (e) => {
    const k = e.target.closest('[data-vk]');
    if (k) vpPress(k.dataset.vk);
  });

  function openVault() {
    if (newGame.classList.contains('open')) return;
    closeMenu();
    setSeg(elSort, VAULT.sort, 'aria-checked');
    syncVaultAuthUI();
    openLayer('vault');
    loadVaultWords();
    if (!VAULT.unlocked) {
      const saved = store.get(KEYS.vaultPin, '');
      if (typeof saved === 'string' && saved.trim()) {
        verifyVaultPin(saved, true);
      }
    }
  }
  btnVault.addEventListener('click', openVault);

  elLockBtn.addEventListener('click', () => {
    if (VAULT.unlocked) {
      clearVaultAuth('');
      return;
    }
    openVaultPin('');
  });

  elAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!VAULT.unlocked || VAULT.busy) return;
    if (!WL.ready) {
      setVaultStatus(WL.failed ? 'CSW24 word list failed to load.' : 'Loading CSW24 word list…', 'err');
      return;
    }
    const tokens = elInput.value
      .split(/[\s,;]+/)
      .map((t) => t.trim().toUpperCase().replace(/[^A-Z]/g, ''))
      .filter(Boolean);
    const unique = Array.from(new Set(tokens));
    if (!unique.length) { elInput.focus(); return; }

    const invalid = [];
    const dups = [];
    const fresh = [];
    for (const w of unique) {
      if (w.length < 2 || w.length > 15 || !WL.set.has(w)) invalid.push(w);
      else if (VAULT.set.has(w)) dups.push(w);
      else fresh.push(w);
    }

    if (!fresh.length) {
      const parts = [];
      if (invalid.length) parts.push('Not in CSW24: ' + invalid.join(', '));
      if (dups.length) parts.push('Already in Vault: ' + dups.join(', '));
      setVaultStatus(parts.join(' · '), invalid.length ? 'err' : '');
      return;
    }

    VAULT.busy = true;
    elAddBtn.disabled = true;
    setVaultStatus('Saving ' + fresh.length + (fresh.length === 1 ? ' word…' : ' words…'));

    try {
      const res = await fetch('/api/vault', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-vault-pin': VAULT.pin
        },
        body: JSON.stringify({ words: fresh })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        clearVaultAuth('Session expired — please enter PIN again');
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Failed to save words to Database.');

      const addedRows = Array.isArray(data.added) && data.added.length
        ? data.added
        : fresh.map((word) => ({ word, created_at: new Date().toISOString() }));
      const addedSet = new Set(addedRows.map((r) => r.word));
      VAULT.words = addedRows.concat(VAULT.words.filter((r) => !addedSet.has(r.word)));
      rebuildVaultSet();
      renderVaultList();
      elInput.value = '';

      const parts = ['Added ' + addedRows.length + (addedRows.length === 1 ? ' word' : ' words')];
      if (dups.length) parts.push('Already existed: ' + dups.join(', '));
      if (invalid.length) parts.push('Not in CSW24: ' + invalid.join(', '));
      setVaultStatus(parts.join(' · '), invalid.length ? 'err' : 'ok');
    } catch (err) {
      setVaultStatus(err && err.message ? err.message : 'Failed to save words to Database.', 'err');
    } finally {
      VAULT.busy = false;
      elAddBtn.disabled = false;
    }
  });

  elList.addEventListener('click', async (e) => {
    const btn = e.target.closest('.el-del');
    if (!btn || !VAULT.unlocked) return;
    const word = btn.dataset.del;
    if (!word) return;

    const prev = VAULT.words.slice();
    VAULT.words = VAULT.words.filter((r) => r.word !== word);
    rebuildVaultSet();
    renderVaultList();

    try {
      const res = await fetch('/api/vault?word=' + encodeURIComponent(word), {
        method: 'DELETE',
        headers: { 'x-vault-pin': VAULT.pin }
      });
      if (res.status === 401) {
        VAULT.words = prev;
        rebuildVaultSet();
        clearVaultAuth('Invalid PIN — please unlock again');
        return;
      }
      if (!res.ok) throw new Error('Delete failed');
      setVaultStatus('Removed ' + word);
    } catch {
      VAULT.words = prev;
      rebuildVaultSet();
      renderVaultList();
      setVaultStatus('Failed to remove ' + word + ' from Database.', 'err');
    }
  });

  elFilter.addEventListener('input', () => {
    VAULT.filter = elFilter.value.trim().toUpperCase().replace(/[^A-Z]/g, '');
    renderVaultList();
  });

  function setVaultSort(v) {
    VAULT.sort = v === 'az' ? 'az' : 'new';
    setSeg(elSort, VAULT.sort, 'aria-checked');
    renderVaultList();
  }
  $$('button', elSort).forEach((b) => b.addEventListener('click', () => setVaultSort(b.dataset.v)));
  segKeys(elSort, setVaultSort);

  /* =========================================================
     GAME OVER
     ========================================================= */
  function endGame(loser) {
    if (S.over) return;
    const winner = 1 - loser;
    S.over = true;
    S.paused = false;
    keepAwake(false);
    closeMenu();
    hideVerdict();
    closeAllLayers();
    for (let i = 0; i < 2; i++) { cancelAnimationFrame(scoreAnim[i]); }
    renderScoresStatic();
    renderState();

    $('#goTitle').textContent = S.names[winner] + ' Wins!';
    $('#goReason').textContent = 'Won on time — ' + S.names[loser] + '’s clock reached ' + MINUS + '5:00.';
    $('#goScores').innerHTML = [0, 1].map((i) =>
      '<div class="go-card' + (i === winner ? ' win' : '') + '"><div class="go-name">' + esc(S.names[i]) +
      '</div><div class="go-score">' + S.score[i] + '</div></div>'
    ).join('');
    openLayer('over', $('#goNew'));
    chime();
    confetti();
  }
  $('#goNew').addEventListener('click', () => {
    closeLayer('over');
    resetToNewGame();
  });

  /* ---------- confetti ---------- */
  const confCanvas = $('#confetti');
  let confRAF = 0;
  function confetti() {
    if (reduceMotion.matches || !confCanvas.getContext) return;
    const ctx = confCanvas.getContext('2d');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = window.innerWidth;
    const Hh = window.innerHeight;
    confCanvas.width = W * dpr;
    confCanvas.height = Hh * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#007AFF', '#34C759', '#FF9500', '#FF2D55', '#5AC8FA', '#AF52DE', '#FFCC00'];
    const parts = [];
    const ox = W / 2;
    const oy = Hh * 0.42;
    const scale = Math.max(0.7, Math.min(1.4, Math.min(W, Hh) / 700));
    for (let n = 0; n < 170; n++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15;
      const sp = (7 + Math.random() * 11) * scale;
      parts.push({
        x: ox + (Math.random() - 0.5) * 60,
        y: oy + (Math.random() - 0.5) * 20,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        w: (5 + Math.random() * 5) * scale,
        h: (8 + Math.random() * 8) * scale,
        r: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        flip: Math.random() * Math.PI,
        vf: 0.08 + Math.random() * 0.12,
        c: colors[n % colors.length]
      });
    }
    const t0 = now();
    let prev = t0;
    const DURATION = 4200;
    cancelAnimationFrame(confRAF);
    const frame = (t) => {
      const dt = Math.min(2.5, (t - prev) / 16.67);
      prev = t;
      const life = t - t0;
      ctx.clearRect(0, 0, W, Hh);
      const fade = life > DURATION - 900 ? Math.max(0, (DURATION - life) / 900) : 1;
      for (const p of parts) {
        p.vy += 0.28 * scale * dt;
        p.vx *= Math.pow(0.985, dt);
        p.vy *= Math.pow(0.985, dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.r += p.vr * dt;
        p.flip += p.vf * dt;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.scale(1, Math.cos(p.flip));
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (life < DURATION) confRAF = requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, W, Hh);
    };
    confRAF = requestAnimationFrame(frame);
  }

  /* =========================================================
     NEW GAME
     ========================================================= */
  const ngP1 = $('#ngP1');
  const ngP2 = $('#ngP2');
  const ngMinutes = $('#ngMinutes');
  let ngMin = DEFAULT_MINUTES;

  function setMinutes(v) {
    ngMin = MINUTE_OPTIONS.includes(Number(v)) ? Number(v) : DEFAULT_MINUTES;
    setSeg(ngMinutes, ngMin, 'aria-checked');
  }
  $$('button', ngMinutes).forEach((b) => b.addEventListener('click', () => setMinutes(b.dataset.v)));
  segKeys(ngMinutes, setMinutes);

  function showNewGame() {
    ngP1.value = '';
    ngP2.value = '';
    setMinutes(DEFAULT_MINUTES);
    newGame.classList.add('open');
    newGame.inert = false;
    newGame.removeAttribute('aria-hidden');
    syncInert();
  }
  function hideNewGame() {
    newGame.classList.remove('open');
    newGame.inert = true;
    newGame.setAttribute('aria-hidden', 'true');
    syncInert();
  }

  function resetState() {
    S.time = [S.minutes * 60000, S.minutes * 60000];
    S.score = [0, 0];
    S.shown = [0, 0];
    S.hist = [[], []];
    S.active = -1;
    S.started = false;
    S.paused = false;
    S.over = false;
    H.forEach((h) => { h.lastClock = ''; h.lastPill = null; h.lastHint = null; });
    for (let i = 0; i < 2; i++) cancelAnimationFrame(scoreAnim[i]);
  }

  function startGame() {
    const n1 = ngP1.value.trim().slice(0, 20);
    const n2 = ngP2.value.trim().slice(0, 20);
    store.set(KEYS.minutes, ngMin);
    S.names = [n1 || DEFAULT_NAMES[0], n2 || DEFAULT_NAMES[1]];
    S.minutes = ngMin;
    resetState();
    renderScoresStatic();
    renderState();
    ensureAudio(); // unlock audio inside the user gesture (iOS)
    if (document.activeElement) document.activeElement.blur();
    hideNewGame();
  }

  function resetToNewGame() {
    hideVerdict();
    closeAllLayers();
    closeMenu();
    keepAwake(false);
    resetState();
    renderScoresStatic();
    renderState();
    showNewGame();
  }

  ngP1.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); ngP2.focus(); }
  });
  $('#ngForm').addEventListener('submit', (e) => {
    e.preventDefault();
    startGame();
  });

  /* =========================================================
     KEYBOARD
     ========================================================= */
  function isTyping(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable ||
      (tag === 'INPUT' && !['checkbox', 'radio', 'button', 'submit'].includes(el.type));
  }

  document.addEventListener('keydown', (e) => {
    const top = openStack[openStack.length - 1];

    if (e.key === 'Escape') {
      if (verdictShowing) { hideVerdict(); return; }
      if (menuOpen()) { closeMenu(true); return; }
      if (top && top !== 'over') { e.preventDefault(); closeLayer(top); }
      return;
    }

    if (verdictShowing) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hideVerdict(); }
      return;
    }

    if (top === 'numpad') {
      if (/^\d$/.test(e.key)) { e.preventDefault(); npPress(e.key); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); npPress('back'); }
      else if (e.key === 'Enter') { e.preventDefault(); npPress('ok'); }
      return;
    }

    if (top === 'vaultPin') {
      if (/^\d$/.test(e.key)) { e.preventDefault(); vpPress(e.key); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); vpPress('back'); }
      else if (e.key === 'Enter') { e.preventDefault(); vpPress('ok'); }
      return;
    }

    if (e.key === ' ' || e.code === 'Space') {
      if (isTyping(e.target)) return;
      if (openStack.length || newGame.classList.contains('open')) return;
      e.preventDefault();
      if (!e.repeat) togglePause();
    }
  });
  // stop Space from also "clicking" a focused button after we used it for pause
  document.addEventListener('keyup', (e) => {
    if ((e.key === ' ' || e.code === 'Space') && !isTyping(e.target) && !openStack.length) e.preventDefault();
  });

  /* =========================================================
     iPad: no pinch / double-tap zoom
     ========================================================= */
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) =>
    document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => {
    if (typeof e.scale === 'number' && e.scale !== 1) e.preventDefault();
  }, { passive: false });
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

  /* =========================================================
     INIT
     ========================================================= */
  applyTheme(false);
  setToolMode('anagram');
  updateFullscreenItem();
  resetState();
  renderScoresStatic();
  renderState();
  renderWordStatus();
  showNewGame();
  // Load the big word list after first paint so the app appears instantly
  requestAnimationFrame(() => setTimeout(loadWordList, 30));
})();
