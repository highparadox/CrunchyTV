'use strict';

function createAuthExpiredError(detail) {
  const err = new Error(detail || 'Sessão expirada. Faça login novamente.');
  err.code = 'AUTH_EXPIRED';
  err.authExpired = true;
  return err;
}

function sanitizeFallbackText(text) {
  const firstLine = String(text || '').split(/\r?\n/)[0].trim();
  if (!firstLine) return 'Erro inesperado no serviço.';
  return firstLine.length > 160 ? firstLine.slice(0, 157) + '...' : firstLine;
}

function classifyServiceError(err, opts) {
  const options = opts || {};
  const rawCode = String((err && err.code) || '');
  const rawMsg = String((err && err.message) || options.bodyText || (typeof err === 'string' ? err : ''));
  const status = Number(options.status || (err && err.status) || 0) || 0;
  const authFlag = Boolean((err && err.authExpired) || rawCode === 'AUTH_EXPIRED');

  if (authFlag || (status === 401 && options.isAuthEndpoint)) {
    return {
      errorCode: 'AUTH_EXPIRED',
      errorText: 'Sessão expirada. Faça login novamente.',
      authExpired: true,
      retryable: false,
      status: status,
    };
  }

  if (options.cloudflareBlocked) {
    return {
      errorCode: 'CLOUDFLARE',
      errorText: 'Acesso temporariamente bloqueado pela Crunchyroll. Tente novamente em instantes.',
      authExpired: false,
      retryable: true,
      status: status,
    };
  }

  if (/TOO_MANY_ACTIVE_STREAMS/i.test(rawMsg) || status === 420) {
    return {
      errorCode: 'STREAM_LIMIT',
      errorText: 'Limite de telas simultâneas atingido. Feche outro dispositivo ou aguarde alguns segundos.',
      authExpired: false,
      retryable: true,
      status: status,
    };
  }

  if (status === 429) {
    return {
      errorCode: 'RATE_LIMITED',
      errorText: 'Muitas requisições em sequência. Aguarde alguns segundos e tente novamente.',
      authExpired: false,
      retryable: true,
      status: status,
    };
  }

  if (rawCode === 'ETIMEDOUT' || /timed out|timeout/i.test(rawMsg)) {
    return {
      errorCode: 'TIMEOUT',
      errorText: 'O servidor demorou para responder. Verifique sua conexão e tente novamente.',
      authExpired: false,
      retryable: true,
      status: status,
    };
  }

  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|socket hang up/i.test(rawCode + ' ' + rawMsg)) {
    return {
      errorCode: 'NETWORK_ERROR',
      errorText: 'Sem conexão com a internet. Verifique a rede da TV e tente novamente.',
      authExpired: false,
      retryable: true,
      status: status,
    };
  }

  if (status >= 500 && status < 600) {
    return {
      errorCode: 'UPSTREAM_ERROR',
      errorText: 'Serviço da Crunchyroll temporariamente indisponível. Tente novamente em instantes.',
      authExpired: false,
      retryable: true,
      status: status,
    };
  }

  return {
    errorCode: 'UNKNOWN_ERROR',
    errorText: sanitizeFallbackText(rawMsg),
    authExpired: false,
    retryable: true,
    status: status,
  };
}

module.exports = {
  createAuthExpiredError: createAuthExpiredError,
  classifyServiceError: classifyServiceError,
};
