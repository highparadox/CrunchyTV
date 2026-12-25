'use strict';

process.env.CRUNCHYTV_TEST_MODE = '1';

const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const https = require('https');
const path = require('path');
const zlib = require('zlib');

const { convertAssToVtt } = require('../service/assToVtt');
const svc = require('../service/service');

const tests = [];

function test(name, fn) {
  tests.push({ name: name, fn: fn });
}

function invokeHandler(handlers, name, payload) {
  return new Promise(function (resolve, reject) {
    const fn = handlers[name];
    if (typeof fn !== 'function') {
      reject(new Error('Handler not registered: ' + name));
      return;
    }
    let responded = false;
    const message = {
      payload: payload || {},
      respond: function (res) {
        if (!responded) {
          responded = true;
          resolve(res);
        }
      },
    };
    Promise.resolve(fn(message)).catch(function (err) {
      if (!responded) reject(err);
    });
  });
}

function rejectsWith(fn, pattern) {
  return Promise.resolve()
    .then(fn)
    .then(
      function () {
        throw new Error('Expected promise to reject matching ' + pattern);
      },
      function (err) {
        const msg = err && err.message ? err.message : String(err);
        if (pattern instanceof RegExp) {
          assert.ok(pattern.test(msg), 'Expected "' + msg + '" to match ' + pattern);
        } else if (typeof pattern === 'string') {
          assert.ok(msg.indexOf(pattern) !== -1, 'Expected "' + msg + '" to include "' + pattern + '"');
        }
        return err;
      }
    );
}

// ---------------- A. assToVtt.js ----------------

test('assToVtt: dynamic Format column mapping and commas inside Text', function () {
  const ass = [
    '[Script Info]',
    'Title: Test',
    '[Events]',
    'Format: End, Layer, Start, Text',
    'Dialogue: 0:00:04.50,0,0:00:01.20,Olá, mundo, tudo bem?',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.cueCount, 1);
  assert.strictEqual(out.skippedDrawings, 0);
  assert.strictEqual(
    out.vtt,
    'WEBVTT\n\n00:00:01.200 --> 00:00:04.500\nOlá, mundo, tudo bem?\n'
  );
});

test('assToVtt: top alignment (\\an7/8/9 and legacy \\a6/7/8) vs bottom (\\an2)', function () {
  const ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an7}Topo 7',
    'Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\an8}Topo 8',
    'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\an9}Topo 9',
    'Dialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,{\\a6}Legacy 6',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\a7}Legacy 7',
    'Dialogue: 0,0:00:06.00,0:00:07.00,Default,,0,0,0,,{\\a8}Legacy 8',
    'Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\an2}Base',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.cueCount, 7);
  assert.ok(out.vtt.indexOf('00:00:01.000 --> 00:00:02.000 line:10%\nTopo 7') !== -1);
  assert.ok(out.vtt.indexOf('00:00:02.000 --> 00:00:03.000 line:10%\nTopo 8') !== -1);
  assert.ok(out.vtt.indexOf('00:00:03.000 --> 00:00:04.000 line:10%\nTopo 9') !== -1);
  assert.ok(out.vtt.indexOf('00:00:04.000 --> 00:00:05.000 line:10%\nLegacy 6') !== -1);
  assert.ok(out.vtt.indexOf('00:00:05.000 --> 00:00:06.000 line:10%\nLegacy 7') !== -1);
  assert.ok(out.vtt.indexOf('00:00:06.000 --> 00:00:07.000 line:10%\nLegacy 8') !== -1);
  assert.ok(out.vtt.indexOf('00:00:07.000 --> 00:00:08.000\nBase') !== -1);
});

test('assToVtt: italic/bold balancing, empty tags cleanup, line breaks and \\h', function () {
  const ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\i1}Itálico{\\i0}\\N{\\b1}Negrito{\\i1} abertos{\\b0}{\\b1}{\\b0}\\hfim',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.cueCount, 1);
  assert.ok(
    out.vtt.indexOf('<i>Itálico</i>\n<b>Negrito<i> abertos</b>\u00a0fim</i>') !== -1,
    'Unexpected formatted cue: ' + JSON.stringify(out.vtt)
  );
});

test('assToVtt: anti-XSS escaping preserves balanced <i> and <b> tags', function () {
  const ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\i1}<script>alert(1)</script> & <img src=x>{\\i0} {\\b1}<b>safe</b>{\\b0}',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.cueCount, 1);
  assert.ok(out.vtt.indexOf('<script>') === -1);
  assert.ok(out.vtt.indexOf('<img') === -1);
  assert.ok(
    out.vtt.indexOf('<i>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;img src=x&gt;</i> <b>&lt;b&gt;safe&lt;/b&gt;</b>') !== -1,
    'Unexpected escaped VTT: ' + JSON.stringify(out.vtt)
  );
});

test('assToVtt: skips vector drawings ({\\p1}/{\\p2}) while keeping \\pos()', function () {
  const ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}',
    'Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\an8\\p2}m 0 0 l 20 20{\\p0}',
    'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\pos(10,20)}Legenda normal',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.skippedDrawings, 2);
  assert.strictEqual(out.cueCount, 1);
  assert.ok(out.vtt.indexOf('Legenda normal') !== -1);
});

test('assToVtt: deduplicates cues, sorts chronologically, drops invalid durations', function () {
  const ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:05.00,0:00:07.00,Default,,0,0,0,,Segundo',
    'Dialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,Primeiro',
    'Dialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,Primeiro',
    'Dialogue: 0,0:00:08.00,0:00:08.00,Default,,0,0,0,,Duracao zero',
    'Dialogue: 0,0:00:10.00,0:00:09.00,Default,,0,0,0,,Invertido',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.cueCount, 2);
  const idx1 = out.vtt.indexOf('Primeiro');
  const idx2 = out.vtt.indexOf('Segundo');
  assert.ok(idx1 !== -1 && idx2 !== -1 && idx1 < idx2);
});

test('assToVtt: handles BOM UTF-8 and 1/2/3 fractional timestamp digits', function () {
  const ass = [
    '\uFEFF[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.2,0:00:02.34,Default,,0,0,0,,Fracao 1 e 2',
    'Dialogue: 0,1:02:03.456,1:02:05.007,Default,,0,0,0,,Fracao 3',
  ].join('\n');

  const out = convertAssToVtt(ass);
  assert.strictEqual(out.cueCount, 2);
  assert.ok(out.vtt.indexOf('00:00:01.200 --> 00:00:02.340') !== -1);
  assert.ok(out.vtt.indexOf('01:02:03.456 --> 01:02:05.007') !== -1);
});

// ---------------- B. Pure Normalizers ----------------

test('normalizers: pickImage handles nested/flat lists, targetWidth and empty inputs', function () {
  assert.strictEqual(svc.pickImage(null, 'poster_tall', 480), '');
  assert.strictEqual(svc.pickImage({}, 'poster_tall', 480), '');
  assert.strictEqual(svc.pickImage({ poster_tall: [[]] }, 'poster_tall', 480), '');

  const nested = {
    poster_tall: [[
      { width: 960, source: 'https://static.crunchyroll.com/960.jpg' },
      { width: 240, source: 'https://static.crunchyroll.com/240.jpg' },
      { width: 480, source: 'https://static.crunchyroll.com/480.jpg' },
    ]],
  };
  assert.strictEqual(svc.pickImage(nested, 'poster_tall', 480), 'https://static.crunchyroll.com/480.jpg');
  assert.strictEqual(svc.pickImage(nested, 'poster_tall', 500), 'https://static.crunchyroll.com/960.jpg');
  assert.strictEqual(svc.pickImage(nested, 'poster_tall', 2000), 'https://static.crunchyroll.com/960.jpg');

  const flat = {
    thumbnail: [
      { width: 320, source: 'https://static.crunchyroll.com/320.jpg' },
      { width: 640, source: 'https://static.crunchyroll.com/640.jpg' },
    ],
  };
  assert.strictEqual(svc.pickImage(flat, 'thumbnail', 600), 'https://static.crunchyroll.com/640.jpg');
});

test('normalizers: resolvePreferredGuid prefers ja-JP, then original, then fallbackId', function () {
  assert.deepStrictEqual(
    svc.resolvePreferredGuid(
      [
        { media_guid: 'g-en', audio_locale: 'en-US', original: false },
        { guid: 'g-ja', audio_locale: 'ja-JP', original: true },
      ],
      'g-fallback'
    ),
    { guid: 'g-ja', audioLocale: 'ja-JP' }
  );

  assert.deepStrictEqual(
    svc.resolvePreferredGuid(
      [
        { media_guid: 'g-en', audio_locale: 'en-US', original: false },
        { media_guid: 'g-zh', audio_locale: 'zh-CN', original: true },
      ],
      'g-fallback'
    ),
    { guid: 'g-zh', audioLocale: 'zh-CN' }
  );

  assert.deepStrictEqual(
    svc.resolvePreferredGuid([{ guid: 'g-pt', audio_locale: 'pt-BR', original: false }], 'g-fallback'),
    { guid: 'g-fallback', audioLocale: null }
  );
});

test('normalizers: normalizeSeriesCard handles series, movie_listing and invalid input', function () {
  assert.strictEqual(svc.normalizeSeriesCard(null), null);
  assert.strictEqual(svc.normalizeSeriesCard({}), null);

  const series = svc.normalizeSeriesCard({
    id: 'SR1',
    type: 'series',
    title: 'Anime Teste',
    description: 'Desc',
    images: {
      poster_tall: [[{ width: 480, source: 'https://static.crunchyroll.com/tall.jpg' }]],
      poster_wide: [[{ width: 1440, source: 'https://static.crunchyroll.com/wide.jpg' }]],
    },
    series_metadata: {
      series_launch_year: 2025,
      is_dubbed: true,
      is_subbed: true,
      season_count: 2,
      episode_count: 24,
    },
  });
  assert.strictEqual(series.id, 'SR1');
  assert.strictEqual(series.posterTall, 'https://static.crunchyroll.com/tall.jpg');
  assert.strictEqual(series.heroWide, 'https://static.crunchyroll.com/wide.jpg');
  assert.strictEqual(series.year, 2025);
  assert.strictEqual(series.seasonCount, 2);
  assert.strictEqual(series.episodeCount, 24);
  assert.strictEqual(series.isDubbed, true);
  assert.strictEqual(series.isSubbed, true);

  const movie = svc.normalizeSeriesCard({
    id: 'MV1',
    type: 'movie_listing',
    title: 'Filme Teste',
    promo_description: 'Promo',
    images: {
      poster_wide: [[{ width: 1200, source: 'https://static.crunchyroll.com/movie-wide.jpg' }]],
    },
    movie_listing_metadata: {
      is_dubbed: false,
      is_subbed: true,
    },
  });
  assert.strictEqual(movie.description, 'Promo');
  assert.strictEqual(movie.posterTall, 'https://static.crunchyroll.com/movie-wide.jpg');
  assert.strictEqual(movie.isSubbed, true);
  assert.strictEqual(movie.isDubbed, false);
});

test('normalizers: normalizeEpisodePanel computes preferredGuid, progressPct and versions', function () {
  assert.strictEqual(svc.normalizeEpisodePanel(null, 0, false), null);

  const ep = svc.normalizeEpisodePanel(
    {
      id: 'EP1',
      title: 'Episódio 1',
      description: 'Inicio',
      episode_metadata: {
        series_id: 'SR1',
        series_title: 'Anime Teste',
        season_id: 'SN1',
        season_number: 1,
        episode_number: 1,
        duration_ms: 100000,
        versions: [
          { guid: 'EP1-PT', audio_locale: 'pt-BR', original: false },
          { media_guid: 'EP1-JA', audio_locale: 'ja-JP', original: true },
        ],
      },
      images: {
        thumbnail: [[{ width: 640, source: 'https://static.crunchyroll.com/thumb.jpg' }]],
      },
    },
    25,
    false
  );
  assert.strictEqual(ep.preferredGuid, 'EP1-JA');
  assert.strictEqual(ep.audioLocale, 'ja-JP');
  assert.strictEqual(ep.progressPct, 25);
  assert.strictEqual(ep.versions.length, 2);

  const doneEp = svc.normalizeEpisodePanel({ id: 'EP2', duration_ms: 100000 }, 10, true);
  assert.strictEqual(doneEp.progressPct, 100);
  assert.strictEqual(doneEp.fullyWatched, true);
});

test('normalizers: normalizeProfiles, buildAvatarUrl and normalizeTrackList', function () {
  assert.strictEqual(svc.buildAvatarUrl(''), '');
  assert.strictEqual(
    svc.buildAvatarUrl('avatar 1.png'),
    'https://static.crunchyroll.com/assets/avatar/170x170/avatar%201.png'
  );
  assert.strictEqual(
    svc.buildAvatarUrl('https://static.crunchyroll.com/custom.png'),
    'https://static.crunchyroll.com/custom.png'
  );

  const profiles = svc.normalizeProfiles([
    {
      profile_id: 'p1',
      profile_name: 'Ana',
      username: 'ana',
      is_primary: true,
      is_selected: true,
      avatar: 'a.png',
    },
  ]);
  assert.strictEqual(profiles.length, 1);
  assert.strictEqual(profiles[0].profileId, 'p1');
  assert.strictEqual(profiles[0].profileName, 'Ana');
  assert.strictEqual(profiles[0].avatarUrl, 'https://static.crunchyroll.com/assets/avatar/170x170/a.png');

  const fromArray = svc.normalizeTrackList([
    { language: 'pt-BR', url: 'https://v.vrv.co/pt.ass', format: 'ass', is_default: true },
    { language: 'en-US' },
  ]);
  assert.strictEqual(fromArray.length, 1);
  assert.strictEqual(fromArray[0].locale, 'pt-BR');

  const fromObj = svc.normalizeTrackList({
    none: { url: 'https://v.vrv.co/none.ass' },
    'pt-BR': { url: 'https://v.vrv.co/pt.ass', format: 'ass' },
  });
  assert.strictEqual(fromObj.length, 1);
  assert.strictEqual(fromObj[0].locale, 'pt-BR');
});

// ---------------- C. Security (Allowlist, SSRF, injectAuth, Redirects, Handlers) ----------------

test('security: allowlist accepts official Crunchyroll/VRV hosts and extraAllowedHosts', function () {
  const allowed = [
    'https://beta-api.crunchyroll.com/content/v2/discover/browse',
    'https://static.crunchyroll.com/skip-events/production/123.json',
    'https://cr-play-service.prd.crunchyrollsvc.com/v3/123/tv/android_tv/play',
    'https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine',
    'https://v.vrv.co/sub/pt-BR.ass',
    'https://dl.v.vrv.co/evs3/manifest.mpd',
  ];
  allowed.forEach(function (u) {
    const out = svc.validateExternalUrl(u);
    assert.ok(out && out.host, 'Expected allowed URL: ' + u);
  });

  const extra = new Set(['cdn-partner.example.net']);
  const dyn = svc.validateExternalUrl('https://cdn-partner.example.net/manifest.mpd', {
    extraAllowedHosts: extra,
  });
  assert.strictEqual(dyn.host, 'cdn-partner.example.net');
});

test('security: blocks suffix bypass, non-https protocols, credentials and non-443 ports', function () {
  const blocked = [
    'https://evilcrunchyroll.com/',
    'https://crunchyroll.com.evil.com/',
    'https://vrv.co.evil.com/',
    'http://static.crunchyroll.com/a.ass',
    'file:///etc/passwd',
    'https://user:pass@static.crunchyroll.com/a.ass',
    'https://static.crunchyroll.com:8443/a.ass',
  ];
  blocked.forEach(function (u) {
    assert.throws(function () {
      svc.validateExternalUrl(u);
    }, 'Expected blocked URL: ' + u);
  });
});

test('security: blocks SSRF (localhost, private IPv4/IPv6, link-local, literal/decimal IPs)', function () {
  const ssrfUrls = [
    'https://localhost/',
    'https://sub.localhost/',
    'https://127.0.0.1/',
    'https://10.0.0.1/',
    'https://172.16.5.1/',
    'https://192.168.1.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://0.0.0.0/',
    'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://[fc00::1]/',
    'https://[fe80::1]/',
    'https://8.8.8.8/',
    'https://2130706433/',
  ];
  ssrfUrls.forEach(function (u) {
    assert.throws(function () {
      svc.validateExternalUrl(u);
    }, 'Expected SSRF URL to be blocked: ' + u);
  });
  assert.strictEqual(svc.isPrivateOrLoopbackHost('::ffff:7f00:1'), true);
});

test('security: injectAuth strictly restricted to official API/license/play hosts', function () {
  const authOk = [
    'https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine',
    'https://cr-play-service.prd.crunchyrollsvc.com/v3/EP1/tv/android_tv/play',
    'https://beta-api.crunchyroll.com/accounts/v1/me',
  ];
  authOk.forEach(function (u) {
    assert.ok(svc.validateExternalUrl(u, { requireAuthHost: true }).host);
  });

  const authBlocked = [
    'https://static.crunchyroll.com/assets/file.json',
    'https://v.vrv.co/sub.ass',
    'https://evil.com/steal',
  ];
  authBlocked.forEach(function (u) {
    assert.throws(function () {
      svc.validateExternalUrl(u, { requireAuthHost: true });
    }, 'Expected injectAuth blocked for: ' + u);
  });

  assert.throws(function () {
    svc.validateExternalUrl('https://cdn-partner.example.net/license', {
      requireAuthHost: true,
      extraAllowedHosts: new Set(['cdn-partner.example.net']),
    });
  }, /Auth injection is not allowed/);
});

test('security: fetchUrlWithRedirects blocks bad hops and strips auth on cross-host redirect', async function () {
  const blockedTargets = [
    'https://evil.com/leak',
    'http://static.crunchyroll.com/downgrade',
    'https://127.0.0.1/internal',
  ];
  for (let i = 0; i < blockedTargets.length; i += 1) {
    const loc = blockedTargets[i];
    await rejectsWith(function () {
      return svc.fetchUrlWithRedirects('https://static.crunchyroll.com/start', {
        rawRequestFn: async function () {
          return { status: 302, headers: { location: loc }, bodyBuf: Buffer.alloc(0), bodyText: '' };
        },
      });
    });
  }

  const seenHops = [];
  const res = await svc.fetchUrlWithRedirects(
    'https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine',
    {
      requireAuthHost: true,
      headers: {
        Authorization: 'Bearer secret-token',
        'X-Cr-Video-Token': 'play-tok',
        Cookie: 'sid=123',
        'User-Agent': 'TestAgent',
      },
      rawRequestFn: async function (reqOpts) {
        seenHops.push({ host: reqOpts.host, headers: Object.assign({}, reqOpts.headers) });
        if (seenHops.length === 1) {
          return {
            status: 302,
            headers: { location: 'https://static.crunchyroll.com/final.bin' },
            bodyBuf: Buffer.alloc(0),
            bodyText: '',
          };
        }
        return {
          status: 200,
          headers: {},
          bodyBuf: Buffer.from('ok'),
          bodyText: 'ok',
        };
      },
    }
  );

  assert.strictEqual(res.status, 200);
  assert.strictEqual(seenHops.length, 2);
  assert.strictEqual(seenHops[0].headers.Authorization, 'Bearer secret-token');
  assert.strictEqual(seenHops[1].host, 'static.crunchyroll.com');
  assert.strictEqual(seenHops[1].headers.Authorization, undefined);
  assert.strictEqual(seenHops[1].headers['X-Cr-Video-Token'], undefined);
  assert.strictEqual(seenHops[1].headers.Cookie, undefined);
  assert.strictEqual(seenHops[1].headers['User-Agent'], 'TestAgent');
});

test('security: Luna handlers enforce allowlist and injectAuth restrictions', async function () {
  const handlers = {};
  svc.registerService({
    register: function (name, fn) {
      handlers[name] = fn;
    },
  });

  const r1 = await invokeHandler(handlers, 'proxyFetch', {
    url: 'https://evil.example.com/data',
  });
  assert.strictEqual(r1.returnValue, false);

  const r2 = await invokeHandler(handlers, 'proxyFetch', {
    url: 'https://v.vrv.co/sub.ass',
    injectAuth: true,
  });
  assert.strictEqual(r2.returnValue, false);
  assert.ok(/Auth injection is not allowed/.test(r2.errorText));

  const r3 = await invokeHandler(handlers, 'getSubtitleVtt', {
    url: 'https://169.254.169.254/latest/meta-data/',
  });
  assert.strictEqual(r3.returnValue, false);

  const r4 = await invokeHandler(handlers, 'getSubtitleVtt', {
    url: 'http://v.vrv.co/sub.ass',
  });
  assert.strictEqual(r4.returnValue, false);
});

// ---------------- D. Memory Protection (MAX_BODY_BYTES) ----------------

test('memory: doRawRequest rejects and destroys stream on oversized content-length and chunks', async function () {
  const origRequest = https.request;
  try {
    // Case 1: Declared content-length > maxBodyBytes
    let resDestroyed1 = false;
    let reqDestroyed1 = false;
    https.request = function (_opts, cb) {
      const req = new EventEmitter();
      req.destroy = function () { reqDestroyed1 = true; };
      req.write = function () {};
      req.end = function () {
        const res = new EventEmitter();
        res.statusCode = 200;
        res.headers = { 'content-length': '2048' };
        res.destroy = function () { resDestroyed1 = true; };
        cb(res);
      };
      return req;
    };

    await rejectsWith(function () {
      return svc.doRawRequest({
        protocol: 'https:',
        host: 'static.crunchyroll.com',
        path: '/big.bin',
        maxBodyBytes: 1024,
      });
    }, /maximum allowed size/);
    assert.strictEqual(resDestroyed1, true);
    assert.strictEqual(reqDestroyed1, true);

    // Case 2: Streamed chunks exceed maxBodyBytes without content-length
    let resDestroyed2 = false;
    let reqDestroyed2 = false;
    https.request = function (_opts, cb) {
      const req = new EventEmitter();
      req.destroy = function () { reqDestroyed2 = true; };
      req.write = function () {};
      req.end = function () {
        const res = new EventEmitter();
        res.statusCode = 200;
        res.headers = {};
        res.destroy = function () { resDestroyed2 = true; };
        cb(res);
        res.emit('data', Buffer.alloc(600, 'a'));
        res.emit('data', Buffer.alloc(600, 'b'));
      };
      return req;
    };

    await rejectsWith(function () {
      return svc.doRawRequest({
        protocol: 'https:',
        host: 'static.crunchyroll.com',
        path: '/stream.bin',
        maxBodyBytes: 1024,
      });
    }, /maximum allowed size/);
    assert.strictEqual(resDestroyed2, true);
    assert.strictEqual(reqDestroyed2, true);
  } finally {
    https.request = origRequest;
  }
});

test('memory: decompressBodyWithLimit rejects gzip bomb and accepts valid payload', async function () {
  const smallText = Buffer.from('hello crunchy');
  const smallGz = zlib.gzipSync(smallText);
  const okBuf = await svc.decompressBodyWithLimit(smallGz, 'gzip', 1024);
  assert.strictEqual(okBuf.toString('utf8'), 'hello crunchy');

  const bombRaw = Buffer.alloc(50 * 1024, 'A');
  const bombGz = zlib.gzipSync(bombRaw);
  assert.ok(bombGz.length < 1024);
  await rejectsWith(function () {
    return svc.decompressBodyWithLimit(bombGz, 'gzip', 1024);
  }, /maximum allowed size/);
});

// ---------------- E. Concurrency (Token Refresh Mutex) ----------------

test('concurrency: 6 parallel ensureAccessToken calls share 1 refresh', async function () {
  const state = {
    accessToken: null,
    refreshToken: 'ref-1',
    expiresAt: 0,
  };
  let refreshCalls = 0;
  const manager = svc.createTokenManager({
    loadSession: function () { return state; },
    skewMs: 120000,
    refreshAccessToken: async function () {
      refreshCalls += 1;
      await new Promise(function (resolve) { setTimeout(resolve, 25); });
      state.accessToken = 'tok-new';
      state.expiresAt = Date.now() + 600000;
      return state.accessToken;
    },
  });

  const results = await Promise.all([
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
  ]);
  assert.strictEqual(refreshCalls, 1);
  assert.deepStrictEqual(results, ['tok-new', 'tok-new', 'tok-new', 'tok-new', 'tok-new', 'tok-new']);
  assert.strictEqual(manager.isRefreshing(), false);
});

test('concurrency: error clears refreshInFlight so next call retries cleanly', async function () {
  const state = {
    accessToken: null,
    refreshToken: 'ref-1',
    expiresAt: 0,
  };
  let attempts = 0;
  const manager = svc.createTokenManager({
    loadSession: function () { return state; },
    skewMs: 120000,
    refreshAccessToken: async function () {
      attempts += 1;
      await new Promise(function (resolve) { setTimeout(resolve, 15); });
      if (attempts === 1) {
        throw new Error('transient network failure');
      }
      state.accessToken = 'tok-recovered';
      state.expiresAt = Date.now() + 600000;
      return state.accessToken;
    },
  });

  const settled = await Promise.allSettled([
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
    manager.ensureAccessToken(false),
  ]);
  assert.strictEqual(attempts, 1);
  assert.ok(settled.every(function (s) { return s.status === 'rejected'; }));
  assert.strictEqual(manager.isRefreshing(), false);

  const recovered = await manager.ensureAccessToken(false);
  assert.strictEqual(attempts, 2);
  assert.strictEqual(recovered, 'tok-recovered');
  assert.strictEqual(manager.isRefreshing(), false);
});

test('concurrency: 401 retry skips redundant refresh if token already rotated', async function () {
  const state = {
    accessToken: 'tok-old',
    refreshToken: 'ref-1',
    expiresAt: Date.now() + 600000,
  };
  let refreshCalls = 0;
  const manager = svc.createTokenManager({
    loadSession: function () { return state; },
    skewMs: 120000,
    refreshAccessToken: async function () {
      refreshCalls += 1;
      state.accessToken = refreshCalls === 1 ? 'tok-new' : 'tok-newer';
      state.expiresAt = Date.now() + 600000;
      return state.accessToken;
    },
  });

  const first = await manager.ensureAccessToken(true, 'tok-old');
  assert.strictEqual(first, 'tok-new');
  assert.strictEqual(refreshCalls, 1);

  const skipped = await manager.ensureAccessToken(true, 'tok-old');
  assert.strictEqual(skipped, 'tok-new');
  assert.strictEqual(refreshCalls, 1);

  const rotatedAgain = await manager.ensureAccessToken(true, 'tok-new');
  assert.strictEqual(rotatedAgain, 'tok-newer');
  assert.strictEqual(refreshCalls, 2);
});

test('concurrency: invalidate() aborts in-flight refresh so logout/switchProfile cannot be overwritten', async function () {
  const state = {
    accessToken: null,
    refreshToken: 'ref-old',
    expiresAt: 0,
  };
  let releaseFirst;
  let persistedStale = false;
  let callCount = 0;

  const manager = svc.createTokenManager({
    loadSession: function () { return state; },
    skewMs: 120000,
    refreshAccessToken: async function (_s, isCurrentEpoch) {
      callCount += 1;
      const myCall = callCount;
      if (myCall === 1) {
        await new Promise(function (resolve) { releaseFirst = resolve; });
        if (isCurrentEpoch()) {
          persistedStale = true;
          state.accessToken = 'tok-stale';
        }
        return 'tok-stale';
      }
      state.accessToken = 'tok-profile-b';
      state.expiresAt = Date.now() + 600000;
      return state.accessToken;
    },
  });

  const firstPromise = manager.ensureAccessToken(false);
  assert.strictEqual(manager.isRefreshing(), true);

  // Simulate logout/switchProfile while first refresh is still in flight
  manager.invalidate();
  assert.strictEqual(manager.isRefreshing(), false);
  state.refreshToken = 'ref-profile-b';

  // Start a new refresh for the new session
  const secondPromise = manager.ensureAccessToken(false);
  const secondResult = await secondPromise;
  assert.strictEqual(secondResult, 'tok-profile-b');

  // Now the old refresh resolves late: it must not persist or return stale token
  releaseFirst();
  await assert.rejects(firstPromise, /alterada/);
  assert.strictEqual(persistedStale, false);
  assert.strictEqual(state.accessToken, 'tok-profile-b');
  assert.strictEqual(manager.isRefreshing(), false);
});

// ---------------- F. Import Safety ----------------

test('import safety: requiring service/service.js does not create session.local.json', function () {
  const localSessionPath = path.resolve(__dirname, '..', 'service', 'session.local.json');
  assert.strictEqual(fs.existsSync(localSessionPath), false);
});

// ---------------- Runner ----------------

async function run() {
  let passed = 0;
  let failed = 0;
  for (let i = 0; i < tests.length; i += 1) {
    const t = tests[i];
    try {
      await t.fn();
      passed += 1;
      console.log('PASS: ' + t.name);
    } catch (err) {
      failed += 1;
      console.error('FAIL: ' + t.name);
      console.error('  ' + (err && err.stack ? err.stack : err));
    }
  }
  console.log('\nTotal: ' + tests.length + ' | Passed: ' + passed + ' | Failed: ' + failed);
  if (failed > 0) process.exit(1);
}

run();
