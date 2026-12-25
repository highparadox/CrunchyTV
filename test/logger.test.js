'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLogger, redactMessage } = require('../service/logger');

function makeSink() {
  const calls = [];
  return {
    calls,
    error(m) { calls.push(['error', m]); },
    warn(m) { calls.push(['warn', m]); },
    log(m) { calls.push(['log', m]); },
  };
}

test('logger filters messages according to level', () => {
  const sink = makeSink();
  const log = createLogger('warn', sink);
  log.error('e1');
  log.warn('w1');
  log.info('i1');
  log.debug('d1');
  assert.deepEqual(sink.calls, [
    ['error', 'e1'],
    ['warn', 'w1'],
  ]);

  assert.equal(log.setLevel('DEBUG'), true);
  assert.equal(log.getLevel(), 'debug');
  log.info('i2');
  log.debug('d2');
  assert.equal(sink.calls.length, 4);

  assert.equal(log.setLevel('silent'), true);
  log.error('e2');
  assert.equal(sink.calls.length, 4);
});

test('setLevel rejects invalid levels without changing current level', () => {
  const log = createLogger('error', makeSink());
  assert.equal(log.setLevel('verbose'), false);
  assert.equal(log.setLevel(''), false);
  assert.equal(log.getLevel(), 'error');
});

test('redactMessage strips Bearer, Basic and token query parameters', () => {
  const out = redactMessage('Authorization: Bearer eyJabc.def.ghi Basic aGVsbG8= https://x?access_token=aaa&refresh_token=bbb&token=ccc&play_token=ddd&ok=1');
  assert.equal(out.includes('eyJabc'), false);
  assert.equal(out.includes('aGVsbG8='), false);
  assert.equal(out.includes('=aaa'), false);
  assert.equal(out.includes('=bbb'), false);
  assert.equal(out.includes('=ccc'), false);
  assert.equal(out.includes('=ddd'), false);
  assert.match(out, /Bearer \[REDACTED\]/);
  assert.match(out, /Basic \[REDACTED\]/);
  assert.match(out, /ok=1/);
});

test('logger emits redacted messages', () => {
  const sink = makeSink();
  const log = createLogger('error', sink);
  log.error('fail Bearer secret123');
  assert.deepEqual(sink.calls, [['error', 'fail Bearer [REDACTED]']]);
});
