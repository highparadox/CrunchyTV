'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTtlCache } = require('../service/cache');

test('set and get return stored values before TTL expires', () => {
  let now = 1000;
  const cache = createTtlCache({ maxEntries: 10, nowFn: () => now });
  cache.set('home:p1:pt-BR', { ok: true }, 5000);
  assert.deepEqual(cache.get('home:p1:pt-BR'), { ok: true });
  now = 5999;
  assert.deepEqual(cache.get('home:p1:pt-BR'), { ok: true });
});

test('entries expire at TTL boundary and are removed', () => {
  let now = 1000;
  const cache = createTtlCache({ maxEntries: 10, nowFn: () => now });
  cache.set('k', 'v', 100);
  now = 1100;
  assert.equal(cache.get('k'), undefined);
  assert.equal(cache.size(), 0);
});

test('non-positive TTL deletes existing key without storing', () => {
  const cache = createTtlCache({ maxEntries: 5, nowFn: () => 0 });
  cache.set('k', 'v', 100);
  cache.set('k', 'v2', 0);
  assert.equal(cache.get('k'), undefined);
  assert.equal(cache.size(), 0);
});

test('evicts oldest entry when exceeding maxEntries', () => {
  const cache = createTtlCache({ maxEntries: 2, nowFn: () => 0 });
  cache.set('a', 1, 1000);
  cache.set('b', 2, 1000);
  cache.set('c', 3, 1000);
  assert.equal(cache.size(), 2);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
});

test('updating an existing key refreshes its insertion order', () => {
  const cache = createTtlCache({ maxEntries: 2, nowFn: () => 0 });
  cache.set('a', 1, 1000);
  cache.set('b', 2, 1000);
  cache.set('a', 10, 1000);
  cache.set('c', 3, 1000);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 10);
  assert.equal(cache.get('c'), 3);
});

test('invalidatePrefix removes only matching keys and clear removes all', () => {
  const cache = createTtlCache({ maxEntries: 10, nowFn: () => 0 });
  cache.set('home:p1', 1, 1000);
  cache.set('series:p1:s1', 2, 1000);
  cache.set('season:p1:ep1', 3, 1000);
  cache.invalidatePrefix('home:');
  assert.equal(cache.get('home:p1'), undefined);
  assert.equal(cache.get('series:p1:s1'), 2);
  assert.equal(cache.get('season:p1:ep1'), 3);
  cache.clear();
  assert.equal(cache.size(), 0);
});
