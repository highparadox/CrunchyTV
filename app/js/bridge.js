(function (global) {
  'use strict';

  var SERVICE_URI = 'luna://com.crunchytv.app.service/';

  function call(method, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (typeof global.PalmServiceBridge !== 'function') {
        reject(new Error('PalmServiceBridge indisponível'));
        return;
      }
      var bridge = new global.PalmServiceBridge();
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('Timeout na chamada ' + method));
      }, timeoutMs || 25000);

      bridge.onservicecallback = function (msg) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          resolve(JSON.parse(msg));
        } catch (err) {
          resolve({ returnValue: false, errorText: 'JSON inválido do serviço' });
        }
      };

      try {
        bridge.call(SERVICE_URI + method, JSON.stringify(payload || {}));
      } catch (err) {
        if (!done) {
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      }
    });
  }

  global.CrunchyBridge = { call: call };
})(window);
