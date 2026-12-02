/* Custom push & notificationclick handlers imported by Workbox SW */

self.addEventListener('push', function (event) {
  var payload = {
    title: "St. Theresa's Nursing Portal",
    body: 'You have a new notice.',
    noticeId: '',
    url: '/notices',
  };

  if (event.data) {
    try {
      var parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload.title = parsed.title || payload.title;
        payload.body = parsed.body || payload.body;
        payload.noticeId = parsed.noticeId || '';
        payload.url = parsed.url || '/notices';
      }
    } catch (_err) {
      var txt = event.data.text();
      if (txt) payload.body = txt;
    }
  }

  var options = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.noticeId ? 'notice-' + payload.noticeId : 'theresa-notice',
    renotify: true,
    data: {
      url: payload.url,
      noticeId: payload.noticeId,
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();

  var rawUrl = (event.notification.data && event.notification.data.url) || '/notices';
  var targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        for (var i = 0; i < clientList.length; i++) {
          var client = clientList[i];
          if (client.url && client.url.indexOf(self.location.origin) === 0) {
            if ('focus' in client) {
              client.focus();
            }
            if ('navigate' in client && typeof client.navigate === 'function') {
              return client.navigate(targetUrl).catch(function () {
                client.postMessage({ type: 'NAVIGATE', url: rawUrl });
              });
            }
            client.postMessage({ type: 'NAVIGATE', url: rawUrl });
            return Promise.resolve();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return Promise.resolve();
      })
  );
});
