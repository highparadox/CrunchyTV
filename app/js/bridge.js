(function (global) {
  'use strict';

  var SERVICE_URI = 'luna://com.crunchytv.app.service/';

  function warn(method, code, detail) {
    if (global.CrunchyLog && typeof global.CrunchyLog.warn === 'function') {
      global.CrunchyLog.warn('[bridge:' + method + '] ' + code + (detail ? ' ' + detail : ''));
    }
  }

  function call(method, payload, timeoutMs) {
    return new Promise(function (resolve) {
      if (typeof global.PalmServiceBridge !== 'function') {
        warn(method, 'BRIDGE_UNAVAILABLE', 'PalmServiceBridge indisponível');
        resolve({
          returnValue: false,
          errorCode: 'BRIDGE_UNAVAILABLE',
          errorText: 'Serviço local webOS indisponível.',
          retryable: false,
        });
        return;
      }

      var bridge = new global.PalmServiceBridge();
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        warn(method, 'TIMEOUT', (timeoutMs || 25000) + 'ms');
        resolve({
          returnValue: false,
          errorCode: 'TIMEOUT',
          errorText: 'Tempo limite excedido ao comunicar com o serviço.',
          retryable: true,
        });
      }, timeoutMs || 25000);

      bridge.onservicecallback = function (msg) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          resolve(JSON.parse(msg));
        } catch (err) {
          warn(method, 'INVALID_JSON', err && err.message);
          resolve({
            returnValue: false,
            errorCode: 'INVALID_JSON',
            errorText: 'Resposta inválida do serviço local.',
            retryable: true,
          });
        }
      };

      try {
        bridge.call(SERVICE_URI + method, JSON.stringify(payload || {}));
      } catch (err) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          warn(method, 'BRIDGE_ERROR', err && err.message);
          resolve({
            returnValue: false,
            errorCode: 'BRIDGE_ERROR',
            errorText: 'Falha ao chamar o serviço local.',
            retryable: true,
          });
        }
      }
    });
  }

  global.CrunchyBridge = { call: call };
})(window);
