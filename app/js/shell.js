(function (global) {
  'use strict';

  var nav = global.CrunchyNav;

  var DEFAULT_TAB = 'home';
  var MAX_PAGES = 6;
  var AUTO_COLLAPSE_MS = 60000;
  var TAB_ORDER = ['search', 'home', 'watchlist', 'history', 'profile'];

  // DOM refs
  var tabbedPageEl = document.getElementById('tabbedPage');
  var sideMenuEl = document.getElementById('sideMenu');
  var sideMenuSurface = document.getElementById('sideMenuSurface');
  var sideMenuPill = document.getElementById('sideMenuPill');
  var sideMenuPillAvatarImg = document.getElementById('sideMenuPillAvatarImg');
  var sideMenuPillAvatarFallback = document.getElementById('sideMenuPillAvatarFallback');
  var sideMenuPillLabel = document.getElementById('sideMenuPillLabel');
  var sideMenuExpanded = document.getElementById('sideMenuExpanded');
  var sideMenuProfileHeader = document.getElementById('sideMenuProfileHeader');
  var sideMenuHeaderAvatarImg = document.getElementById('sideMenuHeaderAvatarImg');
  var sideMenuHeaderAvatarFallback = document.getElementById('sideMenuHeaderAvatarFallback');
  var sideMenuHeaderName = document.getElementById('sideMenuHeaderName');
  var sideMenuItemsWrap = document.getElementById('sideMenuItems');

  var modalLayer = document.getElementById('modalLayer');
  var profileSwitcherOverlay = document.getElementById('profileSwitcherOverlay');
  var profileSwitcherPanel = document.getElementById('profileSwitcherPanel');
  var profileSwitcherGrid = document.getElementById('profileSwitcherGrid');
  var exitDialogOverlay = document.getElementById('exitDialogOverlay');
  var exitDialogCard = document.getElementById('exitDialogCard');
  var btnExitCancel = document.getElementById('btnExitCancel');
  var btnExitConfirm = document.getElementById('btnExitConfirm');
  var seasonPickerOverlay = document.getElementById('seasonPickerOverlay');
  var seasonPickerModal = document.getElementById('seasonPickerModal');
  var seasonPickerList = document.getElementById('seasonPickerList');

  // State
  var tabs = {};
  var activeTabId = null;
  var menuState = 'hidden'; // 'startup' | 'hidden' | 'pill' | 'expanded'
  var autoCollapseTimer = null;
  var lastFocusedBeforeMenu = null;
  var lastFocusedBeforeModal = null;
  var activeModal = null; // null | 'profileSwitcher' | 'exitDialog'
  var profileSwitcherOpenedFromMenu = false;
  var profileSwitcherCallback = null;
  var seasonMenuHooks = null;
  var onProfileHeaderClick = null;
  var transitionCleanupTimer = null;
  var modalHideTimer = null;
  var activeTabLabel = 'Início';

  function clearChildren(el) {
    while (el && el.firstChild) el.removeChild(el.firstChild);
  }

  function clearAutoCollapse() {
    if (autoCollapseTimer) {
      clearTimeout(autoCollapseTimer);
      autoCollapseTimer = null;
    }
  }

  function scheduleAutoCollapse() {
    clearAutoCollapse();
    autoCollapseTimer = setTimeout(function () {
      if (menuState === 'expanded' && !activeModal) {
        collapseMenu({ restoreFocus: true });
      }
    }, AUTO_COLLAPSE_MS);
  }

  function isPlayerOpen() {
    return Boolean(global.CrunchyPlayer && global.CrunchyPlayer.isOpen && global.CrunchyPlayer.isOpen());
  }

  function getActiveTab() {
    return activeTabId ? tabs[activeTabId] : null;
  }

  function getActivePage() {
    var tab = getActiveTab();
    if (!tab || !tab.stack.length) return null;
    return tab.stack[tab.stack.length - 1];
  }

  function getActivePageCount() {
    var tab = getActiveTab();
    return tab ? tab.stack.length : 0;
  }

  function canShowPill() {
    var page = getActivePage();
    if (!page || page.kind !== 'root') return false;
    if (isPlayerOpen() || activeModal) return false;
    return (page.scrollTarget || 0) === 0;
  }

  function canShowMenu() {
    if (isPlayerOpen() || activeModal) return false;
    return Boolean(getActivePage());
  }

  function updatePillLabel(text) {
    if (sideMenuPillLabel && text) {
      sideMenuPillLabel.textContent = text;
    }
    if (sideMenuPill) {
      sideMenuPill.setAttribute('aria-label', text ? 'Abrir menu — ' + text : 'Abrir menu');
    }
  }

  function syncActiveTabButtons() {
    var buttons = sideMenuItemsWrap.querySelectorAll('.side-menu-item');
    for (var i = 0; i < buttons.length; i += 1) {
      var tabId = buttons[i].getAttribute('data-tab');
      buttons[i].classList.toggle('is-active-tab', tabId === activeTabId);
    }
  }

  function getTabMenuButton(tabId) {
    return sideMenuItemsWrap.querySelector('.side-menu-item[data-tab="' + tabId + '"]');
  }

  function measureExpandedHeight() {
    var prevVis = sideMenuExpanded.style.visibility;
    var prevPos = sideMenuExpanded.style.position;
    sideMenuExpanded.style.visibility = 'hidden';
    sideMenuExpanded.style.position = 'relative';
    var h = sideMenuExpanded.scrollHeight || 560;
    sideMenuExpanded.style.visibility = prevVis;
    sideMenuExpanded.style.position = prevPos;
    var clamped = Math.min(Math.max(h, 420), 1010);
    sideMenuEl.style.setProperty('--sidebar-expanded-h', clamped + 'px');
  }

  function applyMenuClasses() {
    sideMenuEl.classList.toggle('state-hidden', menuState === 'hidden' || menuState === 'startup');
    sideMenuEl.classList.toggle('state-pill', menuState === 'pill');
    sideMenuEl.classList.toggle('state-expanded', menuState === 'expanded');
    sideMenuEl.setAttribute('aria-hidden', menuState === 'hidden' ? 'true' : 'false');
    sideMenuExpanded.setAttribute('aria-hidden', menuState === 'expanded' ? 'false' : 'true');
  }

  function setMenuState(nextState) {
    menuState = nextState;
    applyMenuClasses();
  }

  function refreshMenuVisibility() {
    if (menuState === 'expanded' || activeModal) return;
    if (canShowPill()) {
      updatePillLabel(activeTabLabel);
      setMenuState('pill');
    } else {
      setMenuState('hidden');
    }
  }

  // ---------------- Save / Restore Active Entry ----------------
  function saveCurrentEntrySnapshot() {
    var entry = getActivePage();
    if (!entry) return;
    if (menuState !== 'expanded' && !activeModal) {
      var focused = nav.getFocusEl();
      if (focused && entry.el && entry.el.contains(focused)) {
        entry.lastFocusedEl = focused;
      }
      entry.railMemory = Object.assign({}, nav.getRailMemory());
    }
    if (typeof entry.getScroll === 'function') {
      try {
        entry.scrollTarget = Math.max(0, Math.round(entry.getScroll() || 0));
      } catch (e) { /* ignore */ }
    }
  }

  function showOnlySubviewEl(el) {
    var views = tabbedPageEl.querySelectorAll('.subview');
    for (var i = 0; i < views.length; i += 1) {
      var v = views[i];
      v.classList.toggle('active', v === el);
    }
  }

  function runTransitionClass(el, cls, ms) {
    if (!el) return;
    el.classList.remove('tx-tab-in-left', 'tx-tab-in-right', 'tx-tab-out-left', 'tx-tab-out-right', 'tx-epic-push', 'tx-epic-pop', 'tx-crossfade');
    void el.offsetWidth;
    el.classList.add(cls);
    if (transitionCleanupTimer) clearTimeout(transitionCleanupTimer);
    transitionCleanupTimer = setTimeout(function () {
      el.classList.remove(cls);
    }, ms + 60);
  }

  function bindEntryFocus(entry, preferredEl) {
    if (!entry) return;
    var focusEl = preferredEl && entry.el && entry.el.contains(preferredEl) && preferredEl.isConnected
      ? preferredEl
      : entry.lastFocusedEl;
    if (typeof entry.onRestore === 'function') {
      entry.onRestore(entry, focusEl);
    } else if (entry.el) {
      nav.setScope(entry.el, {
        initialEl: focusEl,
        railMemory: entry.railMemory || (entry.railMemory = {}),
        onEdge: function (dir) {
          if (dir === 'left' || dir === 'up') {
            expandMenu();
          }
        },
      });
    }
  }

  // ---------------- TabbedPage Operations ----------------
  function registerTabs(tabDefs) {
    tabs = {};
    (tabDefs || []).forEach(function (def) {
      var rootEntry = {
        id: def.id + '-root',
        kind: 'root',
        viewName: def.id,
        el: def.el,
        scrollTarget: 0,
        lastFocusedEl: null,
        railMemory: {},
        state: {},
        onEnter: def.onEnter || null,
        onRestore: def.onRestore || null,
        onReset: def.onReset || null,
        onLeave: def.onLeave || null,
        getScroll: def.getScroll || null,
        shouldReturnToTop: def.shouldReturnToTop || null,
        returnToTop: def.returnToTop || null,
      };
      tabs[def.id] = {
        id: def.id,
        label: def.label,
        el: def.el,
        onEnter: def.onEnter || null,
        onReset: def.onReset || null,
        stack: [rootEntry],
      };
    });
  }

  function activateTab(tabId, opts) {
    var targetTab = tabs[tabId];
    if (!targetTab) return;
    opts = opts || {};

    var prevTabId = activeTabId;
    var prevEntry = getActivePage();

    // Clicking active tab in menu -> reset stack & return to top
    if (prevTabId === tabId) {
      if (opts.resetIfActive) {
        while (targetTab.stack.length > 1) {
          var removed = targetTab.stack.pop();
          if (removed && typeof removed.onLeave === 'function') removed.onLeave(removed);
        }
        var root = targetTab.stack[0];
        root.scrollTarget = 0;
        root.railMemory = {};
        root.lastFocusedEl = null;
        showOnlySubviewEl(root.el);
        runTransitionClass(root.el, 'tx-crossfade', 300);
        activeTabLabel = targetTab.label;
        updatePillLabel(activeTabLabel);
        syncActiveTabButtons();
        collapseMenu({ restoreFocus: false });
        if (typeof targetTab.onReset === 'function') targetTab.onReset(root);
        else bindEntryFocus(root, null);
        refreshMenuVisibility();
      } else {
        collapseMenu({ restoreFocus: true });
      }
      return;
    }

    // Save outgoing tab top entry state
    if (prevEntry) {
      saveCurrentEntrySnapshot();
      if (typeof prevEntry.onLeave === 'function') prevEntry.onLeave(prevEntry);
    }

    var prevIdx = TAB_ORDER.indexOf(prevTabId);
    var nextIdx = TAB_ORDER.indexOf(tabId);
    var slideInCls = (prevIdx === -1 || nextIdx >= prevIdx) ? 'tx-tab-in-right' : 'tx-tab-in-left';

    activeTabId = tabId;
    activeTabLabel = targetTab.label;
    syncActiveTabButtons();
    updatePillLabel(activeTabLabel);

    var nextEntry = getActivePage();
    showOnlySubviewEl(nextEntry.el);
    if (!opts.instant && prevTabId) {
      runTransitionClass(nextEntry.el, slideInCls, 300);
    }

    clearAutoCollapse();
    if (canShowPill()) setMenuState('pill');
    else setMenuState('hidden');

    if (nextEntry.kind === 'root' && !nextEntry.lastFocusedEl && typeof targetTab.onEnter === 'function') {
      targetTab.onEnter(nextEntry, opts);
    } else if (typeof nextEntry.onRestore === 'function') {
      nextEntry.onRestore(nextEntry, nextEntry.lastFocusedEl);
    } else if (typeof targetTab.onEnter === 'function') {
      targetTab.onEnter(nextEntry, opts);
    } else {
      bindEntryFocus(nextEntry, nextEntry.lastFocusedEl);
    }
  }

  function pushPage(entryDef) {
    var tab = getActiveTab();
    if (!tab) return null;

    var prevEntry = getActivePage();
    if (prevEntry) {
      saveCurrentEntrySnapshot();
      if (typeof prevEntry.onLeave === 'function') prevEntry.onLeave(prevEntry);
    }

    var entry = {
      id: entryDef.id || ('page-' + Date.now()),
      kind: entryDef.kind || 'detail',
      viewName: entryDef.viewName || 'detail',
      el: entryDef.el,
      scrollTarget: 0,
      lastFocusedEl: null,
      railMemory: entryDef.railMemory || {},
      state: entryDef.state || {},
      onRestore: entryDef.onRestore || null,
      onLeave: entryDef.onLeave || null,
      onPop: entryDef.onPop || null,
      getScroll: entryDef.getScroll || null,
      returnToTop: entryDef.returnToTop || null,
    };

    tab.stack.push(entry);
    // Enforce MAX_PAGES = 6 pruning oldest non-root entries below top
    while (tab.stack.length > MAX_PAGES) {
      tab.stack.splice(1, 1);
    }

    showOnlySubviewEl(entry.el);
    runTransitionClass(entry.el, 'tx-epic-push', 400);
    clearAutoCollapse();
    setMenuState('hidden');
    return entry;
  }

  function popPage() {
    var tab = getActiveTab();
    if (!tab || tab.stack.length <= 1) return false;

    var popped = tab.stack.pop();
    if (popped && typeof popped.onLeave === 'function') popped.onLeave(popped);
    if (popped && typeof popped.onPop === 'function') popped.onPop(popped);

    var uncovered = getActivePage();
    showOnlySubviewEl(uncovered.el);
    runTransitionClass(uncovered.el, 'tx-epic-pop', 400);

    refreshMenuVisibility();
    bindEntryFocus(uncovered, uncovered.lastFocusedEl);
    return true;
  }

  function reportScroll(scrollTarget) {
    var entry = getActivePage();
    if (!entry) return;
    entry.scrollTarget = Math.max(0, Math.round(scrollTarget || 0));
    refreshMenuVisibility();
  }

  // ---------------- SideMenu Morph ----------------
  function expandMenu(opts) {
    if (isPlayerOpen() || activeModal) return false;
    if (!canShowMenu()) return false;
    opts = opts || {};

    if (menuState !== 'expanded') {
      if (!opts.keepSavedFocus) {
        var cur = nav.getFocusEl();
        if (cur && !sideMenuEl.contains(cur)) {
          lastFocusedBeforeMenu = cur;
        }
      }
      saveCurrentEntrySnapshot();
    }

    measureExpandedHeight();
    updatePillLabel(activeTabLabel);
    syncActiveTabButtons();
    setMenuState('expanded');
    scheduleAutoCollapse();

    var targetBtn = opts.focusEl || getTabMenuButton(activeTabId) || getTabMenuButton(DEFAULT_TAB);
    nav.setScope(sideMenuExpanded, {
      initialEl: targetBtn,
      verticalOnly: true,
      onFocusChange: function () {
        scheduleAutoCollapse();
      },
      onEdge: function (dir) {
        if (dir === 'right') {
          collapseMenu({ restoreFocus: true });
        }
      },
    });
    return true;
  }

  function collapseMenu(opts) {
    opts = opts || {};
    clearAutoCollapse();
    if (menuState === 'hidden' && !opts.restoreFocus) return;

    if (canShowPill()) {
      updatePillLabel(activeTabLabel);
      setMenuState('pill');
    } else {
      setMenuState('hidden');
    }

    if (opts.restoreFocus) {
      var entry = getActivePage();
      var restoreEl = (lastFocusedBeforeMenu && lastFocusedBeforeMenu.isConnected && entry && entry.el && entry.el.contains(lastFocusedBeforeMenu))
        ? lastFocusedBeforeMenu
        : (entry ? entry.lastFocusedEl : null);
      bindEntryFocus(entry, restoreEl);
    }
  }

  function setProfileAvatar(imgEl, fallbackEl, profile) {
    var name = (profile && profile.profileName) || 'Perfil';
    fallbackEl.textContent = name.charAt(0).toUpperCase();
    fallbackEl.style.display = 'inline';
    imgEl.classList.remove('loaded');
    if (profile && profile.avatarUrl) {
      imgEl.onload = function () {
        imgEl.classList.add('loaded');
        fallbackEl.style.display = 'none';
      };
      imgEl.onerror = function () {
        imgEl.classList.remove('loaded');
        fallbackEl.style.display = 'inline';
      };
      imgEl.src = profile.avatarUrl;
    } else {
      imgEl.removeAttribute('src');
    }
  }

  function updateProfileIdentity(profile) {
    var name = (profile && profile.profileName) || 'Perfil';
    sideMenuHeaderName.textContent = name;
    setProfileAvatar(sideMenuPillAvatarImg, sideMenuPillAvatarFallback, profile);
    setProfileAvatar(sideMenuHeaderAvatarImg, sideMenuHeaderAvatarFallback, profile);
  }

  // ---------------- ModalLayer: ProfileSwitcher & ExitDialog ----------------
  function syncModalLayerVisibility() {
    var open = Boolean(activeModal);
    modalLayer.classList.toggle('is-open', open);
    modalLayer.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  function openProfileSwitcher(profiles, activeProfileId, onSelect, openedFromMenu) {
    if (modalHideTimer) { clearTimeout(modalHideTimer); modalHideTimer = null; }
    profileSwitcherOpenedFromMenu = Boolean(openedFromMenu);
    profileSwitcherCallback = onSelect || null;
    if (!profileSwitcherOpenedFromMenu) {
      lastFocusedBeforeModal = nav.getFocusEl();
    }

    clearAutoCollapse();
    activeModal = 'profileSwitcher';
    syncModalLayerVisibility();

    if (profileSwitcherOpenedFromMenu) {
      updatePillLabel('Trocar perfil');
      setMenuState('pill');
    }

    clearChildren(profileSwitcherGrid);
    var activeTile = null;
    var list = Array.isArray(profiles) ? profiles : [];
    list.forEach(function (p) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'profile-switcher-tile' + (p.isSelected || p.profileId === activeProfileId ? ' active' : '');
      btn.setAttribute('data-focusable', 'true');

      var av = document.createElement('div');
      av.className = 'profile-switcher-avatar';
      var initial = (p.profileName || '?').charAt(0).toUpperCase();
      var fb = document.createElement('span');
      fb.textContent = initial;
      av.appendChild(fb);
      if (p.avatarUrl) {
        var img = document.createElement('img');
        img.src = p.avatarUrl;
        img.alt = p.profileName || '';
        img.decoding = 'async';
        img.onload = function () { fb.style.display = 'none'; };
        img.onerror = function () { img.remove(); fb.style.display = 'inline'; };
        av.appendChild(img);
      }
      btn.appendChild(av);

      var nameEl = document.createElement('div');
      nameEl.className = 'profile-switcher-name';
      nameEl.textContent = p.profileName || 'Perfil';
      btn.appendChild(nameEl);

      btn.addEventListener('click', function () {
        var cb = profileSwitcherCallback;
        closeProfileSwitcher({ fromSelection: true });
        if (cb) cb(p);
      });

      if (!activeTile && (p.isSelected || p.profileId === activeProfileId)) {
        activeTile = btn;
      }
      profileSwitcherGrid.appendChild(btn);
    });

    profileSwitcherOverlay.classList.remove('is-hiding');
    profileSwitcherOverlay.classList.add('is-open');
    profileSwitcherOverlay.setAttribute('aria-hidden', 'false');

    nav.setScope(profileSwitcherPanel, {
      initialEl: activeTile,
      onEdge: function (dir) {
        if (dir === 'left' || dir === 'up') {
          closeProfileSwitcher({ restoreToMenuHeader: profileSwitcherOpenedFromMenu });
        }
      },
    });
  }

  function closeProfileSwitcher(opts) {
    opts = opts || {};
    if (activeModal !== 'profileSwitcher') return;
    activeModal = null;
    profileSwitcherOverlay.classList.remove('is-open');
    profileSwitcherOverlay.classList.add('is-hiding');
    profileSwitcherOverlay.setAttribute('aria-hidden', 'true');

    modalHideTimer = setTimeout(function () {
      profileSwitcherOverlay.classList.remove('is-hiding');
      syncModalLayerVisibility();
    }, 520);

    if (opts.fromSelection) {
      updatePillLabel(activeTabLabel);
      refreshMenuVisibility();
      return;
    }

    if (opts.restoreToMenuHeader || profileSwitcherOpenedFromMenu) {
      expandMenu({ keepSavedFocus: true, focusEl: sideMenuProfileHeader });
    } else {
      syncModalLayerVisibility();
      refreshMenuVisibility();
      bindEntryFocus(getActivePage(), lastFocusedBeforeModal);
    }
  }

  function openExitDialog() {
    if (activeModal === 'exitDialog') return;
    if (modalHideTimer) { clearTimeout(modalHideTimer); modalHideTimer = null; }
    clearAutoCollapse();
    lastFocusedBeforeModal = nav.getFocusEl();
    activeModal = 'exitDialog';
    syncModalLayerVisibility();
    exitDialogOverlay.classList.remove('is-hiding');
    exitDialogOverlay.classList.add('is-open');
    exitDialogOverlay.setAttribute('aria-hidden', 'false');

    nav.setScope(exitDialogCard, {
      initialEl: btnExitCancel,
    });
  }

  function closeExitDialog() {
    if (activeModal !== 'exitDialog') return;
    activeModal = null;
    exitDialogOverlay.classList.remove('is-open');
    exitDialogOverlay.classList.add('is-hiding');
    exitDialogOverlay.setAttribute('aria-hidden', 'true');

    modalHideTimer = setTimeout(function () {
      exitDialogOverlay.classList.remove('is-hiding');
      syncModalLayerVisibility();
    }, 120);

    if (menuState === 'expanded') {
      expandMenu({ keepSavedFocus: true, focusEl: getTabMenuButton(DEFAULT_TAB) });
    } else {
      refreshMenuVisibility();
      bindEntryFocus(getActivePage(), lastFocusedBeforeModal);
    }
  }

  function makeCheckmarkSvg() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'drawer-check');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.4');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function openSeasonPickerModal(labels, activeIdx, onSelect, restoreEl) {
    if (!seasonPickerOverlay || !seasonPickerModal || !seasonPickerList) return;
    if (modalHideTimer) { clearTimeout(modalHideTimer); modalHideTimer = null; }
    clearAutoCollapse();
    lastFocusedBeforeModal = restoreEl || nav.getFocusEl();
    activeModal = 'seasonPicker';
    syncModalLayerVisibility();

    clearChildren(seasonPickerList);
    var initEl = null;
    (labels || []).forEach(function (labelText, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'season-modal-item' + (idx === activeIdx ? ' active' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === activeIdx ? 'true' : 'false');
      btn.setAttribute('data-focusable', 'true');

      var span = document.createElement('span');
      span.textContent = labelText;
      btn.appendChild(span);
      if (idx === activeIdx) {
        btn.appendChild(makeCheckmarkSvg());
        initEl = btn;
      }

      btn.addEventListener('click', function () {
        closeSeasonPickerModal({ skipRestore: true });
        if (typeof onSelect === 'function') onSelect(idx);
      });

      seasonPickerList.appendChild(btn);
    });

    seasonPickerOverlay.classList.remove('is-hiding');
    seasonPickerOverlay.classList.add('is-open');
    seasonPickerOverlay.setAttribute('aria-hidden', 'false');

    nav.setScope(seasonPickerModal, {
      initialEl: initEl,
      verticalOnly: true,
      onFocusChange: function (el) {
        if (el) {
          try { el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
        }
      },
    });
  }

  function closeSeasonPickerModal(opts) {
    opts = opts || {};
    if (activeModal !== 'seasonPicker') return;
    activeModal = null;
    seasonPickerOverlay.classList.remove('is-open');
    seasonPickerOverlay.classList.add('is-hiding');
    seasonPickerOverlay.setAttribute('aria-hidden', 'true');

    modalHideTimer = setTimeout(function () {
      seasonPickerOverlay.classList.remove('is-hiding');
      syncModalLayerVisibility();
    }, 120);

    if (!opts.skipRestore) {
      refreshMenuVisibility();
      bindEntryFocus(getActivePage(), lastFocusedBeforeModal);
    }
  }

  function performAppExit() {
    try { global.close(); } catch (e) { /* ignore */ }
    setTimeout(function () {
      try {
        if (global.webOSSystem && typeof global.webOSSystem.platformBack === 'function') {
          global.webOSSystem.platformBack();
        } else if (global.PalmSystem && typeof global.PalmSystem.platformBack === 'function') {
          global.PalmSystem.platformBack();
        }
      } catch (e2) { /* ignore */ }
    }, 120);
  }

  // ---------------- Exact 5-Step Back State Machine ----------------
  function handleBack() {
    // 0. Player open (delegated to Player's own Back state machine)
    if (isPlayerOpen()) {
      if (typeof global.CrunchyPlayer.handleBack === 'function') {
        return global.CrunchyPlayer.handleBack();
      }
      if (global.CrunchyPlayer.isDrawerOpen && global.CrunchyPlayer.isDrawerOpen()) {
        global.CrunchyPlayer.closeDrawer();
      } else {
        global.CrunchyPlayer.close();
      }
      return true;
    }

    // 1. Close open modal / overlay / picker
    if (activeModal === 'exitDialog') {
      closeExitDialog();
      return true;
    }
    if (activeModal === 'seasonPicker') {
      closeSeasonPickerModal();
      return true;
    }
    if (activeModal === 'profileSwitcher') {
      closeProfileSwitcher({ restoreToMenuHeader: profileSwitcherOpenedFromMenu });
      return true;
    }
    if (seasonMenuHooks && seasonMenuHooks.isOpen && seasonMenuHooks.isOpen()) {
      seasonMenuHooks.close();
      return true;
    }

    // 2. SideMenu expanded state
    if (menuState === 'expanded') {
      var focused = nav.getFocusEl();
      var defaultBtn = getTabMenuButton(DEFAULT_TAB);
      if (focused !== defaultBtn && defaultBtn) {
        nav.focusElement(defaultBtn);
        return true;
      }
      if (getActivePageCount() > 1) {
        collapseMenu({ restoreFocus: true });
        return true;
      }
      openExitDialog();
      return true;
    }

    // 3. Pop current non-root page from active tab stack (e.g. Series Detail -> Home)
    if (getActivePageCount() > 1) {
      return popPage();
    }

    // 4. Root page scrolled (scrollTarget > 0) or below-top focus -> return to top
    var page = getActivePage();
    var needsTop = Boolean(page && page.kind === 'root' && ((page.scrollTarget || 0) > 0 || (typeof page.shouldReturnToTop === 'function' && page.shouldReturnToTop())));
    if (needsTop) {
      page.scrollTarget = 0;
      var tab = getActiveTab();
      if (typeof page.returnToTop === 'function') {
        page.returnToTop(page);
      } else if (tab && typeof tab.onReset === 'function') {
        tab.onReset(page);
      }
      refreshMenuVisibility();
      return true;
    }

    // 5. Root page at top with menu closed -> expand SideMenu
    if (canShowMenu()) {
      expandMenu();
      return true;
    }

    return false;
  }

  // ---------------- DOM Wiring ----------------
  sideMenuPill.addEventListener('click', function () {
    if (activeModal === 'profileSwitcher') {
      closeProfileSwitcher({ restoreToMenuHeader: profileSwitcherOpenedFromMenu });
      return;
    }
    expandMenu();
  });

  // Pointer click outside SideMenu surface collapses and restores exact focus
  sideMenuEl.addEventListener('click', function (evt) {
    if (menuState !== 'expanded') return;
    if (!sideMenuSurface.contains(evt.target)) {
      collapseMenu({ restoreFocus: true });
    }
  });

  // Pointer click outside ProfileSwitcher closes it
  profileSwitcherOverlay.addEventListener('click', function (evt) {
    if (!profileSwitcherPanel.contains(evt.target)) {
      closeProfileSwitcher({ restoreToMenuHeader: profileSwitcherOpenedFromMenu });
    }
  });

  // Pointer click outside Season Picker closes it
  if (seasonPickerOverlay) {
    seasonPickerOverlay.addEventListener('click', function (evt) {
      if (!seasonPickerModal.contains(evt.target)) {
        closeSeasonPickerModal();
      }
    });
  }

  sideMenuProfileHeader.addEventListener('click', function () {
    if (onProfileHeaderClick) onProfileHeaderClick();
  });

  sideMenuItemsWrap.addEventListener('click', function (evt) {
    var btn = evt.target && evt.target.closest ? evt.target.closest('.side-menu-item') : null;
    if (!btn) return;
    var tabId = btn.getAttribute('data-tab');
    if (tabId) {
      activateTab(tabId, { resetIfActive: true });
    }
  });

  btnExitCancel.addEventListener('click', closeExitDialog);
  btnExitConfirm.addEventListener('click', performAppExit);

  function toggleMenu() {
    if (isPlayerOpen()) return false;
    var shellEl = document.getElementById('shellView');
    if (!shellEl || !shellEl.classList.contains('active')) return false;

    if (activeModal === 'seasonPicker') {
      closeSeasonPickerModal({ skipRestore: true });
      return expandMenu();
    }
    if (activeModal === 'profileSwitcher') {
      closeProfileSwitcher({ restoreToMenuHeader: true });
      return true;
    }
    if (activeModal === 'exitDialog') {
      closeExitDialog();
      if (menuState !== 'expanded') expandMenu();
      return true;
    }
    if (menuState === 'expanded') {
      collapseMenu({ restoreFocus: true });
      return true;
    }
    return expandMenu();
  }

  function init(config) {
    config = config || {};
    onProfileHeaderClick = config.onProfileHeaderClick || null;
    if (Array.isArray(config.tabs)) {
      registerTabs(config.tabs);
    }
    nav.setBackHandler(handleBack);
    nav.setMenuKeyHandler(toggleMenu);
    nav.setExitHandler(openExitDialog);
    setMenuState('pill');
  }

  global.CrunchyShell = {
    DEFAULT_TAB: DEFAULT_TAB,
    init: init,
    activateTab: activateTab,
    pushPage: pushPage,
    popPage: popPage,
    getActiveTabId: function () { return activeTabId; },
    getActivePage: getActivePage,
    getActivePageCount: getActivePageCount,
    getMenuState: function () { return menuState; },
    expandMenu: expandMenu,
    collapseMenu: collapseMenu,
    toggleMenu: toggleMenu,
    reportScroll: reportScroll,
    refreshMenuVisibility: refreshMenuVisibility,
    updateProfileIdentity: updateProfileIdentity,
    openProfileSwitcher: openProfileSwitcher,
    closeProfileSwitcher: closeProfileSwitcher,
    openExitDialog: openExitDialog,
    closeExitDialog: closeExitDialog,
    openSeasonPickerModal: openSeasonPickerModal,
    closeSeasonPickerModal: closeSeasonPickerModal,
    isModalOpen: function () { return Boolean(activeModal); },
    getActiveModal: function () { return activeModal; },
    setSeasonMenuHooks: function (hooks) { seasonMenuHooks = hooks; },
    canShowPill: canShowPill,
    canShowMenu: canShowMenu,
    bindEntryFocus: bindEntryFocus,
  };
})(window);
