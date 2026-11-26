(function () {
  var measurementId = 'G-YPD9QFQT1B';
  // Replay consent without sharing the legacy container's event queue.
  var layer = window.grushaAnalyticsLayer = window.dataLayer.filter(function (message) {
    return message && message[0] === 'consent';
  });

  function gtag() { layer.push(arguments); }

  gtag('js', new Date());
  gtag('config', measurementId, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });

  var script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId + '&l=grushaAnalyticsLayer';
  document.head.appendChild(script);
})();
