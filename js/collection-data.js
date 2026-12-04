(function (root) {
  'use strict';

  /* Fetch JSON with retries — same resilience idea as PR #254's CDN retry:
     one transient network blip should not leave the page blank. */
  function fetchJsonWithRetry(url, attempts) {
    attempts = attempts || 3;
    return new Promise(function (resolve, reject) {
      var tries = 0;
      function go() {
        tries += 1;
        fetch(url, { cache: 'no-store' })
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
          })
          .then(resolve)
          .catch(function (err) {
            if (tries < attempts) {
              setTimeout(go, 300 * tries);
            } else {
              reject(err);
            }
          });
      }
      go();
    });
  }

  root.ListmapCollectionData = { fetchJsonWithRetry: fetchJsonWithRetry };
})(window);
