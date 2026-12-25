(function (global) {
  'use strict';

  var KEEP_ALIVE_MS = 45000;
  var OSD_HIDE_PLAYING_MS = 5000;
  var OSD_HIDE_EXTENDED_MS = 8000;
  var SCRUB_PAUSE_MS = 1200;
  var PREFERRED_SUB = 'pt-BR';

  var LOCALE_LABELS = {
    'ja-JP': 'Japonês',
    'pt-BR': 'Português (Brasil)',
    'pt-PT': 'Português (Portugal)',
    'en-US': 'Inglês',
    'en-GB': 'Inglês (Reino Unido)',
    'es-419': 'Espanhol (América Latina)',
    'es-ES': 'Espanhol (Espanha)',
    'fr-FR': 'Francês',
    'de-DE': 'Alemão',
    'it-IT': 'Italiano',
    'ru-RU': 'Russo',
    'ar-SA': 'Árabe',
    'ar-ME': 'Árabe',
    'pl-PL': 'Polonês',
    'hi-IN': 'Hindi',
    'zh-CN': 'Chinês (Simplificado)',
    'zh-TW': 'Chinês (Tradicional)',
    'ko-KR': 'Coreano',
    'id-ID': 'Indonésio',
    'th-TH': 'Tailandês',
    'tr-TR': 'Turco',
    'vi-VN': 'Vietnamita',
  };

  function formatLocale(code, isOriginal) {
    if (!code) return 'Desconhecido';
    var base = LOCALE_LABELS[code];
    if (!base) {
      try {
        if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
          var dn = new Intl.DisplayNames(['pt-BR'], { type: 'language' });
          var label = dn.of(code);
          if (label) base = label.charAt(0).toUpperCase() + label.slice(1);
        }
      } catch (e) { /* ignore */ }
    }
    var out = base || String(code);
    return isOriginal ? out + ' (Original)' : out;
  }

  // DOM refs
  var playerView = document.getElementById('playerView');
  var videoEl = document.getElementById('video');
  var subTop = document.getElementById('subTop');
  var subBottom = document.getElementById('subBottom');
  var feedbackEl = document.getElementById('playerFeedback');
  var spinnerEl = document.getElementById('playerSpinner');
  var errorEl = document.getElementById('playerError');
  var errorTitle = document.getElementById('playerErrorTitle');
  var errorMsg = document.getElementById('playerErrorMsg');
  var btnErrorRetry = document.getElementById('btnPlayerErrorRetry');
  var btnErrorBack = document.getElementById('btnPlayerErrorBack');

  var osdEl = document.getElementById('playerOsd');
  var osdBottomEl = document.querySelector('.osd-bottom');
  var osdSeries = document.getElementById('osdSeries');
  var osdEpisode = document.getElementById('osdEpisode');
  var osdTimeCur = document.getElementById('osdTimeCur');
  var osdTimeRem = document.getElementById('osdTimeRem');
  var osdScrubber = document.getElementById('osdScrubber');
  var osdTrackBuf = document.getElementById('osdTrackBuf');
  var osdTrackFill = document.getElementById('osdTrackFill');
  var osdThumb = document.getElementById('osdThumb');
  var osdLangBtn = document.getElementById('osdLangBtn');
  var osdQualityBtn = document.getElementById('osdQualityBtn');
  var osdNextBtn = document.getElementById('osdNextBtn');

  var skipBtn = document.getElementById('skipBtn');
  var upNextCard = document.getElementById('upNextCard');
  var upNextThumb = document.getElementById('upNextThumb');
  var upNextCountdown = document.getElementById('upNextCountdown');
  var upNextTitle = document.getElementById('upNextTitle');
  var btnUpNextPlay = document.getElementById('btnUpNextPlay');
  var btnUpNextCancel = document.getElementById('btnUpNextCancel');

  var drawerEl = document.getElementById('playerDrawer');
  var drawerTitle = document.getElementById('drawerTitle');
  var drawerCloseBtn = document.getElementById('drawerCloseBtn');
  var drawerContent = document.getElementById('drawerContent');
  var drawerFooter = document.getElementById('drawerFooter');

  // State
  var shakaPlayer = null;
  var shakaLoadPromise = null;
  var schemeRegistered = false;
  var isOpen = false;
  var osdVisible = true;
  var osdTimer = null;
  var isScrubbing = false;
  var scrubPauseTimer = null;
  var lastDrawerTriggerBtn = null;
  var feedbackTimer = null;
  var keepAliveTimer = null;
  var keepAliveFailures = 0;
  var unloadNotified = false;
  var nextTimer = null;
  var nextCountdownVal = 0;
  var nextDismissed = false;
  var drawerOpen = false;
  var drawerMode = null; // 'lang' | 'quality'

  var activeEpisodeId = null;
  var activePlayToken = null;
  var activeAudioLocale = null;
  var activeSubLocale = PREFERRED_SUB;
  var activeQualityCap = 'auto';
  var activeSubtitles = [];
  var activeVersions = [];
  var activeSkipEvents = null;
  var activeUpNext = null;
  var activeMeta = null;
  var activeTrackUrl = null;
  var activeTextTrack = null;
  var activeSkipTarget = null;
  var onCloseCallback = null;
  var onAuthExpiredCallback = null;
  var onToast = function () {};

  function logPlayer(level, args) {
    if (global.CrunchyLog && typeof global.CrunchyLog[level] === 'function') {
      global.CrunchyLog[level].apply(global.CrunchyLog, args);
    }
  }

  function formatPlayerError(err, stream) {
    if (stream && !stream.returnValue) {
      if (stream.errorText) return stream.errorText;
      if (stream.errorCode === 'STREAM_LIMIT') {
        return 'Limite de telas simultâneas atingido. Feche outro dispositivo ou aguarde alguns segundos.';
      }
      if (stream.errorCode === 'AUTH_EXPIRED') {
        return 'Sessão expirada. Faça login novamente.';
      }
      if (stream.errorCode === 'CLOUDFLARE') {
        return 'Acesso temporariamente bloqueado pela Crunchyroll. Tente novamente em instantes.';
      }
      if (stream.errorCode === 'TIMEOUT') {
        return 'O servidor demorou para responder. Verifique sua conexão e tente novamente.';
      }
      if (stream.errorCode === 'NETWORK_ERROR') {
        return 'Sem conexão com a internet. Verifique a rede da TV e tente novamente.';
      }
      if (stream.errorCode === 'UPSTREAM_ERROR') {
        return 'Serviço da Crunchyroll temporariamente indisponível. Tente novamente em instantes.';
      }
      return 'Sem resposta do servidor de reprodução.';
    }
    var msg = '';
    var cat = err && err.category;
    var code = err && err.code;
    if (cat === 1) {
      msg = 'Falha de conexão com a internet. Verifique a rede da TV e tente novamente.';
    } else if (cat === 6) {
      msg = 'Falha na licença de reprodução (Widevine). Tente abrir o episódio novamente.';
    } else if (cat === 3 || cat === 4) {
      msg = 'Não foi possível decodificar o vídeo deste episódio.';
    } else {
      msg = (err && err.message) || 'Falha no carregamento do vídeo.';
    }
    return code ? (msg + ' (código ' + code + ')') : msg;
  }

  // ---------------- Binary & Format Helpers ----------------
  function arrayBufferToBase64(buffer) {
    var bytes = new Uint8Array(buffer);
    var parts = [];
    for (var i = 0; i < bytes.length; i += 0x8000) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
    }
    return btoa(parts.join(''));
  }

  function base64ToArrayBuffer(b64) {
    var binary = atob(b64 || '');
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function fmtTime(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var rem = s % 60;
    if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(rem).padStart(2, '0');
    return m + ':' + String(rem).padStart(2, '0');
  }

  function showFeedback(text) {
    feedbackEl.textContent = text;
    feedbackEl.classList.add('visible');
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(function () {
      feedbackEl.classList.remove('visible');
    }, 650);
  }

  // ---------------- Shaka Init ----------------
  function proxyRequest(uri, request, requestType, isLicense) {
    var headers = Object.assign({}, request.headers || {});
    if (isLicense) {
      headers['X-Cr-Content-Id'] = activeEpisodeId || '';
      headers['X-Cr-Video-Token'] = activePlayToken || '';
      headers['Content-Type'] = 'application/octet-stream';
    }
    var bodyBase64 = (request.body && request.body.byteLength > 0) ? arrayBufferToBase64(request.body) : null;

    var promise = global.CrunchyBridge.call('proxyFetch', {
      url: uri,
      method: request.method || (isLicense ? 'POST' : 'GET'),
      headers: headers,
      bodyBase64: bodyBase64,
      injectAuth: isLicense,
      unwrapWidevineJson: isLicense,
    }).then(function (res) {
      if (!res || !res.returnValue) {
        throw new shaka.util.Error(
          shaka.util.Error.Severity.RECOVERABLE,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.HTTP_ERROR,
          uri,
          0,
          (res && res.errorText) || 'proxyFetch error'
        );
      }
      if (res.status < 200 || res.status >= 300) {
        throw new shaka.util.Error(
          shaka.util.Error.Severity.RECOVERABLE,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          res.finalUrl || uri,
          res.status,
          null,
          res.headers || {},
          requestType
        );
      }
      return {
        uri: res.finalUrl || uri,
        originalUri: uri,
        data: base64ToArrayBuffer(res.bodyBase64),
        headers: res.headers || {},
        fromCache: false,
      };
    });

    return new shaka.util.AbortableOperation(promise, function () { return Promise.resolve(); });
  }

  function loadShakaScript() {
    if (global.shaka) return Promise.resolve(global.shaka);
    if (shakaLoadPromise) return shakaLoadPromise;
    shakaLoadPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'vendor/shaka-player.compiled.js';
      script.async = true;
      script.onload = function () {
        if (global.shaka) resolve(global.shaka);
        else {
          shakaLoadPromise = null;
          reject(new Error('Shaka Player failed to initialize'));
        }
      };
      script.onerror = function () {
        shakaLoadPromise = null;
        reject(new Error('Failed to load vendor/shaka-player.compiled.js'));
      };
      document.head.appendChild(script);
    });
    return shakaLoadPromise;
  }

  async function ensureShaka() {
    if (shakaPlayer) return shakaPlayer;
    await loadShakaScript();
    shaka.polyfill.installAll();
    shakaPlayer = new shaka.Player();
    global.__crunchyPlayer = shakaPlayer;
    await shakaPlayer.attach(videoEl);

    if (!schemeRegistered) {
      var NetworkingEngine = shaka.net.NetworkingEngine;
      var RequestType = NetworkingEngine.RequestType;
      var defaultFetch = shaka.net.HttpFetchPlugin.parse;

      NetworkingEngine.registerScheme(
        'https',
        function (uri, request, requestType, progressUpdated, headersReceived, config) {
          if (requestType === RequestType.LICENSE) {
            return proxyRequest(uri, request, requestType, true);
          }
          if (requestType === RequestType.MANIFEST) {
            var op = defaultFetch(uri, request, requestType, progressUpdated, headersReceived, config);
            var fallback = op.promise.catch(function () {
              return proxyRequest(uri, request, requestType, false).promise;
            });
            return new shaka.util.AbortableOperation(fallback, function () { return op.abort(); });
          }
          return defaultFetch(uri, request, requestType, progressUpdated, headersReceived, config);
        },
        NetworkingEngine.PluginPriority.APPLICATION
      );
      schemeRegistered = true;
    }

    shakaPlayer.addEventListener('error', function (evt) {
      var err = evt.detail || evt;
      logPlayer('error', ['[player:shaka]', err && err.code, err && err.message]);
      showError('Não foi possível reproduzir este episódio', formatPlayerError(err, null));
    });

    shakaPlayer.addEventListener('adaptation', updateDrawerInfo);
    shakaPlayer.addEventListener('variantchanged', updateDrawerInfo);
    return shakaPlayer;
  }

  // ---------------- Focus Matrix Sync ----------------
  function syncPlayerMatrix(preferredEl) {
    if (!isOpen) return;
    if (errorEl.classList.contains('visible')) {
      var errButtons = [];
      if (btnErrorRetry && activeMeta) errButtons.push(btnErrorRetry);
      if (btnErrorBack) errButtons.push(btnErrorBack);
      global.CrunchyNav.setMatrix([{ id: 'p-err', elements: errButtons, rememberCol: false }], 0, 0);
      return;
    }
    if (drawerOpen) {
      var dRows = [];
      var dEls = drawerContent.querySelectorAll('.drawer-item');
      var dInit = 0;
      for (var i = 0; i < dEls.length; i += 1) {
        dRows.push({ id: 'p-draw-' + i, elements: [dEls[i]], rememberCol: false });
        if (preferredEl && dEls[i] === preferredEl) dInit = i;
      }
      if (dRows.length > 0) {
        global.CrunchyNav.setMatrix(dRows, dInit, 0);
      }
      return;
    }
    if (upNextCard.classList.contains('visible')) {
      global.CrunchyNav.setMatrix([{ id: 'p-next', elements: [btnUpNextPlay, btnUpNextCancel], rememberCol: false }], 0, 0);
      return;
    }

    var pMatrix = [];
    if (skipBtn.classList.contains('visible')) {
      pMatrix.push({ id: 'p-skip', elements: [skipBtn], rememberCol: false });
    }
    var icons = [osdLangBtn, osdQualityBtn];
    if (osdNextBtn.style.display !== 'none') icons.push(osdNextBtn);
    pMatrix.push({ id: 'p-icons', elements: icons, rememberCol: true });
    pMatrix.push({ id: 'p-seek', elements: [osdScrubber], rememberCol: false });

    var initR = pMatrix.length - 1;
    var initC = 0;
    if (preferredEl) {
      for (var r = 0; r < pMatrix.length; r += 1) {
        var idx = pMatrix[r].elements.indexOf(preferredEl);
        if (idx !== -1) {
          initR = r;
          initC = idx;
          break;
        }
      }
    }
    global.CrunchyNav.setMatrix(pMatrix, initR, initC, {
      onFocusChange: function (row, rIdx, cIdx, el) {
        var onScrubber = (el === osdScrubber);
        playerView.classList.toggle('scrubber-focused', onScrubber);
        if (el === osdLangBtn || el === osdQualityBtn || el === osdNextBtn || onScrubber) {
          showOsd('control');
        }
      },
    });
  }

  // ---------------- HUD Visibility ----------------
  function setSpinner(visible) {
    spinnerEl.classList.toggle('visible', Boolean(visible));
  }

  function showError(title, msg) {
    setSpinner(false);
    errorTitle.textContent = title;
    errorMsg.textContent = msg || '';
    errorEl.classList.add('visible');
    syncPlayerMatrix(btnErrorBack);
  }

  function hideError() {
    errorEl.classList.remove('visible');
  }

  function updateSubtitlesPadding() {
    if (!subBottom) return;
    var padBottom = 0;
    if (drawerOpen) {
      var menuRect = drawerEl.getBoundingClientRect();
      var fromMenu = menuRect.height > 0 ? Math.round((1080 - menuRect.top) + 24) : 460;
      var hudH = osdBottomEl ? osdBottomEl.offsetHeight : 144;
      padBottom = Math.max(hudH, fromMenu);
    } else if (osdVisible) {
      padBottom = osdBottomEl ? Math.max(144, osdBottomEl.offsetHeight) : 144;
    }
    padBottom = Math.max(0, Math.min(padBottom, 1020));
    subBottom.style.transform = 'translate3d(0, -' + padBottom + 'px, 0)';
    if (subTop) {
      subTop.style.transform = osdVisible ? 'translate3d(0, 56px, 0)' : 'translate3d(0, 0, 0)';
    }
  }

  function showOsd(reason) {
    osdVisible = true;
    osdEl.classList.add('visible');
    playerView.classList.add('osd-open');
    updateSubtitlesPadding();
    if (osdTimer) clearTimeout(osdTimer);
    osdTimer = null;
    if (isScrubbing || drawerOpen) return;
    var isExtended = videoEl.paused || reason === 'control' || reason === 'menu' || reason === 'paused';
    var delay = isExtended ? OSD_HIDE_EXTENDED_MS : OSD_HIDE_PLAYING_MS;
    if (!videoEl.paused) {
      osdTimer = setTimeout(hideOsd, delay);
    }
  }

  function hideOsd() {
    if (drawerOpen || videoEl.paused || isScrubbing) return;
    osdVisible = false;
    osdEl.classList.remove('visible');
    playerView.classList.remove('osd-open');
    playerView.classList.remove('scrubber-focused');
    updateSubtitlesPadding();
  }

  // ---------------- Floating Audio/Subtitles & Quality Menu ----------------
  function makeCheckSvg() {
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

  function closeDrawer() {
    drawerOpen = false;
    drawerMode = null;
    drawerEl.classList.remove('visible');
    drawerEl.setAttribute('aria-hidden', 'true');
    playerView.classList.remove('drawer-open');
    var target = lastDrawerTriggerBtn || osdScrubber;
    lastDrawerTriggerBtn = null;
    syncPlayerMatrix(target);
    showOsd('control');
    updateSubtitlesPadding();
  }

  function updateDrawerInfo() {
    if (!drawerOpen || drawerMode !== 'quality' || !shakaPlayer) return;
    var tracks = shakaPlayer.getVariantTracks();
    var active = tracks.find(function (t) { return t.active; });
    var parts = [];
    if (active && active.width && active.height) parts.push('Resolução atual: ' + active.width + '×' + active.height);
    if (active && active.bandwidth) parts.push(Math.round(active.bandwidth / 1000) + ' kbps');
    drawerFooter.textContent = parts.join(' · ');
  }

  function createDrawerSection(label, items) {
    var sec = document.createElement('div');
    sec.className = 'drawer-section';
    var h = document.createElement('div');
    h.className = 'drawer-section-label';
    h.textContent = label;
    sec.appendChild(h);

    var firstActive = null;
    items.forEach(function (item) {
      var btn = document.createElement('button');
      btn.className = 'drawer-item' + (item.active ? ' active' : '');
      btn.setAttribute('data-focusable', 'true');
      var span = document.createElement('span');
      span.textContent = item.label;
      btn.appendChild(span);
      if (item.active) {
        btn.appendChild(makeCheckSvg());
        if (!firstActive) firstActive = btn;
      }
      btn.addEventListener('click', function () {
        closeDrawer();
        item.onSelect();
      });
      sec.appendChild(btn);
    });
    return { el: sec, firstActive: firstActive };
  }

  function openLangDrawer() {
    drawerOpen = true;
    drawerMode = 'lang';
    lastDrawerTriggerBtn = osdLangBtn;
    drawerTitle.textContent = 'Áudio e legendas';
    while (drawerContent.firstChild) drawerContent.removeChild(drawerContent.firstChild);
    drawerFooter.textContent = '';

    var audioItems = activeVersions.slice().sort(function (a, b) {
      var rank = function (v) {
        if (v.guid === activeEpisodeId || v.audioLocale === activeAudioLocale) return 0;
        if (v.original || v.audioLocale === 'ja-JP') return 1;
        if (v.audioLocale === 'pt-BR') return 2;
        return 3;
      };
      return rank(a) - rank(b);
    }).map(function (v) {
      return {
        label: formatLocale(v.audioLocale, Boolean(v.original)),
        active: v.guid === activeEpisodeId || v.audioLocale === activeAudioLocale,
        onSelect: function () {
          if (v.guid && v.guid !== activeEpisodeId) {
            var pos = Math.floor(videoEl.currentTime || 0);
            var copy = Object.assign({}, activeMeta, { preferredGuid: v.guid, audioLocale: v.audioLocale });
            playEpisode(copy, pos);
          }
        },
      };
    });

    var subItems = [{
      label: 'Desativadas',
      active: !activeSubLocale,
      onSelect: function () { applySubtitle(''); },
    }];
    activeSubtitles.slice().sort(function (a, b) {
      var rank = function (s) {
        if (s.locale === activeSubLocale) return 0;
        if (s.locale === 'pt-BR') return 1;
        if (s.locale === 'pt-PT') return 2;
        if (s.locale === 'en-US') return 3;
        return 4;
      };
      return rank(a) - rank(b);
    }).forEach(function (s) {
      subItems.push({
        label: formatLocale(s.locale, false),
        active: s.locale === activeSubLocale,
        onSelect: function () { applySubtitle(s.locale); },
      });
    });

    var focusEl = null;
    if (audioItems.length) {
      var aSec = createDrawerSection('Áudio', audioItems);
      drawerContent.appendChild(aSec.el);
      focusEl = aSec.firstActive;
    }
    var sSec = createDrawerSection('Legendas', subItems);
    drawerContent.appendChild(sSec.el);
    if (!focusEl) focusEl = sSec.firstActive;

    drawerEl.classList.add('visible');
    drawerEl.setAttribute('aria-hidden', 'false');
    playerView.classList.add('drawer-open');
    showOsd('menu');
    syncPlayerMatrix(focusEl || drawerContent.querySelector('.drawer-item'));
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateSubtitlesPadding);
  }

  function openQualityDrawer() {
    drawerOpen = true;
    drawerMode = 'quality';
    lastDrawerTriggerBtn = osdQualityBtn;
    drawerTitle.textContent = 'Qualidade';
    while (drawerContent.firstChild) drawerContent.removeChild(drawerContent.firstChild);

    var options = [
      { label: 'Automática (prioriza 1080p)', cap: 'auto' },
      { label: '1080p Full HD', cap: 1080 },
      { label: '720p HD', cap: 720 },
      { label: '480p SD', cap: 480 },
    ];
    var qSec = createDrawerSection('Resolução', options.map(function (o) {
      return {
        label: o.label,
        active: activeQualityCap === o.cap,
        onSelect: function () { applyQualityCap(o.cap); },
      };
    }));
    drawerContent.appendChild(qSec.el);
    updateDrawerInfo();

    drawerEl.classList.add('visible');
    drawerEl.setAttribute('aria-hidden', 'false');
    playerView.classList.add('drawer-open');
    showOsd('menu');
    syncPlayerMatrix(qSec.firstActive || drawerContent.querySelector('.drawer-item'));
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateSubtitlesPadding);
  }

  // ---------------- Cinema DOM Subtitles ----------------
  function clearSubDom() {
    while (subTop.firstChild) subTop.removeChild(subTop.firstChild);
    while (subBottom.firstChild) subBottom.removeChild(subBottom.firstChild);
  }

  function appendSafeCueText(parentEl, rawText) {
    // Parse strictly <i>, </i>, <b>, </b> without ever assigning untrusted innerHTML
    var tokens = String(rawText || '').split(/(<\/?[ib]>)/gi);
    var stack = [parentEl];
    for (var i = 0; i < tokens.length; i += 1) {
      var tok = tokens[i];
      if (!tok) continue;
      var lower = tok.toLowerCase();
      if (lower === '<i>') {
        var em = document.createElement('i');
        stack[stack.length - 1].appendChild(em);
        stack.push(em);
      } else if (lower === '<b>') {
        var b = document.createElement('b');
        stack[stack.length - 1].appendChild(b);
        stack.push(b);
      } else if (lower === '</i>' || lower === '</b>') {
        if (stack.length > 1) stack.pop();
      } else {
        stack[stack.length - 1].appendChild(document.createTextNode(tok));
      }
    }
  }

  function renderActiveCues() {
    clearSubDom();
    if (!activeTextTrack || !activeTextTrack.activeCues) return;
    var cues = activeTextTrack.activeCues;
    for (var i = 0; i < cues.length; i += 1) {
      var cue = cues[i];
      var isTop = typeof cue.line === 'number' && cue.line <= 25;
      var el = document.createElement('div');
      el.className = 'sub-cue';
      appendSafeCueText(el, cue.text);
      (isTop ? subTop : subBottom).appendChild(el);
    }
  }

  function clearSubtitles() {
    if (activeTextTrack) {
      activeTextTrack.oncuechange = null;
      activeTextTrack = null;
    }
    clearSubDom();
    var existing = videoEl.querySelectorAll('track');
    for (var i = 0; i < existing.length; i += 1) existing[i].parentNode.removeChild(existing[i]);
    if (activeTrackUrl) {
      URL.revokeObjectURL(activeTrackUrl);
      activeTrackUrl = null;
    }
  }

  async function applySubtitle(locale) {
    clearSubtitles();
    activeSubLocale = locale || '';
    if (!locale) return;
    var item = activeSubtitles.find(function (s) { return s.locale === locale; });
    if (!item || !item.url) return;

    var res = await global.CrunchyBridge.call('getSubtitleVtt', { url: item.url, locale: locale });
    if (!res || !res.returnValue || !res.vtt) {
      onToast('Não foi possível carregar legenda ' + formatLocale(locale, false));
      return;
    }

    var blob = new Blob([res.vtt], { type: 'text/vtt;charset=utf-8' });
    activeTrackUrl = URL.createObjectURL(blob);
    var trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = locale;
    trackEl.srclang = locale;
    trackEl.src = activeTrackUrl;
    trackEl.default = true;
    trackEl.addEventListener('load', function () {
      var t = trackEl.track;
      if (t) {
        t.mode = 'hidden';
        activeTextTrack = t;
        t.oncuechange = renderActiveCues;
        renderActiveCues();
      }
    });
    videoEl.appendChild(trackEl);
    setTimeout(function () {
      if (!activeTextTrack && trackEl.track) {
        trackEl.track.mode = 'hidden';
        activeTextTrack = trackEl.track;
        activeTextTrack.oncuechange = renderActiveCues;
        renderActiveCues();
      }
    }, 120);
  }

  // ---------------- Progress / Skip / Up Next ----------------
  function updateProgressUI() {
    var dur = videoEl.duration || 0;
    var cur = videoEl.currentTime || 0;
    osdTimeCur.textContent = fmtTime(cur);
    osdTimeRem.textContent = dur > 0 ? '-' + fmtTime(Math.max(0, dur - cur)) : '0:00';
    var pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    osdTrackFill.style.width = pct + '%';
    osdThumb.style.left = pct + '%';

    if (videoEl.buffered && videoEl.buffered.length > 0 && dur > 0) {
      var end = videoEl.buffered.end(videoEl.buffered.length - 1);
      osdTrackBuf.style.width = Math.min(100, (end / dur) * 100) + '%';
    }

    // Skip intro / credits
    var target = null;
    var label = '';
    if (activeSkipEvents) {
      if (activeSkipEvents.intro && cur >= activeSkipEvents.intro.start && cur < activeSkipEvents.intro.end - 1) {
        target = activeSkipEvents.intro.end;
        label = 'Pular abertura';
      } else if (activeSkipEvents.credits && cur >= activeSkipEvents.credits.start && cur < activeSkipEvents.credits.end - 1) {
        target = activeSkipEvents.credits.end;
        label = 'Pular encerramento';
      }
    }
    if (target !== null) {
      activeSkipTarget = target;
      skipBtn.textContent = label;
      var wasHidden = !skipBtn.classList.contains('visible');
      skipBtn.classList.add('visible');
      if (wasHidden && !drawerOpen && !upNextCard.classList.contains('visible')) {
        syncPlayerMatrix(osdVisible ? global.CrunchyNav.getState().element : skipBtn);
      }
    } else {
      activeSkipTarget = null;
      var wasVis = skipBtn.classList.contains('visible');
      skipBtn.classList.remove('visible');
      if (wasVis && !drawerOpen && !upNextCard.classList.contains('visible')) {
        syncPlayerMatrix(osdScrubber);
      }
    }

    if (activeUpNext && !nextDismissed && dur > 60 && dur - cur <= 18 && !nextTimer) {
      showUpNext();
    }
  }

  function cancelUpNext() {
    if (nextTimer) { clearInterval(nextTimer); nextTimer = null; }
    upNextCard.classList.remove('visible');
  }

  function showUpNext() {
    if (!activeUpNext || nextTimer) return;
    nextCountdownVal = 10;
    upNextThumb.src = activeUpNext.thumbnail || '';
    var epCode = activeUpNext.episodeNumber ? ('E' + activeUpNext.episodeNumber + ' · ') : '';
    upNextTitle.textContent = epCode + (activeUpNext.title || 'Próximo episódio');
    upNextCountdown.textContent = 'Próximo episódio em ' + nextCountdownVal + 's';
    upNextCard.classList.add('visible');
    syncPlayerMatrix(btnUpNextPlay);

    nextTimer = setInterval(function () {
      nextCountdownVal -= 1;
      if (nextCountdownVal <= 0) {
        var next = activeUpNext;
        cancelUpNext();
        playEpisode(next, 0);
      } else {
        upNextCountdown.textContent = 'Próximo episódio em ' + nextCountdownVal + 's';
      }
    }, 1000);
  }

  // ---------------- Keep-Alive & Cleanup ----------------
  function clearKeepAlive() {
    if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
  }

  function startKeepAlive() {
    clearKeepAlive();
    keepAliveFailures = 0;
    keepAliveTimer = setInterval(function () {
      if (!activeEpisodeId || !activePlayToken) return;
      global.CrunchyBridge.call('keepAlivePlayback', {
        episodeId: activeEpisodeId,
        playToken: activePlayToken,
        playhead: Math.floor(videoEl.currentTime || 0),
      }).then(function (res) {
        if (res && res.returnValue) {
          keepAliveFailures = 0;
          return;
        }
        keepAliveFailures += 1;
        logPlayer('warn', ['[player:keepAlive]', res && res.status, res && res.errorText]);
        if (res && (res.status === 420 || res.status === 429 || res.errorCode === 'STREAM_LIMIT')) {
          onToast('Limite de telas simultâneas ou requisições atingido.');
        } else if (keepAliveFailures === 2) {
          onToast('Instabilidade na conexão com o servidor de reprodução.');
        }
      });
    }, KEEP_ALIVE_MS);
  }

  function applyQualityCap(cap) {
    activeQualityCap = cap;
    if (!shakaPlayer) return;
    if (cap === 'auto') {
      shakaPlayer.configure({ abr: { enabled: true, defaultBandwidthEstimate: 15000000 } });
      onToast('Qualidade automática');
    } else {
      var tracks = shakaPlayer.getVariantTracks().filter(function (t) { return t.height; });
      if (tracks.length > 0) {
        tracks.sort(function (a, b) {
          return Math.abs(a.height - cap) - Math.abs(b.height - cap) || (b.bandwidth - a.bandwidth);
        });
        shakaPlayer.configure({ abr: { enabled: false } });
        shakaPlayer.selectVariantTrack(tracks[0], true);
      }
      onToast('Qualidade fixada em ' + cap + 'p');
    }
  }

  async function releaseCurrent(reason) {
    clearKeepAlive();
    cancelUpNext();
    clearSubtitles();
    var epId = activeEpisodeId;
    var tok = activePlayToken;
    var pos = Math.floor(videoEl.currentTime || 0);
    activeEpisodeId = null;
    activePlayToken = null;
    if (shakaPlayer) {
      try { await shakaPlayer.unload(); } catch (e) { /* ignore */ }
    }
    if (epId && tok) {
      await global.CrunchyBridge.call('stopPlayback', {
        reason: reason || 'user_stop',
        episodeId: epId,
        playToken: tok,
        playhead: pos,
      }).catch(function () {});
    }
  }

  // ---------------- Public Play / Close ----------------
  async function playEpisode(epMeta, seekOverride) {
    hideError();
    cancelUpNext();
    nextDismissed = false;
    drawerOpen = false;
    drawerEl.classList.remove('visible');
    playerView.classList.remove('drawer-open');
    activeMeta = epMeta;
    unloadNotified = false;
    keepAliveFailures = 0;
    isOpen = true;
    playerView.classList.add('active');
    setSpinner(true);
    showOsd();

    var epLabel = [];
    if (epMeta.seasonNumber) epLabel.push('T' + epMeta.seasonNumber);
    if (epMeta.episodeNumber) epLabel.push('E' + epMeta.episodeNumber);
    osdSeries.textContent = epMeta.seriesTitle || '';
    osdEpisode.textContent = (epLabel.length ? epLabel.join(' ') + ' · ' : '') + (epMeta.title || '');
    osdNextBtn.style.display = 'none';

    syncPlayerMatrix(osdScrubber);
    await releaseCurrent('switch_episode');

    var targetGuid = epMeta.preferredGuid || epMeta.id;
    var stream = await global.CrunchyBridge.call('startPlayback', {
      episodeId: targetGuid,
      platform: 'tv',
      browser: 'android_tv',
    });

    if (!stream || !stream.returnValue || !stream.mpdUrl || !stream.playToken) {
      logPlayer('error', ['[player:startPlayback]', stream && stream.errorCode, stream && stream.errorText]);
      showError('Não foi possível abrir o vídeo', formatPlayerError(null, stream));
      if (stream && stream.authExpired && onAuthExpiredCallback) {
        onAuthExpiredCallback(stream);
      }
      return;
    }

    activeEpisodeId = targetGuid;
    activePlayToken = stream.playToken;
    activeAudioLocale = stream.audioLocale || 'ja-JP';
    activeSubtitles = Array.isArray(stream.subtitles) ? stream.subtitles : [];
    activeVersions = (Array.isArray(stream.versions) && stream.versions.length > 0) ? stream.versions : (epMeta.versions || []);
    activeSkipEvents = stream.skipEvents || null;
    activeUpNext = stream.upNext || null;
    osdNextBtn.style.display = activeUpNext ? 'inline-flex' : 'none';
    syncPlayerMatrix(osdScrubber);

    var startAt = seekOverride !== undefined
      ? seekOverride
      : (epMeta.playhead > 5 && !epMeta.fullyWatched ? epMeta.playhead : 0);

    try {
      var player = await ensureShaka();
      player.configure({
        drm: {
          servers: { 'com.widevine.alpha': stream.licenseUrl },
          advanced: {
            'com.widevine.alpha': {
              videoRobustness: 'SW_SECURE_CRYPTO',
              audioRobustness: 'SW_SECURE_CRYPTO',
              sessionType: 'temporary',
            },
          },
        },
        abr: {
          enabled: true,
          defaultBandwidthEstimate: 15000000,
          switchInterval: 6,
          restrictToElementSize: false,
        },
        streaming: {
          bufferingGoal: 25,
          rebufferingGoal: 3,
          retryParameters: { maxAttempts: 4, baseDelay: 500 },
        },
      });

      await player.load(stream.mpdUrl, startAt > 5 ? startAt : undefined);
      if (activeQualityCap !== 'auto') applyQualityCap(activeQualityCap);

      var wantedSub = activeSubtitles.some(function (s) { return s.locale === PREFERRED_SUB; })
        ? PREFERRED_SUB
        : (activeSubtitles.some(function (s) { return s.locale === 'pt-PT'; })
            ? 'pt-PT'
            : (activeSubtitles[0] ? activeSubtitles[0].locale : ''));
      await applySubtitle(wantedSub);

      startKeepAlive();
      setSpinner(false);
      await videoEl.play().catch(function () {});
      showOsd();
    } catch (err) {
      logPlayer('error', ['[player:load]', err && err.code, err && err.message]);
      releaseCurrent('load_error').catch(function () {});
      showError('Não foi possível carregar o vídeo', formatPlayerError(err, null));
    }
  }

  async function close() {
    if (!isOpen) return;
    isOpen = false;
    var closedMeta = activeMeta;
    drawerOpen = false;
    drawerMode = null;
    lastDrawerTriggerBtn = null;
    isScrubbing = false;
    if (scrubPauseTimer) { clearTimeout(scrubPauseTimer); scrubPauseTimer = null; }
    if (feedbackTimer) { clearTimeout(feedbackTimer); feedbackTimer = null; }
    drawerEl.classList.remove('visible');
    playerView.classList.remove('drawer-open');
    hideError();
    if (osdTimer) { clearTimeout(osdTimer); osdTimer = null; }
    playerView.classList.add('is-closing');
    await Promise.all([
      releaseCurrent('user_exit'),
      new Promise(function (resolve) { setTimeout(resolve, 300); }),
    ]);
    playerView.classList.remove('active');
    playerView.classList.remove('is-closing');
    playerView.classList.remove('osd-open');
    playerView.classList.remove('scrubber-focused');
    if (subBottom) subBottom.style.transform = 'translate3d(0, 0, 0)';
    if (subTop) subTop.style.transform = 'translate3d(0, 0, 0)';
    if (onCloseCallback) onCloseCallback(closedMeta);
  }

  function handleBack() {
    if (errorEl.classList.contains('visible')) {
      close();
      return true;
    }
    if (drawerOpen) {
      closeDrawer();
      return true;
    }
    if (!osdVisible && !upNextCard.classList.contains('visible')) {
      showOsd('control');
      syncPlayerMatrix(activeSkipTarget !== null ? skipBtn : osdScrubber);
      return true;
    }
    close();
    return true;
  }

  function togglePlayPause() {
    if (videoEl.paused) {
      videoEl.play().catch(function () {});
      showFeedback('Reproduzindo');
    } else {
      videoEl.pause();
      showFeedback('Pausado');
      if (activeEpisodeId && videoEl.currentTime > 5) {
        global.CrunchyBridge.call('savePlayhead', {
          contentId: activeEpisodeId,
          playhead: Math.floor(videoEl.currentTime),
        }).catch(function () {});
      }
    }
    showOsd();
  }

  function seekBy(delta) {
    if (!videoEl.duration) return;
    isScrubbing = true;
    if (scrubPauseTimer) clearTimeout(scrubPauseTimer);
    videoEl.currentTime = Math.max(0, Math.min(videoEl.duration - 1, (videoEl.currentTime || 0) + delta));
    showFeedback((delta > 0 ? '+' : '−') + Math.abs(delta) + 's');
    updateProgressUI();
    showOsd('control');
    scrubPauseTimer = setTimeout(function () {
      scrubPauseTimer = null;
      isScrubbing = false;
      showOsd('control');
    }, SCRUB_PAUSE_MS);
  }

  // ---------------- Event Wiring ----------------
  osdLangBtn.addEventListener('click', openLangDrawer);
  osdQualityBtn.addEventListener('click', openQualityDrawer);
  osdNextBtn.addEventListener('click', function () {
    if (activeUpNext) playEpisode(activeUpNext, 0);
  });
  drawerCloseBtn.addEventListener('click', closeDrawer);
  if (btnErrorRetry) {
    btnErrorRetry.addEventListener('click', function () {
      if (activeMeta) playEpisode(activeMeta);
      else close();
    });
  }
  btnErrorBack.addEventListener('click', close);
  skipBtn.addEventListener('click', function () {
    if (activeSkipTarget !== null) {
      videoEl.currentTime = activeSkipTarget;
      skipBtn.classList.remove('visible');
      syncPlayerMatrix(osdScrubber);
    }
  });
  btnUpNextPlay.addEventListener('click', function () {
    if (activeUpNext) {
      var next = activeUpNext;
      cancelUpNext();
      playEpisode(next, 0);
    }
  });
  btnUpNextCancel.addEventListener('click', function () {
    nextDismissed = true;
    cancelUpNext();
    syncPlayerMatrix(osdScrubber);
  });

  osdScrubber.addEventListener('click', function (evt) {
    if (!videoEl.duration) return;
    var rect = osdScrubber.getBoundingClientRect();
    var pct = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
    videoEl.currentTime = pct * videoEl.duration;
    updateProgressUI();
    showOsd();
  });

  videoEl.addEventListener('timeupdate', updateProgressUI);
  videoEl.addEventListener('progress', updateProgressUI);
  videoEl.addEventListener('play', showOsd);
  videoEl.addEventListener('pause', showOsd);
  videoEl.addEventListener('waiting', function () { setSpinner(true); });
  videoEl.addEventListener('playing', function () { setSpinner(false); });
  videoEl.addEventListener('ended', function () {
    if (activeUpNext) showUpNext();
    else close();
  });

  playerView.addEventListener('mousemove', showOsd);

  function notifyUnloadStop(reason) {
    if (unloadNotified) return;
    if (activeEpisodeId && activePlayToken) {
      unloadNotified = true;
      global.CrunchyBridge.call('stopPlayback', {
        reason: reason || 'beforeunload',
        episodeId: activeEpisodeId,
        playToken: activePlayToken,
        playhead: Math.floor(videoEl.currentTime || 0),
      });
    }
  }

  global.addEventListener('beforeunload', function () { notifyUnloadStop('beforeunload'); });
  global.addEventListener('pagehide', function () { notifyUnloadStop('pagehide'); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && isOpen) {
      videoEl.pause();
      releaseCurrent('visibility_hidden');
    }
  });

  global.CrunchyNav.setMediaHandler(function (code) {
    if (!isOpen) return;
    if (code === 415) { videoEl.play().catch(function () {}); showFeedback('Reproduzindo'); showOsd(); }
    else if (code === 19) { videoEl.pause(); showFeedback('Pausado'); showOsd(); }
    else if (code === 413) { close(); }
    else if (code === 417) { seekBy(10); }
    else if (code === 412) { seekBy(-10); }
  });

  global.CrunchyNav.setPlayerKeyInterceptor(function (evt) {
    if (!isOpen || errorEl.classList.contains('visible')) return false;
    var key = evt.key;
    var code = evt.keyCode;

    if (!osdVisible && !drawerOpen) {
      if (key === 'ArrowLeft' || code === 37) { evt.preventDefault(); seekBy(-10); return true; }
      if (key === 'ArrowRight' || code === 39) { evt.preventDefault(); seekBy(10); return true; }
      if (key === 'Enter' || code === 13 || key === ' ') { evt.preventDefault(); togglePlayPause(); return true; }
      showOsd();
      syncPlayerMatrix(activeSkipTarget !== null ? skipBtn : osdScrubber);
      return true;
    }

    if (!drawerOpen && global.CrunchyNav.getState().element === osdScrubber) {
      if (key === 'ArrowLeft' || code === 37) { evt.preventDefault(); seekBy(-10); return true; }
      if (key === 'ArrowRight' || code === 39) { evt.preventDefault(); seekBy(10); return true; }
      if (key === 'Enter' || code === 13) { evt.preventDefault(); togglePlayPause(); return true; }
    }

    if (key === ' ' && !drawerOpen) {
      evt.preventDefault();
      togglePlayPause();
      return true;
    }

    showOsd();
    return false;
  });

  global.CrunchyPlayer = {
    playEpisode: playEpisode,
    close: close,
    handleBack: handleBack,
    showOsd: showOsd,
    openLangDrawer: openLangDrawer,
    openQualityDrawer: openQualityDrawer,
    closeDrawer: closeDrawer,
    isOpen: function () { return isOpen; },
    isDrawerOpen: function () { return drawerOpen; },
    isOsdVisible: function () { return osdVisible; },
    setOnClose: function (fn) { onCloseCallback = fn; },
    setOnAuthExpired: function (fn) { onAuthExpiredCallback = fn; },
    setOnToast: function (fn) { onToast = fn; },
    preload: function () { return loadShakaScript().catch(function () {}); },
    formatLocale: formatLocale,
  };
})(window);
