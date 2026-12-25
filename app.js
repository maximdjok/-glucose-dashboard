/* ES5-style client code for older Safari/iPad browsers. */
(function () {
  var APP_VERSION = '2026-12-25-responsive-diagnostics1';
  var hourHand = document.getElementById('hourHand');
  var minuteHand = document.getElementById('minuteHand');
  var secondHand = document.getElementById('secondHand');
  var hourHand2 = document.getElementById('hourHand2');
  var minuteHand2 = document.getElementById('minuteHand2');
  var secondHand2 = document.getElementById('secondHand2');
  var dateLabel = document.getElementById('date');
  var dateLabel2 = document.getElementById('date2');
  var glucoseValue = document.getElementById('glucoseValue');
  var glucoseUnit = document.getElementById('glucoseUnit');
  var glucoseTrend = document.getElementById('glucoseTrend');
  var chartArea = document.getElementById('glucoseArea');
  var chartTimes = document.getElementById('chartTimes');
  var currentPoint = document.getElementById('currentPoint');
  var glucoseDots = document.getElementById('glucoseDots');
  var glucoseCard = document.querySelector('.glucose');
  var secondGlucoseCard = document.querySelector('.second-glucose');
  var trendStop2 = document.getElementById('trendStop2');
  var targetBand = document.querySelector('.chart .target');
  var topRangeLabel = document.querySelector('.range-label.top');
  var bottomRangeLabel = document.querySelector('.range-label.bottom');
  var updatedLabel = document.getElementById('updatedLabel');
  var temperature = document.getElementById('temperature');
  var condition = document.getElementById('condition');
  var feelsLike = document.getElementById('feelsLike');
  var wind = document.getElementById('wind');
  var humidity = document.getElementById('humidity');
  var glucoseValue2 = document.getElementById('glucoseValue2');
  var glucoseText2 = document.getElementById('glucoseText2');
  var glucoseTrend2 = document.getElementById('glucoseTrend2');
  var temperature2 = document.getElementById('temperature2');
  var condition2 = document.getElementById('condition2');
  var feelsLike2 = document.getElementById('feelsLike2');
  var wind2 = document.getElementById('wind2');
  var humidity2 = document.getElementById('humidity2');
  var wakeLockButton = document.getElementById('wakeLockButton');
  var wakeLock = null;
  var glucosePollTimer = null;
  var dashboardFirst = document.querySelector('body > .dashboard:not(.dashboard-second):not(.dashboard-third)');
  var dashboardThird = document.querySelector('.dashboard-third');
  var hourHand3 = null, minuteHand3 = null, secondHand3 = null, dateLabel3 = null;
  var temperature3 = null, condition3 = null, feelsLike3 = null, wind3 = null, humidity3 = null;
  var thirdReady = false;
  var currentDashboard = 0;
  var userAgent = navigator.userAgent || '';
  /* iOS 9 Safari can preserve an unknown display value in CSSStyleDeclaration
     even though it cannot render that layout. Never select Grid on that engine. */
  var oldIosSafari = /(?:iPad|iPhone).*?(?:OS|CPU OS) (?:7|8|9|10)_/i.test(userAgent) &&
    /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS/i.test(userAgent);
  var gridSupported = false;
  (function () {
    if (oldIosSafari) return;
    /* A style setter alone is not enough on old Safari: it can report
       display:grid while laying the children out as a normal block. Verify
       the actual two-column geometry before selecting the modern composition. */
    var probe = document.createElement('div');
    var first = document.createElement('i');
    var second = document.createElement('i');
    probe.style.position = 'absolute';
    probe.style.left = '-10000px';
    probe.style.top = '-10000px';
    probe.style.width = '20px';
    probe.style.height = '10px';
    probe.style.display = 'grid';
    probe.style.gridTemplateColumns = '10px 10px';
    first.style.display = 'block'; first.style.width = '10px'; first.style.height = '10px';
    second.style.display = 'block'; second.style.width = '10px'; second.style.height = '10px';
    probe.appendChild(first); probe.appendChild(second); document.body.appendChild(probe);
    var a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
    gridSupported = Math.abs(b.left - a.left) > 5 && Math.abs(b.top - a.top) < 5;
    document.body.removeChild(probe);
  }());
  /* Reuse the tested block-flow recovery path for any browser that cannot
     actually lay out Grid, including iPad Safari versions with partial Grid
     parsing. This keeps the modern iPhone composition untouched. */
  if (!gridSupported) document.documentElement.className += ' old-ios-safari';
  var selectedHours = 3;
  var latestData = null;
  var clientLogId = null;
  var clientLogEvents = [];
  var clientLogFlushTimer = null;

  function getClientLogId() {
    var key = 'glucoseDashboard.clientLogId', value = null;
    try { value = window.localStorage.getItem(key); } catch (e) {}
    if (!value) {
      value = 'c-' + new Date().getTime().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      try { window.localStorage.setItem(key, value); } catch (e2) {}
    }
    return value;
  }
  clientLogId = getClientLogId();

  /* Diagnostics deliberately exclude glucose values, tokens, URLs and other
     medical content. They record timing, errors and geometry only. */
  function recordClientEvent(type, detail) {
    var event = { type: String(type || 'event'), at: new Date().getTime(), detail: detail || {} };
    clientLogEvents.push(event);
    if (clientLogEvents.length > 240) clientLogEvents.splice(0, clientLogEvents.length - 240);
  }
  function collectLayoutSnapshot() {
    var names = ['.weather-card', '.clock-card', '.date-card', '.glucose', '.chart-wrap', '.glucose-copy'];
    var boxes = {}, i, node, rect;
    for (i = 0; i < names.length; i++) {
      node = document.querySelector('.dashboard-third ' + names[i]) || document.querySelector('.dashboard ' + names[i]);
      if (!node || !node.getBoundingClientRect) continue;
      rect = node.getBoundingClientRect();
      boxes[names[i]] = { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) };
    }
    return boxes;
  }
  function clientContext() {
    var viewport = getViewportBox();
    return {
      clientId: clientLogId,
      appVersion: APP_VERSION,
      userAgent: String(navigator.userAgent || '').slice(0, 180),
      language: navigator.language || '',
      viewport: { width: viewport.width, height: viewport.height, landscape: viewport.landscape, devicePixelRatio: window.devicePixelRatio || 1 },
      oldSafari: !!oldIosSafari,
      gridSupported: !!gridSupported,
      dashboard: currentDashboard,
      layout: collectLayoutSnapshot()
    };
  }
  function flushClientLogs() {
    if (!clientLogEvents.length) return;
    var payload = { clientId: clientLogId, sentAt: new Date().getTime(), context: clientContext(), events: clientLogEvents.splice(0, clientLogEvents.length) };
    var body;
    try { body = JSON.stringify(payload); } catch (e) { return; }
    if (navigator.sendBeacon) {
      try { if (navigator.sendBeacon('/api/client-log', new Blob([body], { type: 'application/json' }))) return; } catch (e2) {}
    }
    try {
      var xhr = new XMLHttpRequest(); xhr.open('POST', '/api/client-log', true); xhr.setRequestHeader('Content-Type', 'application/json'); xhr.send(body);
    } catch (e3) {}
  }
  function startClientDiagnostics() {
    recordClientEvent('session-start', {});
    flushClientLogs();
    clientLogFlushTimer = window.setInterval(flushClientLogs, 60 * 60 * 1000);
    window.setInterval(function () { recordClientEvent('layout-sample', {}); }, 5 * 60 * 1000);
    window.addEventListener('pagehide', flushClientLogs);
    window.addEventListener('beforeunload', flushClientLogs);
  }

  function setupThirdDashboard() {
    if (!dashboardFirst || !dashboardThird || thirdReady) return;
    dashboardThird.innerHTML = dashboardFirst.innerHTML;
    /* The third screen has its own composition: clock and weather share the
       top row, the calendar gets its own card, and glucose spans the bottom.
       Move the cloned cards out of the first screen's wrapper before layout. */
    var thirdDetails = dashboardThird.querySelector('.details');
    var thirdWeather = thirdDetails && thirdDetails.querySelector('.weather-card');
    var thirdClock = thirdDetails && thirdDetails.querySelector('.clock-card');
    var thirdDateCopy = thirdClock && thirdClock.querySelector('.date-copy');
    var thirdDateCard = null;
    if (thirdDateCopy) {
      thirdDateCard = document.createElement('article');
      thirdDateCard.className = 'card date-card';
      thirdDateCard.setAttribute('aria-label', 'Дата и день недели');
      thirdDateCopy.parentNode.removeChild(thirdDateCopy);
      thirdDateCard.appendChild(thirdDateCopy);
    }
    var thirdGlucose = dashboardThird.querySelector('.glucose');
    if (thirdDetails && thirdWeather && thirdClock) {
      dashboardThird.removeChild(thirdDetails);
      if (thirdGlucose) {
        dashboardThird.insertBefore(thirdClock, thirdGlucose);
        dashboardThird.insertBefore(thirdWeather, thirdGlucose);
        if (thirdDateCard) dashboardThird.insertBefore(thirdDateCard, thirdGlucose);
      } else {
        dashboardThird.appendChild(thirdClock);
        dashboardThird.appendChild(thirdWeather);
        if (thirdDateCard) dashboardThird.appendChild(thirdDateCard);
      }
    }
    hourHand3 = dashboardThird.querySelector('#hourHand'); minuteHand3 = dashboardThird.querySelector('#minuteHand'); secondHand3 = dashboardThird.querySelector('#secondHand'); dateLabel3 = dashboardThird.querySelector('#date');
    temperature3 = dashboardThird.querySelector('#temperature'); condition3 = dashboardThird.querySelector('#condition'); feelsLike3 = dashboardThird.querySelector('#feelsLike'); wind3 = dashboardThird.querySelector('#wind'); humidity3 = dashboardThird.querySelector('#humidity');
    thirdReady = true;
  }

  setupThirdDashboard();

  /* Keep the display awake while the dashboard is open. The feature is
     deliberately optional so old Safari/iPad engines continue to work. */
  function setWakeLockState(active) {
    if (!wakeLockButton) return;
    wakeLockButton.hidden = !('wakeLock' in navigator);
    wakeLockButton.className = 'wake-lock-button' + (active ? ' active' : '');
    wakeLockButton.setAttribute('aria-pressed', active ? 'true' : 'false');
    wakeLockButton.textContent = active ? '☀' : '○';
  }
  function requestWakeLock() {
    if (!('wakeLock' in navigator) || document.hidden) return;
    try {
      navigator.wakeLock.request('screen').then(function (lock) {
        wakeLock = lock; setWakeLockState(true);
        lock.addEventListener('release', function () { wakeLock = null; setWakeLockState(false); });
      })['catch'](function () { setWakeLockState(false); });
    } catch (e) { setWakeLockState(false); }
  }
  function setupWakeLock() {
    if (!wakeLockButton || !('wakeLock' in navigator)) return;
    setWakeLockState(false); requestWakeLock();
    wakeLockButton.addEventListener('click', requestWakeLock);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) requestWakeLock(); });
  }

  function getViewportBox() {
    var vw = window.innerWidth || document.documentElement.clientWidth || 0;
    var vh = window.innerHeight || document.documentElement.clientHeight || 0;
    var landscapeHint = false;
    /* Older iPad Safari can restore a page with portrait innerWidth/innerHeight
       while the device is already horizontal. The orientation property and
       media query remain correct in that short-lived state, so use them as a
       recovery hint and swap the stale dimensions when necessary. */
    try {
      if (typeof window.orientation === 'number') landscapeHint = Math.abs(window.orientation) === 90;
    } catch (e) {}
    if (!landscapeHint) {
      try {
        if (window.screen && window.screen.orientation && /landscape/i.test(window.screen.orientation.type || '')) landscapeHint = true;
      } catch (e2) {}
    }
    if (!landscapeHint && window.matchMedia) {
      try { landscapeHint = window.matchMedia('(orientation: landscape)').matches; } catch (e3) {}
    }
    if (landscapeHint && vw < vh) { var swap = vw; vw = vh; vh = swap; }
    return { width: vw, height: vh, landscape: landscapeHint || vw > vh };
  }

  function fitViewport() {
    var dashboard = document.querySelector('.dashboard');
    var viewport = getViewportBox(), vw = viewport.width, vh = viewport.height;
    if (!dashboard || !vw || !vh) return;
    var landscape = viewport.landscape, baseW = landscape ? 800 : 430;
    var compactLandscape = landscape && (vw / Math.max(1, vh)) < 1.42;
    /* Match the composition canvas to the visible viewport instead of leaving letterbox bands. */
    var baseH = landscape
      ? Math.max(360, Math.min(620, Math.round(baseW * vh / vw)))
      : Math.max(760, Math.min(1000, Math.round(baseW * vh / vw)));
    var scale = Math.min(vw / baseW, vh / baseH);
    dashboard.setAttribute('data-orientation', landscape ? 'landscape' : 'portrait');
    dashboard.setAttribute('data-layout', compactLandscape ? 'compact' : 'roomy');
    dashboard.style.width = baseW + 'px';
    dashboard.style.height = baseH + 'px';
    dashboard.style.left = Math.max(0, (vw - baseW * scale) / 2) + 'px';
    dashboard.style.top = Math.max(0, (vh - baseH * scale) / 2) + 'px';
    var transform = 'scale(' + scale.toFixed(4) + ')';
    dashboard.style.webkitTransform = transform;
    dashboard.style.transform = transform;
    var second = document.querySelector('.dashboard-second');
    if (second) { second.setAttribute('data-orientation', landscape ? 'landscape' : 'portrait'); second.setAttribute('data-layout', compactLandscape ? 'compact' : 'roomy'); second.style.width = baseW + 'px'; second.style.height = baseH + 'px'; second.style.left = dashboard.style.left; second.style.top = dashboard.style.top; second.style.webkitTransform = transform; second.style.transform = transform; }
    var third = document.querySelector('.dashboard-third');
    if (third) { third.setAttribute('data-orientation', landscape ? 'landscape' : 'portrait'); third.setAttribute('data-layout', compactLandscape ? 'compact' : 'roomy'); third.style.width = baseW + 'px'; third.style.height = baseH + 'px'; third.style.left = dashboard.style.left; third.style.top = dashboard.style.top; third.style.webkitTransform = transform; third.style.transform = transform; }
    /* Keep the landscape composition deterministic even when a cached or old
       Safari stylesheet contains a previous grid-area override. Inline grid
       placement is intentional here: it only affects dashboard 3 and leaves
       the other layouts untouched. */
    if (third && landscape) {
      var clockCardPlacement = third.querySelector('.clock-card');
      var weatherCardPlacement = third.querySelector('.weather-card');
      var dateCardPlacement = third.querySelector('.date-card');
      var glucosePlacement = third.querySelector('.glucose');
      if (clockCardPlacement) clockCardPlacement.style.setProperty('grid-area', '1 / 1 / span 2 / 2', 'important');
      if (weatherCardPlacement) weatherCardPlacement.style.setProperty('grid-area', '1 / 2 / 2 / 3', 'important');
      if (dateCardPlacement) dateCardPlacement.style.setProperty('grid-area', '2 / 2 / 3 / 3', 'important');
      if (glucosePlacement) glucosePlacement.style.setProperty('grid-area', '3 / 1 / 4 / 3', 'important');
    }
    /* The clock is a deliberately square object.  Legacy Safari can shrink a
       flex item horizontally while leaving its height untouched, so size it
       from the actual card after the viewport composition has settled. */
    if (third && third.style.display !== 'none') {
      var clockCard = third.querySelector('.clock-card');
      var clockFace = third.querySelector('.clock-card .clock');
      if (clockCard && clockFace && clockCard.getBoundingClientRect) {
        var cardRect = clockCard.getBoundingClientRect();
        var ratio = scale || 1;
        var usableWidth = cardRect.width / ratio - 24;
        var usableHeight = cardRect.height / ratio - 24;
        var clockSize = Math.floor(Math.min(usableWidth, usableHeight, landscape ? 340 : 390));
        if (clockSize > 120) {
          clockFace.style.setProperty('width', clockSize + 'px', 'important');
          clockFace.style.setProperty('height', clockSize + 'px', 'important');
          clockFace.style.setProperty('max-width', 'none', 'important');
          clockFace.style.setProperty('max-height', 'none', 'important');
          clockFace.style.setProperty('flex', '0 0 ' + clockSize + 'px', 'important');
        }
      }
    }
    var detailsBase = landscape ? Math.max(190, Math.min(230, Math.round(baseH * .34))) : 480;
    var details = dashboard.querySelector('.details');
    if (details) details.style.flexBasis = detailsBase + 'px';
    var plot = dashboard.querySelector('.chart');
    if (plot) {
      var glucoseBase = baseH - (landscape ? 24 + 10 : 32 + 12) - detailsBase;
      var chartSpace = glucoseBase - (landscape ? 28 + 18 + 14 : 32 + 18 + 14);
      plot.style.height = landscape ? Math.max(96, Math.min(220, chartSpace)) + 'px' : Math.max(92, Math.min(150, Math.round(baseH * .15))) + 'px';
    }
    recordClientEvent('viewport-fit', { width: Math.round(vw), height: Math.round(vh), orientation: landscape ? 'landscape' : 'portrait', scale: Number(scale.toFixed(3)) });
  }

  /* iOS Safari may restore the page from another app without emitting
     orientationchange/resize. Run a small delayed series so the final pass
     happens after its visual viewport has settled. */
  var fitViewportTimer = null;
  function scheduleViewportFit() {
    fitViewport();
    if (fitViewportTimer) { clearTimeout(fitViewportTimer); fitViewportTimer = null; }
    var delays = [50, 250, 700];
    function next() {
      if (!delays.length) return;
      var delay = delays.shift();
      fitViewportTimer = setTimeout(function () { fitViewport(); next(); }, delay);
    }
    next();
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function moscowDate() { return new Date(new Date().getTime() + 3 * 60 * 60 * 1000); }
  function updateClock() {
    var d = moscowDate(), h = d.getUTCHours(), m = d.getUTCMinutes(), s = d.getUTCSeconds();
    var hourTransform = 'translateX(-50%) rotate(' + ((h % 12) * 30 + m / 2) + 'deg)';
    var minuteTransform = 'translateX(-50%) rotate(' + (m * 6 + s / 10) + 'deg)';
    var secondTransform = 'translateX(-50%) rotate(' + (s * 6) + 'deg)';
    hourHand.setAttribute('transform', 'rotate(' + ((h % 12) * 30 + m / 2) + ',120,120)');
    minuteHand.setAttribute('transform', 'rotate(' + (m * 6 + s / 10) + ',120,120)');
    secondHand.setAttribute('transform', 'rotate(' + (s * 6) + ',120,120)');
    if (hourHand2) { hourHand2.setAttribute('transform', 'rotate(' + ((h % 12) * 30 + m / 2) + ',120,120)'); minuteHand2.setAttribute('transform', 'rotate(' + (m * 6 + s / 10) + ',120,120)'); secondHand2.setAttribute('transform', 'rotate(' + (s * 6) + ',120,120)'); }
    if (hourHand3) { hourHand3.setAttribute('transform', 'rotate(' + ((h % 12) * 30 + m / 2) + ',120,120)'); minuteHand3.setAttribute('transform', 'rotate(' + (m * 6 + s / 10) + ',120,120)'); secondHand3.setAttribute('transform', 'rotate(' + (s * 6) + ',120,120)'); }
    var months = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
    dateLabel.textContent = d.getUTCDate() + ' ' + months[d.getUTCMonth()];
    if (dateLabel2) dateLabel2.textContent = d.getUTCDate() + ' ' + months[d.getUTCMonth()];
    if (dateLabel3) dateLabel3.textContent = d.getUTCDate() + ' ' + months[d.getUTCMonth()];
    var day = d.getUTCDay(), days = document.querySelectorAll('#week span');
    for (var i = 0; i < days.length; i++) { var has = Number(days[i].getAttribute('data-day')) === day; days[i].className = has ? (days[i].className.indexOf('current') < 0 ? days[i].className + ' current' : days[i].className) : days[i].className.replace(' current', ''); }
    if (dashboardThird) { var days3 = dashboardThird.querySelectorAll('#week span'); for (var j = 0; j < days3.length; j++) { var has3 = Number(days3[j].getAttribute('data-day')) === day; days3[j].className = has3 ? (days3[j].className.indexOf('current') < 0 ? days3[j].className + ' current' : days3[j].className) : days3[j].className.replace(' current', ''); } }
  }
  function requestJson(path, done) {
    var xhr = new XMLHttpRequest(), finished = false, startedAt = new Date().getTime(), endpoint = String(path || '').split('?')[0];
    xhr.open('GET', path, true); xhr.setRequestHeader('Cache-Control', 'no-cache'); xhr.timeout = 30000;
    function finish(err, value) {
      if (finished) return; finished = true;
      recordClientEvent('request', { endpoint: endpoint, ok: !err, status: xhr.status || 0, durationMs: new Date().getTime() - startedAt, error: err ? String(err.message || err).slice(0, 80) : '' });
      done(err, value);
    }
    xhr.onreadystatechange = function () { if (xhr.readyState === 4) { if (xhr.status >= 200 && xhr.status < 300) { try { finish(null, JSON.parse(xhr.responseText)); } catch (e) { finish(e); } } else finish(new Error('request failed')); } };
    xhr.ontimeout = function () { finish(new Error('request timeout')); };
    xhr.send(null);
  }
  function readStoredJson(key) {
    try { var raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function writeStoredJson(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function checkForUpdate() {
    requestJson('/api/version', function (err, data) {
      if (!err && data && data.version && data.version !== APP_VERSION) window.location.replace(window.location.pathname + '?v=' + new Date().getTime());
    });
  }
  function renderChart(data) {
    var end = new Date().getTime(), start = end - selectedHours * 3600000, points = [], i;
    if (data && data.points) for (i = 0; i < data.points.length; i++) if (data.points[i].time >= start && data.points[i].time <= end) points.push(data.points[i]);
    var width = 560, height = 220, dataMin = 80, dataMax = 130;
    for (i = 0; i < points.length; i++) { dataMin = Math.min(dataMin, points[i].value); dataMax = Math.max(dataMax, points[i].value); }
    dataMin = Math.min(dataMin, 80); dataMax = Math.max(dataMax, 130);
    var padding = Math.max(10, (dataMax - dataMin) * .10);
    // Keep the normal target range visible, but expand the scale to fit
    // every received value instead of clipping readings above/below it.
    /* Keep the y-axis on a predictable 20-unit rhythm. The target range still
       remains 80–130, while the outer scale expands in 20-unit increments for
       values outside it (including very low or high readings). */
    var min = dataMin < 80 ? Math.floor((dataMin - padding) / 20) * 20 : 80;
    var max = dataMax > 130 ? Math.ceil((dataMax + padding) / 20) * 20 : 140;
    if (max <= min) max = min + 10;
    function x(t) { return Math.max(0, Math.min(width, ((t - start) / (end - start)) * width)); }
    function y(v) { return Math.max(8, Math.min(height - 8, height - ((v - min) / (max - min)) * height)); }
    var path = '';
    for (i = 0; i < points.length; i++) path += (i ? ' L ' : 'M ') + x(points[i].time).toFixed(1) + ' ' + y(points[i].value).toFixed(1);
    chartArea.setAttribute('d', path ? path + ' L ' + width + ' ' + height + ' L 0 ' + height + ' Z' : '');
    var upperY = y(130), lowerY = y(80);
    if (targetBand) { targetBand.setAttribute('y', upperY.toFixed(1)); targetBand.setAttribute('height', Math.max(0, lowerY - upperY).toFixed(1)); }
    var highZone = document.querySelector('#high-zone rect'), goodZone = document.querySelector('#good-zone rect'), lowZone = document.querySelector('#low-zone rect');
    if (highZone) { highZone.setAttribute('y', '0'); highZone.setAttribute('height', Math.max(0, upperY).toFixed(1)); }
    if (goodZone) { goodZone.setAttribute('y', upperY.toFixed(1)); goodZone.setAttribute('height', Math.max(0, lowerY - upperY).toFixed(1)); }
    if (lowZone) { lowZone.setAttribute('y', lowerY.toFixed(1)); lowZone.setAttribute('height', Math.max(0, height - lowerY).toFixed(1)); }
    var lineIds = ['glucoseLineHigh', 'glucoseLineGood', 'glucoseLineLow'];
    for (i = 0; i < lineIds.length; i++) document.getElementById(lineIds[i]).setAttribute('d', path);
    currentPoint.style.display = points.length ? '' : 'none';
    if (points.length) {
      var last = points[points.length - 1], lastTone = last.value < 80 ? 'low' : (last.value > 130 ? 'high' : 'good');
      currentPoint.setAttribute('cx', x(last.time)); currentPoint.setAttribute('cy', y(last.value)); currentPoint.setAttribute('r', '7'); currentPoint.setAttribute('class', 'current-point ' + lastTone);
    }
    var dots = '';
    for (i = 0; i < points.length; i++) {
      var tone = points[i].value < 80 ? 'low' : (points[i].value > 130 ? 'high' : 'good');
      dots += '<circle class="reading-dot ' + tone + '" data-value="' + points[i].value + '" data-time="' + points[i].time + '" cx="' + x(points[i].time).toFixed(1) + '" cy="' + y(points[i].value).toFixed(1) + '" r="5" />';
    }
    glucoseDots.innerHTML = dots;
    var chartSvg = document.querySelector('.chart');
    var chartGrid = chartSvg ? chartSvg.querySelector('#chartGrid') : null;
    if (chartGrid) {
      var gridMarkup = '';
      var axisMarkup = '';
      for (var tick = Math.ceil(min / 20) * 20; tick <= max; tick += 20) {
        var gridY = y(tick);
        gridMarkup += '<line class="grid-line" x1="0" x2="' + width + '" y1="' + gridY.toFixed(1) + '" y2="' + gridY.toFixed(1) + '"></line>';
        axisMarkup += '<span style="top:' + ((gridY / height) * 100).toFixed(3) + '%">' + tick + '</span>';
      }
      chartGrid.innerHTML = gridMarkup;
      var chartAxes = document.querySelectorAll('.chart-y-axis');
      for (var axisIndex = 0; axisIndex < chartAxes.length; axisIndex++) chartAxes[axisIndex].innerHTML = axisMarkup;
    }
    if (chartSvg && topRangeLabel && bottomRangeLabel) {
      var chartTop = chartSvg.offsetTop, chartHeight = chartSvg.offsetHeight;
      topRangeLabel.style.top = Math.round(chartTop + (upperY / height) * chartHeight - 6) + 'px';
      bottomRangeLabel.style.top = Math.round(chartTop + (lowerY / height) * chartHeight - 6) + 'px';
    }
    var firstHour = Math.ceil(start / 3600000) * 3600000, lastHour = Math.floor(end / 3600000) * 3600000, labels = '';
    for (var t = firstHour; t <= lastHour; t += 3600000) { var d = new Date(t + 3 * 3600000), left = ((t - start) / (end - start)) * 100; labels += '<span style="left:' + left.toFixed(3) + '%">' + pad(d.getUTCHours()) + '</span>'; }
    chartTimes.innerHTML = labels;
    mirrorThirdDashboard();
  }
  function mirrorThirdDashboard() {
    if (!thirdReady || !dashboardFirst || !dashboardThird) return;
    var firstChart = dashboardFirst.querySelector('.chart'), thirdChart = dashboardThird.querySelector('.chart');
    var firstTimes = dashboardFirst.querySelector('.times'), thirdTimes = dashboardThird.querySelector('.times');
    var firstCopy = dashboardFirst.querySelector('.glucose-copy'), thirdCopy = dashboardThird.querySelector('.glucose-copy');
    if (firstChart && thirdChart) thirdChart.innerHTML = firstChart.innerHTML;
    if (firstTimes && thirdTimes) thirdTimes.innerHTML = firstTimes.innerHTML;
    if (firstCopy && thirdCopy) thirdCopy.innerHTML = firstCopy.innerHTML;
    var firstLabels = dashboardFirst.querySelectorAll('.range-label'), thirdLabels = dashboardThird.querySelectorAll('.range-label');
    for (var i = 0; i < firstLabels.length && i < thirdLabels.length; i++) { thirdLabels[i].textContent = firstLabels[i].textContent; thirdLabels[i].style.top = firstLabels[i].style.top; }
    var firstRefresh = dashboardFirst.querySelector('#updatedLabel'), thirdRefresh = dashboardThird.querySelector('#updatedLabel');
    if (firstRefresh && thirdRefresh) thirdRefresh.textContent = firstRefresh.textContent;
    var firstPeriods = dashboardFirst.querySelectorAll('.period'), thirdPeriods = dashboardThird.querySelectorAll('.period');
    for (var j = 0; j < firstPeriods.length && j < thirdPeriods.length; j++) thirdPeriods[j].className = firstPeriods[j].className;
  }
  function trendGlyph(value) { var s = String(value || '').toLowerCase(); if (s === '↗' || s === '↘' || s === '→') return s; if (s.indexOf('doubleup') >= 0 || s.indexOf('singleup') >= 0 || s.indexOf('up') >= 0) return '↗'; if (s.indexOf('doubledown') >= 0 || s.indexOf('singledown') >= 0 || s.indexOf('down') >= 0) return '↘'; if (s.indexOf('fortyfiveup') >= 0) return '↗'; if (s.indexOf('fortyfivedown') >= 0) return '↘'; return '→'; }
  function trendImage(value) { var s = String(value || '').toLowerCase(); if (s === '↘' || s.indexOf('fortyfivedown') >= 0 || s.indexOf('down-right') >= 0 || s.indexOf('downright') >= 0) return ['assets/trend/trend-down-right.jpg', 'Тенденция вниз вправо']; if (s === '↗' || s.indexOf('fortyfiveup') >= 0 || s.indexOf('up-right') >= 0 || s.indexOf('upright') >= 0) return ['assets/trend/trend-up-right.jpg', 'Тенденция вверх вправо']; if (s === '↑' || s.indexOf('singleup') >= 0 || s.indexOf('doubleup') >= 0 || s === 'up') return ['assets/trend/trend-up.jpg', 'Тенденция вверх']; if (s === '↓' || s.indexOf('singledown') >= 0 || s.indexOf('doubledown') >= 0 || s === 'down') return ['assets/trend/trend-down.jpg', 'Тенденция вниз']; return ['assets/trend/trend-right.jpg', 'Стабильная тенденция']; }
  function trendAngle(value) { var s = String(value || '').toLowerCase(); if (s === '↘' || s.indexOf('fortyfivedown') >= 0 || s.indexOf('down-right') >= 0 || s.indexOf('downright') >= 0) return [135, 'Тенденция вниз вправо']; if (s === '↗' || s.indexOf('fortyfiveup') >= 0 || s.indexOf('up-right') >= 0 || s.indexOf('upright') >= 0) return [45, 'Тенденция вверх вправо']; if (s === '↑' || s.indexOf('singleup') >= 0 || s.indexOf('doubleup') >= 0 || s === 'up') return [0, 'Тенденция вверх']; if (s === '↓' || s.indexOf('singledown') >= 0 || s.indexOf('doubledown') >= 0 || s === 'down') return [180, 'Тенденция вниз']; return [90, 'Стабильная тенденция']; }
  function setGlucoseOffline(offline) {
    var arrow = document.querySelector('#glucoseTrend .trend-arrow');
    if (glucoseCard) glucoseCard.className = offline ? 'glucose card offline' : 'glucose card';
    if (secondGlucoseCard) secondGlucoseCard.className = offline ? 'second-glucose card offline' : 'second-glucose card';
    glucoseTrend.className = offline ? 'trend offline' : 'trend';
    glucoseTrend.setAttribute('aria-label', offline ? 'нет связи' : 'тенденция глюкозы');
    if (offline) {
      var fallback = latestData && latestData.current ? String(latestData.current.value) : String(glucoseValue.textContent || '');
      var hasFallback = fallback && fallback !== '??' && fallback !== 'undefined';
      glucoseValue.textContent = hasFallback ? fallback : '??'; glucoseValue.className = hasFallback ? 'offline-reading stale-reading' : 'offline-reading';
      glucoseTrend.setAttribute('data-trend', 'offline');
      if (glucoseValue2) { glucoseValue2.textContent = hasFallback ? fallback : '??'; glucoseValue2.className = hasFallback ? 'offline-reading stale-reading' : 'offline-reading'; }
      if (glucoseText2) { glucoseText2.textContent = hasFallback ? fallback : '??'; glucoseText2.className = hasFallback ? 'trend-dial-value offline-reading stale-reading' : 'trend-dial-value offline-reading'; }
      if (trendStop2) trendStop2.style.display = 'block';
    } else {
      glucoseValue.className = '';
      if (glucoseValue2) glucoseValue2.className = '';
      if (glucoseText2) glucoseText2.className = 'trend-dial-value';
      if (trendStop2) trendStop2.style.display = '';
    }
    mirrorThirdDashboard();
  }
  function applyGlucoseData(data, cached) {
    if (!data || !data.current) return;
    var direction = trendGlyph(data.current.direction), arrow = trendAngle(data.current.direction);
    glucoseValue.textContent = String(data.current.value);
    if (glucoseUnit) glucoseUnit.textContent = data.current.unit === 'mmol/L' ? 'ммоль/л' : 'мг/дл';
    glucoseTrend.className = 'trend'; glucoseTrend.setAttribute('data-trend', direction);
    var trendArrow = document.querySelector('#glucoseTrend .trend-arrow');
    if (trendArrow) { trendArrow.textContent = direction; trendArrow.setAttribute('data-trend', direction); }
    glucoseTrend.setAttribute('aria-label', direction === '→' ? 'стабильно' : 'изменение');
    if (glucoseValue2) {
      glucoseValue2.textContent = String(data.current.value); if (glucoseText2) glucoseText2.textContent = String(data.current.value);
      glucoseTrend2.setAttribute('aria-label', arrow[1]); document.getElementById('trendArrow2').setAttribute('transform', 'rotate(' + arrow[0] + ',100,100)');
    }
    latestData = data; setGlucoseOffline(false); renderChart(data);
    if (!cached) { var d = moscowDate(); updatedLabel.textContent = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); }
  }
  function applyWeatherData(data) {
    if (!data) return;
    var temp = (data.temperature > 0 ? '+' : '') + data.temperature + '°', feels = (data.feelsLike > 0 ? '+' : '') + data.feelsLike + '°', windText = data.wind + ' км/ч';
    temperature.textContent = temp; condition.textContent = data.condition; feelsLike.textContent = feels; wind.textContent = windText; humidity.textContent = data.humidity + '%';
    if (temperature2) { temperature2.textContent = temp; condition2.textContent = data.condition; feelsLike2.textContent = feels; wind2.textContent = windText; humidity2.textContent = data.humidity + '%'; }
    if (temperature3) { temperature3.textContent = temp; condition3.textContent = data.condition; feelsLike3.textContent = feels; wind3.textContent = windText; humidity3.textContent = data.humidity + '%'; }
  }
  function restoreStoredData() {
    var cachedGlucose = readStoredJson('glucoseDashboard.glucose');
    var cachedWeather = readStoredJson('glucoseDashboard.weather');
    if (cachedGlucose && cachedGlucose.current) {
      applyGlucoseData(cachedGlucose, true);
      setGlucoseOffline(true);
      updatedLabel.textContent = 'нет связи';
      renderChart(cachedGlucose);
    }
    if (cachedWeather) applyWeatherData(cachedWeather);
  }
  function scheduleGlucosePoll(delay) {
    if (glucosePollTimer) window.clearTimeout(glucosePollTimer);
    var wait = Number(delay);
    if (!isFinite(wait)) wait = 60000;
    /* The server sends an absolute schedule; the client only wakes when the
       shared server cache says a new Gluroo read may be useful. */
    wait = Math.max(1000, Math.min(wait, 10 * 60 * 1000));
    glucosePollTimer = window.setTimeout(loadGlucose, wait);
  }
  function loadGlucose() {
    requestJson('/api/glucose?client=' + new Date().getTime(), function (err, data) {
      if (err || !data || !data.current) {
        updatedLabel.textContent = 'нет связи'; setGlucoseOffline(true); recordClientEvent('glucose-unavailable', { reason: err ? String(err.message || err).slice(0, 80) : 'empty-response' }); if (latestData) renderChart(latestData);
        scheduleGlucosePoll(15000); return;
      }
      writeStoredJson('glucoseDashboard.glucose', data);
    applyGlucoseData(data, !!data.cached || !!data.refreshError);
    if (data.refreshError || data.stale) {
      updatedLabel.textContent = 'нет связи';
      setGlucoseOffline(true);
      recordClientEvent('glucose-stale', { refreshError: !!data.refreshError, ageMs: data.latestTime ? Math.max(0, new Date().getTime() - Number(data.latestTime)) : null });
    }
    var nextDelay = data.nextPollMs;
    if (Number(data.latestTime) > 0 && Number(data.estimatedIntervalMs) > 0) {
      nextDelay = Number(data.latestTime) + Number(data.estimatedIntervalMs) + 1000 - new Date().getTime();
    }
    scheduleGlucosePoll(nextDelay);
    });
  }
  function loadWeather() { requestJson('/api/weather', function (err, data) { if (err || !data) return; writeStoredJson('glucoseDashboard.weather', data); applyWeatherData(data); }); }
  function switchDashboard(index) { var target = Number(index); if (isNaN(target)) target = currentDashboard; currentDashboard = Math.max(0, Math.min(2, target)); var first = dashboardFirst, second = document.querySelector('.dashboard-second'), third = dashboardThird, dots = document.querySelectorAll('.dashboard-dot'); if (first) { first.style.display = currentDashboard === 0 ? (gridSupported ? 'flex' : 'block') : 'none'; first.setAttribute('aria-hidden', currentDashboard === 0 ? 'false' : 'true'); } if (second) { second.style.display = currentDashboard === 1 ? (gridSupported ? 'grid' : 'block') : 'none'; second.setAttribute('aria-hidden', currentDashboard === 1 ? 'false' : 'true'); } if (third) { third.style.display = currentDashboard === 2 ? (gridSupported ? 'grid' : 'block') : 'none'; third.setAttribute('aria-hidden', currentDashboard === 2 ? 'false' : 'true'); } for (var i = 0; i < dots.length; i++) dots[i].className = 'dashboard-dot' + (i === currentDashboard ? ' active' : ''); try { window.localStorage.setItem('dashboardIndex', String(currentDashboard)); } catch (e) {} window.setTimeout(function () { fitViewport(); }, 0); }
  function setupDashboardSwitching() { var dots = document.querySelectorAll('.dashboard-dot'), i; for (i = 0; i < dots.length; i++) (function (dot) { dot.addEventListener('click', function () { switchDashboard(Number(dot.getAttribute('data-dashboard'))); }); })(dots[i]); document.addEventListener('keydown', function (e) { if (e.keyCode === 37 || e.keyCode === 39) switchDashboard(currentDashboard + (e.keyCode === 39 ? 1 : -1)); }); var startX = null; document.addEventListener('touchstart', function (e) { if (e.touches && e.touches.length) startX = e.touches[0].clientX; }, false); document.addEventListener('touchend', function (e) { if (startX === null || !e.changedTouches || !e.changedTouches.length) return; var dx = e.changedTouches[0].clientX - startX; startX = null; if (Math.abs(dx) > 45) switchDashboard(currentDashboard + (dx < 0 ? 1 : -1)); }, false); var saved = null; try { saved = Number(window.localStorage.getItem('dashboardIndex')); } catch (e) {} /* Old Safari starts in the first view, but a saved/selected third view remains available. */ switchDashboard(isNaN(saved) ? 0 : saved); }
  function setupOfflineSupport() {
    if (!('serviceWorker' in navigator)) return;
    try { navigator.serviceWorker.register('/sw.js', { scope: '/' }); } catch (e) {}
  }
  scheduleViewportFit(); setupWakeLock();
  window.addEventListener('resize', scheduleViewportFit);
  window.addEventListener('orientationchange', scheduleViewportFit);
  window.addEventListener('pageshow', scheduleViewportFit);
  window.addEventListener('focus', scheduleViewportFit);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) scheduleViewportFit(); });
  updateClock(); setupDashboardSwitching(); restoreStoredData(); setupOfflineSupport(); startClientDiagnostics(); setInterval(updateClock, 1000); if (!latestData) renderChart({ points: [] }); loadGlucose(); setInterval(function () { renderChart(latestData || { points: [] }); }, 1000); loadWeather(); setInterval(loadWeather, 600000); checkForUpdate(); setInterval(checkForUpdate, 60000);
  var buttons = document.querySelectorAll('.period');
  for (var b = 0; b < buttons.length; b++) (function (button) { button.addEventListener('click', function () { for (var j = 0; j < buttons.length; j++) buttons[j].classList.remove('active'); button.classList.add('active'); selectedHours = Number(button.getAttribute('data-hours')); if (latestData) renderChart(latestData); }); })(buttons[b]);
}());
