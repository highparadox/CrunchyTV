'use strict';

const Service = require('webos-service');
const https = require('https');
const http = require('http');
const tls = require('tls');
const zlib = require('zlib');
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { convertAssToVtt } = require('./assToVtt');
const { isAllowedUrl, canInjectAuth, logDenied } = require('./hosts');
const { createTtlCache } = require('./cache');
const logger = require('./logger');
const { createAuthExpiredError, classifyServiceError } = require('./errors');

function respondError(message, err, extra) {
  const opts = extra || {};
  const info = classifyServiceError(err, opts);
  logger.warn(
    '[service] ' + info.errorCode +
    (opts.op ? ' op=' + opts.op : '') +
    ' ' + ((err && err.message) || info.errorText)
  );
  const out = Object.assign({
    returnValue: false,
    errorCode: info.errorCode,
    errorText: info.errorText,
    authExpired: info.authExpired,
    retryable: info.retryable,
  }, opts);
  delete out.op;
  message.respond(out);
}

const apiCache = createTtlCache({ maxEntries: 50 });
const HOME_CACHE_TTL_MS = 60 * 1000;
const SERIES_CACHE_TTL_MS = 120 * 1000;
const SEASON_CACHE_TTL_MS = 90 * 1000;

function cacheScopeKey() {
  const s = loadSession();
  return (s && (s.profileId || s.accountId)) || 'anon';
}

const SERVICE_ID = 'com.crunchytv.app.service';
const service = new Service(SERVICE_ID);

const API_HOST = 'beta-api.crunchyroll.com';
const PLAY_SERVICE_BASE = 'https://cr-play-service.prd.crunchyrollsvc.com';
const LICENSE_URL = 'https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine';
const SKIP_EVENTS_BASE = 'https://static.crunchyroll.com/skip-events/production';
const AVATAR_BASE = 'https://static.crunchyroll.com/assets/avatar/170x170';

function buildAvatarUrl(avatarFile) {
  const file = String(avatarFile || '').trim();
  if (!file) return '';
  if (/^https?:\/\//i.test(file)) return file;
  return AVATAR_BASE + '/' + encodeURIComponent(file);
}

const DEFAULT_BASIC_AUTH =
  'Basic aXZxd2Jjd2Jwd3pqMHFncm5obGc6M19VemczeWNEMGUtTTd4bXdhdG5PblNjVnZodEluS2I=';
const DEFAULT_USER_AGENT =
  'Crunchyroll/ANDROIDTV/3.83.0_22378 (Android 14; pt-BR; SHIELD Android TV)';
const DEVICE_NAME = 'LG webOS TV';
const DEVICE_TYPE = 'SHIELD Android TV';

const PREFERRED_AUDIO = 'ja-JP';
const PREFERRED_LOCALE = 'pt-BR';

const REQUEST_TIMEOUT_MS = 20000;
const TOKEN_REFRESH_SKEW_MS = 120 * 1000;
const PLAYBACK_REAPER_MS = 180 * 1000;
const MAX_REDIRECTS = 5;

const BROWSER_CIPHERS = [
  'TLS_AES_128_GCM_SHA256',
  'TLS_AES_256_GCM_SHA384',
  'TLS_CHACHA20_POLY1305_SHA256',
  'ECDHE-ECDSA-AES128-GCM-SHA256',
  'ECDHE-RSA-AES128-GCM-SHA256',
  'ECDHE-ECDSA-AES256-GCM-SHA384',
  'ECDHE-RSA-AES256-GCM-SHA384',
  'ECDHE-ECDSA-CHACHA20-POLY1305',
  'ECDHE-RSA-CHACHA20-POLY1305',
].join(':');

const pooledHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 18,
  maxFreeSockets: 10,
  ciphers: BROWSER_CIPHERS,
  ecdhCurve: 'X25519:P-256:P-384',
});

const pooledHttpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 8,
});

// ---------------- Utility Helpers ----------------

function redactToken(value) {
  if (typeof value !== 'string' || value.length === 0) return value;
  if (value.length <= 12) return '[redacted len=' + value.length + ']';
  return value.slice(0, 6) + '...' + value.slice(-4) + ' (len=' + value.length + ')';
}

function decompressBody(buffer, contentEncoding) {
  if (!buffer || buffer.length === 0) return Buffer.alloc(0);
  const enc = String(contentEncoding || '').toLowerCase().trim();
  try {
    if (enc === 'br') return zlib.brotliDecompressSync(buffer);
    if (enc === 'gzip') return zlib.gunzipSync(buffer);
    if (enc === 'deflate') return zlib.inflateSync(buffer);
  } catch (err) {
    return buffer;
  }
  return buffer;
}

function tryParseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function isCloudflareBlocked(status, headers, bodyText) {
  if (status !== 403) return false;
  if (headers && headers['cf-mitigated']) return true;
  return /cloudflare|attention required|just a moment|cf-browser-verification/i.test(
    String(bodyText || '')
  );
}

function doRawRequest(opts) {
  return new Promise(function (resolve, reject) {
    const startTime = Date.now();
    const method = String(opts.method || 'GET').toUpperCase();
    const bodyBuf = opts.body
      ? Buffer.isBuffer(opts.body)
        ? opts.body
        : Buffer.from(opts.body, 'utf8')
      : null;

    const headers = Object.assign({}, opts.headers);
    if (bodyBuf && headers['Content-Length'] === undefined && headers['content-length'] === undefined) {
      headers['Content-Length'] = bodyBuf.length;
    }

    const isHttp = opts.protocol === 'http:';
    const mod = isHttp ? http : https;
    let settled = false;

    const req = mod.request(
      {
        hostname: opts.host,
        port: opts.port || (isHttp ? 80 : 443),
        path: opts.path,
        method: method,
        headers: headers,
        agent: isHttp ? pooledHttpAgent : pooledHttpsAgent,
        timeout: opts.timeoutMs || REQUEST_TIMEOUT_MS,
      },
      function (res) {
        const chunks = [];
        res.on('data', function (chunk) { chunks.push(chunk); });
        res.on('end', function () {
          if (settled) return;
          settled = true;
          const decompressed = decompressBody(Buffer.concat(chunks), res.headers['content-encoding']);
          resolve({
            status: res.statusCode || 0,
            headers: res.headers || {},
            bodyBuf: decompressed,
            bodyText: decompressed.toString('utf8'),
            elapsedMs: Date.now() - startTime,
          });
        });
        res.on('error', function (err) {
          if (settled) return;
          settled = true;
          reject(err);
        });
      }
    );

    req.on('timeout', function () {
      req.destroy(new Error('Request timed out after ' + (opts.timeoutMs || REQUEST_TIMEOUT_MS) + 'ms'));
    });

    req.on('error', function (err) {
      if (settled) return;
      settled = true;
      reject(err);
    });

    if (bodyBuf && bodyBuf.length > 0) req.write(bodyBuf);
    req.end();
  });
}

async function fetchUrlWithRedirects(urlStr, opts) {
  let currentUrl = String(urlStr);
  let method = String((opts && opts.method) || 'GET').toUpperCase();
  let body = opts && opts.body !== undefined ? opts.body : null;
  const headers = Object.assign({}, (opts && opts.headers) || {});
  const startTotal = Date.now();

  for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
    if (opts && opts.restrictHosts && !isAllowedUrl(currentUrl)) {
      logDenied('redirect', currentUrl);
      throw new Error('Blocked: host not allowed.');
    }
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error('Only https:// URLs are allowed: ' + parsed.protocol);
    }
    const res = await doRawRequest({
      protocol: parsed.protocol,
      host: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : 443,
      path: parsed.pathname + parsed.search,
      method: method,
      headers: headers,
      body: body,
      timeoutMs: opts && opts.timeoutMs,
    });

    if ([301, 302, 303, 307, 308].indexOf(res.status) !== -1 && res.headers.location && i < MAX_REDIRECTS) {
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      if (res.status === 303) {
        method = 'GET';
        body = null;
        delete headers['Content-Length'];
        delete headers['content-length'];
        delete headers['Content-Type'];
        delete headers['content-type'];
      }
      continue;
    }

    res.finalUrl = currentUrl;
    res.totalElapsedMs = Date.now() - startTotal;
    return res;
  }

  throw new Error('Too many redirects fetching ' + urlStr);
}

// ---------------- Image & Content Normalizers ----------------

function pickImage(imagesObj, key, targetWidth) {
  if (!imagesObj || !imagesObj[key]) return '';
  const groups = imagesObj[key];
  const list = Array.isArray(groups[0]) ? groups[0] : (Array.isArray(groups) ? groups : []);
  if (!list.length) return '';

  const sorted = list
    .filter(function (img) { return img && img.source; })
    .slice()
    .sort(function (a, b) { return Number(a.width || 0) - Number(b.width || 0); });
  if (!sorted.length) return '';

  const chosen = sorted.find(function (img) { return Number(img.width || 0) >= targetWidth; });
  return (chosen || sorted[sorted.length - 1]).source;
}

function resolvePreferredGuid(versions, fallbackId, preferredAudio) {
  const audio = preferredAudio || PREFERRED_AUDIO;
  if (Array.isArray(versions) && versions.length > 0) {
    const match = versions.find(function (v) { return v && v.audio_locale === audio; });
    if (match && (match.guid || match.media_guid)) {
      return { guid: match.guid || match.media_guid, audioLocale: match.audio_locale || audio };
    }
    const orig = versions.find(function (v) { return v && v.original; });
    if (orig && (orig.guid || orig.media_guid)) {
      return { guid: orig.guid || orig.media_guid, audioLocale: orig.audio_locale || null };
    }
  }
  return { guid: fallbackId, audioLocale: null };
}

function normalizeVersions(versions) {
  if (!Array.isArray(versions)) return [];
  return versions
    .filter(function (v) { return v && (v.guid || v.media_guid); })
    .map(function (v) {
      return {
        guid: v.guid || v.media_guid,
        audioLocale: v.audio_locale || v.audioLocale || '',
        original: Boolean(v.original),
      };
    });
}

function normalizeSeriesCard(item) {
  if (!item || !item.id) return null;
  const meta = item.series_metadata || item.movie_listing_metadata || {};
  const images = item.images || {};
  return {
    id: item.id,
    type: item.type || 'series',
    title: item.title || '',
    description: item.description || item.promo_description || '',
    posterTall: pickImage(images, 'poster_tall', 480) || pickImage(images, 'poster_wide', 600),
    posterWide: pickImage(images, 'poster_wide', 1200) || pickImage(images, 'poster_tall', 750),
    heroWide: pickImage(images, 'poster_wide', 1440) || pickImage(images, 'poster_tall', 960),
    year: meta.series_launch_year || null,
    isDubbed: Boolean(meta.is_dubbed),
    isSubbed: Boolean(meta.is_subbed),
    seasonCount: meta.season_count || null,
    episodeCount: meta.episode_count || null,
  };
}

function normalizeEpisodePanel(panel, playhead, fullyWatched) {
  if (!panel || !panel.id) return null;
  const meta = panel.episode_metadata || panel;
  const images = panel.images || {};
  const versions = meta.versions || panel.versions || [];
  const pref = resolvePreferredGuid(versions, panel.id, PREFERRED_AUDIO);
  const durMs = Number(meta.duration_ms || panel.duration_ms || 0);
  const ph = Math.max(0, Number(playhead || 0));
  const durSec = durMs > 0 ? durMs / 1000 : 0;
  const progressPct = fullyWatched ? 100 : (durSec > 0 ? Math.min(100, Math.round((ph / durSec) * 100)) : 0);

  return {
    id: panel.id,
    preferredGuid: pref.guid,
    seriesId: meta.series_id || panel.series_id || '',
    seriesTitle: meta.series_title || panel.series_title || '',
    seasonId: meta.season_id || panel.season_id || '',
    seasonNumber: meta.season_number || panel.season_number || null,
    episodeNumber: meta.episode_number || meta.episode || panel.episode_number || panel.episode || null,
    title: panel.title || '',
    description: panel.description || '',
    durationMs: durMs,
    thumbnail: pickImage(images, 'thumbnail', 640),
    heroWide: pickImage(images, 'thumbnail', 1280) || pickImage(images, 'poster_wide', 1200),
    audioLocale: pref.audioLocale || meta.audio_locale || panel.audio_locale || null,
    playhead: ph,
    fullyWatched: Boolean(fullyWatched),
    progressPct: progressPct,
    versions: normalizeVersions(versions),
  };
}

function normalizeTrackList(raw) {
  if (!raw) return [];
  const out = [];
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 1) {
      const item = raw[i];
      if (item && item.url) {
        out.push({
          locale: item.language || item.locale || 'und',
          url: item.url,
          format: item.format || 'ass',
          isDefault: Boolean(item.is_default),
        });
      }
    }
  } else if (typeof raw === 'object') {
    Object.keys(raw).forEach(function (locale) {
      const item = raw[locale];
      if (item && item.url && locale !== 'none') {
        out.push({
          locale: item.language || locale,
          url: item.url,
          format: item.format || 'ass',
          isDefault: Boolean(item.is_default),
        });
      }
    });
  }
  return out;
}

function buildMultipartForm(fields) {
  const boundary = '----CrunchyTVForm' + crypto.randomBytes(8).toString('hex');
  const parts = [];
  Object.keys(fields).forEach(function (name) {
    parts.push(
      '--' + boundary + '\r\n' +
      'Content-Disposition: form-data; name="' + name + '"\r\n\r\n' +
      String(fields[name]) + '\r\n'
    );
  });
  parts.push('--' + boundary + '--\r\n');
  return {
    contentType: 'multipart/form-data; boundary=' + boundary,
    body: Buffer.from(parts.join(''), 'utf8'),
  };
}

// ---------------- Persistent Session Store ----------------

function resolveSessionPath() {
  const candidates = [
    '/media/developer/crunchytv/session.json',
    path.join(os.homedir() || '/tmp', '.crunchytv', 'session.json'),
    path.join(__dirname, 'session.local.json'),
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    const filePath = candidates[i];
    const dir = path.dirname(filePath);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, '.write_test_' + process.pid);
      fs.writeFileSync(probe, 'ok', 'utf8');
      fs.unlinkSync(probe);
      return filePath;
    } catch (e) {
      // try next candidate
    }
  }
  return candidates[candidates.length - 1];
}

const SESSION_PATH = resolveSessionPath();
let sessionCache = null;
let watchlistIdCache = new Set();

function loadSession() {
  if (sessionCache) return sessionCache;
  try {
    if (fs.existsSync(SESSION_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        sessionCache = parsed;
        return sessionCache;
      }
    }
  } catch (e) {
    // start fresh
  }
  sessionCache = {
    deviceId: crypto.randomUUID(),
    accessToken: null,
    refreshToken: null,
    expiresAt: 0,
    accountId: null,
    profileId: null,
    country: null,
    updatedAt: null,
  };
  return sessionCache;
}

function saveSession(next) {
  sessionCache = Object.assign({}, loadSession(), next, {
    updatedAt: new Date().toISOString(),
  });
  if (!sessionCache.deviceId) sessionCache.deviceId = crypto.randomUUID();
  try {
    fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });
    fs.writeFileSync(SESSION_PATH, JSON.stringify(sessionCache, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    try { fs.chmodSync(SESSION_PATH, 0o600); } catch (e) { /* ignore */ }
  } catch (err) {
    // keep in memory even if disk write fails
  }
  return sessionCache;
}

function clearSession() {
  const deviceId = loadSession().deviceId || crypto.randomUUID();
  watchlistIdCache = new Set();
  sessionCache = {
    deviceId: deviceId,
    accessToken: null,
    refreshToken: null,
    expiresAt: 0,
    accountId: null,
    profileId: null,
    country: null,
    updatedAt: new Date().toISOString(),
  };
  try {
    if (fs.existsSync(SESSION_PATH)) fs.unlinkSync(SESSION_PATH);
  } catch (e) { /* ignore */ }
  return sessionCache;
}

function baseHeaders(extra) {
  return Object.assign(
    {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'application/json',
      'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
    },
    extra || {}
  );
}

async function applyTokenResponse(tokenJson) {
  const expiresInSec = Number(tokenJson.expires_in || 300);
  const patch = {
    accessToken: tokenJson.access_token || null,
    expiresAt: Date.now() + expiresInSec * 1000,
    country: tokenJson.country || loadSession().country || null,
    accountId: tokenJson.account_id || loadSession().accountId || null,
    profileId: tokenJson.profile_id || loadSession().profileId || null,
  };
  if (tokenJson.refresh_token) patch.refreshToken = tokenJson.refresh_token;
  saveSession(patch);

  if (patch.accessToken && !patch.accountId) {
    const meRes = await fetchUrlWithRedirects('https://' + API_HOST + '/accounts/v1/me', {
      method: 'GET',
      headers: baseHeaders({ Authorization: 'Bearer ' + patch.accessToken }),
    });
    const meJson = tryParseJson(meRes.bodyText);
    if (meRes.status === 200 && meJson && meJson.account_id) {
      saveSession({ accountId: meJson.account_id });
    }
  }
  return loadSession();
}

let refreshInFlight = null;

async function ensureAccessToken(forceRefresh) {
  const s = loadSession();
  if (!forceRefresh && s.accessToken && s.expiresAt && s.expiresAt - Date.now() > TOKEN_REFRESH_SKEW_MS) {
    return s.accessToken;
  }
  if (!s.refreshToken) {
    throw createAuthExpiredError('Sessão expirada ou não autenticado. Faça login via Código TV.');
  }
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async function () {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: s.refreshToken,
      scope: 'offline_access',
      device_id: s.deviceId || crypto.randomUUID(),
      device_name: DEVICE_NAME,
      device_type: DEVICE_TYPE,
    });

    const res = await fetchUrlWithRedirects('https://' + API_HOST + '/auth/v1/token', {
      method: 'POST',
      headers: baseHeaders({
        Authorization: DEFAULT_BASIC_AUTH,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Etp-Anonymous-ID': crypto.randomUUID(),
      }),
      body: form.toString(),
    });

    const json = tryParseJson(res.bodyText);
    if (res.status !== 200 || !json || !json.access_token) {
      const detail =
        'Falha ao renovar token (HTTP ' +
        res.status +
        '): ' +
        ((json && (json.error_description || json.error || json.code)) || res.bodyText.slice(0, 160));
      if (res.status === 400 || res.status === 401) {
        throw createAuthExpiredError(detail);
      }
      const err = new Error(detail);
      err.status = res.status;
      throw err;
    }
    const updated = await applyTokenResponse(json);
    return updated.accessToken;
  })().finally(function () {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function ensureAccountId() {
  await ensureAccessToken(false);
  let accountId = loadSession().accountId;
  if (!accountId) {
    const out = await apiRequest('GET', 'https://' + API_HOST + '/accounts/v1/me');
    if (out.res.status === 200 && out.json && out.json.account_id) {
      accountId = out.json.account_id;
      saveSession({ accountId: accountId });
    }
  }
  return accountId;
}

async function apiRequest(method, urlStr, opts) {
  let token = await ensureAccessToken(false);
  const reqHeaders = baseHeaders(Object.assign({ Authorization: 'Bearer ' + token }, (opts && opts.headers) || {}));
  let res = await fetchUrlWithRedirects(urlStr, {
    method: method,
    headers: reqHeaders,
    body: opts && opts.body,
    timeoutMs: opts && opts.timeoutMs,
  });
  if (res.status === 401 && loadSession().refreshToken) {
    token = await ensureAccessToken(true);
    reqHeaders.Authorization = 'Bearer ' + token;
    res = await fetchUrlWithRedirects(urlStr, {
      method: method,
      headers: reqHeaders,
      body: opts && opts.body,
      timeoutMs: opts && opts.timeoutMs,
    });
  }
  return { res: res, json: tryParseJson(res.bodyText) };
}

function publicSessionInfo(sess) {
  return {
    loggedIn: Boolean(sess.refreshToken || (sess.accessToken && sess.expiresAt > Date.now())),
    sessionPath: SESSION_PATH,
    deviceId: sess.deviceId,
    accountId: sess.accountId,
    profileId: sess.profileId,
    country: sess.country,
    expiresAt: sess.expiresAt || 0,
    expiresInSec: sess.expiresAt ? Math.max(0, Math.round((sess.expiresAt - Date.now()) / 1000)) : 0,
    hasRefreshToken: Boolean(sess.refreshToken),
    accessTokenPreview: sess.accessToken ? redactToken(sess.accessToken) : null,
    activePlayback: activePlayback
      ? {
          episodeId: activePlayback.episodeId,
          playTokenPreview: redactToken(activePlayback.playToken),
          startedAt: activePlayback.startedAt,
          lastKeepAliveAt: activePlayback.lastKeepAliveAt,
        }
      : null,
  };
}

// ---------------- Active Playback Token Manager ----------------

let activePlayback = null;

function clearReaper() {
  if (activePlayback && activePlayback.reaperTimer) {
    clearTimeout(activePlayback.reaperTimer);
    activePlayback.reaperTimer = null;
  }
}

function armReaper() {
  if (!activePlayback) return;
  clearReaper();
  activePlayback.reaperTimer = setTimeout(function () {
    releaseActivePlayback('inactivity_reaper').catch(function () { /* ignore */ });
  }, PLAYBACK_REAPER_MS);
}

async function deleteRemotePlayToken(episodeId, playToken) {
  if (!episodeId || !playToken) return { status: 0, method: 'none' };
  let token;
  try {
    token = await ensureAccessToken(false);
  } catch (e) {
    token = loadSession().accessToken;
  }
  if (!token) return { status: 0, method: 'no_auth_token' };

  const headers = baseHeaders({ Authorization: 'Bearer ' + token });
  const deleteUrl =
    PLAY_SERVICE_BASE + '/v1/token/' + encodeURIComponent(episodeId) + '/' + encodeURIComponent(playToken);

  try {
    const res = await fetchUrlWithRedirects(deleteUrl, { method: 'DELETE', headers: headers, timeoutMs: 8000 });
    if (res.status >= 200 && res.status < 300) {
      return { status: res.status, method: 'DELETE', elapsedMs: res.elapsedMs };
    }
    const resPost = await fetchUrlWithRedirects(deleteUrl + '/delete', { method: 'POST', headers: headers, timeoutMs: 8000 });
    return { status: resPost.status, method: 'POST/delete', deleteStatus: res.status, elapsedMs: resPost.elapsedMs };
  } catch (err) {
    return { status: 0, method: 'error', error: err && err.message ? err.message : String(err) };
  }
}

async function releaseActivePlayback(reason, explicitEpisodeId, explicitPlayToken) {
  const targetEpisodeId = explicitEpisodeId || (activePlayback && activePlayback.episodeId);
  const targetPlayToken = explicitPlayToken || (activePlayback && activePlayback.playToken);

  if (activePlayback && (!explicitPlayToken || explicitPlayToken === activePlayback.playToken)) {
    clearReaper();
    activePlayback = null;
  }

  if (!targetEpisodeId || !targetPlayToken) {
    return { released: false, reason: reason, status: 0 };
  }

  const out = await deleteRemotePlayToken(targetEpisodeId, targetPlayToken);
  return {
    released: true,
    reason: reason,
    episodeId: targetEpisodeId,
    playTokenPreview: redactToken(targetPlayToken),
    status: out.status,
    method: out.method,
    error: out.error || null,
  };
}

async function saveRemotePlayhead(contentId, playheadSec) {
  if (!contentId || !(playheadSec >= 0)) return { saved: false, status: 0 };
  try {
    const accountId = await ensureAccountId();
    if (!accountId) return { saved: false, status: 0 };
    const url = 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/playheads';
    const out = await apiRequest('POST', url, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: String(contentId),
        playhead: Math.max(0, Math.floor(Number(playheadSec))),
      }),
      timeoutMs: 6000,
    });
    return { saved: out.res.status >= 200 && out.res.status < 300, status: out.res.status };
  } catch (e) {
    return { saved: false, status: 0 };
  }
}

function handleExitSignal() {
  if (activePlayback) {
    releaseActivePlayback('service_exit')
      .catch(function () { /* ignore */ })
      .finally(function () { process.exit(0); });
    setTimeout(function () { process.exit(0); }, 1500);
  } else {
    process.exit(0);
  }
}

process.on('SIGTERM', handleExitSignal);
process.on('SIGINT', handleExitSignal);

// ---------------- Luna Service Endpoints ----------------

service.register('setLogLevel', function (message) {
  const payload = message.payload || {};
  if (!payload.level) {
    message.respond({ returnValue: true, level: logger.getLevel() });
    return;
  }
  if (!logger.setLevel(payload.level)) {
    message.respond({
      returnValue: false,
      errorCode: 'INVALID_ARGUMENT',
      errorText: 'Nível de log inválido.',
    });
    return;
  }
  message.respond({ returnValue: true, level: logger.getLevel() });
});

service.register('probeRuntime', function (message) {
  try {
    message.respond({
      returnValue: true,
      serviceId: SERVICE_ID,
      nodeVersion: process.version,
      openssl: process.versions.openssl,
      arch: process.arch,
      osRelease: os.release(),
      cipherCount: tls.getCiphers().length,
      sessionPath: SESSION_PATH,
      pid: process.pid,
    });
  } catch (err) {
    respondError(message, err, { op: 'probeRuntime' });
  }
});

service.register('getSession', async function (message) {
  try {
    const s = loadSession();
    if (s.refreshToken && (!s.accessToken || s.expiresAt - Date.now() <= TOKEN_REFRESH_SKEW_MS)) {
      try {
        await ensureAccessToken(false);
      } catch (refreshErr) {
        message.respond(Object.assign({ returnValue: true, refreshError: refreshErr.message }, publicSessionInfo(loadSession())));
        return;
      }
    }
    message.respond(Object.assign({ returnValue: true }, publicSessionInfo(loadSession())));
  } catch (err) {
    respondError(message, err, { op: 'getSession' });
  }
});

service.register('deviceCodeInit', async function (message) {
  try {
    const s = loadSession();
    const res = await fetchUrlWithRedirects('https://' + API_HOST + '/auth/v1/device/code', {
      method: 'POST',
      headers: baseHeaders({
        Authorization: DEFAULT_BASIC_AUTH,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Etp-Anonymous-ID': crypto.randomUUID(),
      }),
      body: new URLSearchParams({ grant_type: 'client_id' }).toString(),
    });
    const json = tryParseJson(res.bodyText);
    if (res.status !== 200 || !json || !json.device_code || !json.user_code) {
      message.respond({
        returnValue: false,
        status: res.status,
        errorText: (json && (json.error_description || json.error || json.message)) || res.bodyText.slice(0, 200),
      });
      return;
    }
    message.respond({
      returnValue: true,
      status: 200,
      userCode: json.user_code,
      deviceCode: json.device_code,
      deviceId: s.deviceId,
      expiresIn: json.expires_in || 300,
      interval: json.interval || 5000,
    });
  } catch (err) {
    respondError(message, err, { op: 'deviceCodeInit' });
  }
});

service.register('deviceCodePoll', async function (message) {
  try {
    const payload = message.payload || {};
    const deviceCode = String(payload.deviceCode || '');
    if (!deviceCode) {
      message.respond({ returnValue: false, errorText: 'Missing deviceCode.' });
      return;
    }
    const s = loadSession();
    const deviceId = payload.deviceId ? String(payload.deviceId) : s.deviceId;
    saveSession({ deviceId: deviceId });

    const res = await fetchUrlWithRedirects('https://' + API_HOST + '/auth/v1/device/token', {
      method: 'POST',
      headers: baseHeaders({
        Authorization: DEFAULT_BASIC_AUTH,
        'Content-Type': 'application/json',
        'Etp-Anonymous-ID': crypto.randomUUID(),
      }),
      body: JSON.stringify({
        device_id: deviceId,
        device_name: DEVICE_NAME,
        device_type: DEVICE_TYPE,
        device_code: deviceCode,
      }),
    });

    if (res.status === 204) {
      message.respond({ returnValue: true, pending: true, status: 204 });
      return;
    }

    const json = tryParseJson(res.bodyText);
    if (res.status !== 200 || !json || !json.access_token) {
      message.respond({
        returnValue: false,
        pending: false,
        status: res.status,
        errorText: (json && (json.error_description || json.error || json.code || json.message)) || res.bodyText.slice(0, 200),
      });
      return;
    }

    const updated = await applyTokenResponse(json);
    apiCache.clear();
    message.respond(Object.assign({ returnValue: true, pending: false, status: 200 }, publicSessionInfo(updated)));
  } catch (err) {
    respondError(message, err, { op: 'deviceCodePoll' });
  }
});

service.register('logout', async function (message) {
  try {
    await releaseActivePlayback('logout');
    const s = loadSession();
    if (s.refreshToken) {
      try {
        await fetchUrlWithRedirects('https://' + API_HOST + '/auth/v1/revoke', {
          method: 'POST',
          headers: baseHeaders({
            Authorization: DEFAULT_BASIC_AUTH,
            'Content-Type': 'application/x-www-form-urlencoded',
          }),
          body: new URLSearchParams({ token: s.refreshToken }).toString(),
          timeoutMs: 8000,
        });
      } catch (e) { /* ignore */ }
    }
    apiCache.clear();
    message.respond(Object.assign({ returnValue: true }, publicSessionInfo(clearSession())));
  } catch (err) {
    respondError(message, err, { op: 'logout' });
  }
});

service.register('listProfiles', async function (message) {
  try {
    const out = await apiRequest('GET', 'https://' + API_HOST + '/accounts/v1/me/multiprofile');
    if (out.res.status !== 200 || !out.json) {
      message.respond({ returnValue: false, status: out.res.status, errorText: 'Falha ao buscar perfis.' });
      return;
    }
    const profiles = Array.isArray(out.json.profiles)
      ? out.json.profiles.map(function (p) {
          return {
            profileId: p.profile_id,
            profileName: p.profile_name,
            username: p.username || '',
            isPrimary: Boolean(p.is_primary),
            isSelected: Boolean(p.is_selected),
            avatar: p.avatar || '',
            avatarUrl: buildAvatarUrl(p.avatar),
          };
        })
      : [];
    message.respond({ returnValue: true, profiles: profiles, activeProfileId: loadSession().profileId });
  } catch (err) {
    respondError(message, err, { op: 'listProfiles' });
  }
});

service.register('getProfileHubData', async function (message) {
  try {
    const locale = String((message.payload && message.payload.locale) || PREFERRED_LOCALE);
    const accountId = await ensureAccountId();

    const results = await Promise.allSettled([
      apiRequest('GET', 'https://' + API_HOST + '/accounts/v1/me/multiprofile'),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/watch-history?page=1&page_size=20&locale=' + encodeURIComponent(locale)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist?n=30&locale=' + encodeURIComponent(locale)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/custom-lists'),
    ]);

    // 1. Profiles
    let profiles = [];
    if (results[0].status === 'fulfilled' && results[0].value.res.status === 200 && results[0].value.json) {
      profiles = Array.isArray(results[0].value.json.profiles)
        ? results[0].value.json.profiles.map(function (p) {
            return {
              profileId: p.profile_id,
              profileName: p.profile_name,
              username: p.username || '',
              isPrimary: Boolean(p.is_primary),
              isSelected: Boolean(p.is_selected),
              avatar: p.avatar || '',
              avatarUrl: buildAvatarUrl(p.avatar),
            };
          })
        : [];
    }
    const activeProfileId = loadSession().profileId;
    const activeProfile =
      profiles.find(function (p) { return p.profileId === activeProfileId || p.isSelected; }) ||
      profiles[0] ||
      null;

    // 2. Watch History (deduplicated across audio-version GUIDs for the same episode, keep up to 16)
    const history = [];
    if (results[1].status === 'fulfilled' && results[1].value.res.status === 200 && results[1].value.json) {
      const seenEp = new Set();
      const rawHist = results[1].value.json.data || [];
      for (let i = 0; i < rawHist.length; i += 1) {
        const entry = rawHist[i];
        const ep = normalizeEpisodePanel(entry && entry.panel, entry && entry.playhead, entry && entry.fully_watched);
        if (!ep) continue;
        const epKey = (ep.seriesId && ep.seasonNumber !== null && ep.episodeNumber !== null)
          ? (ep.seriesId + ':' + ep.seasonNumber + ':' + ep.episodeNumber)
          : ep.id;
        if (seenEp.has(epKey)) continue;
        seenEp.add(epKey);
        ep.datePlayed = entry && entry.date_played ? entry.date_played : null;
        history.push(ep);
        if (history.length >= 16) break;
      }
    }

    // 3. Watchlist (batch hydrate via /cms/objects/{ids})
    let watchlist = [];
    const wlIds = [];
    const favMap = {};
    if (results[2].status === 'fulfilled' && results[2].value.res.status === 200 && results[2].value.json) {
      const rawWl = results[2].value.json.data || [];
      for (let i = 0; i < rawWl.length; i += 1) {
        const item = rawWl[i];
        if (item && item.id) {
          wlIds.push(item.id);
          favMap[item.id] = Boolean(item.is_favorite);
        }
      }
      watchlistIdCache = new Set(wlIds);
      if (wlIds.length > 0) {
        try {
          const objOut = await apiRequest(
            'GET',
            'https://' + API_HOST + '/content/v2/cms/objects/' + wlIds.join(',') + '?locale=' + encodeURIComponent(locale)
          );
          if (objOut.res.status === 200 && objOut.json && Array.isArray(objOut.json.data)) {
            const byId = {};
            objOut.json.data.forEach(function (item) {
              const card = normalizeSeriesCard(item);
              if (card) {
                card.isFavorite = Boolean(favMap[card.id]);
                byId[card.id] = card;
              }
            });
            watchlist = wlIds.map(function (id) { return byId[id]; }).filter(Boolean);
          }
        } catch (e) { /* non-fatal */ }
      }
    }

    // 4. Custom Lists (Crunchylistas — MUST use v2; v1 returns 404)
    let customLists = [];
    if (results[3].status === 'fulfilled' && results[3].value.res.status === 200 && results[3].value.json) {
      customLists = (results[3].value.json.data || [])
        .filter(function (item) { return item && item.list_id; })
        .map(function (item) {
          return {
            listId: item.list_id,
            title: item.title || 'Sem título',
            total: Number(item.total || 0),
            isPublic: Boolean(item.is_public),
            modifiedAt: item.modified_at || null,
          };
        });
    }

    message.respond({
      returnValue: true,
      activeProfile: activeProfile,
      activeProfileId: activeProfileId,
      profiles: profiles,
      history: history,
      watchlist: watchlist,
      customLists: customLists,
    });
  } catch (err) {
    respondError(message, err, { op: 'getProfileHubData' });
  }
});

service.register('getCustomListItems', async function (message) {
  try {
    const payload = message.payload || {};
    const listId = String(payload.listId || '').trim();
    const locale = String(payload.locale || PREFERRED_LOCALE);
    if (!listId) {
      message.respond({ returnValue: false, errorText: 'Missing listId.' });
      return;
    }
    const accountId = await ensureAccountId();
    const out = await apiRequest(
      'GET',
      'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/custom-lists/' + encodeURIComponent(listId) + '?locale=' + encodeURIComponent(locale)
    );
    if (out.res.status !== 200 || !out.json) {
      message.respond({ returnValue: false, status: out.res.status, errorText: 'Falha ao carregar Crunchylista.' });
      return;
    }
    const items = (out.json.data || [])
      .map(function (entry) { return normalizeSeriesCard((entry && entry.panel) || entry); })
      .filter(Boolean);
    message.respond({
      returnValue: true,
      listId: listId,
      total: Number(out.json.total || items.length),
      items: items,
    });
  } catch (err) {
    respondError(message, err, { op: 'getCustomListItems' });
  }
});

service.register('switchProfile', async function (message) {
  try {
    const profileId = String((message.payload && message.payload.profileId) || '');
    const s = loadSession();
    if (!profileId || !s.refreshToken) {
      message.respond({ returnValue: false, errorText: 'Missing profileId or refreshToken.' });
      return;
    }
    const form = new URLSearchParams({
      grant_type: 'refresh_token_profile_id',
      refresh_token: s.refreshToken,
      profile_id: profileId,
      scope: 'offline_access',
      device_id: s.deviceId || crypto.randomUUID(),
      device_name: DEVICE_NAME,
      device_type: DEVICE_TYPE,
    });
    const res = await fetchUrlWithRedirects('https://' + API_HOST + '/auth/v1/token', {
      method: 'POST',
      headers: baseHeaders({
        Authorization: DEFAULT_BASIC_AUTH,
        'Content-Type': 'application/x-www-form-urlencoded',
      }),
      body: form.toString(),
    });
    const json = tryParseJson(res.bodyText);
    if (res.status !== 200 || !json || !json.access_token) {
      message.respond({
        returnValue: false,
        status: res.status,
        errorText: (json && (json.error_description || json.error || json.code)) || 'Falha ao trocar perfil',
      });
      return;
    }
    watchlistIdCache = new Set();
    apiCache.clear();
    const updated = await applyTokenResponse(json);
    message.respond(Object.assign({ returnValue: true }, publicSessionInfo(updated)));
  } catch (err) {
    respondError(message, err, { op: 'switchProfile' });
  }
});

// ---------------- Catalog & Home Data ----------------

service.register('getHomeData', async function (message) {
  try {
    const payload = message.payload || {};
    const locale = String(payload.locale || PREFERRED_LOCALE);
    const cacheKey = 'home:' + cacheScopeKey() + ':' + locale;
    if (!payload.forceRefresh) {
      const cached = apiCache.get(cacheKey);
      if (cached) {
        if (watchlistIdCache.size === 0 && Array.isArray(cached.watchlistIds) && cached.watchlistIds.length > 0) {
          watchlistIdCache = new Set(cached.watchlistIds);
        }
        message.respond(Object.assign({}, cached, { cached: true }));
        return;
      }
    }
    const accountId = await ensureAccountId();

    const results = await Promise.allSettled([
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/watch-history?page=1&page_size=18&locale=' + encodeURIComponent(locale)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist?n=25&locale=' + encodeURIComponent(locale)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/discover/browse?type=series&sort_by=popularity&n=20&locale=' + encodeURIComponent(locale)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/discover/browse?type=series&sort_by=newly_added&n=20&locale=' + encodeURIComponent(locale)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/discover/' + encodeURIComponent(accountId) + '/recommendations?n=16&locale=' + encodeURIComponent(locale)),
    ]);

    // 1. Continue Watching (deduplicated by series)
    const continueWatching = [];
    if (results[0].status === 'fulfilled' && results[0].value.res.status === 200 && results[0].value.json) {
      const seenSeries = new Set();
      const raw = results[0].value.json.data || [];
      for (let i = 0; i < raw.length; i += 1) {
        const entry = raw[i];
        const ep = normalizeEpisodePanel(entry && entry.panel, entry && entry.playhead, entry && entry.fully_watched);
        if (!ep) continue;
        const key = ep.seriesId || ep.id;
        if (seenSeries.has(key)) continue;
        seenSeries.add(key);
        continueWatching.push(ep);
        if (continueWatching.length >= 12) break;
      }
    }

    // 2. Watchlist (batch hydrate via /cms/objects/{ids})
    let watchlist = [];
    const wlIds = [];
    if (results[1].status === 'fulfilled' && results[1].value.res.status === 200 && results[1].value.json) {
      const rawWl = results[1].value.json.data || [];
      for (let i = 0; i < rawWl.length; i += 1) {
        const id = rawWl[i] && rawWl[i].id;
        if (id) wlIds.push(id);
      }
      watchlistIdCache = new Set(wlIds);
      if (wlIds.length > 0) {
        try {
          const objOut = await apiRequest(
            'GET',
            'https://' + API_HOST + '/content/v2/cms/objects/' + wlIds.join(',') + '?locale=' + encodeURIComponent(locale)
          );
          if (objOut.res.status === 200 && objOut.json && Array.isArray(objOut.json.data)) {
            const byId = {};
            objOut.json.data.forEach(function (item) {
              const card = normalizeSeriesCard(item);
              if (card) byId[card.id] = card;
            });
            watchlist = wlIds.map(function (id) { return byId[id]; }).filter(Boolean);
          }
        } catch (e) { /* non-fatal */ }
      }
    }

    // 3. Popular
    let popular = [];
    if (results[2].status === 'fulfilled' && results[2].value.res.status === 200 && results[2].value.json) {
      popular = (results[2].value.json.data || []).map(normalizeSeriesCard).filter(Boolean);
    }

    // 4. Newly Added
    let newlyAdded = [];
    if (results[3].status === 'fulfilled' && results[3].value.res.status === 200 && results[3].value.json) {
      newlyAdded = (results[3].value.json.data || []).map(normalizeSeriesCard).filter(Boolean);
    }

    // 5. Recommended for user
    let recommended = [];
    if (results[4].status === 'fulfilled' && results[4].value.res.status === 200 && results[4].value.json) {
      recommended = (results[4].value.json.data || []).map(normalizeSeriesCard).filter(Boolean);
    }

    const responseData = {
      returnValue: true,
      continueWatching: continueWatching,
      watchlist: watchlist,
      watchlistIds: wlIds,
      recommended: recommended,
      popular: popular,
      newlyAdded: newlyAdded,
    };
    apiCache.set(cacheKey, responseData, HOME_CACHE_TTL_MS);
    message.respond(responseData);
  } catch (err) {
    respondError(message, err, { op: 'getHomeData' });
  }
});

service.register('searchCatalog', async function (message) {
  try {
    const payload = message.payload || {};
    const query = String(payload.query || '').trim();
    const limit = Math.min(30, Math.max(5, Number(payload.limit || 20)));
    if (!query) {
      message.respond({ returnValue: true, query: '', results: [] });
      return;
    }

    const url =
      'https://' + API_HOST + '/content/v2/discover/search?q=' + encodeURIComponent(query) +
      '&n=' + limit + '&type=series,movie_listing&locale=' + encodeURIComponent(PREFERRED_LOCALE);
    const out = await apiRequest('GET', url);
    if (out.res.status !== 200 || !out.json) {
      message.respond({ returnValue: false, status: out.res.status, errorText: 'Erro na busca (HTTP ' + out.res.status + ')' });
      return;
    }

    const results = [];
    const seen = new Set();
    (out.json.data || []).forEach(function (bucket) {
      (bucket && Array.isArray(bucket.items) ? bucket.items : []).forEach(function (item) {
        const card = normalizeSeriesCard(item);
        if (card && !seen.has(card.id)) {
          seen.add(card.id);
          results.push(card);
        }
      });
    });

    message.respond({ returnValue: true, query: query, results: results });
  } catch (err) {
    respondError(message, err, { op: 'searchCatalog' });
  }
});

service.register('getSeriesDetails', async function (message) {
  try {
    const payload = message.payload || {};
    const seriesId = String(payload.seriesId || '');
    if (!seriesId) {
      message.respond({ returnValue: false, errorText: 'Missing seriesId.' });
      return;
    }
    const cacheKey = 'series:' + cacheScopeKey() + ':' + seriesId + ':' + PREFERRED_LOCALE;
    if (!payload.forceRefresh) {
      const cached = apiCache.get(cacheKey);
      if (cached) {
        message.respond(Object.assign({}, cached, {
          inWatchlist: watchlistIdCache.has(seriesId),
          cached: true,
        }));
        return;
      }
    }
    const accountId = await ensureAccountId();

    const [detailRes, seasonsRes, wlRes, simRes] = await Promise.allSettled([
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/cms/series/' + encodeURIComponent(seriesId) + '?locale=' + encodeURIComponent(PREFERRED_LOCALE)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/cms/series/' + encodeURIComponent(seriesId) + '/seasons?locale=' + encodeURIComponent(PREFERRED_LOCALE) + '&preferred_audio_language=' + encodeURIComponent(PREFERRED_AUDIO)),
      watchlistIdCache.size > 0
        ? Promise.resolve(null)
        : apiRequest('GET', 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist?n=50&locale=' + encodeURIComponent(PREFERRED_LOCALE)),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/discover/' + encodeURIComponent(accountId) + '/similar_to/' + encodeURIComponent(seriesId) + '?n=16&locale=' + encodeURIComponent(PREFERRED_LOCALE)),
    ]);

    let series = null;
    if (detailRes.status === 'fulfilled' && detailRes.value.res.status === 200 && detailRes.value.json && Array.isArray(detailRes.value.json.data) && detailRes.value.json.data[0]) {
      series = normalizeSeriesCard(detailRes.value.json.data[0]);
    }
    if (!series) {
      const objOut = await apiRequest('GET', 'https://' + API_HOST + '/content/v2/cms/objects/' + encodeURIComponent(seriesId) + '?locale=' + encodeURIComponent(PREFERRED_LOCALE));
      if (objOut.res.status === 200 && objOut.json && Array.isArray(objOut.json.data) && objOut.json.data[0]) {
        series = normalizeSeriesCard(objOut.json.data[0]);
      }
    }

    if (wlRes.status === 'fulfilled' && wlRes.value && wlRes.value.res.status === 200 && wlRes.value.json) {
      const ids = (wlRes.value.json.data || []).map(function (w) { return w && w.id; }).filter(Boolean);
      watchlistIdCache = new Set(ids);
    }

    const seasons = [];
    if (seasonsRes.status === 'fulfilled' && seasonsRes.value.res.status === 200 && seasonsRes.value.json) {
      (seasonsRes.value.json.data || []).forEach(function (sn) {
        if (!sn || !sn.id) return;
        seasons.push({
          id: sn.id,
          seasonNumber: sn.season_number || null,
          title: sn.title || ('Temporada ' + (sn.season_number || '')),
          audioLocale: sn.audio_locale || null,
          isDubbed: Boolean(sn.is_dubbed),
          isSubbed: Boolean(sn.is_subbed),
          episodeCount: sn.number_of_episodes || null,
        });
      });
    }

    let related = [];
    if (simRes.status === 'fulfilled' && simRes.value && simRes.value.res.status === 200 && simRes.value.json) {
      related = (simRes.value.json.data || [])
        .map(normalizeSeriesCard)
        .filter(function (c) { return c && c.id !== seriesId; });
    }

    const responseData = {
      returnValue: Boolean(series),
      series: series,
      seasons: seasons,
      inWatchlist: watchlistIdCache.has(seriesId),
      related: related,
    };
    if (series) {
      apiCache.set(cacheKey, responseData, SERIES_CACHE_TTL_MS);
    }
    message.respond(responseData);
  } catch (err) {
    respondError(message, err, { op: 'getSeriesDetails' });
  }
});

service.register('getSeasonEpisodes', async function (message) {
  try {
    const payload = message.payload || {};
    const seasonId = String(payload.seasonId || '');
    if (!seasonId) {
      message.respond({ returnValue: false, errorText: 'Missing seasonId.' });
      return;
    }
    const cacheKey = 'season:' + cacheScopeKey() + ':' + seasonId + ':' + PREFERRED_LOCALE;
    if (!payload.forceRefresh) {
      const cached = apiCache.get(cacheKey);
      if (cached) {
        message.respond(Object.assign({}, cached, { cached: true }));
        return;
      }
    }
    const accountId = await ensureAccountId();
    const out = await apiRequest(
      'GET',
      'https://' + API_HOST + '/content/v2/cms/seasons/' + encodeURIComponent(seasonId) + '/episodes?locale=' + encodeURIComponent(PREFERRED_LOCALE)
    );
    if (out.res.status !== 200 || !out.json) {
      message.respond({ returnValue: false, status: out.res.status, errorText: 'Falha ao carregar episódios.' });
      return;
    }

    const rawEps = Array.isArray(out.json.data) ? out.json.data : [];
    const episodes = rawEps.map(function (ep) { return normalizeEpisodePanel(ep, 0, false); }).filter(Boolean);

    // Batch fetch playheads for all episodes (and preferred ja-JP guids)
    const idSet = new Set();
    episodes.forEach(function (ep) {
      idSet.add(ep.id);
      if (ep.preferredGuid) idSet.add(ep.preferredGuid);
    });
    const allIds = Array.from(idSet).slice(0, 100);
    if (allIds.length > 0 && accountId) {
      try {
        const phOut = await apiRequest(
          'GET',
          'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/playheads?content_ids=' + encodeURIComponent(allIds.join(','))
        );
        if (phOut.res.status === 200 && phOut.json && Array.isArray(phOut.json.data)) {
          const phMap = {};
          phOut.json.data.forEach(function (p) {
            if (p && p.content_id) phMap[p.content_id] = p;
          });
          episodes.forEach(function (ep) {
            const p = phMap[ep.preferredGuid] || phMap[ep.id];
            if (p) {
              ep.playhead = Math.max(0, Number(p.playhead || 0));
              ep.fullyWatched = Boolean(p.fully_watched);
              const durSec = ep.durationMs > 0 ? ep.durationMs / 1000 : 0;
              ep.progressPct = ep.fullyWatched ? 100 : (durSec > 0 ? Math.min(100, Math.round((ep.playhead / durSec) * 100)) : 0);
            }
          });
        }
      } catch (e) { /* non-fatal */ }
    }

    const responseData = { returnValue: true, seasonId: seasonId, episodes: episodes };
    apiCache.set(cacheKey, responseData, SEASON_CACHE_TTL_MS);
    message.respond(responseData);
  } catch (err) {
    respondError(message, err, { op: 'getSeasonEpisodes' });
  }
});

service.register('toggleWatchlist', async function (message) {
  try {
    const payload = message.payload || {};
    const seriesId = String(payload.seriesId || '');
    const add = Boolean(payload.add);
    if (!seriesId) {
      message.respond({ returnValue: false, errorText: 'Missing seriesId.' });
      return;
    }
    const accountId = await ensureAccountId();
    const base = 'https://' + API_HOST + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist';
    let out;
    if (add) {
      out = await apiRequest('POST', base, {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content_id: seriesId }),
      });
    } else {
      out = await apiRequest('DELETE', base + '/' + encodeURIComponent(seriesId));
    }
    const ok = out.res.status >= 200 && out.res.status < 300;
    if (ok) {
      if (add) watchlistIdCache.add(seriesId);
      else watchlistIdCache.delete(seriesId);
      apiCache.invalidatePrefix('home:');
      apiCache.invalidatePrefix('series:');
    }
    message.respond({ returnValue: ok, status: out.res.status, inWatchlist: ok ? add : watchlistIdCache.has(seriesId) });
  } catch (err) {
    respondError(message, err, { op: 'toggleWatchlist' });
  }
});

// ---------------- Playback Lifecycle ----------------

service.register('startPlayback', async function (message) {
  try {
    const payload = message.payload || {};
    const episodeId = String(payload.episodeId || '');
    const platform = String(payload.platform || 'tv');
    const browser = String(payload.browser || 'android_tv');
    if (!episodeId) {
      message.respond({ returnValue: false, errorText: 'Missing episodeId.' });
      return;
    }

    const prevRelease = await releaseActivePlayback('switch_episode');

    const playUrl =
      PLAY_SERVICE_BASE + '/v3/' + encodeURIComponent(episodeId) + '/' +
      encodeURIComponent(platform) + '/' + encodeURIComponent(browser) + '/play?queue=0';

    const out = await apiRequest('GET', playUrl);
    const res = out.res;
    const data = out.json;

    if (res.status !== 200 || !data || !data.url || !data.token) {
      const errDetail =
        data && data.error !== undefined && data.reason
          ? String(data.error) + ': ' + String(data.reason)
          : (data && (data.error || data.message || data.code)) || res.bodyText.slice(0, 300) || 'Playback failed';
      const cfBlocked = isCloudflareBlocked(res.status, res.headers, res.bodyText);
      const errInfo = classifyServiceError(new Error(errDetail), {
        status: res.status,
        cloudflareBlocked: cfBlocked,
        bodyText: errDetail,
        isAuthEndpoint: res.status === 401,
      });
      logger.warn('[service] ' + errInfo.errorCode + ' op=startPlayback status=' + res.status + ' ' + errDetail);
      message.respond({
        returnValue: false,
        status: res.status,
        elapsedMs: res.elapsedMs,
        cloudflareBlocked: cfBlocked,
        prevRelease: prevRelease,
        errorCode: errInfo.errorCode,
        errorText: errInfo.errorText,
        authExpired: errInfo.authExpired,
        retryable: errInfo.retryable,
      });
      return;
    }

    activePlayback = {
      episodeId: episodeId,
      playToken: data.token,
      startedAt: new Date().toISOString(),
      lastKeepAliveAt: null,
      reaperTimer: null,
    };
    armReaper();

    // Fetch skip events (intro/credits) and up_next in parallel (non-fatal, fast timeout)
    const [skipRes, nextRes] = await Promise.allSettled([
      fetchUrlWithRedirects(SKIP_EVENTS_BASE + '/' + encodeURIComponent(episodeId) + '.json', {
        method: 'GET',
        headers: baseHeaders(),
        timeoutMs: 4000,
      }),
      apiRequest('GET', 'https://' + API_HOST + '/content/v2/discover/up_next/' + encodeURIComponent(episodeId) + '?locale=' + encodeURIComponent(PREFERRED_LOCALE), {
        timeoutMs: 4000,
      }),
    ]);

    let skipEvents = null;
    if (skipRes.status === 'fulfilled' && skipRes.value.status === 200) {
      const sj = tryParseJson(skipRes.value.bodyText);
      if (sj && typeof sj === 'object') {
        skipEvents = {
          intro: sj.intro && typeof sj.intro.start === 'number' && typeof sj.intro.end === 'number'
            ? { start: sj.intro.start, end: sj.intro.end }
            : null,
          credits: sj.credits && typeof sj.credits.start === 'number' && typeof sj.credits.end === 'number'
            ? { start: sj.credits.start, end: sj.credits.end }
            : null,
        };
      }
    }

    let upNext = null;
    if (nextRes.status === 'fulfilled' && nextRes.value.res.status === 200 && nextRes.value.json && Array.isArray(nextRes.value.json.data) && nextRes.value.json.data[0]) {
      const entry = nextRes.value.json.data[0];
      upNext = normalizeEpisodePanel(entry.panel, entry.playhead || 0, entry.fully_watched);
    }

    message.respond({
      returnValue: true,
      status: res.status,
      elapsedMs: res.elapsedMs,
      episodeId: episodeId,
      mpdUrl: data.url,
      playToken: data.token,
      playTokenPreview: redactToken(data.token),
      audioLocale: data.audioLocale || data.audio_locale || null,
      licenseUrl: LICENSE_URL,
      subtitles: normalizeTrackList(data.subtitles),
      versions: normalizeVersions(data.versions),
      skipEvents: skipEvents,
      upNext: upNext,
    });
  } catch (err) {
    respondError(message, err, { op: 'startPlayback' });
  }
});

service.register('savePlayhead', async function (message) {
  const payload = message.payload || {};
  const result = await saveRemotePlayhead(payload.contentId, payload.playhead);
  if (result.saved) {
    apiCache.invalidatePrefix('home:');
    apiCache.invalidatePrefix('season:');
  }
  message.respond(Object.assign({ returnValue: result.saved }, result));
});

service.register('keepAlivePlayback', async function (message) {
  try {
    const payload = message.payload || {};
    const episodeId = String(payload.episodeId || (activePlayback && activePlayback.episodeId) || '');
    const playToken = String(payload.playToken || (activePlayback && activePlayback.playToken) || '');
    const playhead = Math.max(0, Math.floor(Number(payload.playhead || 0)));

    if (!episodeId || !playToken) {
      message.respond({ returnValue: false, errorText: 'No active playback token.' });
      return;
    }

    const sendKeepAlive = async function (bearerToken) {
      const form = buildMultipartForm({ position: String(playhead) });
      const url =
        PLAY_SERVICE_BASE + '/v1/token/' + encodeURIComponent(episodeId) + '/' +
        encodeURIComponent(playToken) + '/keepAlive?playhead=' + playhead;
      return fetchUrlWithRedirects(url, {
        method: 'PATCH',
        headers: baseHeaders({
          Authorization: 'Bearer ' + bearerToken,
          'Content-Type': form.contentType,
        }),
        body: form.body,
        timeoutMs: 10000,
      });
    };

    let token = await ensureAccessToken(false);
    let res = await sendKeepAlive(token);
    if (res.status === 401 && loadSession().refreshToken) {
      token = await ensureAccessToken(true);
      res = await sendKeepAlive(token);
    }

    if (activePlayback && activePlayback.playToken === playToken) {
      activePlayback.lastKeepAliveAt = new Date().toISOString();
      armReaper();
    }

    // Best-effort playhead sync so Continue Watching stays up to date
    if (playhead > 5) {
      saveRemotePlayhead(episodeId, playhead).catch(function () { /* ignore */ });
    }

    message.respond({
      returnValue: res.status >= 200 && res.status < 300,
      status: res.status,
      elapsedMs: res.elapsedMs,
      playhead: playhead,
    });
  } catch (err) {
    respondError(message, err, { op: 'keepAlivePlayback' });
  }
});

service.register('stopPlayback', async function (message) {
  try {
    const payload = message.payload || {};
    const epId = payload.episodeId ? String(payload.episodeId) : (activePlayback && activePlayback.episodeId);
    const playhead = Number(payload.playhead || 0);
    if (epId && playhead > 5) {
      await saveRemotePlayhead(epId, playhead);
      apiCache.invalidatePrefix('home:');
      apiCache.invalidatePrefix('season:');
    }
    const result = await releaseActivePlayback(
      String(payload.reason || 'user_stop'),
      payload.episodeId ? String(payload.episodeId) : null,
      payload.playToken ? String(payload.playToken) : null
    );
    message.respond(Object.assign({ returnValue: true }, result));
  } catch (err) {
    respondError(message, err, { op: 'stopPlayback' });
  }
});

service.register('getSubtitleVtt', async function (message) {
  try {
    const payload = message.payload || {};
    const url = String(payload.url || '');
    const locale = String(payload.locale || '');
    if (!url || !isAllowedUrl(url)) {
      if (url) logDenied('subtitle', url);
      message.respond({ returnValue: false, errorText: 'Invalid subtitle URL.' });
      return;
    }

    const res = await fetchUrlWithRedirects(url, {
      method: 'GET',
      headers: baseHeaders({ Accept: '*/*' }),
      timeoutMs: 15000,
      restrictHosts: true,
    });
    if (res.status !== 200) {
      message.respond({ returnValue: false, status: res.status, locale: locale, errorText: 'Falha ao baixar legenda.' });
      return;
    }

    const converted = convertAssToVtt(res.bodyText);
    message.respond({
      returnValue: true,
      status: 200,
      locale: locale,
      vtt: converted.vtt,
      cueCount: converted.cueCount,
      skippedDrawings: converted.skippedDrawings,
      elapsedMs: res.totalElapsedMs || res.elapsedMs,
    });
  } catch (err) {
    respondError(message, err, { op: 'getSubtitleVtt' });
  }
});

service.register('proxyFetch', async function (message) {
  try {
    const payload = message.payload || {};
    const url = String(payload.url || '');
    if (!url || !isAllowedUrl(url)) {
      if (url) logDenied('proxyFetch', url);
      message.respond({ returnValue: false, errorText: 'URL host not allowed.' });
      return;
    }

    const method = String(payload.method || 'GET').toUpperCase();
    const reqHeaders = Object.assign({}, payload.headers || {});
    if (!reqHeaders['User-Agent'] && !reqHeaders['user-agent']) reqHeaders['User-Agent'] = DEFAULT_USER_AGENT;
    if (!reqHeaders['Accept-Encoding'] && !reqHeaders['accept-encoding']) reqHeaders['Accept-Encoding'] = 'gzip, deflate, br';
    delete reqHeaders.Authorization;
    delete reqHeaders.authorization;
    if (payload.injectAuth) {
      if (!canInjectAuth(url)) {
        logDenied('injectAuth', url);
        message.respond({ returnValue: false, errorText: 'Auth injection not allowed for this host.' });
        return;
      }
      const token = await ensureAccessToken(false);
      reqHeaders.Authorization = 'Bearer ' + token;
    }

    const body = payload.bodyBase64 ? Buffer.from(payload.bodyBase64, 'base64') : null;
    let res = await fetchUrlWithRedirects(url, {
      method: method,
      headers: reqHeaders,
      body: body,
      timeoutMs: payload.timeoutMs || REQUEST_TIMEOUT_MS,
      restrictHosts: true,
    });
    if (payload.injectAuth && res.status === 401 && loadSession().refreshToken) {
      const refreshed = await ensureAccessToken(true);
      reqHeaders.Authorization = 'Bearer ' + refreshed;
      res = await fetchUrlWithRedirects(url, {
        method: method,
        headers: reqHeaders,
        body: body,
        timeoutMs: payload.timeoutMs || REQUEST_TIMEOUT_MS,
        restrictHosts: true,
      });
    }

    let outBuf = res.bodyBuf;
    let unwrappedWidevine = false;
    if (payload.unwrapWidevineJson && res.status === 200) {
      const json = tryParseJson(res.bodyText);
      if (json && typeof json.license === 'string') {
        outBuf = Buffer.from(json.license, 'base64');
        unwrappedWidevine = true;
      }
    }

    const respHeaders = {};
    ['content-type', 'cache-control', 'cf-ray', 'cf-mitigated', 'server', 'etag'].forEach(function (k) {
      if (res.headers[k] !== undefined) respHeaders[k] = String(res.headers[k]);
    });

    message.respond({
      returnValue: true,
      status: res.status,
      finalUrl: res.finalUrl,
      headers: respHeaders,
      bodyBase64: outBuf.toString('base64'),
      unwrappedWidevine: unwrappedWidevine,
      cloudflareBlocked: isCloudflareBlocked(res.status, res.headers, res.bodyText),
      elapsedMs: res.totalElapsedMs || res.elapsedMs,
      byteLength: outBuf.length,
    });
  } catch (err) {
    respondError(message, err, { op: 'proxyFetch' });
  }
});
