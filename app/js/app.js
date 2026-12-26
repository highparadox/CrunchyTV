(function (global) {
  'use strict';

  var bridge = global.CrunchyBridge;
  var nav = global.CrunchyNav;
  var shell = global.CrunchyShell;
  var player = global.CrunchyPlayer;

  // Views
  var splashView = document.getElementById('splashView');
  var splashStatus = document.getElementById('splashStatus');
  var loginView = document.getElementById('loginView');
  var loginQrBox = document.getElementById('loginQrBox');
  var loginCode = document.getElementById('loginCode');
  var loginExpiry = document.getElementById('loginExpiry');
  var loginStatus = document.getElementById('loginStatus');
  var btnRegenCode = document.getElementById('btnRegenCode');
  var shellView = document.getElementById('shellView');

  var homeView = document.getElementById('homeView');
  var homeCanvas = document.getElementById('homeCanvas');
  var homeFoldDim = document.getElementById('homeFoldDim');
  var shelfStage = document.getElementById('shelfStage');
  var heroContent = document.getElementById('heroContent');
  var heroSkeleton = document.getElementById('heroSkeleton');
  var heroBgA = document.getElementById('heroBgA');
  var heroBgB = document.getElementById('heroBgB');
  var heroTitle = document.getElementById('heroTitle');
  var heroMetaLine = document.getElementById('heroMetaLine');
  var heroDesc = document.getElementById('heroDesc');
  var heroPlayBtn = document.getElementById('heroPlayBtn');
  var heroPlayLabel = document.getElementById('heroPlayLabel');
  var heroBtnProgress = document.getElementById('heroBtnProgress');
  var heroBtnProgressFill = document.getElementById('heroBtnProgressFill');
  var heroInfoBtn = document.getElementById('heroInfoBtn');
  var homeRails = document.getElementById('homeRails');

  var searchView = document.getElementById('searchView');
  var searchInput = document.getElementById('searchInput');
  var searchClearBtn = document.getElementById('searchClearBtn');
  var searchSectionTitle = document.getElementById('searchSectionTitle');
  var searchStatus = document.getElementById('searchStatus');
  var searchGrid = document.getElementById('searchGrid');

  var watchlistView = document.getElementById('watchlistView');
  var watchlistSubtitle = document.getElementById('watchlistSubtitle');
  var watchlistEmpty = document.getElementById('watchlistEmpty');
  var watchlistGrid = document.getElementById('watchlistGrid');
  var watchlistCustomSection = document.getElementById('watchlistCustomSection');
  var watchlistCustomTrack = document.getElementById('watchlistCustomTrack');

  var historyView = document.getElementById('historyView');
  var historySubtitle = document.getElementById('historySubtitle');
  var historyEmpty = document.getElementById('historyEmpty');
  var historyGrid = document.getElementById('historyGrid');

  var seriesView = document.getElementById('seriesView');
  var seriesBg = document.getElementById('seriesBg');
  var seriesFoldDim = document.getElementById('seriesFoldDim');
  var seriesScroll = document.getElementById('seriesScroll');
  var seriesHero = document.getElementById('seriesHero');
  var seriesHeroSkeleton = document.getElementById('seriesHeroSkeleton');
  var seriesActionsSkeleton = document.getElementById('seriesActionsSkeleton');
  var seriesActions = document.getElementById('seriesActions');
  var seriesLogo = document.getElementById('seriesLogo');
  var seriesTitle = document.getElementById('seriesTitle');
  var seriesMetaLine = document.getElementById('seriesMetaLine');
  var seriesDesc = document.getElementById('seriesDesc');
  var seriesPlayBtn = document.getElementById('seriesPlayBtn');
  var seriesPlayLabel = document.getElementById('seriesPlayLabel');
  var seriesBtnProgress = document.getElementById('seriesBtnProgress');
  var seriesBtnProgressFill = document.getElementById('seriesBtnProgressFill');
  var seriesWatchlistBtn = document.getElementById('seriesWatchlistBtn');
  var seasonPickerSkeleton = document.getElementById('seasonPickerSkeleton');
  var seasonPickerWrap = document.getElementById('seasonPickerWrap');
  var seasonPickerBtn = document.getElementById('seasonPickerBtn');
  var seasonPickerLabel = document.getElementById('seasonPickerLabel');
  var seasonPickerChevron = document.getElementById('seasonPickerChevron');
  var episodeList = document.getElementById('episodeList');
  var seriesRelatedSection = document.getElementById('seriesRelatedSection');
  var seriesRelatedTrack = document.getElementById('seriesRelatedTrack');

  var profileView = document.getElementById('profileView');
  var profileScroll = document.getElementById('profileScroll');
  var profileOverview = document.getElementById('profileOverview');
  var profileAvatarImg = document.getElementById('profileAvatarImg');
  var profileAvatarFallback = document.getElementById('profileAvatarFallback');
  var profileHeading = document.getElementById('profileHeading');
  var profileSubline = document.getElementById('profileSubline');
  var btnSwitchProfile = document.getElementById('btnSwitchProfile');
  var btnGoWatchlist = document.getElementById('btnGoWatchlist');
  var btnGoHistory = document.getElementById('btnGoHistory');
  var btnProfileLogout = document.getElementById('btnProfileLogout');
  var settingsHelpTitle = document.getElementById('settingsHelpTitle');
  var settingsHelpText = document.getElementById('settingsHelpText');
  var settingsActiveProfileVal = document.getElementById('settingsActiveProfileVal');
  var settingsWatchlistCount = document.getElementById('settingsWatchlistCount');
  var settingsHistoryCount = document.getElementById('settingsHistoryCount');
  var settingsCustomListsWrap = document.getElementById('settingsCustomListsWrap');
  var settingsCustomLists = document.getElementById('settingsCustomLists');

  var profileListDetail = document.getElementById('profileListDetail');
  var profileListTitle = document.getElementById('profileListTitle');
  var profileListCount = document.getElementById('profileListCount');
  var profileListEmpty = document.getElementById('profileListEmpty');
  var profileListGrid = document.getElementById('profileListGrid');

  var toastEl = document.getElementById('toast');

  // State
  var heroLayerToggle = false;
  var heroTimer = null;
  var currentHeroItem = null;
  var pollTimer = null;
  var searchTimer = null;
  var toastTimer = null;

  var activeSeries = null;
  var displayedSeriesId = null;
  var activeSeriesInWatchlist = false;
  var activeSeriesSeasons = [];
  var activeSeasonIdx = 0;
  var activeSeriesRelated = [];
  var activeSeasonEpisodes = [];
  var activeSeriesReqId = 0;
  var activeSeasonReqId = 0;

  var cachedPopular = [];
  var cachedHomeWatchlist = [];
  var cachedProfiles = [];
  var activeProfileId = null;
  var activeProfileName = 'Perfil';
  var seriesSeedCache = {};
  var profileHubData = null;
  var profileRailRefs = [];
  var activeCustomList = null;
  var homeRailRefs = []; // [{ id, section, track, cards }]
  var homeScrollOffset = 0;
  var activeHomeRailIdx = -2;
  var heroLoadSeq = 0;
  var shakaPreloadScheduled = false;
  var homeLoadFailed = false;
  var bootRetries = 0;
  var shellInitialized = false;

  function logApp(level, args) {
    if (global.CrunchyLog && typeof global.CrunchyLog[level] === 'function') {
      global.CrunchyLog[level].apply(global.CrunchyLog, args);
    }
  }

  function friendlyError(res, fallback) {
    return (res && res.errorText) || fallback;
  }

  function handleAuthExpired(res) {
    if (res && res.authExpired) {
      stopDevicePoll();
      toast('Sessão expirada. Faça login novamente.');
      showTopView(loginView);
      startDeviceLogin();
      return true;
    }
    return false;
  }

  // ---------------- Utilities ----------------
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('visible');
    }, 2600);
  }
  player.setOnToast(toast);

  function fmtDuration(ms) {
    var totalMin = Math.round((ms || 0) / 60000);
    return totalMin > 0 ? totalMin + ' min' : '';
  }

  function disableSearchInput() {
    try { searchInput.blur(); } catch (e) { /* ignore */ }
    searchInput.disabled = true;
    searchInput.tabIndex = -1;
  }

  function enableSearchInput() {
    searchInput.disabled = false;
    searchInput.tabIndex = 0;
  }

  function showTopView(viewEl) {
    [splashView, loginView, shellView].forEach(function (v) {
      v.classList.toggle('active', v === viewEl);
    });
    if (viewEl !== shellView || shell.getActiveTabId() !== 'search') {
      disableSearchInput();
    }
  }

  function clearChildren(el) {
    while (el && el.firstChild) el.removeChild(el.firstChild);
  }

  function shortAudioLabel(loc) {
    if (!loc) return 'Japonês';
    var map = {
      'ja-JP': 'Japonês',
      'pt-BR': 'Português',
      'en-US': 'Inglês',
      'es-419': 'Espanhol',
      'es-ES': 'Espanhol',
      'fr-FR': 'Francês',
      'de-DE': 'Alemão',
      'it-IT': 'Italiano',
    };
    return map[loc] || loc;
  }

  function formatMetaLine(parts) {
    return parts.filter(Boolean).join(' · ');
  }

  var HERO_DEBOUNCE_MS = 300;

  function isOverlayBlocking() {
    return player.isOpen() || shell.isModalOpen() || shell.getMenuState() === 'expanded';
  }

  // ---------------- Hero Stage Scroll, Fade & Horizontal Anchor ----------------
  function updateHomeRailOpacities(scrollY, shelfBase, offsets) {
    var base = typeof shelfBase === 'number' ? shelfBase : (shelfStage ? shelfStage.offsetTop : 888);
    var tops = offsets;
    if (!tops) {
      tops = [];
      for (var r = 0; r < homeRailRefs.length; r += 1) {
        tops.push(homeRailRefs[r].section.offsetTop);
      }
    }
    for (var i = 0; i < homeRailRefs.length; i += 1) {
      var y = (base + tops[i]) - scrollY;
      var alpha = Math.max(0, Math.min(1, (y - 70) / 100));
      homeRailRefs[i].section.style.opacity = alpha.toFixed(3);
    }
  }

  function scrollHomeCanvas(railIdx) {
    if (railIdx === activeHomeRailIdx) return;
    activeHomeRailIdx = railIdx;

    // Batch all layout reads BEFORE any style writes
    var shelfBase = shelfStage ? shelfStage.offsetTop : 888;
    var tops = [];
    for (var i = 0; i < homeRailRefs.length; i += 1) {
      tops.push(homeRailRefs[i].section.offsetTop);
    }

    if (railIdx < 0 || !homeRailRefs[railIdx]) {
      homeScrollOffset = 0;
      homeCanvas.style.transform = 'translate3d(0, 0px, 0)';
      homeFoldDim.style.opacity = '0';
      updateHomeRailOpacities(0, shelfBase, tops);
      shell.reportScroll(0);
      return;
    }
    var railTop = shelfBase + tops[railIdx];
    var scrollY = Math.max(0, railTop - 160);
    homeScrollOffset = scrollY;
    homeCanvas.style.transform = 'translate3d(0, -' + Math.round(scrollY) + 'px, 0)';
    homeFoldDim.style.opacity = '0.72';
    updateHomeRailOpacities(scrollY, shelfBase, tops);
    shell.reportScroll(scrollY);
  }

  function computeHorizontalTrackX(trackEl, cardEl) {
    if (!trackEl || !cardEl) return null;
    var wrap = trackEl.parentElement;
    var wrapWidth = wrap ? wrap.clientWidth : 1920;
    var padSide = 80;
    var visibleWidth = Math.max(410, wrapWidth - padSide * 2);
    var curX = Number(trackEl.dataset.scrollX || 0);
    var cardLeft = cardEl.offsetLeft;
    var cardRight = cardLeft + cardEl.offsetWidth;
    var maxScroll = Math.max(0, trackEl.scrollWidth - visibleWidth);
    var nextX = curX;
    if (cardLeft < curX) {
      nextX = cardLeft;
    } else if (cardRight > curX + visibleWidth) {
      nextX = cardRight - visibleWidth;
    }
    return Math.max(0, Math.min(maxScroll, nextX));
  }

  function applyHorizontalTrackX(trackEl, nextX) {
    if (!trackEl || nextX === null || nextX === undefined) return;
    trackEl.dataset.scrollX = String(nextX);
    trackEl.style.transform = 'translate3d(-' + Math.round(nextX) + 'px, 0, 0)';
  }

  function translateHorizontalTrack(trackEl, cardEl) {
    var nextX = computeHorizontalTrackX(trackEl, cardEl);
    applyHorizontalTrackX(trackEl, nextX);
  }

  function updateSeriesFold() {
    if (!seriesFoldDim || !seriesScroll) return;
    var fold = Math.max(0, Math.min(1, seriesScroll.scrollTop / 420));
    seriesFoldDim.style.opacity = (fold * 0.72).toFixed(3);
  }

  seriesScroll.addEventListener('scroll', updateSeriesFold);

  // ---------------- Spatial Focus Scope Binders ----------------
  function bindHomeScope(entry, preferredEl) {
    var initEl = preferredEl;
    if (!initEl || !homeView.contains(initEl)) {
      initEl = heroPlayBtn;
    }
    nav.setScope(homeView, {
      initialEl: initEl,
      railMemory: entry ? entry.railMemory : undefined,
      onFocusChange: function (el, info) {
        var railIdx = -1;
        if (info && info.railEl) {
          for (var i = 0; i < homeRailRefs.length; i += 1) {
            if (homeRailRefs[i].track === info.railEl) {
              railIdx = i;
              break;
            }
          }
        }
        if (railIdx >= 0) {
          var track = homeRailRefs[railIdx].track;
          var nextX = computeHorizontalTrackX(track, el);
          scrollHomeCanvas(railIdx);
          applyHorizontalTrackX(track, nextX);
        } else {
          scrollHomeCanvas(-1);
        }
      },
      onEdge: function (dir) {
        if (dir === 'left' || dir === 'up') {
          shell.expandMenu();
        }
      },
    });
  }

  function resetHomeToTop(entry) {
    activeHomeRailIdx = -2;
    scrollHomeCanvas(-1);
    if (homeRailRefs[0]) {
      homeRailRefs[0].track.dataset.scrollX = '0';
      homeRailRefs[0].track.style.transform = 'translate3d(0, 0, 0)';
    }
    if (entry) {
      entry.scrollTarget = 0;
      entry.lastFocusedEl = heroPlayBtn;
    }
    bindHomeScope(entry, heroPlayBtn);
  }

  function bindSearchScope(entry, preferredEl) {
    var initEl = preferredEl && searchView.contains(preferredEl) ? preferredEl : searchInput;
    nav.setScope(searchView, {
      initialEl: initEl,
      railMemory: entry ? entry.railMemory : undefined,
      onFocusChange: function (el) {
        if (el === searchInput || el === searchClearBtn) {
          searchView.scrollTop = 0;
          shell.reportScroll(0);
        } else if (el) {
          try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
        }
      },
      onEdge: function (dir) {
        if (dir === 'left' || (dir === 'up' && searchView.scrollTop <= 2)) {
          shell.expandMenu();
        }
      },
    });
  }

  function bindWatchlistScope(entry, preferredEl) {
    var initEl = preferredEl && watchlistView.contains(preferredEl) ? preferredEl : null;
    nav.setScope(watchlistView, {
      initialEl: initEl,
      railMemory: entry ? entry.railMemory : undefined,
      onFocusChange: function (el, info) {
        if (info && info.railEl === watchlistCustomTrack) {
          translateHorizontalTrack(watchlistCustomTrack, el);
        }
        if (el) {
          var rect = el.getBoundingClientRect();
          if (rect.top < 220) {
            watchlistView.scrollTop = 0;
            shell.reportScroll(0);
          } else {
            try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
          }
        }
      },
      onEdge: function (dir) {
        if (dir === 'left' || (dir === 'up' && watchlistView.scrollTop <= 2)) {
          shell.expandMenu();
        }
      },
    });
  }

  function bindHistoryScope(entry, preferredEl) {
    var initEl = preferredEl && historyView.contains(preferredEl) ? preferredEl : null;
    nav.setScope(historyView, {
      initialEl: initEl,
      railMemory: entry ? entry.railMemory : undefined,
      onFocusChange: function (el) {
        if (el) {
          var rect = el.getBoundingClientRect();
          if (rect.top < 240) {
            historyView.scrollTop = 0;
            shell.reportScroll(0);
          } else {
            try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
          }
        }
      },
      onEdge: function (dir) {
        if (dir === 'left' || (dir === 'up' && historyView.scrollTop <= 2)) {
          shell.expandMenu();
        }
      },
    });
  }

  function bindSeriesScope(entry, preferredEl) {
    var initEl = preferredEl;
    if (!initEl || !seriesView.contains(initEl)) {
      initEl = (!seriesPlayBtn.disabled && !seriesActions.classList.contains('is-hidden'))
        ? seriesPlayBtn
        : (!seasonPickerBtn.disabled && !seasonPickerWrap.classList.contains('is-hidden') ? seasonPickerBtn : null);
    }
    nav.setScope(seriesView, {
      initialEl: initEl,
      railMemory: entry ? entry.railMemory : undefined,
      onFocusChange: function (el, info) {
        if (el === seriesPlayBtn || el === seriesWatchlistBtn) {
          seriesScroll.scrollTop = 0;
          shell.reportScroll(0);
        } else if (el === seasonPickerBtn) {
          seriesScroll.scrollTop = 480;
        } else if (info && info.railEl === episodeList) {
          translateHorizontalTrack(episodeList, el);
          seriesScroll.scrollTop = 520;
        } else if (info && info.railEl === seriesRelatedTrack) {
          translateHorizontalTrack(seriesRelatedTrack, el);
          seriesScroll.scrollTop = seriesScroll.scrollHeight;
        } else if (el) {
          try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
        }
        updateSeriesFold();
      },
      onEdge: function (dir) {
        if (dir === 'left' || (dir === 'up' && seriesScroll.scrollTop <= 2)) {
          shell.expandMenu();
        }
      },
    });
  }

  function bindProfileScope(entry, preferredEl) {
    var listCol = profileOverview.querySelector('.settings-list-col') || profileView;
    var initEl = preferredEl && listCol.contains(preferredEl) ? preferredEl : btnSwitchProfile;
    nav.setScope(listCol, {
      initialEl: initEl,
      verticalOnly: true,
      onFocusChange: function (el) {
        if (el && settingsHelpTitle && settingsHelpText) {
          var ht = el.getAttribute('data-help-title');
          var hx = el.getAttribute('data-help-text');
          if (ht) settingsHelpTitle.textContent = ht;
          if (hx) settingsHelpText.textContent = hx;
        }
        if (el === btnSwitchProfile) {
          profileScroll.scrollTop = 0;
          shell.reportScroll(0);
        } else if (el) {
          try { el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
        }
      },
      onEdge: function (dir) {
        if (dir === 'left' || (dir === 'up' && profileScroll.scrollTop <= 2)) {
          shell.expandMenu();
        }
      },
    });
  }

  // ---------------- Hero Crossfade (300ms debounce, 600ms CSS crossfade) ----------------
  function applyHeroUpdate(item, isEpisode) {
    heroTitle.textContent = isEpisode ? (item.seriesTitle || item.title) : item.title;
    heroDesc.textContent = isEpisode
      ? ((item.title ? item.title + '. ' : '') + (item.description || ''))
      : (item.description || '');

    var metaParts = [];
    if (isEpisode) {
      var epCode = [];
      if (item.seasonNumber) epCode.push('T' + item.seasonNumber);
      if (item.episodeNumber) epCode.push('E' + item.episodeNumber);
      if (epCode.length) metaParts.push(epCode.join(' '));
      if (item.durationMs) metaParts.push(fmtDuration(item.durationMs));
      if (item.progressPct > 0 && item.progressPct < 100) metaParts.push(item.progressPct + '% assistido');
      metaParts.push(shortAudioLabel(item.audioLocale) + ' / PT-BR');
    } else {
      if (item.year) metaParts.push(String(item.year));
      if (item.seasonCount) metaParts.push(item.seasonCount + (item.seasonCount === 1 ? ' temporada' : ' temporadas'));
      if (item.isSubbed) metaParts.push('Japonês / PT-BR');
      if (item.isDubbed) metaParts.push('Dublado');
    }
    heroMetaLine.textContent = formatMetaLine(metaParts);

    var hasResume = isEpisode && item.progressPct > 0 && item.progressPct < 100;
    heroPlayLabel.textContent = hasResume ? 'Continuar' : 'Assistir';
    heroBtnProgress.classList.toggle('visible', hasResume);
    heroBtnProgressFill.style.width = hasResume ? (item.progressPct + '%') : '0%';
    heroInfoBtn.style.display = (isEpisode ? item.seriesId : item.id) ? 'inline-flex' : 'none';

    var bgUrl = item.heroWide || item.posterWide || item.thumbnail || '';
    if (bgUrl) {
      var nextImg = heroLayerToggle ? heroBgA : heroBgB;
      var prevImg = heroLayerToggle ? heroBgB : heroBgA;
      if (prevImg.src !== bgUrl) {
        var seq = ++heroLoadSeq;
        var swap = function () {
          if (seq !== heroLoadSeq) return;
          nextImg.classList.add('visible');
          prevImg.classList.remove('visible');
          heroLayerToggle = !heroLayerToggle;
        };
        nextImg.onload = null;
        nextImg.onerror = null;
        nextImg.src = bgUrl;
        if (typeof nextImg.decode === 'function') {
          nextImg.decode().then(swap, swap);
        } else {
          nextImg.onload = swap;
        }
      }
    }
  }

  function updateHero(item, isEpisode, immediate) {
    if (!item) return;
    currentHeroItem = { item: item, isEpisode: Boolean(isEpisode) };
    if (heroTimer) {
      clearTimeout(heroTimer);
      heroTimer = null;
    }
    if (immediate) {
      applyHeroUpdate(item, Boolean(isEpisode));
      return;
    }
    heroTimer = setTimeout(function () {
      applyHeroUpdate(item, Boolean(isEpisode));
    }, HERO_DEBOUNCE_MS);
  }

  heroPlayBtn.addEventListener('click', function () {
    if (homeLoadFailed) {
      loadHome(false, true);
      return;
    }
    if (!currentHeroItem) return;
    if (currentHeroItem.isEpisode) player.playEpisode(currentHeroItem.item);
    else openSeries(currentHeroItem.item.id, true, currentHeroItem.item);
  });
  heroInfoBtn.addEventListener('click', function () {
    if (!currentHeroItem) return;
    var sid = currentHeroItem.isEpisode ? currentHeroItem.item.seriesId : currentHeroItem.item.id;
    if (!sid) return;
    var seed = currentHeroItem.isEpisode
      ? (seriesSeedCache[sid] || {
          id: sid,
          title: currentHeroItem.item.seriesTitle || '',
          heroWide: currentHeroItem.item.heroWide || currentHeroItem.item.thumbnail || '',
          posterWide: currentHeroItem.item.heroWide || currentHeroItem.item.thumbnail || '',
          description: '',
        })
      : currentHeroItem.item;
    openSeries(sid, false, seed);
  });

  // ---------------- Series Seed Cache & Skeleton Factories ----------------
  function cacheSeriesSeed(item, isEpisode) {
    if (!item) return;
    if (isEpisode) {
      var sid = item.seriesId;
      if (!sid) return;
      var prevEp = seriesSeedCache[sid];
      if (!prevEp) {
        seriesSeedCache[sid] = {
          id: sid,
          title: item.seriesTitle || '',
          description: '',
          heroWide: item.heroWide || item.thumbnail || '',
          posterWide: item.heroWide || item.thumbnail || '',
        };
      } else {
        if (!prevEp.title && item.seriesTitle) prevEp.title = item.seriesTitle;
        if (!prevEp.heroWide && (item.heroWide || item.thumbnail)) prevEp.heroWide = item.heroWide || item.thumbnail;
      }
      return;
    }
    if (!item.id) return;
    var prev = seriesSeedCache[item.id] || {};
    seriesSeedCache[item.id] = {
      id: item.id,
      title: item.title || prev.title || '',
      description: item.description || prev.description || '',
      heroWide: item.heroWide || item.posterWide || prev.heroWide || '',
      posterWide: item.posterWide || prev.posterWide || '',
      year: item.year || prev.year || null,
      seasonCount: item.seasonCount || prev.seasonCount || null,
      isSubbed: item.isSubbed !== undefined ? Boolean(item.isSubbed) : Boolean(prev.isSubbed),
      isDubbed: item.isDubbed !== undefined ? Boolean(item.isDubbed) : Boolean(prev.isDubbed),
    };
  }

  function makeSkelEl(cls) {
    var d = document.createElement('div');
    d.className = 'skel ' + cls;
    return d;
  }

  function buildEpisodeSkeletonRail(count) {
    clearChildren(episodeList);
    episodeList.dataset.scrollX = '0';
    episodeList.style.transform = 'translate3d(0, 0, 0)';
    var n = count || 4;
    for (var i = 0; i < n; i += 1) {
      var card = document.createElement('div');
      card.className = 'skel-episode-card';
      card.setAttribute('aria-hidden', 'true');
      card.appendChild(makeSkelEl('skel-media'));
      var lines = document.createElement('div');
      lines.className = 'skel-ep-lines';
      lines.appendChild(makeSkelEl('skel-ep-kicker'));
      lines.appendChild(makeSkelEl('skel-ep-title'));
      lines.appendChild(makeSkelEl('skel-ep-desc'));
      card.appendChild(lines);
      episodeList.appendChild(card);
    }
  }

  function buildRelatedSkeletonRail(count) {
    clearChildren(seriesRelatedTrack);
    seriesRelatedTrack.dataset.scrollX = '0';
    seriesRelatedTrack.style.transform = 'translate3d(0, 0, 0)';
    seriesRelatedSection.classList.remove('is-hidden');
    var n = count || 6;
    for (var i = 0; i < n; i += 1) {
      var card = document.createElement('div');
      card.className = 'skel-rail-poster';
      card.setAttribute('aria-hidden', 'true');
      card.appendChild(makeSkelEl('skel-media'));
      card.appendChild(makeSkelEl('skel-card-line-1'));
      seriesRelatedTrack.appendChild(card);
    }
  }

  function setSeasonPickerSkeleton(loading) {
    seasonPickerSkeleton.classList.toggle('visible', Boolean(loading));
    seasonPickerWrap.classList.toggle('is-hidden', Boolean(loading));
  }

  function buildPosterGridSkeletons(container, count) {
    clearChildren(container);
    var n = count || 10;
    for (var i = 0; i < n; i += 1) {
      var card = document.createElement('div');
      card.className = 'skel-card-poster';
      card.setAttribute('aria-hidden', 'true');
      card.appendChild(makeSkelEl('skel-media'));
      card.appendChild(makeSkelEl('skel-card-line-1'));
      container.appendChild(card);
    }
  }

  function buildRailSkeletonSection(title, isLandscape, count) {
    var sec = document.createElement('section');
    sec.className = 'rail is-active-rail';
    sec.setAttribute('aria-hidden', 'true');
    if (title) {
      var h = document.createElement('h2');
      h.className = 'rail-title';
      h.textContent = title;
      sec.appendChild(h);
    } else {
      sec.appendChild(makeSkelEl('skel-rail-heading'));
    }
    var wrap = document.createElement('div');
    wrap.className = 'rail-track-wrap';
    var track = document.createElement('div');
    track.className = 'rail-track';
    var n = count || (isLandscape ? 5 : 7);
    for (var i = 0; i < n; i += 1) {
      var card = document.createElement('div');
      card.className = isLandscape ? 'skel-card-16x9' : 'skel-rail-poster';
      card.appendChild(makeSkelEl('skel-media'));
      card.appendChild(makeSkelEl('skel-card-line-1'));
      if (isLandscape) card.appendChild(makeSkelEl('skel-card-line-2'));
      track.appendChild(card);
    }
    wrap.appendChild(track);
    sec.appendChild(wrap);
    return sec;
  }

  // ---------------- Card Builders ----------------
  function createEpisodeCard(ep, updateHeroOnFocus) {
    cacheSeriesSeed(ep, true);
    var btn = document.createElement('button');
    btn.className = 'card card-landscape';
    btn.setAttribute('data-focusable', 'true');
    btn._crunchyItem = { type: 'episode', data: ep };

    var mediaWrap = document.createElement('div');
    mediaWrap.className = 'card-media-wrap';
    var media = document.createElement('div');
    media.className = 'card-media';
    var img = document.createElement('img');
    img.src = ep.thumbnail || '';
    img.alt = ep.seriesTitle || ep.title || '';
    img.loading = 'lazy';
    img.decoding = 'async';
    media.appendChild(img);

    if (ep.progressPct > 0) {
      media.classList.add('has-progress');
      var bar = document.createElement('div');
      bar.className = 'card-progress';
      var fill = document.createElement('div');
      fill.className = 'card-progress-fill';
      fill.style.width = ep.progressPct + '%';
      bar.appendChild(fill);
      media.appendChild(bar);
    }
    mediaWrap.appendChild(media);
    btn.appendChild(mediaWrap);

    var lbl = document.createElement('div');
    lbl.className = 'card-label';
    lbl.textContent = ep.seriesTitle || ep.title;
    btn.appendChild(lbl);

    var sub = document.createElement('div');
    sub.className = 'card-sub';
    var code = [];
    if (ep.seasonNumber) code.push('T' + ep.seasonNumber);
    if (ep.episodeNumber) code.push('E' + ep.episodeNumber);
    sub.textContent = (code.length ? code.join(' ') + ' • ' : '') + (ep.title || '');
    btn.appendChild(sub);

    if (updateHeroOnFocus !== false) {
      btn.addEventListener('focus', function () { updateHero(ep, true); });
    }
    btn.addEventListener('click', function () { player.playEpisode(ep); });
    return btn;
  }

  function createCustomListCard(list) {
    var btn = document.createElement('button');
    btn.className = 'clist-card';
    btn.setAttribute('data-focusable', 'true');

    var titleEl = document.createElement('div');
    titleEl.className = 'clist-title';
    titleEl.textContent = list.title || 'Sem título';
    btn.appendChild(titleEl);

    var countEl = document.createElement('div');
    countEl.className = 'clist-count';
    countEl.textContent = list.total === 1 ? '1 título' : (list.total + ' títulos');
    btn.appendChild(countEl);

    btn.addEventListener('click', function () { openCustomList(list); });
    return btn;
  }

  function createSeriesCard(series, updateOnFocus) {
    cacheSeriesSeed(series, false);
    var btn = document.createElement('button');
    btn.className = 'card card-portrait';
    btn.setAttribute('data-focusable', 'true');
    btn._crunchyItem = { type: 'series', data: series };

    var mediaWrap = document.createElement('div');
    mediaWrap.className = 'card-media-wrap';
    var media = document.createElement('div');
    media.className = 'card-media';
    var img = document.createElement('img');
    img.src = series.posterTall || series.posterWide || '';
    img.alt = series.title || '';
    img.loading = 'lazy';
    img.decoding = 'async';
    media.appendChild(img);
    mediaWrap.appendChild(media);
    btn.appendChild(mediaWrap);

    var lbl = document.createElement('div');
    lbl.className = 'card-label';
    lbl.textContent = series.title;
    btn.appendChild(lbl);

    if (updateOnFocus) {
      btn.addEventListener('focus', function () { updateHero(series, false); });
    }
    btn.addEventListener('click', function () { openSeries(series.id, false, series); });
    return btn;
  }

  function renderRail(title, items, mode, updateHeroOnFocus, railId) {
    if (!items || !items.length) return null;
    var sec = document.createElement('section');
    sec.className = 'rail';
    var h = document.createElement('h2');
    h.className = 'rail-title';
    h.textContent = title;
    sec.appendChild(h);

    var wrap = document.createElement('div');
    wrap.className = 'rail-track-wrap';
    var track = document.createElement('div');
    track.className = 'rail-track';
    if (railId) track.setAttribute('data-rail-id', railId);
    var cards = [];
    var shouldUpdateHero = updateHeroOnFocus !== false;
    items.forEach(function (item) {
      var c;
      if (mode === 'episode' || mode === true) c = createEpisodeCard(item, shouldUpdateHero);
      else if (mode === 'custom-list') c = createCustomListCard(item);
      else c = createSeriesCard(item, shouldUpdateHero);
      track.appendChild(c);
      cards.push(c);
    });
    wrap.appendChild(track);
    sec.appendChild(wrap);
    return { id: railId || title, section: sec, track: track, cards: cards };
  }

  // ---------------- Home Loader ----------------
  async function loadHome(preserveFocus, forceRefresh) {
    var isCold = homeRailRefs.length === 0;
    if (isCold) {
      heroContent.classList.add('is-loading-hero');
      heroSkeleton.classList.add('visible');
      heroPlayBtn.disabled = true;
      heroInfoBtn.disabled = true;
      clearChildren(homeRails);
      homeRails.appendChild(buildRailSkeletonSection('', true, 4));
      homeRails.appendChild(buildRailSkeletonSection('', false, 6));
    }

    var res = await bridge.call('getHomeData', { locale: 'pt-BR', forceRefresh: Boolean(forceRefresh) });
    if (!res || !res.returnValue) {
      logApp('warn', ['[app:loadHome]', res && res.errorCode, res && res.errorText]);
      if (handleAuthExpired(res)) return null;
      var homeErrMsg = friendlyError(res, 'Erro ao carregar catálogo');
      toast(homeErrMsg);
      if (isCold) {
        homeLoadFailed = true;
        heroContent.classList.remove('is-loading-hero');
        heroSkeleton.classList.remove('visible');
        clearChildren(homeRails);
        heroTitle.textContent = 'Não foi possível carregar o catálogo';
        heroMetaLine.textContent = '';
        heroDesc.textContent = friendlyError(res, 'Verifique sua conexão e tente novamente.');
        heroPlayLabel.textContent = 'Tentar novamente';
        heroBtnProgress.classList.remove('visible');
        heroPlayBtn.disabled = false;
        heroInfoBtn.style.display = 'none';
        if (shell.getActiveTabId() === 'home' && shell.getActivePage() && shell.getActivePage().kind === 'root' && !isOverlayBlocking()) {
          bindHomeScope(shell.getActivePage(), heroPlayBtn);
        }
      }
      return null;
    }
    homeLoadFailed = false;

    (res.continueWatching || []).forEach(function (ep) { cacheSeriesSeed(ep, true); });
    (res.watchlist || []).forEach(function (s) { cacheSeriesSeed(s, false); });
    (res.recommended || []).forEach(function (s) { cacheSeriesSeed(s, false); });
    (res.popular || []).forEach(function (s) { cacheSeriesSeed(s, false); });
    (res.newlyAdded || []).forEach(function (s) { cacheSeriesSeed(s, false); });

    heroContent.classList.remove('is-loading-hero');
    heroSkeleton.classList.remove('visible');
    heroPlayBtn.disabled = false;
    heroInfoBtn.disabled = false;

    cachedPopular = Array.isArray(res.popular) ? res.popular : [];
    cachedHomeWatchlist = Array.isArray(res.watchlist) ? res.watchlist : [];
    clearChildren(homeRails);
    homeRailRefs = [];
    activeHomeRailIdx = -2;

    var r1 = renderRail('Continuar assistindo', res.continueWatching, 'episode', true, 'home-continue');
    var r2 = renderRail('Minha lista', res.watchlist, 'series', true, 'home-watchlist');
    var rRec = renderRail('Recomendados para você', res.recommended, 'series', true, 'home-recommended');
    var r3 = renderRail('Populares no Brasil', res.popular, 'series', true, 'home-popular');
    var r4 = renderRail('Recém-adicionados', res.newlyAdded, 'series', true, 'home-newly-added');

    [r1, r2, rRec, r3, r4].forEach(function (ref) {
      if (ref) {
        homeRails.appendChild(ref.section);
        homeRailRefs.push(ref);
      }
    });

    if (res.continueWatching && res.continueWatching[0]) {
      updateHero(res.continueWatching[0], true, true);
    } else if (res.popular && res.popular[0]) {
      updateHero(res.popular[0], false, true);
    }

    if (shell.getActiveTabId() === 'home' && shell.getActivePage() && shell.getActivePage().kind === 'root' && !isOverlayBlocking()) {
      var homeEntry = shell.getActivePage();
      if (preserveFocus && homeEntry.lastFocusedEl && homeView.contains(homeEntry.lastFocusedEl)) {
        bindHomeScope(homeEntry, homeEntry.lastFocusedEl);
      } else {
        scrollHomeCanvas(-1);
        bindHomeScope(homeEntry, heroPlayBtn);
      }
    }
    if (!shakaPreloadScheduled) {
      shakaPreloadScheduled = true;
      setTimeout(function () {
        if (player.preload) player.preload();
      }, 3000);
    }
    return res;
  }

  // ---------------- Search ----------------
  function renderSearchPopular() {
    clearChildren(searchGrid);
    searchSectionTitle.textContent = 'Populares no Brasil';
    searchStatus.textContent = '';
    if (cachedPopular.length > 0) {
      cachedPopular.forEach(function (item) {
        searchGrid.appendChild(createSeriesCard(item, false));
      });
    } else {
      buildPosterGridSkeletons(searchGrid, 12);
      loadHome(true).then(function () {
        if (shell.getActiveTabId() === 'search' && !String(searchInput.value || '').trim()) {
          renderSearchPopular();
          bindSearchScope(shell.getActivePage(), searchInput);
        }
      });
    }
  }

  async function runSearch(query) {
    var q = String(query || '').trim();
    if (!q) {
      renderSearchPopular();
      if (shell.getActiveTabId() === 'search' && !isOverlayBlocking()) {
        bindSearchScope(shell.getActivePage(), searchInput);
      }
      return;
    }
    searchSectionTitle.textContent = 'Resultados para "' + q + '"';
    searchStatus.textContent = '';
    buildPosterGridSkeletons(searchGrid, 12);
    var res = await bridge.call('searchCatalog', { query: q, limit: 20 });
    if (String(searchInput.value || '').trim() !== q) return;
    clearChildren(searchGrid);
    if (!res || !res.returnValue) {
      logApp('warn', ['[app:search]', res && res.errorCode, res && res.errorText]);
      if (handleAuthExpired(res)) return;
      searchStatus.textContent = friendlyError(res, 'Erro ao buscar no catálogo.');
      return;
    }
    var list = res.results || [];
    searchStatus.textContent = list.length ? '' : 'Nenhum título encontrado para "' + q + '".';
    list.forEach(function (item) {
      searchGrid.appendChild(createSeriesCard(item, false));
    });
    if (shell.getActiveTabId() === 'search' && !isOverlayBlocking()) {
      bindSearchScope(shell.getActivePage(), searchInput);
    }
  }

  searchInput.addEventListener('input', function () {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { runSearch(searchInput.value); }, 360);
  });
  searchInput.addEventListener('focus', function () {
    searchView.classList.add('is-keyboard-open');
  });
  searchInput.addEventListener('blur', function () {
    searchView.classList.remove('is-keyboard-open');
  });
  searchClearBtn.addEventListener('click', function () {
    searchInput.value = '';
    renderSearchPopular();
    bindSearchScope(shell.getActivePage(), searchInput);
  });
  searchView.addEventListener('scroll', function () {
    if (shell.getActiveTabId() === 'search' && shell.getActivePage() && shell.getActivePage().kind === 'root') {
      shell.reportScroll(searchView.scrollTop);
    }
  });

  // ---------------- Watchlist & History Root Tabs ----------------
  async function ensureProfileHubData(force) {
    if (profileHubData && !force) return profileHubData;
    var res = await bridge.call('getProfileHubData', { locale: 'pt-BR' });
    if (res && res.returnValue) {
      profileHubData = res;
      if (Array.isArray(res.profiles) && res.profiles.length) cachedProfiles = res.profiles;
      if (res.activeProfile) {
        activeProfileId = res.activeProfile.profileId || activeProfileId;
        activeProfileName = res.activeProfile.profileName || activeProfileName;
        shell.updateProfileIdentity(res.activeProfile);
      }
      return res;
    }
    return null;
  }

  async function renderWatchlistTab(forceRefresh) {
    clearChildren(watchlistGrid);
    clearChildren(watchlistCustomTrack);
    watchlistEmpty.textContent = '';
    watchlistCustomSection.classList.add('is-hidden');

    var initialItems = (profileHubData && Array.isArray(profileHubData.watchlist))
      ? profileHubData.watchlist
      : cachedHomeWatchlist;

    if (!initialItems.length && !profileHubData) {
      buildPosterGridSkeletons(watchlistGrid, 12);
    }

    var data = await ensureProfileHubData(Boolean(forceRefresh));
    var items = (data && Array.isArray(data.watchlist)) ? data.watchlist : initialItems;
    clearChildren(watchlistGrid);

    watchlistSubtitle.textContent = items.length ? (items.length === 1 ? '1 título salvo' : items.length + ' títulos salvos') : '';
    if (!items.length) {
      watchlistEmpty.textContent = 'Sua lista está vazia. Adicione animes nos detalhes de cada série.';
    } else {
      items.forEach(function (item) {
        watchlistGrid.appendChild(createSeriesCard(item, false));
      });
    }

    var customLists = (data && Array.isArray(data.customLists)) ? data.customLists : [];
    if (customLists.length) {
      watchlistCustomSection.classList.remove('is-hidden');
      customLists.forEach(function (cl) {
        watchlistCustomTrack.appendChild(createCustomListCard(cl));
      });
    }

    if (shell.getActiveTabId() === 'watchlist' && shell.getActivePage() && shell.getActivePage().kind === 'root' && !isOverlayBlocking()) {
      bindWatchlistScope(shell.getActivePage(), null);
    }
  }

  watchlistView.addEventListener('scroll', function () {
    if (shell.getActiveTabId() === 'watchlist' && shell.getActivePage() && shell.getActivePage().kind === 'root') {
      shell.reportScroll(watchlistView.scrollTop);
    }
  });

  async function renderHistoryTab(forceRefresh) {
    clearChildren(historyGrid);
    historyEmpty.textContent = '';
    if (!profileHubData) {
      for (var i = 0; i < 8; i += 1) {
        var sk = document.createElement('div');
        sk.className = 'skel-card-16x9';
        sk.setAttribute('aria-hidden', 'true');
        sk.appendChild(makeSkelEl('skel-media'));
        sk.appendChild(makeSkelEl('skel-card-line-1'));
        historyGrid.appendChild(sk);
      }
    }

    var data = await ensureProfileHubData(Boolean(forceRefresh));
    var items = (data && Array.isArray(data.history)) ? data.history : [];
    clearChildren(historyGrid);

    historySubtitle.textContent = items.length ? (items.length === 1 ? '1 episódio assistido' : items.length + ' episódios recentes') : '';
    if (!items.length) {
      historyEmpty.textContent = 'Os episódios que você assistir aparecerão aqui.';
    } else {
      items.forEach(function (ep) {
        historyGrid.appendChild(createEpisodeCard(ep, false));
      });
    }

    if (shell.getActiveTabId() === 'history' && shell.getActivePage() && shell.getActivePage().kind === 'root' && !isOverlayBlocking()) {
      bindHistoryScope(shell.getActivePage(), null);
    }
  }

  historyView.addEventListener('scroll', function () {
    if (shell.getActiveTabId() === 'history' && shell.getActivePage() && shell.getActivePage().kind === 'root') {
      shell.reportScroll(historyView.scrollTop);
    }
  });

  // ---------------- Series Detail ----------------
  function makeWatchlistIconSvg(inList) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    if (inList) {
      path.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5');
    } else {
      path.setAttribute('d', 'M12 5v14M5 12h14');
    }
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.3');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function makePlayGlyphSvg() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'ep-play-glyph');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M6 4.5v15l13-7.5z');
    path.setAttribute('fill', 'currentColor');
    svg.appendChild(path);
    return svg;
  }

  function updateWatchlistBtn() {
    clearChildren(seriesWatchlistBtn);
    seriesWatchlistBtn.appendChild(makeWatchlistIconSvg(activeSeriesInWatchlist));
    var lbl = activeSeriesInWatchlist ? 'Remover da Minha lista' : 'Adicionar à Minha lista';
    seriesWatchlistBtn.setAttribute('aria-label', lbl);
    seriesWatchlistBtn.setAttribute('title', lbl);
  }

  function formatSeasonLabel(sn, idx) {
    if (!sn) return 'Temporada ' + (idx + 1);
    return sn.title || ('Temporada ' + (sn.seasonNumber || (idx + 1)));
  }

  function closeSeasonMenu(restorePickerFocus) {
    shell.closeSeasonPickerModal({ skipRestore: !restorePickerFocus });
  }

  function openSeasonMenu() {
    if (activeSeriesSeasons.length <= 1) return;
    var labels = activeSeriesSeasons.map(function (sn, idx) {
      return formatSeasonLabel(sn, idx);
    });
    shell.openSeasonPickerModal(labels, activeSeasonIdx, function (idx) {
      selectSeason(idx);
    }, seasonPickerBtn);
  }

  function selectSeason(idx) {
    var sn = activeSeriesSeasons[idx];
    if (!sn) {
      bindSeriesScope(shell.getActivePage(), seasonPickerBtn);
      return;
    }
    var changed = idx !== activeSeasonIdx;
    activeSeasonIdx = idx;
    seasonPickerLabel.textContent = formatSeasonLabel(sn, idx);
    if (changed) {
      loadSeasonEpisodes(sn.id, true, null);
    } else if (shell.getActivePage() && shell.getActivePage().kind === 'series') {
      bindSeriesScope(shell.getActivePage(), seasonPickerBtn);
    }
  }

  seasonPickerBtn.addEventListener('click', function () {
    if (shell.getActiveModal() === 'seasonPicker') closeSeasonMenu(true);
    else openSeasonMenu();
  });

  function renderSeriesRelated(items) {
    clearChildren(seriesRelatedTrack);
    seriesRelatedTrack.dataset.scrollX = '0';
    seriesRelatedTrack.style.transform = 'translate3d(0, 0, 0)';
    activeSeriesRelated = Array.isArray(items) ? items : [];
    if (!activeSeriesRelated.length) {
      seriesRelatedSection.classList.add('is-hidden');
      return;
    }
    seriesRelatedSection.classList.remove('is-hidden');
    activeSeriesRelated.forEach(function (item) {
      seriesRelatedTrack.appendChild(createSeriesCard(item, false));
    });
  }

  async function loadSeasonEpisodes(seasonId, keepPickerFocus, parentReqId, focusEpisodeMeta) {
    var sReqId = ++activeSeasonReqId;
    buildEpisodeSkeletonRail(4);

    var res = await bridge.call('getSeasonEpisodes', { seasonId: seasonId });
    if (sReqId !== activeSeasonReqId || (parentReqId && parentReqId !== activeSeriesReqId)) return;

    clearChildren(episodeList);
    episodeList.dataset.scrollX = '0';
    episodeList.style.transform = 'translate3d(0, 0, 0)';
    if (!res || !res.returnValue) {
      logApp('warn', ['[app:loadSeasonEpisodes]', res && res.errorCode, res && res.errorText]);
      if (handleAuthExpired(res)) return;
      toast(friendlyError(res, 'Erro ao carregar episódios'));
      return;
    }
    activeSeasonEpisodes = res.episodes || [];
    activeSeasonEpisodes.forEach(function (ep, idx) {
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'episode-card' + (idx < 5 ? ' ep-slot-reveal' : '');
      if (idx < 5) card.style.animationDelay = (idx * 100) + 'ms';
      card.setAttribute('data-focusable', 'true');
      card._crunchyItem = { type: 'episode', data: ep };

      var mediaWrap = document.createElement('div');
      mediaWrap.className = 'ep-card-media-wrap';
      var media = document.createElement('div');
      media.className = 'ep-card-media';
      var img = document.createElement('img');
      img.src = ep.thumbnail || '';
      img.alt = ep.title || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      media.appendChild(img);
      if (ep.progressPct > 0) {
        var ip = document.createElement('div');
        ip.className = 'ep-progress-track';
        var ipFill = document.createElement('div');
        ipFill.className = 'ep-progress-fill';
        ipFill.style.width = ep.progressPct + '%';
        ip.appendChild(ipFill);
        media.appendChild(ip);
      }
      mediaWrap.appendChild(media);
      card.appendChild(mediaWrap);

      var body = document.createElement('div');
      body.className = 'ep-card-body';

      var kicker = document.createElement('div');
      kicker.className = 'ep-kicker';
      kicker.textContent = ep.episodeNumber ? ('Episódio ' + ep.episodeNumber) : 'Episódio';
      body.appendChild(kicker);

      var titleEl = document.createElement('div');
      titleEl.className = 'ep-title';
      titleEl.textContent = ep.title || 'Episódio';
      body.appendChild(titleEl);

      var descEl = document.createElement('div');
      descEl.className = 'ep-desc';
      descEl.textContent = ep.description || '';
      body.appendChild(descEl);

      var footer = document.createElement('div');
      footer.className = 'ep-footer';
      footer.appendChild(makePlayGlyphSvg());
      var durText = fmtDuration(ep.durationMs);
      if (ep.fullyWatched) durText = (durText ? durText + ' · ' : '') + 'Visto';
      else if (ep.progressPct > 0 && ep.progressPct < 100) durText = (durText ? durText + ' · ' : '') + ep.progressPct + '%';
      var durEl = document.createElement('span');
      durEl.textContent = durText;
      footer.appendChild(durEl);
      body.appendChild(footer);

      card.appendChild(body);
      card.addEventListener('click', function () { player.playEpisode(ep); });
      episodeList.appendChild(card);
    });

    var resumeEp = activeSeasonEpisodes.find(function (e) { return !e.fullyWatched && e.playhead > 5; });
    if (resumeEp && resumeEp.progressPct > 0 && resumeEp.progressPct < 100) {
      seriesPlayLabel.textContent = 'Continuar' + (resumeEp.episodeNumber ? ' E' + String(resumeEp.episodeNumber).padStart(2, '0') : '');
      seriesBtnProgress.classList.add('visible');
      seriesBtnProgressFill.style.width = resumeEp.progressPct + '%';
    } else {
      seriesPlayLabel.textContent = 'Assistir';
      seriesBtnProgress.classList.remove('visible');
      seriesBtnProgressFill.style.width = '0%';
    }

    if (shell.getActivePage() && shell.getActivePage().kind === 'series' && !isOverlayBlocking() && !parentReqId) {
      var targetEl = keepPickerFocus ? seasonPickerBtn : seriesPlayBtn;
      if (focusEpisodeMeta && (focusEpisodeMeta.id || focusEpisodeMeta.preferredGuid)) {
        var epNodes = episodeList.querySelectorAll('.episode-card');
        for (var ei = 0; ei < epNodes.length; ei += 1) {
          var epData = epNodes[ei]._crunchyItem && epNodes[ei]._crunchyItem.data;
          if (epData && (epData.id === focusEpisodeMeta.id || (epData.preferredGuid && epData.preferredGuid === focusEpisodeMeta.preferredGuid))) {
            targetEl = epNodes[ei];
            translateHorizontalTrack(episodeList, targetEl);
            break;
          }
        }
      }
      bindSeriesScope(shell.getActivePage(), targetEl);
    }
  }

  function applySeriesHeroContent(data) {
    seriesHero.classList.remove('is-loading-hero');
    seriesHeroSkeleton.classList.remove('visible');
    if (data.heroWide || data.posterWide || data.thumbnail) {
      seriesBg.src = data.heroWide || data.posterWide || data.thumbnail;
    }
    if (data.logoUrl && seriesLogo) {
      seriesLogo.src = data.logoUrl;
      seriesLogo.classList.add('visible');
      seriesTitle.style.display = 'none';
    } else if (seriesLogo) {
      seriesLogo.removeAttribute('src');
      seriesLogo.classList.remove('visible');
      seriesTitle.style.display = '';
    }
    seriesTitle.textContent = data.title || data.seriesTitle || '';
    seriesDesc.textContent = data.description || '';
    seriesMetaLine.textContent = formatMetaLine([
      data.year ? String(data.year) : '',
      data.seasonCount ? (data.seasonCount + (data.seasonCount === 1 ? ' temporada' : ' temporadas')) : '',
      data.isSubbed ? 'Japonês / PT-BR' : '',
      data.isDubbed ? 'Dublado' : '',
    ]);
  }

  async function hydrateSeries(seriesId, autoPlayFirst, seedArg) {
    var reqId = ++activeSeriesReqId;
    activeSeasonReqId += 1;
    displayedSeriesId = seriesId;
    activeSeries = null;
    activeSeriesSeasons = [];
    activeSeasonIdx = 0;
    activeSeriesRelated = [];
    activeSeasonEpisodes = [];
    closeSeasonMenu(false);

    seriesScroll.scrollTop = 0;
    updateSeriesFold();
    seriesPlayBtn.disabled = true;
    seriesWatchlistBtn.disabled = true;
    seriesActions.classList.add('is-hidden');
    seriesActionsSkeleton.classList.add('visible');
    seriesPlayLabel.textContent = 'Assistir';
    seriesBtnProgress.classList.remove('visible');
    seriesBtnProgressFill.style.width = '0%';

    var seed = seedArg || seriesSeedCache[seriesId] || null;
    if (seed && (seed.title || seed.seriesTitle)) {
      applySeriesHeroContent(seed);
    } else {
      seriesBg.removeAttribute('src');
      seriesTitle.textContent = '';
      seriesDesc.textContent = '';
      seriesMetaLine.textContent = '';
      seriesHero.classList.add('is-loading-hero');
      seriesHeroSkeleton.classList.add('visible');
    }

    setSeasonPickerSkeleton(true);
    buildEpisodeSkeletonRail(4);
    buildRelatedSkeletonRail(6);

    var res = await bridge.call('getSeriesDetails', { seriesId: seriesId });
    var curPage = shell.getActivePage();
    if (reqId !== activeSeriesReqId || !curPage || curPage.kind !== 'series') return;

    if (!res || !res.returnValue || !res.series) {
      logApp('warn', ['[app:hydrateSeries]', res && res.errorCode, res && res.errorText]);
      if (handleAuthExpired(res)) return;
      toast(friendlyError(res, 'Falha ao abrir série'));
      shell.popPage();
      return;
    }

    activeSeries = res.series;
    activeSeriesInWatchlist = Boolean(res.inWatchlist);
    cacheSeriesSeed(res.series, false);
    applySeriesHeroContent({
      title: res.series.title,
      description: res.series.description,
      heroWide: res.series.heroWide || res.series.posterWide,
      posterWide: res.series.posterWide,
      year: res.series.year,
      seasonCount: res.seasons && res.seasons.length ? res.seasons.length : null,
      isSubbed: res.series.isSubbed,
      isDubbed: res.series.isDubbed,
    });
    updateWatchlistBtn();
    renderSeriesRelated(res.related);

    activeSeriesSeasons = Array.isArray(res.seasons) ? res.seasons : [];
    activeSeasonIdx = 0;
    setSeasonPickerSkeleton(false);
    if (activeSeriesSeasons.length > 0) {
      seasonPickerLabel.textContent = formatSeasonLabel(activeSeriesSeasons[0], 0);
      var hasMultiple = activeSeriesSeasons.length > 1;
      seasonPickerChevron.style.display = hasMultiple ? 'block' : 'none';
      seasonPickerBtn.disabled = !hasMultiple;
      seasonPickerBtn.classList.toggle('is-static', !hasMultiple);
      await loadSeasonEpisodes(activeSeriesSeasons[0].id, false, reqId);
      if (reqId !== activeSeriesReqId || !shell.getActivePage() || shell.getActivePage().kind !== 'series') return;
    } else {
      seasonPickerWrap.classList.add('is-hidden');
      clearChildren(episodeList);
    }

    seriesPlayBtn.disabled = false;
    seriesWatchlistBtn.disabled = false;
    seriesActionsSkeleton.classList.remove('visible');
    seriesActions.classList.remove('is-hidden');

    if (activeSeriesSeasons.length > 0 && autoPlayFirst && activeSeasonEpisodes.length > 0) {
      var resume = activeSeasonEpisodes.find(function (e) { return !e.fullyWatched && e.playhead > 5; }) || activeSeasonEpisodes[0];
      player.playEpisode(resume);
    } else if (!isOverlayBlocking()) {
      bindSeriesScope(shell.getActivePage(), seriesPlayBtn);
    }
  }

  async function openSeries(seriesId, autoPlayFirst, seedArg) {
    if (!seriesId) return;
    var cur = shell.getActivePage();
    if (!cur || cur.kind !== 'series' || cur.state.seriesId !== seriesId) {
      shell.pushPage({
        id: 'series-' + seriesId,
        kind: 'series',
        viewName: 'series',
        el: seriesView,
        state: { seriesId: seriesId, seed: seedArg || null },
        getScroll: function () { return seriesScroll.scrollTop; },
        returnToTop: function (entry) {
          seriesScroll.scrollTop = 0;
          bindSeriesScope(entry, seriesPlayBtn);
        },
        onRestore: function (entry, preferredEl) {
          if (displayedSeriesId !== entry.state.seriesId) {
            hydrateSeries(entry.state.seriesId, false, entry.state.seed);
          } else {
            seriesScroll.scrollTop = entry.scrollTarget || 0;
            bindSeriesScope(entry, preferredEl);
          }
        },
        onPop: function () {
          seriesBg.removeAttribute('src');
        },
      });
    }
    await hydrateSeries(seriesId, autoPlayFirst, seedArg);
  }

  seriesPlayBtn.addEventListener('click', function () {
    if (!activeSeasonEpisodes.length) return;
    var target = activeSeasonEpisodes.find(function (e) { return !e.fullyWatched && e.playhead > 5; }) || activeSeasonEpisodes[0];
    player.playEpisode(target);
  });
  seriesWatchlistBtn.addEventListener('click', async function () {
    if (!activeSeries) return;
    var nextState = !activeSeriesInWatchlist;
    var res = await bridge.call('toggleWatchlist', { seriesId: activeSeries.id, add: nextState });
    if (res && res.returnValue) {
      activeSeriesInWatchlist = res.inWatchlist;
      updateWatchlistBtn();
      toast(activeSeriesInWatchlist ? 'Adicionado à Minha Lista' : 'Removido da Minha Lista');
      profileHubData = null;
      loadHome(true, true);
    } else {
      logApp('warn', ['[app:toggleWatchlist]', res && res.errorCode, res && res.errorText]);
      if (!handleAuthExpired(res)) {
        toast(friendlyError(res, 'Erro ao atualizar Minha Lista'));
      }
    }
  });

  // ---------------- Profile Hub & Switcher ----------------
  function makeProfileCheckSvg() {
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

  async function loadProfileName() {
    var res = await bridge.call('listProfiles', {});
    if (!res || !res.returnValue || !Array.isArray(res.profiles)) return [];
    cachedProfiles = res.profiles;
    activeProfileId = res.activeProfileId || null;
    var active = res.profiles.find(function (p) { return p.profileId === res.activeProfileId || p.isSelected; }) || res.profiles[0];
    if (active) {
      activeProfileName = active.profileName || 'Perfil';
      shell.updateProfileIdentity(active);
    }
    return res.profiles;
  }

  function renderProfileHeader(active) {
    var name = (active && active.profileName) || activeProfileName || 'Perfil';
    profileHeading.textContent = name;
    profileSubline.textContent = (active && active.username) ? ('@' + active.username) : 'Perfil ativo';
    profileAvatarFallback.textContent = name.charAt(0).toUpperCase();
    profileAvatarFallback.style.display = 'inline';
    profileAvatarImg.classList.remove('loaded');
    if (active && active.avatarUrl) {
      profileAvatarImg.onload = function () {
        profileAvatarImg.classList.add('loaded');
        profileAvatarFallback.style.display = 'none';
      };
      profileAvatarImg.onerror = function () {
        profileAvatarImg.classList.remove('loaded');
        profileAvatarFallback.style.display = 'inline';
      };
      profileAvatarImg.src = active.avatarUrl;
    } else {
      profileAvatarImg.removeAttribute('src');
    }
  }

  function showProfileOverview() {
    activeCustomList = null;
    profileOverview.style.display = 'flex';
    profileListDetail.classList.remove('active');
    profileScroll.scrollTop = 0;
  }

  async function loadProfileHub(forceRefresh) {
    showProfileOverview();
    if (!profileHubData || forceRefresh) {
      if (!profileHubData) {
        var fallbackProf = cachedProfiles.find(function (p) { return p.profileId === activeProfileId || p.isSelected; }) || cachedProfiles[0] || (activeProfileName && activeProfileName !== 'Perfil' ? { profileName: activeProfileName } : null);
        if (fallbackProf) renderProfileHeader(fallbackProf);
      }
      if (settingsActiveProfileVal) settingsActiveProfileVal.textContent = activeProfileName || 'Perfil';
      var res = await ensureProfileHubData(true);
      if (!res) {
        toast('Erro ao carregar dados do perfil');
        return null;
      }
    }

    renderProfileHeader(profileHubData.activeProfile);
    if (settingsActiveProfileVal) {
      settingsActiveProfileVal.textContent = (profileHubData.activeProfile && profileHubData.activeProfile.profileName) || activeProfileName || 'Perfil';
    }
    var wlCount = Array.isArray(profileHubData.watchlist) ? profileHubData.watchlist.length : 0;
    var histCount = Array.isArray(profileHubData.history) ? profileHubData.history.length : 0;
    if (settingsWatchlistCount) settingsWatchlistCount.textContent = wlCount ? (wlCount === 1 ? '1 título' : wlCount + ' títulos') : 'Vazia';
    if (settingsHistoryCount) settingsHistoryCount.textContent = histCount ? (histCount === 1 ? '1 episódio' : histCount + ' episódios') : 'Vazio';

    profileRailRefs = [];
    clearChildren(settingsCustomLists);
    var customLists = Array.isArray(profileHubData.customLists) ? profileHubData.customLists : [];
    if (customLists.length && settingsCustomLists && settingsCustomListsWrap) {
      settingsCustomListsWrap.classList.remove('is-hidden');
      customLists.forEach(function (cl) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'settings-row-btn';
        btn.setAttribute('data-focusable', 'true');
        btn.setAttribute('data-help-title', cl.title || 'Crunchylista');
        btn.setAttribute('data-help-text', 'Abra esta Crunchylista para navegar pelos títulos salvos.');
        var lbl = document.createElement('span');
        lbl.className = 'settings-row-label';
        lbl.textContent = cl.title || 'Sem título';
        var val = document.createElement('span');
        val.className = 'settings-row-value';
        val.textContent = cl.total === 1 ? '1 título' : (cl.total + ' títulos');
        btn.appendChild(lbl);
        btn.appendChild(val);
        btn.addEventListener('click', function () { openCustomList(cl); });
        settingsCustomLists.appendChild(btn);
      });
    } else if (settingsCustomListsWrap) {
      settingsCustomListsWrap.classList.add('is-hidden');
    }

    if (shell.getActiveTabId() === 'profile' && shell.getActivePage() && shell.getActivePage().kind === 'root' && !isOverlayBlocking()) {
      bindProfileScope(shell.getActivePage(), btnSwitchProfile);
    }
    return profileHubData;
  }

  if (btnGoWatchlist) {
    btnGoWatchlist.addEventListener('click', function () {
      shell.activateTab('watchlist', { resetIfActive: false });
    });
  }
  if (btnGoHistory) {
    btnGoHistory.addEventListener('click', function () {
      shell.activateTab('history', { resetIfActive: false });
    });
  }

  profileScroll.addEventListener('scroll', function () {
    if (shell.getActiveTabId() === 'profile' && shell.getActivePage() && shell.getActivePage().kind === 'root') {
      shell.reportScroll(profileScroll.scrollTop);
    }
  });

  async function hydrateCustomList(list) {
    activeCustomList = list;
    profileOverview.style.display = 'none';
    profileListDetail.classList.add('active');
    profileScroll.scrollTop = 0;
    profileListTitle.textContent = list.title || 'Crunchylista';
    clearChildren(profileListCount);
    var countSkel = makeSkelEl('skel-subline');
    countSkel.setAttribute('aria-hidden', 'true');
    profileListCount.appendChild(countSkel);
    profileListEmpty.textContent = '';
    buildPosterGridSkeletons(profileListGrid, 5);

    var res = await bridge.call('getCustomListItems', { listId: list.listId, locale: 'pt-BR' });
    if (!activeCustomList || activeCustomList.listId !== list.listId) return null;
    clearChildren(profileListGrid);
    if (!res || !res.returnValue) {
      logApp('warn', ['[app:customList]', res && res.errorCode, res && res.errorText]);
      if (handleAuthExpired(res)) return null;
      profileListCount.textContent = '';
      profileListEmpty.textContent = friendlyError(res, 'Não foi possível carregar esta Crunchylista.');
      return null;
    }
    var items = Array.isArray(res.items) ? res.items : [];
    profileListCount.textContent = items.length === 1 ? '1 título' : (items.length + ' títulos');
    if (items.length === 0) {
      profileListEmpty.textContent = 'Esta Crunchylista ainda não tem títulos.';
    } else {
      items.forEach(function (item) {
        profileListGrid.appendChild(createSeriesCard(item, false));
      });
    }
    var cur = shell.getActivePage();
    if (cur && cur.kind === 'customList' && cur.state.list.listId === list.listId && !isOverlayBlocking()) {
      nav.setScope(profileListDetail, {
        onEdge: function (dir) {
          if (dir === 'left' || (dir === 'up' && profileScroll.scrollTop <= 2)) shell.expandMenu();
        },
      });
    }
    return res;
  }

  async function openCustomList(list) {
    if (!list || !list.listId) return null;
    shell.pushPage({
      id: 'clist-' + list.listId,
      kind: 'customList',
      viewName: 'profile',
      el: profileView,
      state: { list: list },
      getScroll: function () { return profileScroll.scrollTop; },
      onPop: function () {
        showProfileOverview();
      },
      onRestore: function (entry, preferredEl) {
        if (!activeCustomList || activeCustomList.listId !== entry.state.list.listId) {
          hydrateCustomList(entry.state.list);
        } else {
          profileOverview.style.display = 'none';
          profileListDetail.classList.add('active');
          nav.setScope(profileListDetail, {
            initialEl: preferredEl,
            onEdge: function (dir) {
              if (dir === 'left' || (dir === 'up' && profileScroll.scrollTop <= 2)) shell.expandMenu();
            },
          });
        }
      },
    });
    return hydrateCustomList(list);
  }

  async function openProfileSwitcherFlow(openedFromMenu) {
    var profiles = cachedProfiles.length ? cachedProfiles : await loadProfileName();
    shell.openProfileSwitcher(
      profiles,
      activeProfileId,
      async function onSelectProfile(p) {
        var r = await bridge.call('switchProfile', { profileId: p.profileId });
        if (r && r.returnValue) {
          activeProfileId = p.profileId;
          activeProfileName = p.profileName || 'Perfil';
          cachedProfiles = cachedProfiles.map(function (item) {
            return Object.assign({}, item, { isSelected: item.profileId === p.profileId });
          });
          shell.updateProfileIdentity(p);
          toast('Perfil alterado para ' + activeProfileName);
          profileHubData = null;
          await loadHome(false, true);
          var tabId = shell.getActiveTabId();
          if (tabId === 'profile') loadProfileHub(true);
          else if (tabId === 'watchlist') renderWatchlistTab(true);
          else if (tabId === 'history') renderHistoryTab(true);
        } else {
          logApp('warn', ['[app:switchProfile]', r && r.errorCode, r && r.errorText]);
          if (!handleAuthExpired(r)) {
            toast(friendlyError(r, 'Falha ao trocar perfil'));
          }
        }
      },
      openedFromMenu
    );
  }

  btnSwitchProfile.addEventListener('click', function () {
    openProfileSwitcherFlow(false);
  });

  btnProfileLogout.addEventListener('click', async function () {
    profileHubData = null;
    activeCustomList = null;
    cachedProfiles = [];
    await bridge.call('logout', {});
    showTopView(loginView);
    startDeviceLogin();
  });

  // ---------------- Login Flow ----------------
  function stopDevicePoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  async function startDeviceLogin() {
    stopDevicePoll();
    if (loginQrBox) {
      clearChildren(loginQrBox);
      loginQrBox.classList.add('is-loading');
    }
    if (loginExpiry) loginExpiry.textContent = '';
    loginCode.textContent = '------';
    loginStatus.textContent = 'Gerando código de ativação...';
    nav.setMatrix([{ id: 'login', elements: [btnRegenCode], rememberCol: false }], 0, 0);

    var init = await bridge.call('deviceCodeInit', {});
    if (!init || !init.returnValue || !init.deviceCode) {
      logApp('warn', ['[app:deviceCodeInit]', init && init.errorCode, init && init.errorText]);
      loginStatus.textContent = 'Erro ao gerar código: ' + friendlyError(init, 'verifique a conexão');
      return;
    }
    loginCode.textContent = String(init.userCode || '').toUpperCase();
    if (loginExpiry && init.expiresIn) {
      var mins = Math.max(1, Math.round(Number(init.expiresIn) / 60));
      loginExpiry.textContent = 'Válido por ' + mins + ' min';
    }
    if (loginQrBox && global.CrunchyQR && typeof global.CrunchyQR.renderSvg === 'function') {
      try {
        var activationUrl = init.verificationUri ||
          ('https://www.crunchyroll.com/activate?code=' + encodeURIComponent(init.userCode));
        var qrSvg = global.CrunchyQR.renderSvg(activationUrl, { label: 'QR Code para ativar CrunchyTV' });
        clearChildren(loginQrBox);
        loginQrBox.appendChild(qrSvg);
        loginQrBox.classList.remove('is-loading');
      } catch (qrErr) {
        logApp('warn', ['[app:qr]', qrErr && qrErr.message]);
      }
    }
    loginStatus.textContent = 'Escaneie o QR Code ou digite o código em crunchyroll.com/activate...';

    var pollNetFailures = 0;
    pollTimer = setInterval(async function () {
      var poll = await bridge.call('deviceCodePoll', { deviceCode: init.deviceCode, deviceId: init.deviceId });
      if (poll && poll.returnValue && poll.pending) {
        pollNetFailures = 0;
        return;
      }
      if (poll && !poll.returnValue && (!poll.status || poll.errorCode === 'NETWORK_ERROR' || poll.errorCode === 'TIMEOUT')) {
        pollNetFailures += 1;
        logApp('warn', ['[app:deviceCodePoll] transient', pollNetFailures, poll.errorCode]);
        if (pollNetFailures <= 5) {
          loginStatus.textContent = 'Sem conexão — tentando reconectar (' + pollNetFailures + '/5)...';
          return;
        }
      }
      stopDevicePoll();
      if (poll && poll.returnValue && poll.loggedIn) {
        toast('Conectado com sucesso!');
        showTopView(shellView);
        initShellOnce();
        shell.activateTab('home', { instant: true });
        loadProfileName();
        await loadHome(false);
      } else {
        loginStatus.textContent = (poll && (poll.status === 400 || poll.status === 404 || poll.status === 410))
          ? 'Código expirado. Clique em Gerar novo código.'
          : friendlyError(poll, 'Código expirado. Clique em Gerar novo código.');
      }
    }, 5000);
  }

  btnRegenCode.addEventListener('click', startDeviceLogin);
  global.addEventListener('beforeunload', stopDevicePoll);

  // ---------------- Direct Play via Remote Play/Pause Key ----------------
  async function handleAppMediaKey(code, focusedEl) {
    if (!focusedEl) return;
    if (focusedEl === heroPlayBtn || focusedEl === seriesPlayBtn) {
      focusedEl.click();
      return;
    }
    var item = focusedEl._crunchyItem;
    if (!item || !item.data) return;
    if (item.type === 'episode') {
      player.playEpisode(item.data);
    } else if (item.type === 'series' && item.data.id) {
      toast('Iniciando ' + (item.data.title || 'anime') + '...');
      var details = await bridge.call('getSeriesDetails', { seriesId: item.data.id });
      if (!details || !details.returnValue || !details.seasons || !details.seasons.length) {
        openSeries(item.data.id, true, item.data);
        return;
      }
      var epsRes = await bridge.call('getSeasonEpisodes', { seasonId: details.seasons[0].id });
      var eps = (epsRes && epsRes.returnValue && Array.isArray(epsRes.episodes)) ? epsRes.episodes : [];
      if (!eps.length) {
        openSeries(item.data.id, true, item.data);
        return;
      }
      var target = eps.find(function (e) { return !e.fullyWatched && e.playhead > 5; }) || eps[0];
      player.playEpisode(target);
    }
  }

  // ---------------- Shell Initialization ----------------
  function initShellOnce() {
    if (shellInitialized) return;
    shellInitialized = true;

    shell.init({
      onProfileHeaderClick: function () {
        openProfileSwitcherFlow(true);
      },
      tabs: [
        {
          id: 'search',
          label: 'Busca',
          el: searchView,
          getScroll: function () { return searchView.scrollTop; },
          shouldReturnToTop: function () {
            var fe = nav.getFocusEl();
            return searchView.scrollTop > 0 || Boolean(fe && searchGrid.contains(fe));
          },
          returnToTop: function (entry) {
            searchView.scrollTop = 0;
            shell.reportScroll(0);
            bindSearchScope(entry, searchInput);
          },
          onEnter: function (entry) {
            enableSearchInput();
            if (!String(searchInput.value || '').trim()) renderSearchPopular();
            bindSearchScope(entry, searchInput);
          },
          onRestore: function (entry, preferredEl) {
            enableSearchInput();
            searchView.scrollTop = entry.scrollTarget || 0;
            bindSearchScope(entry, preferredEl || searchInput);
          },
          onReset: function (entry) {
            enableSearchInput();
            searchView.scrollTop = 0;
            if (!String(searchInput.value || '').trim()) renderSearchPopular();
            bindSearchScope(entry, searchInput);
          },
          onLeave: function () {
            disableSearchInput();
          },
        },
        {
          id: 'home',
          label: 'Início',
          el: homeView,
          getScroll: function () { return homeScrollOffset; },
          onEnter: function (entry) {
            var firstCard = homeRailRefs.length && homeRailRefs[0].cards[0] ? homeRailRefs[0].cards[0] : heroPlayBtn;
            bindHomeScope(entry, entry.lastFocusedEl || firstCard);
          },
          onRestore: function (entry, preferredEl) {
            bindHomeScope(entry, preferredEl);
          },
          onReset: function (entry) {
            resetHomeToTop(entry);
          },
        },
        {
          id: 'watchlist',
          label: 'Minha Lista',
          el: watchlistView,
          getScroll: function () { return watchlistView.scrollTop; },
          onEnter: function (entry) {
            renderWatchlistTab(false);
            bindWatchlistScope(entry, null);
          },
          onRestore: function (entry, preferredEl) {
            watchlistView.scrollTop = entry.scrollTarget || 0;
            bindWatchlistScope(entry, preferredEl);
          },
          onReset: function (entry) {
            watchlistView.scrollTop = 0;
            renderWatchlistTab(true);
          },
        },
        {
          id: 'history',
          label: 'Histórico',
          el: historyView,
          getScroll: function () { return historyView.scrollTop; },
          onEnter: function (entry) {
            renderHistoryTab(false);
            bindHistoryScope(entry, null);
          },
          onRestore: function (entry, preferredEl) {
            historyView.scrollTop = entry.scrollTarget || 0;
            bindHistoryScope(entry, preferredEl);
          },
          onReset: function (entry) {
            historyView.scrollTop = 0;
            renderHistoryTab(true);
          },
        },
        {
          id: 'profile',
          label: 'Conta',
          el: profileView,
          getScroll: function () { return profileScroll.scrollTop; },
          onEnter: function (entry) {
            loadProfileHub(true);
            bindProfileScope(entry, btnSwitchProfile);
          },
          onRestore: function (entry, preferredEl) {
            showProfileOverview();
            profileScroll.scrollTop = entry.scrollTarget || 0;
            bindProfileScope(entry, preferredEl || btnSwitchProfile);
          },
          onReset: function (entry) {
            showProfileOverview();
            profileScroll.scrollTop = 0;
            loadProfileHub(true);
          },
        },
      ],
    });

    shell.setSeasonMenuHooks(null);

    nav.setAppMediaHandler(handleAppMediaKey);

    player.setOnAuthExpired(function () {
      handleAuthExpired({ authExpired: true });
    });

    player.setOnClose(function (closedMeta) {
      var page = shell.getActivePage();
      shell.refreshMenuVisibility();
      if (page && page.kind === 'series') {
        var activeSn = activeSeriesSeasons[activeSeasonIdx];
        if (activeSn) loadSeasonEpisodes(activeSn.id, false, null, closedMeta || null);
        else bindSeriesScope(page, seriesPlayBtn);
      } else if (shell.getActiveTabId() === 'profile') {
        loadProfileHub(true);
      } else if (shell.getActiveTabId() === 'history') {
        renderHistoryTab(true);
      } else {
        shell.bindEntryFocus(page, page ? page.lastFocusedEl : null);
        loadHome(true, true);
      }
    });
  }

  // ---------------- Boot ----------------
  async function boot() {
    try {
      disableSearchInput();
      splashStatus.textContent = '';
      var sess = await bridge.call('getSession', {});
      if (!sess || !sess.returnValue) {
        logApp('error', ['[app:boot] getSession failed', sess && sess.errorCode, sess && sess.errorText]);
        if (bootRetries < 2) {
          bootRetries += 1;
          splashStatus.textContent = friendlyError(sess, 'Erro ao conectar ao serviço local. Tentando novamente...');
          setTimeout(boot, 3000);
          return;
        }
        splashStatus.textContent = friendlyError(sess, 'Não foi possível conectar ao serviço local. Reinicie o app.');
        return;
      }
      bootRetries = 0;
      if (sess.loggedIn) {
        showTopView(shellView);
        initShellOnce();
        shell.activateTab('home', { instant: true });
        loadProfileName();
        await loadHome(false);
      } else {
        showTopView(loginView);
        startDeviceLogin();
      }
    } catch (err) {
      logApp('error', ['[app:boot]', err && err.message]);
      splashStatus.textContent = 'Erro ao iniciar: ' + ((err && err.message) || String(err));
    }
  }

  global.addEventListener('unhandledrejection', function (evt) {
    logApp('error', ['[unhandledrejection]', evt && evt.reason]);
  });

  global.__crunchyShell = shell;
  global.__crunchyApp = {
    openSeries: openSeries,
    openProfile: function () { shell.activateTab('profile', { resetIfActive: false }); },
    openWatchlist: function () { shell.activateTab('watchlist', { resetIfActive: false }); },
    openHistory: function () { shell.activateTab('history', { resetIfActive: false }); },
    openCustomList: openCustomList,
    openSearch: function () { shell.activateTab('search', { resetIfActive: false }); },
    loadHome: loadHome,
    search: runSearch,
    play: function (ep) { return player.playEpisode(ep); },
  };

  global.addEventListener('load', boot);
})(window);
