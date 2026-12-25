'use strict';

const LEVELS = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
};

function redactMessage(input) {
  return String(input === undefined || input === null ? '' : input)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]')
    .replace(/\b(access_token|refresh_token|play_token|token)=([^&\s]+)/gi, '$1=[REDACTED]');
}

function normalizeLevel(name) {
  const key = String(name || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(LEVELS, key) ? key : null;
}

function createLogger(initialLevel, sink) {
  const out = sink || console;
  let currentLevel = normalizeLevel(initialLevel) || 'warn';

  function getLevel() {
    return currentLevel;
  }

  function setLevel(name) {
    const next = normalizeLevel(name);
    if (!next) return false;
    currentLevel = next;
    return true;
  }

  function emit(levelName, methodName, msg) {
    if (LEVELS[currentLevel] < LEVELS[levelName]) return;
    const fn = out && typeof out[methodName] === 'function' ? out[methodName] : (out && out.log);
    if (typeof fn === 'function') {
      fn.call(out, redactMessage(msg));
    }
  }

  return {
    getLevel: getLevel,
    setLevel: setLevel,
    error: function (msg) { emit('error', 'error', msg); },
    warn: function (msg) { emit('warn', 'warn', msg); },
    info: function (msg) { emit('info', 'log', msg); },
    debug: function (msg) { emit('debug', 'log', msg); },
  };
}

const defaultLogger = createLogger(process.env.CRUNCHYTV_LOG_LEVEL || 'warn', console);

module.exports = {
  LEVELS: LEVELS,
  redactMessage: redactMessage,
  createLogger: createLogger,
  getLevel: defaultLogger.getLevel,
  setLevel: defaultLogger.setLevel,
  error: defaultLogger.error,
  warn: defaultLogger.warn,
  info: defaultLogger.info,
  debug: defaultLogger.debug,
};
