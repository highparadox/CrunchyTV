'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuthExpiredError, classifyServiceError } = require('../service/errors');

test('createAuthExpiredError marks error as AUTH_EXPIRED', () => {
  const err = createAuthExpiredError('expired');
  assert.equal(err.code, 'AUTH_EXPIRED');
  assert.equal(err.authExpired, true);
  assert.equal(err.message, 'expired');
});

test('classifyServiceError handles authExpired, cloudflare, stream limit and rate limit', () => {
  const auth = classifyServiceError(createAuthExpiredError());
  assert.equal(auth.errorCode, 'AUTH_EXPIRED');
  assert.equal(auth.authExpired, true);
  assert.equal(auth.retryable, false);

  const auth401 = classifyServiceError(new Error('Unauthorized'), { status: 401, isAuthEndpoint: true });
  assert.equal(auth401.errorCode, 'AUTH_EXPIRED');

  const cf = classifyServiceError(new Error('challenge'), { status: 403, cloudflareBlocked: true });
  assert.equal(cf.errorCode, 'CLOUDFLARE');
  assert.equal(cf.retryable, true);

  const lim1 = classifyServiceError(new Error('TOO_MANY_ACTIVE_STREAMS'), { status: 403 });
  assert.equal(lim1.errorCode, 'STREAM_LIMIT');
  const lim2 = classifyServiceError(new Error('limit'), { status: 420 });
  assert.equal(lim2.errorCode, 'STREAM_LIMIT');

  const rl = classifyServiceError(new Error('too many'), { status: 429 });
  assert.equal(rl.errorCode, 'RATE_LIMITED');
});

test('classifyServiceError handles timeout, network, upstream 5xx and fallback', () => {
  assert.equal(classifyServiceError(new Error('Request timed out after 20000ms')).errorCode, 'TIMEOUT');
  const net = classifyServiceError(Object.assign(new Error('getaddrinfo failed'), { code: 'ENOTFOUND' }));
  assert.equal(net.errorCode, 'NETWORK_ERROR');
  assert.equal(classifyServiceError(new Error('socket hang up')).errorCode, 'NETWORK_ERROR');
  assert.equal(classifyServiceError(new Error('Bad Gateway'), { status: 503 }).errorCode, 'UPSTREAM_ERROR');

  const long = 'A'.repeat(300) + '\nsecond line';
  const fb = classifyServiceError(new Error(long));
  assert.equal(fb.errorCode, 'UNKNOWN_ERROR');
  assert.equal(fb.errorText.length, 160);
  assert.equal(fb.errorText.includes('\n'), false);
});
