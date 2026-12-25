'use strict';

const API_HOST = 'beta-api.crunchyroll.com';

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

module.exports = {
  SERVICE_ID: 'com.crunchytv.app.service',
  API_HOST: API_HOST,
  API_BASE: 'https://' + API_HOST,
  PLAY_SERVICE_BASE: 'https://cr-play-service.prd.crunchyrollsvc.com',
  LICENSE_URL: 'https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine',
  SKIP_EVENTS_BASE: 'https://static.crunchyroll.com/skip-events/production',
  AVATAR_BASE: 'https://static.crunchyroll.com/assets/avatar/170x170',

  DEFAULT_BASIC_AUTH:
    'Basic aXZxd2Jjd2Jwd3pqMHFncm5obGc6M19VemczeWNEMGUtTTd4bXdhdG5PblNjVnZodEluS2I=',
  DEFAULT_USER_AGENT:
    'Crunchyroll/ANDROIDTV/3.83.0_22378 (Android 14; pt-BR; SHIELD Android TV)',
  DEVICE_NAME: 'LG webOS TV',
  DEVICE_TYPE: 'SHIELD Android TV',

  PREFERRED_AUDIO: 'ja-JP',
  PREFERRED_LOCALE: 'pt-BR',
  ACCEPT_LANGUAGE: 'pt-BR,pt;q=0.9,en-US;q=0.8',
  ACCEPT_ENCODING: 'gzip, deflate, br',

  REQUEST_TIMEOUT_MS: 20000,
  TOKEN_REFRESH_SKEW_MS: 120 * 1000,
  PLAYBACK_REAPER_MS: 180 * 1000,
  MAX_REDIRECTS: 5,
  MAX_BODY_BYTES: 16 * 1024 * 1024,

  ALLOWED_PROXY_HOST_SUFFIXES: [
    'crunchyroll.com',
    'crunchyrollsvc.com',
    'vrv.co',
  ],
  AUTH_ALLOWED_HOSTS: [
    'cr-license-proxy.prd.crunchyrollsvc.com',
    'cr-play-service.prd.crunchyrollsvc.com',
    API_HOST,
  ],

  BROWSER_CIPHERS: BROWSER_CIPHERS,
};
