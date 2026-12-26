'use strict';

// Exercises the real service.js handlers with a mocked `webos-service`,
// without any network access (all cases are rejected before a request is made).

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const os = require('os');
const fs = require('fs');
const path = require('path');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'crunchytv-test-'));
process.env.HOME = tmpHome;
process.env.USERPROFILE = tmpHome;

const handlers = {};
class MockService {
  register(name, fn) { handlers[name] = fn; }
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'webos-service') return MockService;
  return origLoad.apply(this, arguments);
};

const errors = [];
const origError = console.error;
console.error = function () { errors.push(Array.prototype.join.call(arguments, ' ')); };

require('../service/service.js');

Module._load = origLoad;

function call(name, payload) {
  return new Promise((resolve, reject) => {
    const res = handlers[name]({ payload: payload, respond: resolve });
    if (res && res.catch) res.catch(reject);
  });
}

test.after(() => {
  console.error = origError;
  fs.rmSync(tmpHome, { recursive: true, force: true });
  // service.js may keep timers/handles alive; end the process deterministically.
  setImmediate(() => process.exit(process.exitCode || 0));
});

test('handlers are registered', () => {
  ['proxyFetch', 'getSubtitleVtt', 'startPlayback', 'deviceCodeInit'].forEach((n) => {
    assert.equal(typeof handlers[n], 'function', n);
  });
});

test('proxyFetch rejects non-allowlisted hosts', async () => {
  const out = await call('proxyFetch', { url: 'https://example.com/' });
  assert.equal(out.returnValue, false);
  assert.match(out.errorText, /not allowed/i);
});

test('proxyFetch rejects http:// and empty URLs', async () => {
  assert.equal((await call('proxyFetch', { url: 'http://static.crunchyroll.com/' })).returnValue, false);
  assert.equal((await call('proxyFetch', {})).returnValue, false);
});

test('proxyFetch refuses injectAuth for any host but the license proxy', async () => {
  const out = await call('proxyFetch', { url: 'https://static.crunchyroll.com/', injectAuth: true });
  assert.equal(out.returnValue, false);
  assert.match(out.errorText, /Auth injection/i);
});

test('getSubtitleVtt rejects non-allowlisted hosts', async () => {
  const out = await call('getSubtitleVtt', { url: 'https://example.com/s.ass', locale: 'pt-BR' });
  assert.equal(out.returnValue, false);
});

test('blocked requests are logged with the host only', () => {
  assert.ok(errors.some((e) => /\[security\] blocked proxyFetch host=example\.com$/.test(e)));
  assert.ok(errors.every((e) => !/\?|token/i.test(e)));
});

test('setLogLevel changes level and rejects invalid values', async () => {
  const dbg = await call('setLogLevel', { level: 'debug' });
  assert.equal(dbg.returnValue, true);
  assert.equal(dbg.level, 'debug');

  const bad = await call('setLogLevel', { level: 'nope' });
  assert.equal(bad.returnValue, false);
  assert.equal(bad.errorCode, 'INVALID_ARGUMENT');

  const cur = await call('setLogLevel', {});
  assert.equal(cur.level, 'debug');

  const back = await call('setLogLevel', { level: 'warn' });
  assert.equal(back.returnValue, true);
  assert.equal(back.level, 'warn');
});
