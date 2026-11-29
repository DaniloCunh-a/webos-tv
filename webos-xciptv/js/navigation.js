window.XC_NAV = (function () {
  // LG webOS & standard keyboard remote keycodes
  const KEYS = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    BACK_WEBOS: 461,
    ESCAPE: 27,
    BACKSPACE: 8,
    PLAY: 415,
    PAUSE: 19,
    STOP: 413,
    REWIND: 412,
    FAST_FORWARD: 417,
    CH_UP: 427,
    CH_DOWN: 428,
    PAGE_UP: 33,
    PAGE_DOWN: 34,
    GUIDE: 458,
    RED: 403,
    GREEN: 404,
    YELLOW: 405,
    BLUE: 406
  };

  let backHandler = null;
  let mediaHandler = null;
  let digitHandler = null;
  let keyInterceptHandler = null;

  function getActiveContainer() {
    const modal = document.getElementById('modal-backdrop');
    if (modal && !modal.classList.contains('hidden')) return modal;
    return document.querySelector('.screen.active') || document.body;
  }

  function getFocusables(container) {
    const root = container || getActiveContainer();
    return Array.from(root.querySelectorAll('.focusable')).filter((el) => {
      if (el.disabled) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  function focusElement(el) {
    if (!el) return;
    document.querySelectorAll('.focusable.focused').forEach((n) => n.classList.remove('focused'));
    el.classList.add('focused');
    el.focus({ preventScroll: false });
    if (el.scrollIntoView) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
  }

  function focusFirst(container) {
    const list = getFocusables(container);
    if (list.length > 0) focusElement(list[0]);
  }

  function findNextSpatial(current, dir) {
    const list = getFocusables();
    if (!list.length) return null;
    if (!current || !list.includes(current)) return list[0];

    const cRect = current.getBoundingClientRect();
    const cx = cRect.left + cRect.width / 2;
    const cy = cRect.top + cRect.height / 2;

    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el === current) continue;
      const r = el.getBoundingClientRect();
      const ex = r.left + r.width / 2;
      const ey = r.top + r.height / 2;
      const dx = ex - cx;
      const dy = ey - cy;

      if (dir === 'left' && dx >= -5) continue;
      if (dir === 'right' && dx <= 5) continue;
      if (dir === 'up' && dy >= -5) continue;
      if (dir === 'down' && dy <= 5) continue;

      const primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      const secondary = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      const score = primary + secondary * 2.5;

      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  function init(handlers) {
    backHandler = handlers.onBack || null;
    mediaHandler = handlers.onMediaKey || null;
    digitHandler = handlers.onDigit || null;
    keyInterceptHandler = handlers.onKeyIntercept || null;

    // Magic Remote hover sync
    document.addEventListener('mouseover', (e) => {
      const target = e.target.closest('.focusable');
      if (target && getActiveContainer().contains(target)) {
        focusElement(target);
      }
    });

    document.addEventListener('keydown', (e) => {
      const code = e.keyCode;
      const active = document.activeElement;
      const isInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');

      // Back button (webOS 461, Escape, or Backspace when not typing)
      if (code === KEYS.BACK_WEBOS || code === KEYS.ESCAPE || (code === KEYS.BACKSPACE && !isInput)) {
        e.preventDefault();
        if (backHandler) backHandler();
        return;
      }

      // Numeric keys 0-9 (standard remote 48..57 or numpad 96..105) when not typing in an input
      if (!isInput && ((code >= 48 && code <= 57) || (code >= 96 && code <= 105))) {
        const digit = String(code >= 96 ? code - 96 : code - 48);
        if (digitHandler && digitHandler(digit)) {
          e.preventDefault();
          return;
        }
      }

      // Media / channel / guide keys (LG CH+/CH- sends 427/428 or 33/34)
      if ([KEYS.PLAY, KEYS.PAUSE, KEYS.STOP, KEYS.REWIND, KEYS.FAST_FORWARD, KEYS.CH_UP, KEYS.CH_DOWN, KEYS.PAGE_UP, KEYS.PAGE_DOWN, KEYS.GUIDE].includes(code)) {
        e.preventDefault();
        if (mediaHandler) mediaHandler(code);
        return;
      }

      // Context-specific key intercept (e.g., Up/Down zapping in fullscreen Live TV, Enter confirming channel number)
      if (!isInput && keyInterceptHandler && keyInterceptHandler(code)) {
        e.preventDefault();
        return;
      }

      // Arrow spatial navigation (allow Left/Right inside text inputs)
      if (code === KEYS.UP || code === KEYS.DOWN || (!isInput && (code === KEYS.LEFT || code === KEYS.RIGHT))) {
        e.preventDefault();
        const dirMap = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
        const next = findNextSpatial(active, dirMap[code]);
        if (next) focusElement(next);
        return;
      }

      if (code === KEYS.ENTER && active && active.classList.contains('focusable') && !isInput) {
        e.preventDefault();
        active.click();
      }
    });
  }

  return { KEYS, init, focusElement, focusFirst };
})();
