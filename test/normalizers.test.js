'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AVATAR_BASE,
  buildAvatarUrl,
  redactToken,
  tryParseJson,
  isCloudflareBlocked,
  pickImage,
  resolvePreferredGuid,
  normalizeVersions,
  normalizeSeriesCard,
  normalizeEpisodePanel,
  normalizeTrackList,
  buildMultipartForm,
} = require('../service/normalizers');

test('buildAvatarUrl handles empty, relative and absolute values', () => {
  assert.equal(buildAvatarUrl(''), '');
  assert.equal(buildAvatarUrl('https://cdn.example/a.png'), 'https://cdn.example/a.png');
  assert.equal(buildAvatarUrl('my avatar.png'), AVATAR_BASE + '/my%20avatar.png');
});

test('redactToken masks short and long strings cleanly', () => {
  assert.equal(redactToken(''), '');
  assert.equal(redactToken(null), null);
  assert.equal(redactToken('short'), '[redacted len=5]');
  assert.equal(redactToken('abcdefghijklmnopqrstuvwxyz'), 'abcdef...wxyz (len=26)');
});

test('tryParseJson returns parsed object or null', () => {
  assert.deepEqual(tryParseJson('{"a":1}'), { a: 1 });
  assert.equal(tryParseJson('{bad'), null);
  assert.equal(tryParseJson(''), null);
});

test('isCloudflareBlocked detects 403 challenge headers and body', () => {
  assert.equal(isCloudflareBlocked(200, { 'cf-mitigated': 'challenge' }, ''), false);
  assert.equal(isCloudflareBlocked(403, { 'cf-mitigated': 'challenge' }, ''), true);
  assert.equal(isCloudflareBlocked(403, {}, 'Just a moment...'), true);
  assert.equal(isCloudflareBlocked(403, {}, 'Forbidden'), false);
});

test('pickImage handles nested/flat lists, targetWidth and largest fallback', () => {
  const images = {
    poster_tall: [[
      { width: 240, source: 's240' },
      { width: 750, source: 's750' },
      { width: 480, source: 's480' },
    ]],
    flat: [
      { width: 320, source: 'f320' },
      { width: 640, source: 'f640' },
    ],
  };
  assert.equal(pickImage(images, 'poster_tall', 480), 's480');
  assert.equal(pickImage(images, 'poster_tall', 1200), 's750');
  assert.equal(pickImage(images, 'flat', 400), 'f640');
  assert.equal(pickImage(images, 'missing', 480), '');
});

test('resolvePreferredGuid prefers requested audio, then original, then fallbackId', () => {
  const versions = [
    { guid: 'pt', audio_locale: 'pt-BR', original: false },
    { guid: 'jp', audio_locale: 'ja-JP', original: true },
  ];
  assert.deepEqual(resolvePreferredGuid(versions, 'fb', 'ja-JP'), { guid: 'jp', audioLocale: 'ja-JP' });
  assert.deepEqual(resolvePreferredGuid(versions, 'fb', 'de-DE'), { guid: 'jp', audioLocale: 'ja-JP' });
  assert.deepEqual(resolvePreferredGuid([], 'fb', 'ja-JP'), { guid: 'fb', audioLocale: null });
});

test('normalizeVersions filters invalid items and normalizes fields', () => {
  assert.deepEqual(
    normalizeVersions([
      null,
      { media_guid: 'g1', audioLocale: 'ja-JP', original: 1 },
      { guid: 'g2', audio_locale: 'pt-BR' },
      { audio_locale: 'en-US' },
    ]),
    [
      { guid: 'g1', audioLocale: 'ja-JP', original: true },
      { guid: 'g2', audioLocale: 'pt-BR', original: false },
    ]
  );
});

test('normalizeSeriesCard and normalizeEpisodePanel normalize metadata and progress', () => {
  assert.equal(normalizeSeriesCard(null), null);
  const card = normalizeSeriesCard({
    id: 'S1',
    title: 'Anime',
    series_metadata: { series_launch_year: 2024, is_dubbed: true, is_subbed: true, season_count: 2 },
    images: { poster_tall: [[{ width: 480, source: 'p480' }]] },
  });
  assert.equal(card.id, 'S1');
  assert.equal(card.posterTall, 'p480');
  assert.equal(card.posterWide, 'p480');
  assert.equal(card.year, 2024);

  const ep = normalizeEpisodePanel(
    {
      id: 'E1',
      title: 'Ep 1',
      episode_metadata: {
        series_id: 'S1',
        duration_ms: 1200000,
        versions: [{ guid: 'E1JP', audio_locale: 'ja-JP', original: true }],
      },
      images: { thumbnail: [[{ width: 640, source: 't640' }]] },
    },
    300,
    false
  );
  assert.equal(ep.preferredGuid, 'E1JP');
  assert.equal(ep.progressPct, 25);

  const watched = normalizeEpisodePanel({ id: 'E2', duration_ms: 1200000 }, 0, true);
  assert.equal(watched.progressPct, 100);
});

test('normalizeTrackList handles array and object forms and ignores "none"', () => {
  assert.deepEqual(normalizeTrackList([{ language: 'pt-BR', url: 'https://x/a.ass', is_default: 1 }]), [
    { locale: 'pt-BR', url: 'https://x/a.ass', format: 'ass', isDefault: true },
  ]);
  assert.deepEqual(
    normalizeTrackList({
      none: { url: 'https://x/none' },
      'en-US': { url: 'https://x/en.ass', format: 'vtt' },
    }),
    [{ locale: 'en-US', url: 'https://x/en.ass', format: 'vtt', isDefault: false }]
  );
});

test('buildMultipartForm produces valid multipart body and boundary header', () => {
  const form = buildMultipartForm({ position: '42', mode: 'tv' });
  assert.match(form.contentType, /^multipart\/form-data; boundary=----CrunchyTVForm[0-9a-f]{16}$/);
  const text = form.body.toString('utf8');
  assert.match(text, /name="position"\r\n\r\n42\r\n/);
  assert.match(text, /name="mode"\r\n\r\ntv\r\n/);
  assert.match(text, /--\r\n$/);
});
