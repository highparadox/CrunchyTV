'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedUrl, canInjectAuth } = require('../service/hosts');

test('isAllowedUrl accepts Crunchyroll hosts and subdomains over https', () => {
  assert.equal(isAllowedUrl('https://static.crunchyroll.com/a.png'), true);
  assert.equal(isAllowedUrl('https://beta-api.crunchyroll.com/x'), true);
  assert.equal(isAllowedUrl('https://vod-fy-mod.crunchyrollcdn.com/sub.ass'), true);
  assert.equal(isAllowedUrl('https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine'), true);
  assert.equal(isAllowedUrl('https://crunchyroll.com/'), true);
});

test('isAllowedUrl rejects other hosts, lookalikes and bad schemes', () => {
  assert.equal(isAllowedUrl('https://example.com/'), false);
  assert.equal(isAllowedUrl('https://evilcrunchyroll.com/'), false);
  assert.equal(isAllowedUrl('https://crunchyroll.com.evil.com/'), false);
  assert.equal(isAllowedUrl('https://evil.com/?h=crunchyroll.com'), false);
  assert.equal(isAllowedUrl('https://evil.com/@static.crunchyroll.com'), false);
  assert.equal(isAllowedUrl('http://static.crunchyroll.com/'), false);
  assert.equal(isAllowedUrl('ftp://static.crunchyroll.com/'), false);
  assert.equal(isAllowedUrl('https://user:pw@static.crunchyroll.com/'), false);
  assert.equal(isAllowedUrl('https://static.crunchyroll.com@evil.com/'), false);
  assert.equal(isAllowedUrl('not a url'), false);
  assert.equal(isAllowedUrl(''), false);
  assert.equal(isAllowedUrl(undefined), false);
});

test('canInjectAuth only allows the Widevine license host', () => {
  assert.equal(canInjectAuth('https://cr-license-proxy.prd.crunchyrollsvc.com/v1/license/widevine'), true);
  assert.equal(canInjectAuth('https://static.crunchyroll.com/'), false);
  assert.equal(canInjectAuth('https://beta-api.crunchyroll.com/'), false);
  assert.equal(canInjectAuth('http://cr-license-proxy.prd.crunchyrollsvc.com/'), false);
  assert.equal(canInjectAuth('https://x.cr-license-proxy.prd.crunchyrollsvc.com/'), false);
  assert.equal(canInjectAuth('garbage'), false);
});
