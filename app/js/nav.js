(function (global) {
  'use strict';

  var PRESS_FEEDBACK_MS = 80;
  var FOCUS_ZOOM_PX = 50;

  // Engine mode: 'matrix' (legacy linear/grid, used by Player/Login/dropdown) or 'spatial' (geometric directional)
  var mode = 'matrix';

  // Matrix state
  var rows = [];
  var rowIndex = 0;
  var colIndex = 0;
  var savedColByRowId = {};

  // Spatial state
  var activeScopeEl = null;
  var scopeOpts = {};
  var railMemory = {}; // global fallback railId -> index
  var anchorCenter = null; // { x, y }
  var lastMoveAxis = null; // 'h' | 'v' | null

  // Shared state
  var onFocusChange = null;
  var onEdge = null;
  var backHandler = null;
  var menuKeyHandler = null;
  var mediaHandler = null;
  var appMediaHandler = null;
  var exitHandler = null;
  var playerKeyInterceptor = null;
  var currentFocusEl = null;
  var pressTimer = null;
  var pressedEl = null;

  function isElementUsable(el) {
    if (!el || !el.isConnected) return false;
    if (el.disabled) return false;
    if (el.getAttribute && el.getAttribute('disabled') !== null) return false;
    // Skip elements inside aria-hidden containers or display:none trees
    var node = el;
    while (node && node !== document.body) {
      if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return false;
      if (node.classList && node.classList.contains('is-hidden')) return false;
      node = node.parentElement;
    }
    if (el.offsetWidth <= 0 || el.offsetHeight <= 0) return false;
    if (el.style && el.style.visibility === 'hidden') return false;
    return true;
  }

  function getLogicalRect(el) {
    var rect = el.getBoundingClientRect();
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var w = el.offsetWidth || rect.width;
    var h = el.offsetHeight || rect.height;
    return {
      left: cx - w / 2,
      right: cx + w / 2,
      top: cy - h / 2,
      bottom: cy + h / 2,
      width: w,
      height: h,
      cx: cx,
      cy: cy,
    };
  }

  function applyCardFocusScale(el) {
    if (!el || !el.classList) return;
    if (el.classList.contains('clist-card') && (!el.dataset || !el.dataset.scaleInit)) {
      var w = el.offsetWidth || 0;
      if (w > 40) {
        var focusScale = 1 + FOCUS_ZOOM_PX / w;
        var pressScale = 1 + (FOCUS_ZOOM_PX / 2) / w;
        el.style.setProperty('--focus-scale', focusScale.toFixed(4));
        el.style.setProperty('--press-scale', pressScale.toFixed(4));
        if (el.dataset) el.dataset.scaleInit = '1';
      }
    }
  }

  function blurActiveInput() {
    var active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      try { active.blur(); } catch (e) { /* ignore */ }
    }
  }

  function clearPress() {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    if (pressedEl) {
      pressedEl.classList.remove('is-pressed');
      pressedEl = null;
    }
  }

  function clearFocusClass(fullScan) {
    if (!fullScan && currentFocusEl) {
      currentFocusEl.classList.remove('is-focused');
      return;
    }
    var prev = document.querySelectorAll('.is-focused');
    for (var i = 0; i < prev.length; i += 1) {
      prev[i].classList.remove('is-focused');
    }
  }

  function getRailContainer(el) {
    if (!el || !el.closest) return null;
    var rail = el.closest('[data-rail-id]');
    if (!rail) return null;
    if (activeScopeEl && !activeScopeEl.contains(rail) && activeScopeEl !== rail) return null;
    return rail;
  }

  function getUsableFocusables(root) {
    if (!root) return [];
    var raw = root.querySelectorAll('[data-focusable="true"]');
    var out = [];
    for (var i = 0; i < raw.length; i += 1) {
      if (isElementUsable(raw[i])) out.push(raw[i]);
    }
    return out;
  }

  function activeRailMemoryMap() {
    if (mode === 'spatial' && scopeOpts && scopeOpts.railMemory) {
      return scopeOpts.railMemory;
    }
    return railMemory;
  }

  function getRailFocusableItems(rail) {
    if (!rail) return [];
    var kids = rail.children;
    var out = [];
    for (var i = 0; i < kids.length; i += 1) {
      var c = kids[i];
      if (!c || !c.getAttribute) continue;
      if (c.getAttribute('data-focusable') !== 'true') continue;
      if (c.disabled || c.getAttribute('disabled') !== null) continue;
      if (c.style && c.style.visibility === 'hidden') continue;
      if (c.classList && c.classList.contains('is-hidden')) continue;
      out.push(c);
    }
    if (out.length > 0) return out;
    return getUsableFocusables(rail);
  }

  function recordRailFocus(el, railHint, idxHint) {
    var rail = railHint !== undefined ? railHint : getRailContainer(el);
    if (!rail) return;
    var railId = rail.getAttribute('data-rail-id');
    if (!railId) return;
    var idx = -1;
    if (typeof idxHint === 'number' && idxHint >= 0) {
      idx = idxHint;
    } else {
      var kids = rail.children;
      var count = 0;
      for (var i = 0; i < kids.length; i += 1) {
        var c = kids[i];
        if (!c || !c.getAttribute || c.getAttribute('data-focusable') !== 'true') continue;
        if (c.disabled || c.getAttribute('disabled') !== null) continue;
        if (c === el) { idx = count; break; }
        count += 1;
      }
      if (idx === -1) {
        idx = getUsableFocusables(rail).indexOf(el);
      }
    }
    if (idx !== -1) {
      activeRailMemoryMap()[railId] = idx;
      railMemory[railId] = idx;
    }
  }

  function setDomFocus(el, opts) {
    clearPress();
    clearFocusClass(Boolean(opts && opts.fullClear));
    currentFocusEl = el;
    if (!el) return null;

    applyCardFocusScale(el);
    el.classList.add('is-focused');

    // Never auto-focus <input> elements during D-pad navigation; only on explicit Enter
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
      blurActiveInput();
      try {
        el.focus({ preventScroll: true });
      } catch (e) {
        try { el.focus(); } catch (e2) { /* ignore */ }
      }
    } else if (opts && opts.allowInputFocus) {
      try {
        el.focus({ preventScroll: true });
      } catch (e3) {
        try { el.focus(); } catch (e4) { /* ignore */ }
      }
    } else {
      blurActiveInput();
    }

    return el;
  }

  // ---------------- Matrix Mode (backward-compatible) ----------------
  function sanitizeRows(rawRows) {
    var clean = [];
    var list = Array.isArray(rawRows) ? rawRows : [];
    for (var r = 0; r < list.length; r += 1) {
      var def = list[r];
      if (!def || !Array.isArray(def.elements)) continue;
      var els = [];
      for (var c = 0; c < def.elements.length; c += 1) {
        var candidate = def.elements[c];
        if (candidate && !candidate.disabled && (!candidate.getAttribute || candidate.getAttribute('disabled') === null)) {
          els.push(candidate);
        }
      }
      if (els.length > 0) {
        clean.push({
          id: def.id || ('row-' + clean.length),
          type: def.type || 'row',
          railIdx: def.railIdx,
          elements: els,
          rememberCol: def.rememberCol !== false,
          onFocus: def.onFocus || null,
        });
      }
    }
    return clean;
  }

  function applyMatrixFocus(nextRow, nextCol, opts) {
    if (!rows.length) return null;
    rowIndex = Math.max(0, Math.min(rows.length - 1, nextRow));
    var row = rows[rowIndex];
    colIndex = Math.max(0, Math.min(row.elements.length - 1, nextCol));
    if (row.rememberCol) {
      savedColByRowId[row.id] = colIndex;
    }

    var el = row.elements[colIndex];
    setDomFocus(el, opts);

    if (row.onFocus) {
      try { row.onFocus(el, rowIndex, colIndex, row); } catch (e5) { /* ignore */ }
    }
    if (onFocusChange) {
      try { onFocusChange(row, rowIndex, colIndex, el); } catch (e6) { /* ignore */ }
    }
    return el;
  }

  function setMatrix(rawRows, initRow, initCol, opts) {
    mode = 'matrix';
    activeScopeEl = null;
    scopeOpts = {};
    anchorCenter = null;
    lastMoveAxis = null;
    blurActiveInput();
    rows = sanitizeRows(rawRows);
    onFocusChange = (opts && opts.onFocusChange) || null;
    onEdge = (opts && opts.onEdge) || null;
    if (opts && opts.resetMemory) {
      savedColByRowId = {};
    }
    if (!rows.length) {
      clearPress();
      clearFocusClass(true);
      currentFocusEl = null;
      rowIndex = 0;
      colIndex = 0;
      return null;
    }
    clearFocusClass(true);
    var r = typeof initRow === 'number' ? initRow : 0;
    var c = typeof initCol === 'number' ? initCol : 0;
    return applyMatrixFocus(r, c, opts);
  }

  function focusCoord(r, c, opts) {
    if (mode !== 'matrix') return currentFocusEl;
    return applyMatrixFocus(r, c, opts);
  }

  // ---------------- Spatial Mode (Geometric Directional Search) ----------------
  function applySpatialFocus(el, opts) {
    if (!el) return null;
    if (!(opts && opts.skipUsableCheck) && !isElementUsable(el)) return null;
    var silent = Boolean(opts && opts.silent);
    var keepAnchor = Boolean(opts && opts.keepAnchor);

    // Read layout geometry and rail index BEFORE mutating DOM classes
    var rect = !keepAnchor ? ((opts && opts.rect) || getLogicalRect(el)) : null;
    var rail = getRailContainer(el);
    var railIdx = -1;
    if (rail) {
      var kids = rail.children;
      var count = 0;
      for (var i = 0; i < kids.length; i += 1) {
        var c = kids[i];
        if (!c || !c.getAttribute || c.getAttribute('data-focusable') !== 'true') continue;
        if (c.disabled || c.getAttribute('disabled') !== null) continue;
        if (c === el) { railIdx = count; break; }
        count += 1;
      }
    }

    setDomFocus(el, opts);
    recordRailFocus(el, rail, railIdx);

    if (!keepAnchor && rect) {
      anchorCenter = { x: rect.cx, y: rect.cy };
    }

    if (!silent && onFocusChange) {
      var railId = rail ? rail.getAttribute('data-rail-id') : null;
      try {
        onFocusChange(el, { railEl: rail, railId: railId, scopeEl: activeScopeEl });
      } catch (e) { /* ignore */ }
    }
    return el;
  }

  function setScope(scopeEl, opts) {
    mode = 'spatial';
    rows = [];
    activeScopeEl = scopeEl || null;
    scopeOpts = opts || {};
    onFocusChange = scopeOpts.onFocusChange || null;
    onEdge = scopeOpts.onEdge || null;
    anchorCenter = null;
    lastMoveAxis = null;
    if (scopeOpts.resetMemory && scopeOpts.railMemory) {
      Object.keys(scopeOpts.railMemory).forEach(function (k) { delete scopeOpts.railMemory[k]; });
    }
    blurActiveInput();

    if (!activeScopeEl) {
      clearPress();
      clearFocusClass(true);
      currentFocusEl = null;
      return null;
    }

    var target = scopeOpts.initialEl;
    if (!target || !activeScopeEl.contains(target) || !isElementUsable(target)) {
      var all = getUsableFocusables(activeScopeEl);
      target = all[0] || null;
    }
    if (!target) {
      clearPress();
      clearFocusClass(true);
      currentFocusEl = null;
      return null;
    }
    return applySpatialFocus(target, { allowInputFocus: scopeOpts.allowInputFocus, silent: scopeOpts.silentInit, skipUsableCheck: true, fullClear: true });
  }

  function findSpatialCandidate(cur, dir, baseRect) {
    if (!activeScopeEl || !cur) return null;

    if (scopeOpts.verticalOnly && (dir === 'left' || dir === 'right')) return null;
    if (scopeOpts.horizontalOnly && (dir === 'up' || dir === 'down')) return null;

    // Sequential rail navigation for Left/Right inside horizontal rails
    var curRail = getRailContainer(cur);
    if (curRail && (dir === 'left' || dir === 'right')) {
      var railItems = getRailFocusableItems(curRail);
      var curIdx = railItems.indexOf(cur);
      if (curIdx !== -1) {
        if (dir === 'left') return curIdx > 0 ? railItems[curIdx - 1] : null;
        return curIdx < railItems.length - 1 ? railItems[curIdx + 1] : null;
      }
    }

    var base = baseRect || getLogicalRect(cur);
    var axis = (dir === 'left' || dir === 'right') ? 'h' : 'v';
    if (!anchorCenter || lastMoveAxis !== axis) {
      anchorCenter = { x: base.cx, y: base.cy };
    }
    var ax = axis === 'v' ? anchorCenter.x : base.cx;
    var ay = axis === 'h' ? anchorCenter.y : base.cy;

    var candidates = getUsableFocusables(activeScopeEl);
    var scored = [];
    for (var i = 0; i < candidates.length; i += 1) {
      var el = candidates[i];
      if (el === cur) continue;

      var r = getLogicalRect(el);
      var valid = false;
      if (dir === 'right') valid = (r.left >= base.right - 6) && (r.cx > base.cx + 2);
      else if (dir === 'left') valid = (r.right <= base.left + 6) && (r.cx < base.cx - 2);
      else if (dir === 'down') valid = (r.top >= base.bottom - 6) && (r.cy > base.cy + 2);
      else if (dir === 'up') valid = (r.bottom <= base.top + 6) && (r.cy < base.cy - 2);
      if (!valid) continue;

      var primary;
      var secondary;
      var tertiary;
      if (axis === 'h') {
        var overlapY = (base.top < r.bottom) && (r.top < base.bottom);
        var distX = dir === 'right' ? Math.max(0, r.left - base.right) : Math.max(0, base.left - r.right);
        primary = overlapY ? distX : (1e6 + distX);
        if (ay >= r.top && ay <= r.bottom) secondary = 0;
        else secondary = ay < r.top ? (r.top - ay) : (ay - r.bottom);
        tertiary = r.top;
      } else {
        var overlapX = (base.left < r.right) && (r.left < base.right);
        var distY = dir === 'down' ? Math.max(0, r.top - base.bottom) : Math.max(0, base.top - r.bottom);
        primary = overlapX ? distY : (1e6 + distY);
        if (ax >= r.left && ax <= r.right) secondary = 0;
        else secondary = ax < r.left ? (r.left - ax) : (ax - r.right);
        tertiary = r.left;
      }

      scored.push({
        el: el,
        primary: primary,
        secondary: secondary,
        tertiary: tertiary,
      });
    }

    if (!scored.length) return null;
    scored.sort(function (a, b) {
      return (a.primary - b.primary) || (a.secondary - b.secondary) || (a.tertiary - b.tertiary);
    });

    var best = scored[0].el;

    // Horizontal rail memory: when moving vertically into another rail, restore its last focused card index
    if (axis === 'v') {
      var targetRail = getRailContainer(best);
      if (targetRail && targetRail !== curRail) {
        var targetRailId = targetRail.getAttribute('data-rail-id');
        var mem = activeRailMemoryMap();
        var savedIdx = targetRailId && mem[targetRailId] !== undefined ? mem[targetRailId] : undefined;
        if (savedIdx !== undefined) {
          var targetItems = getUsableFocusables(targetRail);
          if (targetItems.length > 0) {
            best = targetItems[Math.max(0, Math.min(targetItems.length - 1, savedIdx))];
          }
        }
      }
    }

    return best;
  }

  function moveSpatial(dir) {
    if (!activeScopeEl) return null;
    if (!currentFocusEl || !activeScopeEl.contains(currentFocusEl) || !isElementUsable(currentFocusEl)) {
      var all = getUsableFocusables(activeScopeEl);
      return all.length ? applySpatialFocus(all[0], { skipUsableCheck: true }) : null;
    }

    var axis = (dir === 'left' || dir === 'right') ? 'h' : 'v';
    var base = getLogicalRect(currentFocusEl);
    var candidate = findSpatialCandidate(currentFocusEl, dir, base);
    if (scopeOpts.beforeMove) {
      var override = scopeOpts.beforeMove(dir, currentFocusEl, candidate);
      if (override === false) return currentFocusEl;
      if (override && override.nodeType === 1) candidate = override;
    }

    if (!candidate) {
      if (onEdge) {
        try { onEdge(dir, currentFocusEl); } catch (e) { /* ignore */ }
      }
      return currentFocusEl;
    }

    var prevAxis = lastMoveAxis;
    lastMoveAxis = axis;
    if (prevAxis !== axis) {
      anchorCenter = { x: base.cx, y: base.cy };
    }
    var nextRect = getLogicalRect(candidate);
    if (axis === 'v') {
      anchorCenter = { x: anchorCenter ? anchorCenter.x : base.cx, y: nextRect.cy };
    } else {
      anchorCenter = { x: nextRect.cx, y: anchorCenter ? anchorCenter.y : base.cy };
    }

    return applySpatialFocus(candidate, { keepAnchor: true, skipUsableCheck: true, rect: nextRect });
  }

  function movePage(stepDir) {
    if (mode !== 'spatial' || !activeScopeEl || !currentFocusEl) return null;
    var rail = getRailContainer(currentFocusEl);
    if (rail) {
      var items = getUsableFocusables(rail);
      var idx = items.indexOf(currentFocusEl);
      if (idx !== -1 && items.length > 0) {
        var nextIdx = Math.max(0, Math.min(items.length - 1, idx + stepDir * 4));
        if (nextIdx !== idx) return applySpatialFocus(items[nextIdx]);
      }
      return currentFocusEl;
    }
    var grid = currentFocusEl.closest ? currentFocusEl.closest('.poster-grid, .episode-list, .episode-grid-view') : null;
    if (grid) {
      var gItems = getUsableFocusables(grid);
      var gIdx = gItems.indexOf(currentFocusEl);
      if (gIdx !== -1 && gItems.length > 0) {
        var nextGIdx = Math.max(0, Math.min(gItems.length - 1, gIdx + stepDir * 10));
        if (nextGIdx !== gIdx) return applySpatialFocus(gItems[nextGIdx]);
      }
    }
    return currentFocusEl;
  }

  function move(direction) {
    if (mode === 'spatial') {
      return moveSpatial(direction);
    }
    if (!rows.length) return null;
    if (direction === 'left') {
      if (colIndex > 0) return applyMatrixFocus(rowIndex, colIndex - 1);
      if (onEdge) { try { onEdge('left', currentFocusEl); } catch (e) { /* ignore */ } }
      return currentFocusEl;
    }
    if (direction === 'right') {
      var row = rows[rowIndex];
      if (colIndex < row.elements.length - 1) return applyMatrixFocus(rowIndex, colIndex + 1);
      if (onEdge) { try { onEdge('right', currentFocusEl); } catch (e2) { /* ignore */ } }
      return currentFocusEl;
    }
    if (direction === 'up') {
      if (rowIndex > 0) {
        var targetRowUp = rows[rowIndex - 1];
        var targetColUp = targetRowUp.rememberCol && savedColByRowId[targetRowUp.id] !== undefined
          ? savedColByRowId[targetRowUp.id]
          : 0;
        return applyMatrixFocus(rowIndex - 1, targetColUp);
      }
      if (onEdge) { try { onEdge('up', currentFocusEl); } catch (e3) { /* ignore */ } }
      return currentFocusEl;
    }
    if (direction === 'down') {
      if (rowIndex < rows.length - 1) {
        var targetRowDown = rows[rowIndex + 1];
        var targetColDown = targetRowDown.rememberCol && savedColByRowId[targetRowDown.id] !== undefined
          ? savedColByRowId[targetRowDown.id]
          : 0;
        return applyMatrixFocus(rowIndex + 1, targetColDown);
      }
      if (onEdge) { try { onEdge('down', currentFocusEl); } catch (e4) { /* ignore */ } }
      return currentFocusEl;
    }
    return currentFocusEl;
  }

  function focusElement(el, opts) {
    if (!el) return false;
    if (mode === 'spatial') {
      if (activeScopeEl && activeScopeEl.contains(el) && isElementUsable(el)) {
        applySpatialFocus(el, opts);
        return true;
      }
      return false;
    }
    for (var r = 0; r < rows.length; r += 1) {
      var idx = rows[r].elements.indexOf(el);
      if (idx !== -1) {
        applyMatrixFocus(r, idx, opts);
        return true;
      }
    }
    return false;
  }

  function findMatrixCoord(el) {
    for (var r = 0; r < rows.length; r += 1) {
      var idx = rows[r].elements.indexOf(el);
      if (idx !== -1) return { r: r, c: idx };
    }
    return null;
  }

  // Hover syncs focus strictly inside active scope/matrix
  document.addEventListener('mouseover', function (evt) {
    var target = evt.target && evt.target.closest ? evt.target.closest('[data-focusable="true"]') : null;
    if (!target) return;
    if (mode === 'spatial') {
      if (activeScopeEl && activeScopeEl.contains(target) && target !== currentFocusEl && isElementUsable(target)) {
        applySpatialFocus(target, { allowInputFocus: false });
      }
      return;
    }
    var coord = findMatrixCoord(target);
    if (coord && (coord.r !== rowIndex || coord.c !== colIndex)) {
      applyMatrixFocus(coord.r, coord.c, { allowInputFocus: false });
    }
  });

  function activateCurrentWithFeedback() {
    if (!currentFocusEl || pressTimer) return;
    var el = currentFocusEl;
    if (el.tagName === 'INPUT' && !el.disabled) {
      el.focus();
      return;
    }
    pressedEl = el;
    el.classList.add('is-pressed');
    pressTimer = setTimeout(function () {
      pressTimer = null;
      if (pressedEl) {
        pressedEl.classList.remove('is-pressed');
        pressedEl = null;
      }
      if (el && el.isConnected && !el.disabled) {
        el.click();
      }
    }, PRESS_FEEDBACK_MS);
  }

  document.addEventListener('keydown', function (evt) {
    var key = evt.key;
    var code = evt.keyCode;
    var activeTag = document.activeElement && document.activeElement.tagName;
    var isTypingInInput = (activeTag === 'INPUT' || activeTag === 'TEXTAREA') && !document.activeElement.disabled;

    // Exit key (webOS / remotes)
    if (code === 1001 || key === 'Exit') {
      evt.preventDefault();
      clearPress();
      if (exitHandler) exitHandler();
      return;
    }

    // Back keys: LG webOS 461, Escape, Backspace (when not typing inside input)
    if (code === 461 || key === 'Escape' || (key === 'Backspace' && !isTypingInInput)) {
      evt.preventDefault();
      clearPress();
      if (isTypingInInput) {
        blurActiveInput();
        return;
      }
      if (backHandler) backHandler();
      return;
    }

    // LG webOS Blue button (keyCode 406 / ColorF3Blue) -> toggle SideMenu
    if (code === 406 || key === 'ColorF3Blue') {
      evt.preventDefault();
      if (evt.repeat) return;
      clearPress();
      if (isTypingInInput) blurActiveInput();
      if (menuKeyHandler) menuKeyHandler();
      return;
    }

    // Media keys: Play (415), Pause (19), MediaPlayPause (179), Stop (413), FF (417), Rewind (412)
    var isMediaCode = code === 415 || code === 19 || code === 179 || code === 413 || code === 417 || code === 412;
    var isMediaKey = key === 'MediaPlay' || key === 'MediaPause' || key === 'MediaPlayPause' || key === 'MediaStop';
    if (isMediaCode || isMediaKey) {
      evt.preventDefault();
      var resolvedCode = code;
      if (key === 'MediaPlay') resolvedCode = 415;
      else if (key === 'MediaPause') resolvedCode = 19;
      else if (key === 'MediaPlayPause') resolvedCode = 179;
      else if (key === 'MediaStop') resolvedCode = 413;

      var playerOpen = Boolean(global.CrunchyPlayer && global.CrunchyPlayer.isOpen && global.CrunchyPlayer.isOpen());
      if (playerOpen) {
        if (mediaHandler) mediaHandler(resolvedCode);
      } else if (resolvedCode === 415 || resolvedCode === 19 || resolvedCode === 179) {
        if (appMediaHandler) appMediaHandler(resolvedCode, currentFocusEl);
      }
      return;
    }

    // Player custom key interceptor (OSD wake, seek when hidden, etc.)
    if (playerKeyInterceptor && playerKeyInterceptor(evt)) {
      return;
    }

    // PageLeft / PageRight / PageUp / PageDown fast jump
    if (code === 33 || code === 427 || key === 'PageUp' || key === 'PageLeft') {
      if (isTypingInInput) return;
      evt.preventDefault();
      movePage(-1);
      return;
    }
    if (code === 34 || code === 428 || key === 'PageDown' || key === 'PageRight') {
      if (isTypingInInput) return;
      evt.preventDefault();
      movePage(1);
      return;
    }

    if (key === 'ArrowUp' || code === 38) {
      evt.preventDefault();
      blurActiveInput();
      move('up');
    } else if (key === 'ArrowDown' || code === 40) {
      evt.preventDefault();
      blurActiveInput();
      move('down');
    } else if (key === 'ArrowLeft' || code === 37) {
      if (isTypingInInput) return;
      evt.preventDefault();
      move('left');
    } else if (key === 'ArrowRight' || code === 39) {
      if (isTypingInInput) return;
      evt.preventDefault();
      move('right');
    } else if (key === 'Enter' || code === 13) {
      if (isTypingInInput) return;
      if (evt.repeat) {
        evt.preventDefault();
        return;
      }
      evt.preventDefault();
      activateCurrentWithFeedback();
    }
  });

  global.CrunchyNav = {
    setMatrix: setMatrix,
    setScope: setScope,
    focusCoord: focusCoord,
    focusElement: focusElement,
    move: move,
    movePage: movePage,
    blurActiveInput: blurActiveInput,
    clearPress: clearPress,
    getFocusEl: function () { return currentFocusEl; },
    getMode: function () { return mode; },
    getRailMemory: function (railId) {
      var mem = activeRailMemoryMap();
      return railId ? mem[railId] : Object.assign({}, mem);
    },
    getState: function () {
      var row = rows[rowIndex] || null;
      return {
        mode: mode,
        rowIndex: rowIndex,
        colIndex: colIndex,
        rowId: row ? row.id : null,
        rowCount: rows.length,
        colCount: row ? row.elements.length : 0,
        element: currentFocusEl,
        elementTag: currentFocusEl ? currentFocusEl.tagName : null,
        elementId: currentFocusEl ? currentFocusEl.id : '',
        scopeId: activeScopeEl ? activeScopeEl.id : '',
      };
    },
    setBackHandler: function (fn) { backHandler = fn; },
    setMenuKeyHandler: function (fn) { menuKeyHandler = fn; },
    setMediaHandler: function (fn) { mediaHandler = fn; },
    setAppMediaHandler: function (fn) { appMediaHandler = fn; },
    setExitHandler: function (fn) { exitHandler = fn; },
    setPlayerKeyInterceptor: function (fn) { playerKeyInterceptor = fn; },
  };
})(window);
