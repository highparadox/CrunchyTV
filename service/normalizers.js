'use strict';

const crypto = require('crypto');

const AVATAR_BASE = 'https://static.crunchyroll.com/assets/avatar/170x170';
const DEFAULT_PREFERRED_AUDIO = 'ja-JP';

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
  const audio = preferredAudio || DEFAULT_PREFERRED_AUDIO;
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

function normalizeEpisodePanel(panel, playhead, fullyWatched, preferredAudio) {
  if (!panel || !panel.id) return null;
  const meta = panel.episode_metadata || panel;
  const images = panel.images || {};
  const versions = meta.versions || panel.versions || [];
  const pref = resolvePreferredGuid(versions, panel.id, preferredAudio || DEFAULT_PREFERRED_AUDIO);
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

module.exports = {
  AVATAR_BASE: AVATAR_BASE,
  DEFAULT_PREFERRED_AUDIO: DEFAULT_PREFERRED_AUDIO,
  buildAvatarUrl: buildAvatarUrl,
  redactToken: redactToken,
  tryParseJson: tryParseJson,
  isCloudflareBlocked: isCloudflareBlocked,
  pickImage: pickImage,
  resolvePreferredGuid: resolvePreferredGuid,
  normalizeVersions: normalizeVersions,
  normalizeSeriesCard: normalizeSeriesCard,
  normalizeEpisodePanel: normalizeEpisodePanel,
  normalizeTrackList: normalizeTrackList,
  buildMultipartForm: buildMultipartForm,
};
