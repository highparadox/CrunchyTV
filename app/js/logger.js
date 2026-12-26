(function (global) {
  'use strict';

  var STORAGE_KEY = 'crunchytv.logLevel';
  var LEVELS = {
    silent: 0,
    error: 1,
    warn: 2,
    info: 3,
    debug: 4,
  };

  function normalizeLevel(name) {
    var key = String(name || '').trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(LEVELS, key) ? key : null;
  }

  var currentLevel = 'error';
  try {
    if (global.localStorage) {
      var saved = normalizeLevel(global.localStorage.getItem(STORAGE_KEY));
      if (saved) currentLevel = saved;
    }
  } catch (e) { /* ignore */ }

  function emit(levelName, consoleMethod, args) {
    if (LEVELS[currentLevel] < LEVELS[levelName]) return;
    if (!global.console) return;
    var fn = typeof global.console[consoleMethod] === 'function'
      ? global.console[consoleMethod]
      : global.console.log;
    if (typeof fn === 'function') {
      fn.apply(global.console, args);
    }
  }

  function getLevel() {
    return currentLevel;
  }

  function setLevel(name) {
    var next = normalizeLevel(name);
    if (!next) return false;
    currentLevel = next;
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, next);
      }
    } catch (e) { /* ignore */ }
    return true;
  }

  global.CrunchyLog = {
    LEVELS: LEVELS,
    getLevel: getLevel,
    setLevel: setLevel,
    error: function () { emit('error', 'error', Array.prototype.slice.call(arguments)); },
    warn: function () { emit('warn', 'warn', Array.prototype.slice.call(arguments)); },
    info: function () { emit('info', 'log', Array.prototype.slice.call(arguments)); },
    debug: function () { emit('debug', 'log', Array.prototype.slice.call(arguments)); },
  };
})(window);
