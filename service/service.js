'use strict';

const https = require('https');
const net = require('net');
const tls = require('tls');
const zlib = require('zlib');
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { convertAssToVtt } = require('./assToVtt');
const config = require('./config');

const SERVICE_ID = config.SERVICE_ID;
const API_BASE = config.API_BASE;
const PLAY_SERVICE_BASE = config.PLAY_SERVICE_BASE;
const LICENSE_URL = config.LICENSE_URL;
const SKIP_EVENTS_BASE = config.SKIP_EVENTS_BASE;
const AVATAR_BASE = config.AVATAR_BASE;

const DEFAULT_BASIC_AUTH = config.DEFAULT_BASIC_AUTH;
const DEFAULT_USER_AGENT = config.DEFAULT_USER_AGENT;
const DEVICE_NAME = config.DEVICE_NAME;
const DEVICE_TYPE = config.DEVICE_TYPE;

const PREFERRED_AUDIO = config.PREFERRED_AUDIO;
const PREFERRED_LOCALE = config.PREFERRED_LOCALE;
const ACCEPT_LANGUAGE = config.ACCEPT_LANGUAGE;
const ACCEPT_ENCODING = config.ACCEPT_ENCODING;

const REQUEST_TIMEOUT_MS = config.REQUEST_TIMEOUT_MS;
const TOKEN_REFRESH_SKEW_MS = config.TOKEN_REFRESH_SKEW_MS;
const PLAYBACK_REAPER_MS = config.PLAYBACK_REAPER_MS;
const MAX_REDIRECTS = config.MAX_REDIRECTS;
const MAX_BODY_BYTES = config.MAX_BODY_BYTES;

const ALLOWED_PROXY_HOST_SUFFIXES = config.ALLOWED_PROXY_HOST_SUFFIXES;
const AUTH_ALLOWED_HOSTS = config.AUTH_ALLOWED_HOSTS;

const SENSITIVE_HEADERS = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-cr-video-token',
];

const pooledHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 18,
  maxFreeSockets: 10,
  ciphers: config.BROWSER_CIPHERS,
  ecdhCurve: 'X25519:P-256:P-384',
});

// ---------------- Utility & Security Helpers ----------------

function buildAvatarUrl(avatarFile) {
  const file = String(avatarFile || '').trim();
  if (!file) return '';
  if (/^https?:\/\//i.test(file)) return file;
  return AVATAR_BASE + '/' + encodeURIComponent(file);
}

function redactToken(value) {
  if (typeof value !== 'string' || value.length === 0) return value;
  if (value.length <= 12) return '[redacted len=' + value.length + ']';
  return value.slice(0, 6) + '...' + value.slice(-4) + ' (len=' + value.length + ')';
}

function bodyTooLargeError(limit) {
  const err = new Error('Response body exceeded maximum allowed size (' + limit + ' bytes)');
  err.code = 'ERR_BODY_TOO_LARGE';
  return err;
}

function deleteHeaderCI(headers, name) {
  if (!headers) return;
  const target = String(name || '').toLowerCase();
  Object.keys(headers).forEach(function (k) {
    if (k.toLowerCase() === target) {
      delete headers[k];
    }
  });
}

function stripSensitiveHeaders(headers) {
  if (!headers) return headers;
  Object.keys(headers).forEach(function (k) {
    if (SENSITIVE_HEADERS.indexOf(k.toLowerCase()) !== -1) {
      delete headers[k];
    }
  });
  return headers;
}

function normalizeHostname(hostname) {
  return String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function isPrivateOrLoopbackIPv4(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map(function (p) { return Number(p); });
  if (octets.some(function (n) { return !Number.isInteger(n) || n < 0 || n > 255; })) {
    return false;
  }
  const a = octets[0];
  const b = octets[1];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isAllZeroIPv6WithOptionalOne(host) {
  const halves = host.split('::');
  if (halves.length > 2) return false;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups = left.concat(right);
  if (groups.length === 0) return true;
  for (let i = 0; i < groups.length; i += 1) {
    const val = parseInt(groups[i] || '0', 16);
    if (Number.isNaN(val)) return false;
    const isLast = i === groups.length - 1;
    if (val === 0) continue;
    if (isLast && val === 1 && (halves.length === 2 ? right.length > 0 : groups.length === 8)) {
      continue;
    }
    return false;
  }
  return true;
}

function isPrivateOrLoopbackHost(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    return isPrivateOrLoopbackIPv4(host);
  }
  if (ipVersion === 6) {
    if (isAllZeroIPv6WithOptionalOne(host)) return true;
    if (/^(?:fc|fd)/i.test(host)) return true; // fc00::/7
    if (/^fe[89ab]/i.test(host)) return true; // fe80::/10
    if (/^ff/i.test(host)) return true; // ff00::/8

    const mappedDotted = /:ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
    if (mappedDotted) {
      return isPrivateOrLoopbackIPv4(mappedDotted[1]);
    }
    const mappedHex = /:ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const ipv4 = ((hi >> 8) & 255) + '.' + (hi & 255) + '.' + ((lo >> 8) & 255) + '.' + (lo & 255);
      return isPrivateOrLoopbackIPv4(ipv4);
    }
    return false;
  }

  return false;
}

function hostMatchesSuffix(hostname, suffix) {
  const h = normalizeHostname(hostname);
  const s = normalizeHostname(suffix);
  if (!h || !s) return false;
  return h === s || h.endsWith('.' + s);
}

function hasExtraAllowedHost(extraAllowedHosts, host) {
  if (!extraAllowedHosts) return false;
  if (extraAllowedHosts instanceof Set) {
    return extraAllowedHosts.has(host);
  }
  if (Array.isArray(extraAllowedHosts)) {
    for (let i = 0; i < extraAllowedHosts.length; i += 1) {
      if (normalizeHostname(extraAllowedHosts[i]) === host) return true;
    }
  }
  return false;
}

function isStaticAllowedProxyHost(hostname) {
  const host = normalizeHostname(hostname);
  if (!host || net.isIP(host) !== 0 || isPrivateOrLoopbackHost(host)) {
    return false;
  }
  for (let i = 0; i < ALLOWED_PROXY_HOST_SUFFIXES.length; i += 1) {
    if (hostMatchesSuffix(host, ALLOWED_PROXY_HOST_SUFFIXES[i])) {
      return true;
    }
  }
  return false;
}

function isAllowedProxyHost(hostname, extraAllowedHosts) {
  const host = normalizeHostname(hostname);
  if (!host || net.isIP(host) !== 0 || isPrivateOrLoopbackHost(host)) {
    return false;
  }
  if (isStaticAllowedProxyHost(host)) {
    return true;
  }
  return hasExtraAllowedHost(extraAllowedHosts, host);
}

function getDynamicMediaHosts() {
  const hosts = new Set();
  if (activePlayback && activePlayback.mediaHosts) {
    activePlayback.mediaHosts.forEach(function (h) {
      const norm = normalizeHostname(h);
      if (norm && net.isIP(norm) === 0 && !isPrivateOrLoopbackHost(norm)) {
        hosts.add(norm);
      }
    });
  }
  const sess = loadSession();
  if (sess && Array.isArray(sess.dynamicMediaHosts)) {
    for (let i = 0; i < sess.dynamicMediaHosts.length; i += 1) {
      const norm = normalizeHostname(sess.dynamicMediaHosts[i]);
      if (norm && net.isIP(norm) === 0 && !isPrivateOrLoopbackHost(norm)) {
        hosts.add(norm);
      }
    }
  }
  return hosts.size > 0 ? hosts : null;
}

function isAuthAllowedHost(hostname) {
  const host = normalizeHostname(hostname);
  if (!host || net.isIP(host) !== 0 || isPrivateOrLoopbackHost(host)) {
    return false;
  }
  return AUTH_ALLOWED_HOSTS.indexOf(host) !== -1;
}

function validateExternalUrl(urlStr, opts) {
  let parsed;
  try {
    parsed = new URL(String(urlStr || ''));
  } catch (err) {
    throw new Error('Invalid URL: ' + String(urlStr || ''));
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only https:// URLs are allowed: ' + parsed.protocol);
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Only HTTPS port 443 is allowed: ' + parsed.port);
  }
  const host = normalizeHostname(parsed.hostname);
  if (!host || net.isIP(host) !== 0 || isPrivateOrLoopbackHost(host)) {
    throw new Error('Host is not allowed: ' + host);
  }
  if (!isAllowedProxyHost(host, opts && opts.extraAllowedHosts)) {
    throw new Error('Host is not in allowlist: ' + host);
  }
  if (opts && opts.requireAuthHost && !isAuthAllowedHost(host)) {
    throw new Error('Auth injection is not allowed for host: ' + host);
  }
  return { parsed: parsed, host: host };
}

function collectMediaHost(hostSet, urlStr) {
  if (!hostSet || !urlStr) return;
  try {
    const parsed = new URL(String(urlStr));
    if (parsed.protocol !== 'https:') return;
    if (parsed.username || parsed.password) return;
    if (parsed.port && parsed.port !== '443') return;
    const host = normalizeHostname(parsed.hostname);
    if (!host || net.isIP(host) !== 0 || isPrivateOrLoopbackHost(host)) return;
    hostSet.add(host);
  } catch (err) {
    // ignore invalid URLs returned by upstream metadata
  }
}

function decompressBodyWithLimit(buffer, contentEncoding, maxBytes) {
  const limit = maxBytes > 0 ? maxBytes : MAX_BODY_BYTES;
  if (!buffer || buffer.length === 0) {
    return Promise.resolve(Buffer.alloc(0));
  }
  const enc = String(contentEncoding || '').toLowerCase().trim();
  let stream = null;
  if (enc === 'br') stream = zlib.createBrotliDecompress();
  else if (enc === 'gzip') stream = zlib.createGunzip();
  else if (enc === 'deflate') stream = zlib.createInflate();

  if (!stream) {
    if (buffer.length > limit) return Promise.reject(bodyTooLargeError(limit));
    return Promise.resolve(buffer);
  }

  return new Promise(function (resolve, reject) {
    const chunks = [];
    let outBytes = 0;
    let settled = false;

    stream.on('data', function (chunk) {
      if (settled) return;
      outBytes += chunk.length;
      if (outBytes > limit) {
        settled = true;
        chunks.length = 0;
        stream.destroy();
        reject(bodyTooLargeError(limit));
        return;
      }
      chunks.push(chunk);
    });

    stream.on('end', function () {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, outBytes));
    });

    stream.on('error', function (err) {
      if (settled) return;
      settled = true;
      if (outBytes > 0) {
        reject(err);
      } else if (buffer.length > limit) {
        reject(bodyTooLargeError(limit));
      } else {
        resolve(buffer);
      }
    });

    stream.end(buffer);
  });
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
    if (opts.protocol && opts.protocol !== 'https:') {
      reject(new Error('Only https:// requests are allowed: ' + opts.protocol));
      return;
    }

    const startTime = Date.now();
    const maxBytes = opts.maxBodyBytes > 0 ? opts.maxBodyBytes : MAX_BODY_BYTES;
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

    let settled = false;

    const req = https.request(
      {
        hostname: opts.host,
        port: opts.port || 443,
        path: opts.path,
        method: method,
        headers: headers,
        agent: pooledHttpsAgent,
        timeout: opts.timeoutMs || REQUEST_TIMEOUT_MS,
      },
      function (res) {
        const resHeaders = res.headers || {};
        const declaredLen = Number(resHeaders['content-length']);
        if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
          settled = true;
          res.destroy();
          req.destroy();
          reject(bodyTooLargeError(maxBytes));
          return;
        }

        const chunks = [];
        let totalBytes = 0;

        res.on('data', function (chunk) {
          if (settled) return;
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            settled = true;
            chunks.length = 0;
            const err = bodyTooLargeError(maxBytes);
            res.destroy();
            req.destroy();
            reject(err);
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', function () {
          if (settled) return;
          settled = true;
          const rawBuf = Buffer.concat(chunks, totalBytes);
          decompressBodyWithLimit(rawBuf, resHeaders['content-encoding'], maxBytes)
            .then(function (decompressed) {
              const skipTextDecode = Boolean(opts.binary) && res.statusCode !== 403;
              resolve({
                status: res.statusCode || 0,
                headers: resHeaders,
                bodyBuf: decompressed,
                bodyText: skipTextDecode ? '' : decompressed.toString('utf8'),
                elapsedMs: Date.now() - startTime,
              });
            })
            .catch(reject);
        });

        res.on('aborted', function () {
          if (settled) return;
          settled = true;
          reject(new Error('Response stream aborted'));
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
  const rawRequestFn = (opts && typeof opts.rawRequestFn === 'function') ? opts.rawRequestFn : doRawRequest;
  const startTotal = Date.now();
  let prevHost = null;

  for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
    const validated = validateExternalUrl(currentUrl, {
      requireAuthHost: i === 0 && Boolean(opts && opts.requireAuthHost),
      extraAllowedHosts: opts && opts.extraAllowedHosts,
    });
    const parsed = validated.parsed;
    const currentHost = validated.host;

    if (prevHost !== null && (currentHost !== prevHost || !isAuthAllowedHost(currentHost))) {
      stripSensitiveHeaders(headers);
    }

    const res = await rawRequestFn({
      protocol: parsed.protocol,
      host: currentHost,
      port: parsed.port ? Number(parsed.port) : 443,
      path: parsed.pathname + parsed.search,
      method: method,
      headers: Object.assign({}, headers),
      body: body,
      timeoutMs: opts && opts.timeoutMs,
      maxBodyBytes: opts && opts.maxBodyBytes,
      binary: Boolean(opts && opts.binary),
    });

    if (
      [301, 302, 303, 307, 308].indexOf(res.status) !== -1 &&
      res.headers &&
      res.headers.location &&
      i < MAX_REDIRECTS
    ) {
      prevHost = currentHost;
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      if (res.status === 303) {
        method = 'GET';
        body = null;
        deleteHeaderCI(headers, 'content-length');
        deleteHeaderCI(headers, 'content-type');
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

function normalizeProfiles(rawProfiles) {
  if (!Array.isArray(rawProfiles)) return [];
  return rawProfiles.map(function (p) {
    return {
      profileId: p.profile_id,
      profileName: p.profile_name,
      username: p.username || '',
      isPrimary: Boolean(p.is_primary),
      isSelected: Boolean(p.is_selected),
      avatar: p.avatar || '',
      avatarUrl: buildAvatarUrl(p.avatar),
    };
  });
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
  if (process.env.CRUNCHYTV_TEST_MODE === '1' && process.env.CRUNCHYTV_SESSION_PATH) {
    return String(process.env.CRUNCHYTV_SESSION_PATH);
  }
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

let resolvedSessionPath = null;
function getSessionPath() {
  if (!resolvedSessionPath) {
    resolvedSessionPath = resolveSessionPath();
  }
  return resolvedSessionPath;
}

let sessionCache = null;
let watchlistIdCache = new Set();

function loadSession() {
  if (sessionCache) return sessionCache;
  try {
    const sessionPath = getSessionPath();
    if (fs.existsSync(sessionPath)) {
      const parsed = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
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
    const sessionPath = getSessionPath();
    fs.mkdirSync(path.dirname(sessionPath), { recursive: true });
    fs.writeFileSync(sessionPath, JSON.stringify(sessionCache, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    try { fs.chmodSync(sessionPath, 0o600); } catch (e) { /* ignore */ }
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
    const sessionPath = getSessionPath();
    if (fs.existsSync(sessionPath)) fs.unlinkSync(sessionPath);
  } catch (e) { /* ignore */ }
  return sessionCache;
}

function baseHeaders(extra) {
  return Object.assign(
    {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'application/json',
      'Accept-Language': ACCEPT_LANGUAGE,
      'Accept-Encoding': ACCEPT_ENCODING,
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
    const meRes = await fetchUrlWithRedirects(API_BASE + '/accounts/v1/me', {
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

function createTokenManager(deps) {
  const loadSess = deps.loadSession;
  const refreshFn = deps.refreshAccessToken;
  const skewMs = deps.skewMs !== undefined ? deps.skewMs : TOKEN_REFRESH_SKEW_MS;
  let refreshInFlight = null;
  let sessionEpoch = 0;

  async function ensureAccessToken(forceRefresh, failedToken) {
    if (refreshInFlight) {
      return refreshInFlight;
    }
    const s = loadSess();
    const hasFreshToken = Boolean(
      s && s.accessToken && s.expiresAt && s.expiresAt - Date.now() > skewMs
    );
    if (!forceRefresh && hasFreshToken) {
      return s.accessToken;
    }
    if (forceRefresh && failedToken && hasFreshToken && s.accessToken !== failedToken) {
      return s.accessToken;
    }
    if (!s || !s.refreshToken) {
      throw new Error('Sessão expirada ou não autenticado. Faça login via Código TV.');
    }

    const epoch = sessionEpoch;
    const isCurrentEpoch = function () {
      return epoch === sessionEpoch;
    };
    const promise = (async function () {
      try {
        const token = await refreshFn(s, isCurrentEpoch);
        if (!isCurrentEpoch()) {
          throw new Error('Sessão alterada durante renovação do token.');
        }
        return token;
      } finally {
        if (refreshInFlight === promise) {
          refreshInFlight = null;
        }
      }
    })();
    refreshInFlight = promise;
    return promise;
  }

  return {
    ensureAccessToken: ensureAccessToken,
    invalidate: function () {
      sessionEpoch += 1;
      refreshInFlight = null;
    },
    isRefreshing: function () {
      return refreshInFlight !== null;
    },
  };
}

async function performTokenRefresh(s, isCurrentEpoch) {
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: s.refreshToken,
    scope: 'offline_access',
    device_id: s.deviceId || crypto.randomUUID(),
    device_name: DEVICE_NAME,
    device_type: DEVICE_TYPE,
  });

  const res = await fetchUrlWithRedirects(API_BASE + '/auth/v1/token', {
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
    throw new Error(
      'Falha ao renovar token (HTTP ' +
        res.status +
        '): ' +
        ((json && (json.error_description || json.error || json.code)) || res.bodyText.slice(0, 160))
    );
  }
  if (isCurrentEpoch && !isCurrentEpoch()) {
    throw new Error('Sessão alterada durante renovação do token.');
  }
  const updated = await applyTokenResponse(json);
  return updated.accessToken;
}

const tokenManager = createTokenManager({
  loadSession: loadSession,
  refreshAccessToken: performTokenRefresh,
  skewMs: TOKEN_REFRESH_SKEW_MS,
});

async function ensureAccessToken(forceRefresh, failedToken) {
  return tokenManager.ensureAccessToken(forceRefresh, failedToken);
}

async function ensureAccountId() {
  await ensureAccessToken(false);
  let accountId = loadSession().accountId;
  if (!accountId) {
    const out = await apiRequest('GET', API_BASE + '/accounts/v1/me');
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
    token = await ensureAccessToken(true, token);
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

async function hydrateWatchlist(rawWl, locale, includeFavorite) {
  const wlIds = [];
  const favMap = {};
  const list = Array.isArray(rawWl) ? rawWl : [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (item && item.id) {
      wlIds.push(item.id);
      if (includeFavorite) favMap[item.id] = Boolean(item.is_favorite);
    }
  }
  watchlistIdCache = new Set(wlIds);
  let watchlist = [];
  if (wlIds.length > 0) {
    try {
      const objOut = await apiRequest(
        'GET',
        API_BASE + '/content/v2/cms/objects/' + wlIds.join(',') + '?locale=' + encodeURIComponent(locale)
      );
      if (objOut.res.status === 200 && objOut.json && Array.isArray(objOut.json.data)) {
        const byId = {};
        objOut.json.data.forEach(function (item) {
          const card = normalizeSeriesCard(item);
          if (card) {
            if (includeFavorite) card.isFavorite = Boolean(favMap[card.id]);
            byId[card.id] = card;
          }
        });
        watchlist = wlIds.map(function (id) { return byId[id]; }).filter(Boolean);
      }
    } catch (e) { /* non-fatal */ }
  }
  return { watchlist: watchlist, wlIds: wlIds };
}

function publicSessionInfo(sess) {
  return {
    loggedIn: Boolean(sess.refreshToken || (sess.accessToken && sess.expiresAt > Date.now())),
    sessionPath: getSessionPath(),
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
    const url = API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/playheads';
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

// ---------------- Luna Service Endpoints ----------------

function registerService(service) {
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
        sessionPath: getSessionPath(),
        pid: process.pid,
      });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('deviceCodeInit', async function (message) {
    try {
      const s = loadSession();
      const res = await fetchUrlWithRedirects(API_BASE + '/auth/v1/device/code', {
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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

      const res = await fetchUrlWithRedirects(API_BASE + '/auth/v1/device/token', {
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
      message.respond(Object.assign({ returnValue: true, pending: false, status: 200 }, publicSessionInfo(updated)));
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('logout', async function (message) {
    try {
      await releaseActivePlayback('logout');
      const s = loadSession();
      if (s.refreshToken) {
        try {
          await fetchUrlWithRedirects(API_BASE + '/auth/v1/revoke', {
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
      tokenManager.invalidate();
      message.respond(Object.assign({ returnValue: true }, publicSessionInfo(clearSession())));
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('listProfiles', async function (message) {
    try {
      const out = await apiRequest('GET', API_BASE + '/accounts/v1/me/multiprofile');
      if (out.res.status !== 200 || !out.json) {
        message.respond({ returnValue: false, status: out.res.status, errorText: 'Falha ao buscar perfis.' });
        return;
      }
      const profiles = normalizeProfiles(out.json.profiles);
      message.respond({ returnValue: true, profiles: profiles, activeProfileId: loadSession().profileId });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('getProfileHubData', async function (message) {
    try {
      const locale = String((message.payload && message.payload.locale) || PREFERRED_LOCALE);
      const accountId = await ensureAccountId();

      const results = await Promise.allSettled([
        apiRequest('GET', API_BASE + '/accounts/v1/me/multiprofile'),
        apiRequest('GET', API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/watch-history?page=1&page_size=20&locale=' + encodeURIComponent(locale)),
        apiRequest('GET', API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist?n=30&locale=' + encodeURIComponent(locale)),
        apiRequest('GET', API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/custom-lists'),
      ]);

      // 1. Profiles
      let profiles = [];
      if (results[0].status === 'fulfilled' && results[0].value.res.status === 200 && results[0].value.json) {
        profiles = normalizeProfiles(results[0].value.json.profiles);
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
      if (results[2].status === 'fulfilled' && results[2].value.res.status === 200 && results[2].value.json) {
        const hydrated = await hydrateWatchlist(results[2].value.json.data, locale, true);
        watchlist = hydrated.watchlist;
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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
        API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/custom-lists/' + encodeURIComponent(listId) + '?locale=' + encodeURIComponent(locale)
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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
      const res = await fetchUrlWithRedirects(API_BASE + '/auth/v1/token', {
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
      tokenManager.invalidate();
      watchlistIdCache = new Set();
      const updated = await applyTokenResponse(json);
      message.respond(Object.assign({ returnValue: true }, publicSessionInfo(updated)));
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  // ---------------- Catalog & Home Data ----------------

  service.register('getHomeData', async function (message) {
    try {
      const locale = String((message.payload && message.payload.locale) || PREFERRED_LOCALE);
      const accountId = await ensureAccountId();

      const results = await Promise.allSettled([
        apiRequest('GET', API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/watch-history?page=1&page_size=18&locale=' + encodeURIComponent(locale)),
        apiRequest('GET', API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist?n=25&locale=' + encodeURIComponent(locale)),
        apiRequest('GET', API_BASE + '/content/v2/discover/browse?type=series&sort_by=popularity&n=20&locale=' + encodeURIComponent(locale)),
        apiRequest('GET', API_BASE + '/content/v2/discover/browse?type=series&sort_by=newly_added&n=20&locale=' + encodeURIComponent(locale)),
        apiRequest('GET', API_BASE + '/content/v2/discover/' + encodeURIComponent(accountId) + '/recommendations?n=16&locale=' + encodeURIComponent(locale)),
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
      let wlIds = [];
      if (results[1].status === 'fulfilled' && results[1].value.res.status === 200 && results[1].value.json) {
        const hydrated = await hydrateWatchlist(results[1].value.json.data, locale, false);
        watchlist = hydrated.watchlist;
        wlIds = hydrated.wlIds;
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

      message.respond({
        returnValue: true,
        continueWatching: continueWatching,
        watchlist: watchlist,
        watchlistIds: wlIds,
        recommended: recommended,
        popular: popular,
        newlyAdded: newlyAdded,
      });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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
        API_BASE + '/content/v2/discover/search?q=' + encodeURIComponent(query) +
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('getSeriesDetails', async function (message) {
    try {
      const seriesId = String((message.payload && message.payload.seriesId) || '');
      if (!seriesId) {
        message.respond({ returnValue: false, errorText: 'Missing seriesId.' });
        return;
      }
      const accountId = await ensureAccountId();

      const [detailRes, seasonsRes, wlRes, simRes] = await Promise.allSettled([
        apiRequest('GET', API_BASE + '/content/v2/cms/series/' + encodeURIComponent(seriesId) + '?locale=' + encodeURIComponent(PREFERRED_LOCALE)),
        apiRequest('GET', API_BASE + '/content/v2/cms/series/' + encodeURIComponent(seriesId) + '/seasons?locale=' + encodeURIComponent(PREFERRED_LOCALE) + '&preferred_audio_language=' + encodeURIComponent(PREFERRED_AUDIO)),
        watchlistIdCache.size > 0
          ? Promise.resolve(null)
          : apiRequest('GET', API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist?n=50&locale=' + encodeURIComponent(PREFERRED_LOCALE)),
        apiRequest('GET', API_BASE + '/content/v2/discover/' + encodeURIComponent(accountId) + '/similar_to/' + encodeURIComponent(seriesId) + '?n=16&locale=' + encodeURIComponent(PREFERRED_LOCALE)),
      ]);

      let series = null;
      if (detailRes.status === 'fulfilled' && detailRes.value.res.status === 200 && detailRes.value.json && Array.isArray(detailRes.value.json.data) && detailRes.value.json.data[0]) {
        series = normalizeSeriesCard(detailRes.value.json.data[0]);
      }
      if (!series) {
        const objOut = await apiRequest('GET', API_BASE + '/content/v2/cms/objects/' + encodeURIComponent(seriesId) + '?locale=' + encodeURIComponent(PREFERRED_LOCALE));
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

      message.respond({
        returnValue: Boolean(series),
        series: series,
        seasons: seasons,
        inWatchlist: watchlistIdCache.has(seriesId),
        related: related,
      });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('getSeasonEpisodes', async function (message) {
    try {
      const seasonId = String((message.payload && message.payload.seasonId) || '');
      if (!seasonId) {
        message.respond({ returnValue: false, errorText: 'Missing seasonId.' });
        return;
      }
      const accountId = await ensureAccountId();
      const out = await apiRequest(
        'GET',
        API_BASE + '/content/v2/cms/seasons/' + encodeURIComponent(seasonId) + '/episodes?locale=' + encodeURIComponent(PREFERRED_LOCALE)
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
            API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/playheads?content_ids=' + encodeURIComponent(allIds.join(','))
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

      message.respond({ returnValue: true, seasonId: seasonId, episodes: episodes });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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
      const base = API_BASE + '/content/v2/' + encodeURIComponent(accountId) + '/watchlist';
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
      }
      message.respond({ returnValue: ok, status: out.res.status, inWatchlist: ok ? add : watchlistIdCache.has(seriesId) });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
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
        message.respond({
          returnValue: false,
          status: res.status,
          elapsedMs: res.elapsedMs,
          cloudflareBlocked: isCloudflareBlocked(res.status, res.headers, res.bodyText),
          prevRelease: prevRelease,
          errorText: errDetail,
        });
        return;
      }

      const normalizedSubtitles = normalizeTrackList(data.subtitles);
      const mediaHosts = new Set();
      collectMediaHost(mediaHosts, data.url);
      for (let i = 0; i < normalizedSubtitles.length; i += 1) {
        collectMediaHost(mediaHosts, normalizedSubtitles[i].url);
      }

      const extraDynamic = Array.from(mediaHosts)
        .filter(function (h) { return !isStaticAllowedProxyHost(h); })
        .slice(0, 8);
      const prevDynamic = loadSession().dynamicMediaHosts;
      if (extraDynamic.length > 0 || (Array.isArray(prevDynamic) && prevDynamic.length > 0)) {
        saveSession({ dynamicMediaHosts: extraDynamic });
      }

      activePlayback = {
        episodeId: episodeId,
        playToken: data.token,
        startedAt: new Date().toISOString(),
        lastKeepAliveAt: null,
        reaperTimer: null,
        mediaHosts: mediaHosts,
      };
      armReaper();

      // Fetch skip events (intro/credits) and up_next in parallel (non-fatal, fast timeout)
      const [skipRes, nextRes] = await Promise.allSettled([
        fetchUrlWithRedirects(SKIP_EVENTS_BASE + '/' + encodeURIComponent(episodeId) + '.json', {
          method: 'GET',
          headers: baseHeaders(),
          timeoutMs: 4000,
        }),
        apiRequest('GET', API_BASE + '/content/v2/discover/up_next/' + encodeURIComponent(episodeId) + '?locale=' + encodeURIComponent(PREFERRED_LOCALE), {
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
        subtitles: normalizedSubtitles,
        versions: normalizeVersions(data.versions),
        skipEvents: skipEvents,
        upNext: upNext,
      });
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('savePlayhead', async function (message) {
    const payload = message.payload || {};
    const result = await saveRemotePlayhead(payload.contentId, payload.playhead);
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

      const token = await ensureAccessToken(false);
      const form = buildMultipartForm({ position: String(playhead) });
      const url =
        PLAY_SERVICE_BASE + '/v1/token/' + encodeURIComponent(episodeId) + '/' +
        encodeURIComponent(playToken) + '/keepAlive?playhead=' + playhead;

      const res = await fetchUrlWithRedirects(url, {
        method: 'PATCH',
        headers: baseHeaders({
          Authorization: 'Bearer ' + token,
          'Content-Type': form.contentType,
        }),
        body: form.body,
        timeoutMs: 10000,
      });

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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('stopPlayback', async function (message) {
    try {
      const payload = message.payload || {};
      const epId = payload.episodeId ? String(payload.episodeId) : (activePlayback && activePlayback.episodeId);
      const playhead = Number(payload.playhead || 0);
      if (epId && playhead > 5) {
        await saveRemotePlayhead(epId, playhead);
      }
      const result = await releaseActivePlayback(
        String(payload.reason || 'user_stop'),
        payload.episodeId ? String(payload.episodeId) : null,
        payload.playToken ? String(payload.playToken) : null
      );
      message.respond(Object.assign({ returnValue: true }, result));
    } catch (err) {
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('getSubtitleVtt', async function (message) {
    try {
      const payload = message.payload || {};
      const url = String(payload.url || '');
      const locale = String(payload.locale || '');
      const activeMediaHosts = getDynamicMediaHosts();

      validateExternalUrl(url, { extraAllowedHosts: activeMediaHosts });

      const res = await fetchUrlWithRedirects(url, {
        method: 'GET',
        headers: baseHeaders({ Accept: '*/*' }),
        timeoutMs: 15000,
        maxBodyBytes: MAX_BODY_BYTES,
        extraAllowedHosts: activeMediaHosts,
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });

  service.register('proxyFetch', async function (message) {
    try {
      const payload = message.payload || {};
      const url = String(payload.url || '');
      const injectAuth = Boolean(payload.injectAuth);
      const activeMediaHosts = !injectAuth ? getDynamicMediaHosts() : null;

      validateExternalUrl(url, {
        requireAuthHost: injectAuth,
        extraAllowedHosts: activeMediaHosts,
      });

      const maxBase64Len = Math.ceil(MAX_BODY_BYTES / 3) * 4 + 4;
      if (typeof payload.bodyBase64 === 'string' && payload.bodyBase64.length > maxBase64Len) {
        message.respond({ returnValue: false, errorText: 'Request body exceeds maximum allowed size.' });
        return;
      }
      const body = payload.bodyBase64 ? Buffer.from(payload.bodyBase64, 'base64') : null;
      if (body && body.length > MAX_BODY_BYTES) {
        message.respond({ returnValue: false, errorText: 'Request body exceeds maximum allowed size.' });
        return;
      }

      const method = String(payload.method || 'GET').toUpperCase();
      const timeoutMs = Math.max(1000, Math.min(60000, Number(payload.timeoutMs) || REQUEST_TIMEOUT_MS));
      const isBinary = !payload.unwrapWidevineJson;
      const reqHeaders = Object.assign({}, payload.headers || {});
      if (!reqHeaders['User-Agent'] && !reqHeaders['user-agent']) reqHeaders['User-Agent'] = DEFAULT_USER_AGENT;
      if (!reqHeaders['Accept-Encoding'] && !reqHeaders['accept-encoding']) reqHeaders['Accept-Encoding'] = ACCEPT_ENCODING;
      let authToken = null;
      if (injectAuth) {
        deleteHeaderCI(reqHeaders, 'authorization');
        authToken = await ensureAccessToken(false);
        reqHeaders.Authorization = 'Bearer ' + authToken;
      }

      let res = await fetchUrlWithRedirects(url, {
        method: method,
        headers: reqHeaders,
        body: body,
        timeoutMs: timeoutMs,
        maxBodyBytes: MAX_BODY_BYTES,
        requireAuthHost: injectAuth,
        extraAllowedHosts: activeMediaHosts,
        binary: isBinary,
      });

      if (injectAuth && res.status === 401 && loadSession().refreshToken) {
        authToken = await ensureAccessToken(true, authToken);
        deleteHeaderCI(reqHeaders, 'authorization');
        reqHeaders.Authorization = 'Bearer ' + authToken;
        res = await fetchUrlWithRedirects(url, {
          method: method,
          headers: reqHeaders,
          body: body,
          timeoutMs: timeoutMs,
          maxBodyBytes: MAX_BODY_BYTES,
          requireAuthHost: true,
          extraAllowedHosts: null,
          binary: isBinary,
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
      message.respond({ returnValue: false, errorText: err.message || String(err) });
    }
  });
}

let WebOSService = null;
if (process.env.CRUNCHYTV_TEST_MODE !== '1') {
  try {
    WebOSService = require('webos-service');
  } catch (err) {
    if (require.main === module) throw err;
  }
}

if (WebOSService) {
  const service = new WebOSService(SERVICE_ID);
  registerService(service);
  process.on('SIGTERM', handleExitSignal);
  process.on('SIGINT', handleExitSignal);
}

module.exports = {
  config: config,
  buildAvatarUrl: buildAvatarUrl,
  pickImage: pickImage,
  resolvePreferredGuid: resolvePreferredGuid,
  normalizeVersions: normalizeVersions,
  normalizeSeriesCard: normalizeSeriesCard,
  normalizeEpisodePanel: normalizeEpisodePanel,
  normalizeTrackList: normalizeTrackList,
  normalizeProfiles: normalizeProfiles,
  normalizeHostname: normalizeHostname,
  isPrivateOrLoopbackHost: isPrivateOrLoopbackHost,
  hostMatchesSuffix: hostMatchesSuffix,
  isAllowedProxyHost: isAllowedProxyHost,
  isAuthAllowedHost: isAuthAllowedHost,
  validateExternalUrl: validateExternalUrl,
  stripSensitiveHeaders: stripSensitiveHeaders,
  decompressBodyWithLimit: decompressBodyWithLimit,
  doRawRequest: doRawRequest,
  fetchUrlWithRedirects: fetchUrlWithRedirects,
  createTokenManager: createTokenManager,
  registerService: registerService,
};
