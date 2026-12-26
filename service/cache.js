'use strict';

function createTtlCache(opts) {
  const options = opts || {};
  const maxEntries = Math.max(1, Number(options.maxEntries) || 50);
  const nowFn = typeof options.nowFn === 'function' ? options.nowFn : Date.now;
  const store = new Map();

  function get(key) {
    if (!store.has(key)) return undefined;
    const entry = store.get(key);
    if (nowFn() >= entry.expiresAt) {
      store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  function set(key, value, ttlMs) {
    const ttl = Number(ttlMs) || 0;
    if (ttl <= 0) {
      store.delete(key);
      return;
    }
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
    store.set(key, {
      value: value,
      expiresAt: nowFn() + ttl,
    });
  }

  function invalidatePrefix(prefix) {
    const p = String(prefix || '');
    for (const key of Array.from(store.keys())) {
      if (key.startsWith(p)) store.delete(key);
    }
  }

  function clear() {
    store.clear();
  }

  function size() {
    return store.size;
  }

  return {
    get: get,
    set: set,
    invalidatePrefix: invalidatePrefix,
    clear: clear,
    size: size,
  };
}

module.exports = {
  createTtlCache: createTtlCache,
};
