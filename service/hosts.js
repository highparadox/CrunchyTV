'use strict';

const logger = require('./logger');

// ---------------- Host Allowlist (anti open-proxy) ----------------
// Hosts that proxyFetch / getSubtitleVtt may contact (exact host or subdomain).
const ALLOWED_HOST_SUFFIXES = ['crunchyroll.com', 'crunchyrollsvc.com', 'crunchyrollcdn.com', 'vrv.co'];
// The only host that may receive the user's Bearer token via injectAuth.
const AUTH_INJECT_HOSTS = ['cr-license-proxy.prd.crunchyrollsvc.com'];

function hostMatchesSuffix(host, suffix) {
  return host === suffix || host.endsWith('.' + suffix);
}

function isAllowedUrl(urlStr) {
  try {
    const u = new URL(String(urlStr));
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some(function (s) { return hostMatchesSuffix(host, s); });
  } catch (e) {
    return false;
  }
}

function canInjectAuth(urlStr) {
  try {
    const u = new URL(String(urlStr));
    return u.protocol === 'https:' && AUTH_INJECT_HOSTS.indexOf(u.hostname.toLowerCase()) !== -1;
  } catch (e) {
    return false;
  }
}

function logDenied(kind, urlStr) {
  let host = '?';
  try { host = new URL(String(urlStr)).hostname; } catch (e) { /* ignore */ }
  logger.error('[security] blocked ' + kind + ' host=' + host);
}

module.exports = {
  ALLOWED_HOST_SUFFIXES: ALLOWED_HOST_SUFFIXES,
  AUTH_INJECT_HOSTS: AUTH_INJECT_HOSTS,
  isAllowedUrl: isAllowedUrl,
  canInjectAuth: canInjectAuth,
  logDenied: logDenied,
};
