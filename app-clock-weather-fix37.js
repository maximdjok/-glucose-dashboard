/* ES5-style client code for older Safari/iPad browsers. */
(function () {
  var APP_VERSION = '2027-01-01-real-points1';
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
  /* The third composition is now the only live dashboard.  Keep the existing
     synchronization helpers pointed at it so the older data/update code can
     continue to run without maintaining duplicate screens. */
  var dashboardThird = document.querySelector('.dashboard-third');
  var dashboardFirst = dashboardThird;
  var hourHand3 = null, minuteHand3 = null, secondHand3 = null, dateLabel3 = null;
  var temperature3 = null, condition3 = null, feelsLike3 = null, wind3 = null, humidity3 = null;
  var thirdReady = false;
  var currentDashboard = 0;
  var userAgent = navigator.userAgent || '';
  /* iOS 9 Safari can preserve an unknown display value in CSSStyleDeclaration
     even though it cannot render that layout. Never select Grid on that engine. */
  var oldIosSafari = /(?:iPad|iPhone|iPod).*?(?:OS|CPU OS) (?:5|6|7|8|9|10)_/i.test(userAgent) &&
    /AppleWebKit/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS/i.test(userAgent);
  /* iOS 9/10 Safari can render the page but intermittently leaves a dynamic
     GET XHR open until its timeout.  The same origin accepts POST and the
     beacon endpoint proves that this transport works on those devices. */
  var legacyApiTransport = /(?:iPad|iPhone|iPod).*?(?:OS|CPU OS) (?:5|6|7|8|9|10)_/i.test(userAgent) &&
    /AppleWebKit/i.test(userAgent);
  var touchAppleDevice = /(?:iPad|iPhone|iPod)/i.test(userAgent) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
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
  // The server retains a rolling 24-hour history. The dashboard starts with
  // the compact 3-hour view; the period buttons expose the complete 3/6/12/24
  // hour window without changing what the server stores.
  var selectedHours = 3;
  var periodOptions = [3, 6, 12, 24];
  var periodIndex = 0;
  var latestData = null;
  var clientLogId = null;
  var clientLogEvents = [];
  var clientLogFlushTimer = null;
  var clientLogDebounceTimer = null;
  var diagnosticsOverlay = null;
  var diagnosticsEnvironment = null;
  var diagnosticsLayout = null;
  var diagnosticsLastTouchAt = 0;
  var glucoseRequestInFlight = false;
  var glucoseLastRequestAt = 0;
  var glucoseLastResponseAt = 0;
  var glucoseLastScheduledAt = 0;
  var glucoseConsecutiveFailures = 0;
  var GLUCOSE_STALE_AFTER_MS = 15 * 60 * 1000;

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

  /* The weather card is the intentionally unobtrusive entry point for a
     field diagnostic.  It is built with plain DOM/CSS and ES5 syntax so the
     same screen works on the iOS 9/10 Safari devices we are trying to inspect.
     The overlay is user-triggered only; it never changes the dashboard or
     starts a polling loop. */
  function diagnosticRound(value) {
    var n = Number(value);
    return isFinite(n) ? Math.round(n) : 0;
  }
  function diagnosticText(value, limit) {
    var text = value === null || typeof value === 'undefined' ? '—' : String(value);
    text = text.replace(/[\r\n]+/g, ' ');
    return text.length > (limit || 180) ? text.slice(0, limit || 180) + '…' : text;
  }
  function diagnosticClassName(node) {
    var value = '';
    try { value = node && node.getAttribute ? node.getAttribute('class') : ''; } catch (e) {}
    if (!value && node) {
      try { value = typeof node.className === 'string' ? node.className : ''; } catch (e2) {}
    }
    return String(value || '').replace(/\s+/g, '.');
  }
  function diagnosticToken(node) {
    if (!node) return '—';
    var tag = String(node.tagName || 'node').toLowerCase();
    var id = node.id ? '#' + diagnosticText(node.id, 48) : '';
    var cls = diagnosticClassName(node);
    if (cls) cls = '.' + diagnosticText(cls, 90);
    return tag + id + cls;
  }
  function diagnosticCompactToken(node) {
    var token = diagnosticToken(node);
    return token.replace(/\.card\./g, '.').replace(/\.card$/g, '').replace('main.dashboard.dashboard-third', 'main.dashboard-third');
  }
  function diagnosticPath(node, root) {
    var parts = [], current = node, guard = 0;
    while (current && guard++ < 12) {
      parts.unshift(diagnosticToken(current));
      if (current === root) break;
      current = current.parentNode;
    }
    return parts.join(' > ');
  }
  function diagnosticCss(node, name, fallback) {
    try {
      var style = window.getComputedStyle ? window.getComputedStyle(node, null) : null;
      if (style && style[name] !== null && typeof style[name] !== 'undefined' && style[name] !== '') return style[name];
    } catch (e) {}
    return fallback || '—';
  }
  function diagnosticHasMeaningfulIdentity(node, root) {
    if (!node) return false;
    if (node === root) return true;
    var tag = String(node.tagName || '').toLowerCase();
    var cls = diagnosticClassName(node);
    var id = node.id || '';
    var role = node.getAttribute && (node.getAttribute('role') || node.getAttribute('aria-label'));
    if (id || cls || role) return true;
    return tag === 'svg' || tag === 'canvas' || tag === 'img';
  }
  function collectDiagnosticElements(root) {
    var result = [], hidden = 0, hiddenItems = [], all, i, node, rect, display, visibility, token, parent, depth;
    if (!root || !root.getElementsByTagName) return { items: result, hidden: hidden, hiddenItems: hiddenItems };
    all = [root];
    var descendants = root.getElementsByTagName('*');
    for (i = 0; i < descendants.length; i++) all.push(descendants[i]);
    for (i = 0; i < all.length; i++) {
      node = all[i];
      if (!diagnosticHasMeaningfulIdentity(node, root)) continue;
      display = diagnosticCss(node, 'display', '—');
      visibility = diagnosticCss(node, 'visibility', '—');
      if (display === 'none' || visibility === 'hidden' || node.hidden) { hidden++; hiddenItems.push(diagnosticToken(node)); continue; }
      rect = node.getBoundingClientRect ? node.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      if (!rect.width && !rect.height && node !== root) continue;
      token = diagnosticToken(node);
      parent = node.parentNode;
      depth = 0;
      while (parent && parent !== root && depth < 8) { depth++; parent = parent.parentNode; }
      result.push({
        token: token,
        depth: depth,
        parent: diagnosticCompactToken(node.parentNode),
        path: diagnosticPath(node, root),
        x: diagnosticRound(rect.left), y: diagnosticRound(rect.top),
        w: diagnosticRound(rect.width), h: diagnosticRound(rect.height),
        offset: diagnosticRound(node.offsetLeft) + ',' + diagnosticRound(node.offsetTop),
        scroll: diagnosticRound(node.scrollWidth) + 'x' + diagnosticRound(node.scrollHeight),
        display: diagnosticText(display, 18),
        position: diagnosticText(diagnosticCss(node, 'position', '—'), 18),
        overflow: diagnosticText(diagnosticCss(node, 'overflow', '—'), 18),
        z: diagnosticText(diagnosticCss(node, 'zIndex', '—'), 12),
        transform: diagnosticText(diagnosticCss(node, 'transform', 'none'), 44)
      });
    }
    return { items: result, hidden: hidden, hiddenItems: hiddenItems };
  }
  /* Repeated SVG primitives (glucose dots, grid lines, weekday spans) are
     useful as a count and a bounding box, but printing every primitive as a
     separate 10px row makes the diagnostic screen impossible to photograph.
     Keep the first/last object indexes and the shared geometry so the layout
     remains actionable while the complete object set fits one viewport. */
  function compactDiagnosticItems(items) {
    var groups = [], byKey = {}, i, item, key, group, right, bottom;
    for (i = 0; i < items.length; i++) {
      item = items[i];
      key = 'g|' + item.depth + '|' + item.token + '|' + item.parent + '|' + item.display + '|' + item.position + '|' + item.overflow + '|' + item.z + '|' + item.transform;
      group = byKey[key];
      if (!group) {
        group = {
          first: i + 1,
          last: i + 1,
          count: 0,
          item: item,
          minX: item.x,
          minY: item.y,
          maxX: item.x + item.w,
          maxY: item.y + item.h,
          sameSize: true,
          firstItem: item,
          lastItem: item
        };
        byKey[key] = group;
        groups.push(group);
      }
      group.last = i + 1;
      group.count++;
      group.lastItem = item;
      if (item.w !== group.firstItem.w || item.h !== group.firstItem.h) group.sameSize = false;
      right = item.x + item.w; bottom = item.y + item.h;
      if (item.x < group.minX) group.minX = item.x;
      if (item.y < group.minY) group.minY = item.y;
      if (right > group.maxX) group.maxX = right;
      if (bottom > group.maxY) group.maxY = bottom;
    }
    return groups;
  }
  function diagnosticWebGL() {
    var result = { available: false, vendor: '—', renderer: '—', version: '—', shading: '—' }, canvas, gl, info;
    try {
      canvas = document.createElement('canvas');
      gl = canvas.getContext && (canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
      if (!gl) return result;
      result.available = true;
      result.version = diagnosticText(gl.getParameter(gl.VERSION), 100);
      result.shading = diagnosticText(gl.getParameter(gl.SHADING_LANGUAGE_VERSION), 100);
      info = gl.getExtension && gl.getExtension('WEBGL_debug_renderer_info');
      if (info) {
        result.vendor = diagnosticText(gl.getParameter(info.UNMASKED_VENDOR_WEBGL), 100);
        result.renderer = diagnosticText(gl.getParameter(info.UNMASKED_RENDERER_WEBGL), 140);
      } else {
        result.vendor = diagnosticText(gl.getParameter(gl.VENDOR), 100);
        result.renderer = diagnosticText(gl.getParameter(gl.RENDERER), 140);
      }
    } catch (e) { result.error = diagnosticText(e && e.message || e, 100); }
    return result;
  }
  function diagnosticEngine() {
    var ua = userAgent;
    if (/AppleWebKit/i.test(ua)) return /(?:iPad|iPhone|iPod)/i.test(ua) ? 'WebKit (iOS Safari)' : 'WebKit';
    if (/Gecko\//i.test(ua)) return 'Gecko';
    if (/Trident\//i.test(ua)) return 'Trident';
    if (/Presto/i.test(ua)) return 'Presto';
    return 'не определён';
  }
  function diagnosticBool(value) { return value ? 'да' : 'нет'; }
  function diagnosticConnection() {
    var connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!connection) return 'нет API';
    return 'type=' + diagnosticText(connection.type, 24) +
      ' effective=' + diagnosticText(connection.effectiveType, 16) +
      ' down=' + diagnosticText(connection.downlink, 16) +
      ' rtt=' + diagnosticText(connection.rtt, 16) +
      ' save=' + diagnosticText(connection.saveData, 8);
  }
  function diagnosticSupports(property, value) {
    try {
      return window.CSS && window.CSS.supports ? diagnosticBool(window.CSS.supports(property, value)) : 'нет API';
    } catch (e) { return 'ошибка'; }
  }
  function diagnosticStorageAvailable() {
    try {
      return !!window.localStorage;
    } catch (e) { return false; }
  }
  function buildDiagnosticSnapshot() {
    var viewport = getViewportBox(), root = dashboardThird || document.querySelector('.dashboard');
    var rawWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    var rawHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    var screenWidth = 0, screenHeight = 0, screenAvailWidth = 0, screenAvailHeight = 0;
    try {
      screenWidth = window.screen ? window.screen.width : 0;
      screenHeight = window.screen ? window.screen.height : 0;
      screenAvailWidth = window.screen ? window.screen.availWidth : 0;
      screenAvailHeight = window.screen ? window.screen.availHeight : 0;
    } catch (e) {}
    var visualWidth = '—', visualHeight = '—', visualScale = '—';
    try {
      if (window.visualViewport) {
        visualWidth = diagnosticRound(window.visualViewport.width);
        visualHeight = diagnosticRound(window.visualViewport.height);
        visualScale = diagnosticRound(window.visualViewport.scale);
      }
    } catch (e2) {}
    var webgl = diagnosticWebGL(), rootRect = root && root.getBoundingClientRect ? root.getBoundingClientRect() : null;
    var items = collectDiagnosticElements(root), groups = compactDiagnosticItems(items.items), env = [], layout = [], now = new Date();
    var timestamp = now.toISOString ? now.toISOString() : now.toString();
    var timezone = '';
    try { timezone = window.Intl && window.Intl.DateTimeFormat ? window.Intl.DateTimeFormat().resolvedOptions().timeZone : ''; } catch (e3) {}
    env.push('ДИАГНОСТИКА · ' + timestamp);
    env.push('Тап по погоде открывает/закрывает этот экран · версия ' + APP_VERSION);
    env.push('URL: ' + diagnosticText((location && location.href || '').split('?')[0], 160));
    env.push('UA: ' + diagnosticText(navigator.userAgent, 220));
    env.push('platform=' + diagnosticText(navigator.platform, 60) + ' vendor=' + diagnosticText(navigator.vendor, 60));
    env.push('engine=' + diagnosticEngine() + ' app=' + diagnosticText(navigator.appName, 40) + ' appVer=' + diagnosticText(navigator.appVersion, 80));
    env.push('iPad/iPhone=' + diagnosticBool(touchAppleDevice) + ' oldSafari=' + diagnosticBool(oldIosSafari) + ' grid=' + diagnosticBool(gridSupported));
    env.push('viewport(normalized)=' + diagnosticRound(viewport.width) + 'x' + diagnosticRound(viewport.height) + ' landscape=' + diagnosticBool(viewport.landscape));
    env.push('viewport(raw)=' + diagnosticRound(rawWidth) + 'x' + diagnosticRound(rawHeight) + ' visual=' + visualWidth + 'x' + visualHeight + ' scale=' + visualScale);
    env.push('screen=' + diagnosticRound(screenWidth) + 'x' + diagnosticRound(screenHeight) + ' avail=' + diagnosticRound(screenAvailWidth) + 'x' + diagnosticRound(screenAvailHeight) + ' dpr=' + diagnosticText(window.devicePixelRatio || 1, 12));
    env.push('orientation=' + diagnosticText(window.orientation, 20) + ' document=' + diagnosticText(document.compatMode, 20) + ' ready=' + diagnosticText(document.readyState, 20));
    env.push('online=' + diagnosticBool(navigator.onLine !== false) + ' visibility=' + diagnosticText(document.visibilityState || (document.hidden ? 'hidden' : 'visible'), 20) + ' focus=' + diagnosticBool(document.hasFocus ? document.hasFocus() : true));
    env.push('language=' + diagnosticText(navigator.language, 30) + ' languages=' + diagnosticText(navigator.languages && navigator.languages.join ? navigator.languages.join(',') : '—', 80) + ' tz=' + diagnosticText(timezone, 50));
    env.push('touch=' + diagnosticText(navigator.maxTouchPoints || 0, 12) + ' cores=' + diagnosticText(navigator.hardwareConcurrency, 12) + ' memory=' + diagnosticText(navigator.deviceMemory, 12));
    env.push('connection: ' + diagnosticConnection());
    env.push('CSS grid=' + diagnosticSupports('display', 'grid') + ' flex=' + diagnosticSupports('display', 'flex') + ' transform=' + diagnosticSupports('transform', 'scale(1)') + ' svg=' + diagnosticBool(!!document.createElementNS));
    env.push('WebGL=' + diagnosticBool(webgl.available) + ' vendor=' + webgl.vendor);
    env.push('renderer=' + webgl.renderer);
    env.push('GL version=' + webgl.version + ' shading=' + webgl.shading + (webgl.error ? ' error=' + webgl.error : ''));
    env.push('serviceWorker=' + diagnosticBool('serviceWorker' in navigator) + ' controller=' + diagnosticBool(!!(navigator.serviceWorker && navigator.serviceWorker.controller)) + ' storage=' + diagnosticBool(diagnosticStorageAvailable()));
    env.push('dashboard=' + currentDashboard + ' root=' + (root ? diagnosticToken(root) : 'нет') + ' rootRect=' + (rootRect ? diagnosticRound(rootRect.left) + ',' + diagnosticRound(rootRect.top) + ' ' + diagnosticRound(rootRect.width) + 'x' + diagnosticRound(rootRect.height) : '—'));
    env.push('glucose: points=' + (latestData && latestData.points && latestData.points.length || 0) + ' current=' + (latestData && latestData.current && latestData.current.value !== null && typeof latestData.current.value !== 'undefined' ? latestData.current.value : '—') + ' ageMs=' + (latestData ? glucoseAgeMs(latestData) : '—') + ' period=' + selectedHours + 'h');
    env.push('poll: inFlight=' + diagnosticBool(glucoseRequestInFlight) + ' failures=' + glucoseConsecutiveFailures + ' lastRequest=' + diagnosticText(glucoseLastRequestAt, 20) + ' updated=' + diagnosticText(updatedLabel && updatedLabel.textContent, 60));
    layout.push('ОБЪЕКТЫ · каждый видимый id/class · x,y,w,h=экранные пиксели; d=глубина; p=родитель');
    layout.push('objects=' + items.items.length + ' groups=' + groups.length + ' hidden=' + items.hidden + ' root=' + (root ? diagnosticPath(root, root) : '—'));
    if (items.hiddenItems && items.hiddenItems.length) layout.push('hidden: ' + items.hiddenItems.join(', '));
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i], item = group.item;
      var extra = '';
      if (item.overflow !== 'visible') extra += ' ov=' + item.overflow;
      if (item.z !== 'auto') extra += ' z=' + item.z;
      if (item.transform !== 'none') extra += ' tr=' + (item.depth < 2 ? item.transform : 'Y');
      if (item.depth < 2) extra += ' off=' + item.offset + ' scr=' + item.scroll;
      var range = group.first === group.last ? '[' + group.first + ']' : '[' + group.first + '-' + group.last + ']';
      var box = group.minX + ',' + group.minY + ' ' + diagnosticRound(group.maxX - group.minX) + 'x' + diagnosticRound(group.maxY - group.minY);
      var size = group.sameSize ? group.firstItem.w + 'x' + group.firstItem.h : 'var';
      var repeat = group.count > 1 ? ' ×' + group.count : '';
      var samples = group.count > 1 ? ' first=' + group.firstItem.x + ',' + group.firstItem.y + ' last=' + group.lastItem.x + ',' + group.lastItem.y : '';
      layout.push(range + ' d' + item.depth + ' ' + diagnosticText(item.token.replace(/\.card\./g, '.').replace(/\.card$/g, '').replace('main.dashboard.dashboard-third', 'main.dashboard-third'), 70) + repeat + ' box=' + box + ' each=' + size + ' ' + item.display + '/' + item.position + ' p=' + item.parent + extra + samples);
    }
    return { environment: env.join('\n'), layout: layout.join('\n'), count: items.items.length };
  }
  function refreshDiagnosticOverlay() {
    if (!diagnosticsOverlay || diagnosticsOverlay.style.display === 'none') return;
    var diagnosticViewport = getViewportBox();
    if (diagnosticsLayout) {
      diagnosticsLayout.style.fontSize = diagnosticViewport.width < 900 ? '8px' : '10px';
      diagnosticsLayout.style.lineHeight = diagnosticViewport.width < 900 ? '1.02' : '1.08';
    }
    var snapshot = buildDiagnosticSnapshot();
    diagnosticsEnvironment.textContent = snapshot.environment;
    diagnosticsLayout.textContent = snapshot.layout;
  }
  function closeDiagnosticOverlay() {
    if (!diagnosticsOverlay) return;
    diagnosticsOverlay.style.display = 'none';
    recordClientEvent('diagnostics-close', {});
  }
  function openDiagnosticOverlay() {
    if (!diagnosticsOverlay) {
      var overlay = document.createElement('div'), panel = document.createElement('div'), header = document.createElement('div');
      var title = document.createElement('strong'), close = document.createElement('button'), hint = document.createElement('span');
      var grid = document.createElement('div'), env = document.createElement('pre'), layout = document.createElement('pre');
      overlay.className = 'diagnostic-overlay';
      overlay.style.position = 'fixed'; overlay.style.left = '0'; overlay.style.top = '0'; overlay.style.right = '0'; overlay.style.bottom = '0';
      overlay.style.zIndex = '2147483647'; overlay.style.backgroundColor = 'rgba(0,0,0,.84)'; overlay.style.color = '#fff';
      overlay.style.fontFamily = 'Arial,Helvetica,sans-serif'; overlay.style.fontSize = '12px'; overlay.style.lineHeight = '1.2';
      overlay.style.overflow = 'hidden'; overlay.style.boxSizing = 'border-box';
      panel.className = 'diagnostic-panel';
      panel.style.position = 'absolute'; panel.style.left = '8px'; panel.style.right = '8px'; panel.style.top = '8px'; panel.style.bottom = '8px';
      panel.style.backgroundColor = '#101a27'; panel.style.border = '2px solid #e8f4ff'; panel.style.borderRadius = '12px'; panel.style.boxSizing = 'border-box'; panel.style.overflow = 'hidden';
      header.style.height = '38px'; header.style.padding = '7px 8px 4px'; header.style.boxSizing = 'border-box'; header.style.borderBottom = '1px solid #55718c'; header.style.whiteSpace = 'nowrap';
      title.textContent = 'ДИАГНОСТИКА ЭКРАНА'; title.style.fontSize = '15px'; title.style.color = '#fff'; title.style.letterSpacing = '.3px';
      hint.textContent = '  ·  сфотографируйте этот экран'; hint.style.color = '#b7d5eb'; hint.style.fontSize = '11px';
      close.type = 'button'; close.textContent = 'ЗАКРЫТЬ'; close.style.cssFloat = 'right'; close.style.fontSize = '11px'; close.style.fontWeight = 'bold'; close.style.color = '#101a27'; close.style.backgroundColor = '#d7efff'; close.style.border = '1px solid #fff'; close.style.borderRadius = '5px'; close.style.padding = '4px 8px';
      close.onclick = function (event) { if (event && event.stopPropagation) event.stopPropagation(); closeDiagnosticOverlay(); };
      header.appendChild(title); header.appendChild(hint); header.appendChild(close);
      grid.style.position = 'absolute'; grid.style.left = '8px'; grid.style.right = '8px'; grid.style.top = '43px'; grid.style.bottom = '8px'; grid.style.display = 'table'; grid.style.width = 'calc(100% - 16px)'; grid.style.tableLayout = 'fixed';
      env.style.display = 'table-cell'; env.style.width = '42%'; env.style.height = '100%'; env.style.padding = '6px 8px 4px 2px'; env.style.boxSizing = 'border-box'; env.style.verticalAlign = 'top'; env.style.overflow = 'hidden'; env.style.whiteSpace = 'pre-wrap'; env.style.wordWrap = 'break-word'; env.style.fontFamily = 'Menlo,Consolas,monospace'; env.style.fontSize = '10px'; env.style.lineHeight = '1.16'; env.style.color = '#fff'; env.style.margin = '0';
      layout.style.display = 'table-cell'; layout.style.width = '58%'; layout.style.height = '100%'; layout.style.padding = '6px 2px 4px 8px'; layout.style.boxSizing = 'border-box'; layout.style.verticalAlign = 'top'; layout.style.overflow = 'hidden'; layout.style.whiteSpace = 'pre-wrap'; layout.style.wordWrap = 'break-word'; layout.style.fontFamily = 'Menlo,Consolas,monospace'; layout.style.fontSize = '10px'; layout.style.lineHeight = '1.08'; layout.style.color = '#eaf7ff'; layout.style.margin = '0';
      grid.appendChild(env); grid.appendChild(layout); panel.appendChild(header); panel.appendChild(grid); overlay.appendChild(panel); document.body.appendChild(overlay);
      overlay.onclick = function (event) { if (event && event.target === overlay) closeDiagnosticOverlay(); };
      diagnosticsOverlay = overlay; diagnosticsEnvironment = env; diagnosticsLayout = layout;
    }
    diagnosticsOverlay.style.display = 'block';
    refreshDiagnosticOverlay();
    recordClientEvent('diagnostics-open', { layoutCount: diagnosticsLayout ? diagnosticsLayout.textContent.split('\n').length : 0, viewport: getViewportBox() });
    queueClientLogFlush(0);
  }
  function toggleDiagnosticOverlay(event) {
    var now = new Date().getTime();
    if (event && event.type === 'touchend') diagnosticsLastTouchAt = now;
    if (event && event.type === 'click' && now - diagnosticsLastTouchAt < 700) return;
    if (event && event.preventDefault) event.preventDefault();
    if (diagnosticsOverlay && diagnosticsOverlay.style.display !== 'none') closeDiagnosticOverlay();
    else openDiagnosticOverlay();
  }
  function setupWeatherDiagnostics() {
    var card = dashboardThird && dashboardThird.querySelector ? dashboardThird.querySelector('.weather-card') : null;
    if (!card || !card.addEventListener) return;
    card.setAttribute('role', 'button'); card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', 'Погода. Нажмите для диагностики экрана');
    card.setAttribute('data-diagnostics-trigger', 'weather');
    card.addEventListener('touchend', toggleDiagnosticOverlay, false);
    card.addEventListener('click', toggleDiagnosticOverlay, false);
    card.addEventListener('keydown', function (event) {
      var key = event && (event.key || event.keyCode);
      if (key === 'Enter' || key === ' ' || key === 13 || key === 32) toggleDiagnosticOverlay(event);
    }, false);
    window.addEventListener('resize', refreshDiagnosticOverlay, false);
    window.addEventListener('orientationchange', refreshDiagnosticOverlay, false);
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
  function queueClientLogFlush(delay) {
    if (clientLogDebounceTimer) return;
    var wait = Number(delay);
    if (!isFinite(wait) || wait < 0) wait = 30000;
    clientLogDebounceTimer = window.setTimeout(function () {
      clientLogDebounceTimer = null;
      flushClientLogs();
    }, wait);
  }
  function startClientDiagnostics() {
    recordClientEvent('session-start', {});
    flushClientLogs();
    clientLogFlushTimer = window.setInterval(flushClientLogs, 60 * 60 * 1000);
    window.setInterval(function () { recordClientEvent('layout-sample', {}); }, 5 * 60 * 1000);
    window.addEventListener('pagehide', flushClientLogs);
    window.addEventListener('beforeunload', flushClientLogs);
  }

  function recordGlucoseResponse(data) {
    var now = new Date().getTime();
    var latestTime = data && Number(data.latestTime);
    var ageMs = isFinite(latestTime) && latestTime > 0 ? Math.max(0, now - latestTime) : null;
    var pointCount = data && Array.isArray(data.points) ? data.points.length : 0;
    recordClientEvent('glucose-response', {
      ok: !!data,
      hasCurrent: !!(data && data.current && glucoseNumber(data.current.value) !== null),
      pointCount: pointCount,
      latestAgeMs: ageMs,
      stale: !!(data && data.stale),
      refreshError: !!(data && data.refreshError),
      transportOk: data ? data.transportOk !== false : false,
      noData: !!(data && data.noData),
      pollPhase: data && data.pollPhase || '',
      nextPollMs: data && isFinite(Number(data.nextPollMs)) ? Number(data.nextPollMs) : null,
      serverClockOffsetMs: data && isFinite(Number(data.serverNow)) ? now - Number(data.serverNow) : null,
      online: navigator.onLine !== false,
      visibility: document.visibilityState || (document.hidden ? 'hidden' : 'visible'),
      layout: collectLayoutSnapshot()
    });
    /* Keep normal poll responses in the hourly batch. Immediate writes here
       made every five-minute glucose refresh consume a KV record. */
  }

  function setupThirdDashboard() {
    if (!dashboardFirst || !dashboardThird || thirdReady) return;
    /* With one live dashboard the two references intentionally point at the
       same node.  Reassigning innerHTML to itself would reparse the complete
       SVG/chart tree on old iPads for no benefit, so only clone when a second
       source dashboard really exists. */
    if (dashboardFirst !== dashboardThird) dashboardThird.innerHTML = dashboardFirst.innerHTML;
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
  setupWeatherDiagnostics();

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
    var usedVisualViewport = false;
    /* Safari's layout viewport can briefly retain the previous orientation.
       Prefer VisualViewport when available; it describes the area actually
       painted below the browser chrome and avoids trusting a stale media query. */
    try {
      /* Do not use VisualViewport for old iPad Safari.  On those devices it
         reports the zoomed CSS viewport (often ~430px wide) instead of the
         physical tablet canvas, which put the whole dashboard in the corner. */
      if (!oldIosSafari && window.visualViewport && window.visualViewport.width && window.visualViewport.height) {
        vw = Math.round(window.visualViewport.width);
        vh = Math.round(window.visualViewport.height);
        usedVisualViewport = true;
      }
    } catch (e0) {}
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
    /* Only use the old orientation hint to repair a stale layout viewport.
       Do not let a stale matchMedia result turn a real phone portrait into a
       landscape canvas (the failure shown in the iPhone screenshot). */
    if (!usedVisualViewport && landscapeHint && vw < vh) { var swap = vw; vw = vh; vh = swap; }

    /* A few iPad Safari builds expose a narrow, zoomed layout viewport even
       with width=device-width.  Use the oriented screen canvas only when the
       reported viewport is clearly scaled down; normal Safari and phones keep
       their actual viewport dimensions. */
    if (oldIosSafari || touchAppleDevice) {
      var screenW = 0, screenH = 0, screenLandscape = false;
      try {
        screenW = Math.round(window.screen && window.screen.width || 0);
        screenH = Math.round(window.screen && window.screen.height || 0);
      } catch (e3) {}
      if (screenW >= 600 && screenH >= 400) {
        screenLandscape = landscapeHint || vw > vh;
        if (screenLandscape && screenW < screenH) { var screenSwap = screenW; screenW = screenH; screenH = screenSwap; }
        if (!screenLandscape && screenW > screenH) { var screenSwap2 = screenW; screenW = screenH; screenH = screenSwap2; }
        var widthScale = screenW / Math.max(1, vw);
        var heightScale = screenH / Math.max(1, vh);
        if (widthScale > 1.25) {
          vw = screenW;
          if (heightScale > 1.25) vh = screenH;
        }
      }
    }
    return { width: vw, height: vh, landscape: vw > vh };
  }

  /* Keep every SVG clock face geometrically circular.  Older iPad Safari can
     shrink a flex item on one axis after the viewport is restored, leaving a
     visibly oval ring even though the SVG viewBox is square.  Size the face
     from the actual card's smaller dimension after layout, then apply the
     same pixel size to the SVG itself. */
  function lockClockGeometry(scale, viewport) {
    var clocks = document.querySelectorAll('.clock, .second-clock-face'), ratio = scale || 1, i, node, card, rect, size, svg, isSecond;
    for (i = 0; i < clocks.length; i++) {
      node = clocks[i];
      if (!node || !node.getBoundingClientRect) continue;
      card = node.parentNode;
      while (card && card !== document.body && String(card.className || '').indexOf('clock-card') < 0 && String(card.className || '').indexOf('second-clock') < 0) card = card.parentNode;
      if (!card || !card.getBoundingClientRect) continue;
      rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      isSecond = String(node.className || '').indexOf('second-clock-face') >= 0;
      /* Use almost all of the card's smaller dimension.  The previous 20px
         inset plus the 340px landscape cap left a visibly small dial on iPad
         even though the card still had empty space around it. */
      size = Math.floor(Math.min(rect.width / ratio - (isSecond ? 20 : 8), rect.height / ratio - (isSecond ? 20 : 8), isSecond ? 620 : (viewport && viewport.landscape ? 390 : 410)));
      if (size < (isSecond ? 120 : 80)) continue;
      node.style.setProperty('box-sizing', 'border-box', 'important');
      node.style.setProperty('width', size + 'px', 'important');
      node.style.setProperty('height', size + 'px', 'important');
      node.style.setProperty('min-width', size + 'px', 'important');
      node.style.setProperty('min-height', size + 'px', 'important');
      node.style.setProperty('max-width', size + 'px', 'important');
      node.style.setProperty('max-height', size + 'px', 'important');
      node.style.setProperty('flex', '0 0 ' + size + 'px', 'important');
      node.style.setProperty('margin-left', 'auto', 'important');
      node.style.setProperty('margin-right', 'auto', 'important');
      svg = node.querySelector ? node.querySelector('.clock-svg') : null;
      if (svg) {
        svg.style.setProperty('display', 'block', 'important');
        svg.style.setProperty('width', size + 'px', 'important');
        svg.style.setProperty('height', size + 'px', 'important');
      }
    }
  }

  /* iOS 5–10 Safari is happiest with one plain pixel canvas.  The previous
     fallback returned before assigning an orientation, so the cards stayed in
     the first-paint block flow: clock, weather, date, and only then glucose.
     That was safe from a blank page but unusable in landscape.  Keep the
     conservative engine (no Grid, no viewport-unit math, and no transform on
     the canvas itself) and place the four cards with explicit coordinates.
     Small child transforms are used only for centering text stacks. */
  function legacySet(node, property, value) {
    if (!node || !node.style) return;
    try { node.style.setProperty(property, String(value), 'important'); }
    catch (e) { node.style[property] = String(value); }
  }
  function fitLegacySafariViewport(viewport) {
    var dashboard = document.querySelector('.dashboard'), third = dashboardThird || dashboard;
    if (!dashboard || !third) return;
    var vw = Math.max(320, Math.round(viewport.width || window.innerWidth || 320));
    var vh = Math.max(320, Math.round(viewport.height || window.innerHeight || 320));
    var landscape = vw > vh, pad = landscape ? 8 : 10, gap = 8;
    var contentW = Math.max(280, vw - pad * 2), contentH = Math.max(280, vh - pad * 2);
    var weatherCard = third.querySelector('.weather-card');
    var clockCard = third.querySelector('.clock-card');
    var dateCard = third.querySelector('.date-card');
    var glucose = third.querySelector('.glucose');
    var weatherW, weatherH, dateH, clockW, clockH, glucoseW, glucoseH, glucoseY;

    legacySet(document.documentElement, 'width', '100%');
    legacySet(document.documentElement, 'height', vh + 'px');
    legacySet(document.body, 'width', '100%');
    legacySet(document.body, 'height', vh + 'px');
    legacySet(document.body, 'min-height', vh + 'px');
    legacySet(document.body, 'overflow', 'hidden');
    legacySet(dashboard, 'display', 'block');
    legacySet(dashboard, 'position', 'relative');
    legacySet(dashboard, 'left', '0px');
    legacySet(dashboard, 'top', '0px');
    legacySet(dashboard, 'width', vw + 'px');
    legacySet(dashboard, 'height', vh + 'px');
    legacySet(dashboard, 'min-height', vh + 'px');
    legacySet(dashboard, 'margin', '0');
    legacySet(dashboard, 'padding', '0');
    legacySet(dashboard, 'overflow', 'hidden');
    legacySet(dashboard, 'transform', 'none');
    legacySet(dashboard, '-webkit-transform', 'none');
    third.setAttribute('data-orientation', landscape ? 'landscape' : 'portrait');
    third.setAttribute('data-layout', landscape && (vw / Math.max(1, vh) < 1.42) ? 'compact' : 'roomy');
    third.setAttribute('data-legacy-layout', 'true');

    function place(card, left, top, width, height, padding) {
      if (!card) return;
      legacySet(card, 'position', 'absolute'); legacySet(card, 'left', left + 'px');
      legacySet(card, 'right', 'auto'); legacySet(card, 'top', top + 'px');
      legacySet(card, 'bottom', 'auto'); legacySet(card, 'width', width + 'px');
      legacySet(card, 'height', height + 'px'); legacySet(card, 'min-width', '0');
      legacySet(card, 'min-height', '0'); legacySet(card, 'margin', '0');
      legacySet(card, 'padding', padding + 'px'); legacySet(card, 'display', 'block');
      legacySet(card, 'float', 'none'); legacySet(card, 'box-sizing', 'border-box');
      legacySet(card, 'overflow', 'hidden');
    }

    if (landscape) {
      var upperH = Math.max(250, Math.round(vh * .58));
      upperH = Math.min(upperH, Math.max(220, vh - 150));
      weatherW = Math.round((contentW - gap) * .52);
      clockW = contentW - gap - weatherW;
      weatherH = Math.max(132, Math.round(upperH * .56));
      dateH = Math.max(86, upperH - weatherH - gap);
      glucoseY = pad + upperH + gap;
      glucoseW = contentW;
      glucoseH = Math.max(120, vh - glucoseY - pad);
      place(weatherCard, pad, pad, weatherW, weatherH, 12);
      place(dateCard, pad, pad + weatherH + gap, weatherW, dateH, 10);
      place(clockCard, pad + weatherW + gap, pad, clockW, upperH, 12);
      place(glucose, pad, glucoseY, glucoseW, glucoseH, 10);
    } else {
      weatherW = contentW; clockW = contentW; weatherH = Math.max(132, Math.round(contentH * .21));
      dateH = Math.max(88, Math.round(contentH * .13));
      clockH = Math.max(220, Math.round(contentH * .37));
      glucoseY = pad + weatherH + gap + dateH + gap + clockH + gap;
      glucoseW = contentW; glucoseH = Math.max(170, vh - glucoseY - pad);
      place(weatherCard, pad, pad, weatherW, weatherH, 12);
      place(dateCard, pad, pad + weatherH + gap, contentW, dateH, 10);
      place(clockCard, pad, pad + weatherH + gap + dateH + gap, contentW, clockH, 12);
      place(glucose, pad, glucoseY, glucoseW, glucoseH, 10);
    }

    function styleWeather(card, width, height) {
      if (!card) return;
      var head = card.querySelector('.weather-head'), first = head && head.querySelector('div:first-child');
      var icon = card.querySelector('.weather-icon'), meta = card.querySelector('.weather-meta');
      if (head) { legacySet(head, 'display', 'block'); legacySet(head, 'position', 'relative'); legacySet(head, 'height', Math.max(80, height - 70) + 'px'); legacySet(head, 'min-height', '0'); }
      /* Give the temperature a deliberate inset.  The old layout used the
         card edge as its anchor, which made the degree mark look glued to the
         corner and put the weather icon under the number. */
      if (first) { legacySet(first, 'position', 'absolute'); legacySet(first, 'left', '20px'); legacySet(first, 'top', '16px'); legacySet(first, 'width', '43%'); legacySet(first, 'display', 'block'); }
      var temp = card.querySelector('.temperature');
      if (temp) { legacySet(temp, 'margin-top', '0'); legacySet(temp, 'font-size', Math.max(42, Math.min(70, Math.round(height * .28))) + 'px'); legacySet(temp, 'line-height', '.9'); legacySet(temp, 'white-space', 'nowrap'); }
      var cond = card.querySelector('.condition');
      if (cond) { legacySet(cond, 'margin-top', '5px'); legacySet(cond, 'font-size', '14px'); legacySet(cond, 'white-space', 'nowrap'); }
      if (icon) { legacySet(icon, 'position', 'absolute'); legacySet(icon, 'float', 'none'); legacySet(icon, 'left', '22px'); legacySet(icon, 'right', 'auto'); legacySet(icon, 'top', 'auto'); legacySet(icon, 'bottom', '-42px'); legacySet(icon, 'width', '116px'); legacySet(icon, 'height', '88px'); legacySet(icon, 'transform', 'none'); legacySet(icon, '-webkit-transform', 'none'); }
      if (meta) {
        /* Reserve the right half for a true two-column stack: labels end at a
           shared vertical guide and values all start at the same guide. */
        legacySet(meta, 'position', 'absolute'); legacySet(meta, 'left', Math.round(width * .47) + 'px');
        legacySet(meta, 'right', '12px'); legacySet(meta, 'top', '50%');
        legacySet(meta, 'bottom', 'auto'); legacySet(meta, 'display', 'block'); legacySet(meta, 'width', 'auto');
        legacySet(meta, 'margin', '0'); legacySet(meta, 'padding', '0'); legacySet(meta, 'border', '0');
        /* Center the complete three-row stack around the card midpoint.  The
           previous legacy pass set top:50% and then cancelled the transform,
           leaving the whole column below center on iOS 9 Safari. */
        legacySet(meta, 'transform', 'translateY(-50%)'); legacySet(meta, '-webkit-transform', 'translateY(-50%)');
        var metas = meta.getElementsByTagName('div'), k, small, strong;
        for (k = 0; k < metas.length; k++) {
          legacySet(metas[k], 'display', 'block'); legacySet(metas[k], 'width', '100%'); legacySet(metas[k], 'margin', k === metas.length - 1 ? '0' : '0 0 12px');
          /* Reset the modern grid's opposing text alignment. On old Safari
             that rule leaves the label at the far right and its value at the
             far left. Keep each fact as one readable label/value row. */
          small = metas[k].getElementsByTagName('small')[0];
          strong = metas[k].getElementsByTagName('strong')[0];
          if (small) { legacySet(small, 'display', 'inline-block'); legacySet(small, 'width', '55%'); legacySet(small, 'font-size', '15px'); legacySet(small, 'line-height', '1.2'); legacySet(small, 'text-align', 'right'); legacySet(small, 'vertical-align', 'middle'); legacySet(small, 'white-space', 'nowrap'); }
          if (strong) { legacySet(strong, 'display', 'inline-block'); legacySet(strong, 'width', '45%'); legacySet(strong, 'padding-left', '8px'); legacySet(strong, 'box-sizing', 'border-box'); legacySet(strong, 'font-size', '21px'); legacySet(strong, 'line-height', '1.2'); legacySet(strong, 'text-align', 'left'); legacySet(strong, 'vertical-align', 'middle'); legacySet(strong, 'white-space', 'nowrap'); }
        }
      }
    }
    styleWeather(weatherCard, weatherW, weatherH);

    if (dateCard) {
      var copy = dateCard.querySelector('.date-copy'), dateStrong = copy && copy.querySelector('strong'), week = copy && copy.querySelector('.week');
      if (copy) { legacySet(copy, 'display', 'block'); legacySet(copy, 'width', '100%'); legacySet(copy, 'margin', '0'); legacySet(copy, 'text-align', 'center'); }
      if (dateStrong) { legacySet(dateStrong, 'display', 'block'); legacySet(dateStrong, 'font-size', Math.max(24, Math.min(44, Math.round(dateH * .34))) + 'px'); legacySet(dateStrong, 'line-height', '1'); legacySet(dateStrong, 'white-space', 'nowrap'); }
      if (week) {
        legacySet(week, 'display', 'block'); legacySet(week, 'width', '100%'); legacySet(week, 'margin-top', '10px'); legacySet(week, 'text-align', 'center'); legacySet(week, 'white-space', 'nowrap');
        var days = week.getElementsByTagName('span'), d;
        for (d = 0; d < days.length; d++) { legacySet(days[d], 'display', 'inline-block'); legacySet(days[d], 'width', '13%'); legacySet(days[d], 'min-width', '0'); legacySet(days[d], 'margin', '0'); legacySet(days[d], 'padding', '5px 0'); legacySet(days[d], 'font-size', '15px'); legacySet(days[d], 'line-height', '1.1'); legacySet(days[d], 'box-sizing', 'border-box'); }
      }
      /* Center the date and weekday row as one group, not as two unrelated
         baselines.  Measure after the font sizes are applied so the same
         rule works for both 4:3 iPads and smaller portrait screens. */
      if (copy) {
        var titleHeight = dateStrong && dateStrong.offsetHeight ? dateStrong.offsetHeight : 30;
        var weekHeight = week && week.offsetHeight ? week.offsetHeight : 24;
        var groupHeight = titleHeight + (week ? 10 : 0) + (week ? weekHeight : 0);
        var innerDateHeight = Math.max(40, dateH - 20);
        legacySet(copy, 'margin', Math.max(4, Math.round((innerDateHeight - groupHeight) / 2)) + 'px 0 0');
      }
    }

    if (clockCard) {
      var clockContent = clockCard.querySelector('.clock-content'), face = clockCard.querySelector('.clock'), svg = face && face.querySelector('.clock-svg');
      var clockSize = Math.max(120, Math.floor(Math.min(clockW - 26, clockH - 26)));
      if (!landscape) clockSize = Math.max(150, Math.floor(Math.min(clockW - 26, clockH - 26)));
      if (clockContent) { legacySet(clockContent, 'display', 'block'); legacySet(clockContent, 'height', '100%'); legacySet(clockContent, 'text-align', 'center'); }
      if (face) { legacySet(face, 'display', 'block'); legacySet(face, 'position', 'relative'); legacySet(face, 'width', clockSize + 'px'); legacySet(face, 'height', clockSize + 'px'); legacySet(face, 'margin', Math.max(0, Math.floor((clockH - clockSize) / 2)) + 'px auto 0'); legacySet(face, 'flex', 'none'); }
      if (svg) { legacySet(svg, 'display', 'block'); legacySet(svg, 'width', clockSize + 'px'); legacySet(svg, 'height', clockSize + 'px'); }
    }

    if (glucose) {
      var chartWrap = glucose.querySelector('.chart-wrap'), chartTitle = glucose.querySelector('.chart-title'), chartPlot = glucose.querySelector('.chart-plot'), yAxis = glucose.querySelector('.chart-y-axis'), chart = glucose.querySelector('.chart'), times = glucose.querySelector('.times'), copy2 = glucose.querySelector('.glucose-copy'), row = glucose.querySelector('.reading-row');
      var valueW = Math.min(190, Math.max(150, Math.round(glucoseW * .25))), chartW = Math.max(150, glucoseW - valueW - 32), chartH = Math.max(90, glucoseH - 40);
      if (chartTitle) legacySet(chartTitle, 'display', 'none');
      if (chartWrap) { legacySet(chartWrap, 'position', 'absolute'); legacySet(chartWrap, 'left', '10px'); legacySet(chartWrap, 'top', '10px'); legacySet(chartWrap, 'width', chartW + 'px'); legacySet(chartWrap, 'height', (glucoseH - 20) + 'px'); legacySet(chartWrap, 'margin', '0'); legacySet(chartWrap, 'padding', '0'); legacySet(chartWrap, 'display', 'block'); legacySet(chartWrap, 'overflow', 'hidden'); }
      if (chartPlot) { legacySet(chartPlot, 'position', 'relative'); legacySet(chartPlot, 'left', '0'); legacySet(chartPlot, 'top', '0'); legacySet(chartPlot, 'width', chartW + 'px'); legacySet(chartPlot, 'height', chartH + 'px'); legacySet(chartPlot, 'display', 'block'); legacySet(chartPlot, 'overflow', 'hidden'); }
      if (yAxis) { legacySet(yAxis, 'position', 'absolute'); legacySet(yAxis, 'left', '0'); legacySet(yAxis, 'top', '0'); legacySet(yAxis, 'width', '42px'); legacySet(yAxis, 'height', chartH + 'px'); legacySet(yAxis, 'display', 'block'); }
      if (chart) { legacySet(chart, 'position', 'absolute'); legacySet(chart, 'left', '42px'); legacySet(chart, 'top', '0'); legacySet(chart, 'width', Math.max(100, chartW - 42) + 'px'); legacySet(chart, 'height', chartH + 'px'); legacySet(chart, 'display', 'block'); legacySet(chart, 'max-width', 'none'); legacySet(chart, 'max-height', 'none'); }
      if (times) { legacySet(times, 'position', 'absolute'); legacySet(times, 'left', '42px'); legacySet(times, 'right', '0'); legacySet(times, 'bottom', '0'); legacySet(times, 'width', 'auto'); legacySet(times, 'height', '18px'); legacySet(times, 'display', 'block'); }
      if (copy2) { legacySet(copy2, 'position', 'absolute'); legacySet(copy2, 'left', (glucoseW - valueW - 10) + 'px'); legacySet(copy2, 'right', '10px'); legacySet(copy2, 'top', '0'); legacySet(copy2, 'bottom', '0'); legacySet(copy2, 'width', valueW + 'px'); legacySet(copy2, 'min-width', '0'); legacySet(copy2, 'display', 'block'); legacySet(copy2, 'padding', '0'); legacySet(copy2, 'text-align', 'center'); }
      var refresh = glucose.querySelector('.refresh-label'), reading = glucose.querySelector('.reading-row'), readingValue = glucose.querySelector('.reading-row strong'), trend = glucose.querySelector('.trend');
      if (refresh) { legacySet(refresh, 'position', 'absolute'); legacySet(refresh, 'top', '4px'); legacySet(refresh, 'right', '0'); legacySet(refresh, 'display', 'block'); }
       if (reading) {
         /* Center the actual value+trend row, not an estimated 128px band.
            Measuring by percentage lets old Safari keep the group centered
            when the font or the STOP/arrow state changes its height. */
         legacySet(reading, 'position', 'absolute'); legacySet(reading, 'left', '0'); legacySet(reading, 'right', '0'); legacySet(reading, 'top', '50%');
         legacySet(reading, 'height', 'auto'); legacySet(reading, 'display', 'block'); legacySet(reading, 'text-align', 'center'); legacySet(reading, 'white-space', 'normal');
         legacySet(reading, 'transform', 'translateY(-50%)'); legacySet(reading, '-webkit-transform', 'translateY(-50%)');
       }
      if (readingValue) { legacySet(readingValue, 'display', 'block'); legacySet(readingValue, 'width', '100%'); legacySet(readingValue, 'text-align', 'center'); legacySet(readingValue, 'font-size', Math.max(42, Math.min(78, Math.round(valueW * .42))) + 'px'); legacySet(readingValue, 'line-height', '.86'); }
      if (trend) { legacySet(trend, 'display', 'block'); legacySet(trend, 'vertical-align', 'middle'); legacySet(trend, 'width', '50px'); legacySet(trend, 'height', '50px'); legacySet(trend, 'line-height', '50px'); legacySet(trend, 'margin', '8px auto 0'); }
      var periods = glucose.querySelector('.periods');
      if (periods) legacySet(periods, 'display', 'none');
    }
    lockClockGeometry(1, viewport);
    recordClientEvent('legacy-viewport-fit', { width: vw, height: vh, orientation: landscape ? 'landscape' : 'portrait' });
  }

  function fitViewport() {
    var dashboard = document.querySelector('.dashboard');
    var viewport = getViewportBox(), vw = viewport.width, vh = viewport.height;
    if (!dashboard || !vw || !vh) return;
    /* Use the conservative pixel canvas for true old Safari and for an iPad
       whose desktop-style user agent cannot actually lay out Grid. */
    if (oldIosSafari || (touchAppleDevice && !gridSupported && Math.max(vw, vh) >= 700)) {
      fitLegacySafariViewport(viewport);
      return;
    }
    var landscape = viewport.landscape, baseW = landscape ? 800 : 430;
    /* Some iPads expose a desktop-style Safari user agent and report partial
       CSS Grid support.  That combination used to leave the glucose card in
       the first grid track, where it could cover the weather/clock cards.
       Treat touch iPads as the deterministic legacy canvas in landscape. */
    var legacyLayout = oldIosSafari || !gridSupported || touchAppleDevice;
    var legacyLandscape = landscape && legacyLayout;
    var legacyPortrait = !landscape && legacyLayout;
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
    if (third) {
      third.setAttribute('data-orientation', landscape ? 'landscape' : 'portrait');
      third.setAttribute('data-layout', compactLandscape ? 'compact' : 'roomy');
      third.setAttribute('data-legacy-layout', legacyLayout ? 'true' : 'false');
      third.style.setProperty('width', baseW + 'px', 'important');
      third.style.setProperty('height', baseH + 'px', 'important');
      if (legacyLayout) {
        /* legacy.css deliberately disables transforms for its old block-flow
           fallback.  The dedicated canvas needs the opposite: one explicit
           scale, otherwise an 800px scene sits in the corner of a 1024px iPad
           and leaves the rest of the screen empty. */
        third.style.setProperty('position', 'absolute', 'important');
        third.style.setProperty('left', dashboard.style.left, 'important');
        third.style.setProperty('top', dashboard.style.top, 'important');
        third.style.setProperty('margin', '0', 'important');
        third.style.setProperty('padding', '0', 'important');
        third.style.setProperty('webkitTransform', transform, 'important');
        third.style.setProperty('-webkit-transform', transform, 'important');
        third.style.setProperty('transform', transform, 'important');
      } else {
        third.style.left = dashboard.style.left; third.style.top = dashboard.style.top;
        third.style.webkitTransform = transform; third.style.transform = transform;
      }
    }
    /* Keep the landscape composition deterministic even when a cached or old
       Safari stylesheet contains a previous grid-area override. Inline grid
       placement is intentional here: it only affects dashboard 3 and leaves
       the other layouts untouched. */
    if (third && (landscape || legacyPortrait)) {
      var clockCardPlacement = third.querySelector('.clock-card');
      var weatherCardPlacement = third.querySelector('.weather-card');
      var dateCardPlacement = third.querySelector('.date-card');
      var glucosePlacement = third.querySelector('.glucose');
      if (legacyLandscape || legacyPortrait) {
        /* Do not leave any grid-area behind: on partial Grid engines a stale
           grid-area can still affect an absolutely positioned item. */
        third.style.setProperty('position', 'relative', 'important');
        third.style.setProperty('display', 'block', 'important');
        third.style.setProperty('overflow', 'hidden', 'important');
        third.style.setProperty('box-sizing', 'border-box', 'important');
        var half = 'calc(50% - 6px)';
        function legacyCard(card, left, top, width, height) {
          if (!card) return;
          card.style.setProperty('position', 'absolute', 'important');
          card.style.setProperty('left', left, 'important');
          card.style.setProperty('right', 'auto', 'important');
          card.style.setProperty('top', top, 'important');
          card.style.setProperty('bottom', 'auto', 'important');
          card.style.setProperty('width', width, 'important');
          card.style.setProperty('height', height, 'important');
          card.style.setProperty('min-width', '0', 'important');
          card.style.setProperty('min-height', '0', 'important');
          card.style.setProperty('margin', '0', 'important');
          card.style.setProperty('float', 'none', 'important');
          card.style.setProperty('grid-area', 'auto', 'important');
          card.style.setProperty('box-sizing', 'border-box', 'important');
        }
        if (legacyPortrait) {
          legacyCard(weatherCardPlacement, '0', '0', '100%', 'calc(24% - 6px)');
          legacyCard(dateCardPlacement, '0', 'calc(24% + 6px)', '100%', 'calc(14% - 6px)');
          legacyCard(clockCardPlacement, '0', 'calc(38% + 12px)', '100%', 'calc(37% - 12px)');
          legacyCard(glucosePlacement, '0', 'auto', '100%', 'calc(25% - 6px)');
        } else {
          /* The weather card used to consume 43% of the canvas while the
             calendar got only 17%.  On the compact iPad canvas that made the
             cloud collide with the temperature and left the date unreadable.
             Keep the clock/glucose split intact, but give the date a real
             reading band: 34% weather + 26% date = the same 60% upper column. */
          legacyCard(weatherCardPlacement, '0', '0', half, 'calc(34% - 6px)');
          legacyCard(dateCardPlacement, '0', 'calc(34% + 6px)', half, 'calc(26% - 6px)');
          legacyCard(clockCardPlacement, 'auto', '0', half, 'calc(60% - 6px)');
          if (clockCardPlacement) clockCardPlacement.style.setProperty('right', '0', 'important');
          legacyCard(glucosePlacement, '0', 'auto', '100%', 'calc(40% - 6px)');
        }
        if (glucosePlacement) glucosePlacement.style.setProperty('bottom', '0', 'important');
        if (glucosePlacement) {
          glucosePlacement.style.setProperty('display', 'flex', 'important');
          glucosePlacement.style.setProperty('flex-direction', 'row', 'important');
          glucosePlacement.style.setProperty('overflow', 'hidden', 'important');
        }
      } else {
        if (clockCardPlacement) clockCardPlacement.style.setProperty('grid-area', '1 / 2 / span 2 / 3', 'important');
        if (weatherCardPlacement) weatherCardPlacement.style.setProperty('grid-area', '1 / 1 / 2 / 2', 'important');
        if (dateCardPlacement) dateCardPlacement.style.setProperty('grid-area', '2 / 1 / 3 / 2', 'important');
        if (glucosePlacement) glucosePlacement.style.setProperty('grid-area', '3 / 1 / 4 / 3', 'important');
      }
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
        var clockSize = Math.floor(Math.min(usableWidth + 16, usableHeight + 16, landscape ? 390 : 410));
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
    lockClockGeometry(scale, viewport);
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
  var lastClockMinute = '', lastCalendarDay = '';
  function updateClock() {
    var d = moscowDate(), h = d.getUTCHours(), m = d.getUTCMinutes(), s = d.getUTCSeconds();
    var minuteKey = h + ':' + m;
    if (minuteKey !== lastClockMinute) {
      hourHand.setAttribute('transform', 'rotate(' + ((h % 12) * 30 + m / 2) + ',120,120)');
      minuteHand.setAttribute('transform', 'rotate(' + (m * 6 + s / 10) + ',120,120)');
      if (hourHand2) { hourHand2.setAttribute('transform', 'rotate(' + ((h % 12) * 30 + m / 2) + ',120,120)'); minuteHand2.setAttribute('transform', 'rotate(' + (m * 6 + s / 10) + ',120,120)'); }
      if (hourHand3) { hourHand3.setAttribute('transform', 'rotate(' + ((h % 12) * 30 + m / 2) + ',120,120)'); minuteHand3.setAttribute('transform', 'rotate(' + (m * 6 + s / 10) + ',120,120)'); }
      lastClockMinute = minuteKey;
    }
    secondHand.setAttribute('transform', 'rotate(' + (s * 6) + ',120,120)');
    if (secondHand2) secondHand2.setAttribute('transform', 'rotate(' + (s * 6) + ',120,120)');
    if (secondHand3) secondHand3.setAttribute('transform', 'rotate(' + (s * 6) + ',120,120)');
    var months = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
    var calendarKey = d.getUTCFullYear() + '-' + d.getUTCMonth() + '-' + d.getUTCDate();
    if (calendarKey !== lastCalendarDay) {
      dateLabel.textContent = d.getUTCDate() + ' ' + months[d.getUTCMonth()];
      if (dateLabel2) dateLabel2.textContent = d.getUTCDate() + ' ' + months[d.getUTCMonth()];
      if (dateLabel3) dateLabel3.textContent = d.getUTCDate() + ' ' + months[d.getUTCMonth()];
      var day = d.getUTCDay(), days = document.querySelectorAll('#week span');
      for (var i = 0; i < days.length; i++) { var has = Number(days[i].getAttribute('data-day')) === day; days[i].className = has ? (days[i].className.indexOf('current') < 0 ? days[i].className + ' current' : days[i].className) : days[i].className.replace(' current', ''); }
      if (dashboardThird) { var days3 = dashboardThird.querySelectorAll('#week span'); for (var j = 0; j < days3.length; j++) { var has3 = Number(days3[j].getAttribute('data-day')) === day; days3[j].className = has3 ? (days3[j].className.indexOf('current') < 0 ? days3[j].className + ' current' : days3[j].className) : days3[j].className.replace(' current', ''); } }
      lastCalendarDay = calendarKey;
    }
  }
  function requestJson(path, done) {
    var endpoint = String(path || '').split('?')[0];
    var useLegacyTransport = legacyApiTransport && /^\/api\/(?:glucose|weather|version)$/.test(endpoint);
    var firstMethod = useLegacyTransport ? 'POST' : 'GET';
    function attempt(method, allowFallback) {
      var xhr = new XMLHttpRequest(), finished = false, startedAt = new Date().getTime();
      try {
        xhr.open(method, path, true);
        /* Avoid the custom cache header on old WebKit.  Glucose already has a
           cache-busting query; weather/version are refreshed by the server's
           no-store/short-cache policy and do not need a forbidden header. */
        if (!useLegacyTransport) xhr.setRequestHeader('Cache-Control', 'no-cache');
        xhr.timeout = useLegacyTransport ? 12000 : 15000;
      } catch (openError) {
        recordClientEvent('request', { endpoint: endpoint, method: method, ok: false, status: 0, durationMs: new Date().getTime() - startedAt, error: String(openError && openError.message || openError).slice(0, 80), online: navigator.onLine !== false });
        if (allowFallback) { window.setTimeout(function () { attempt('GET', false); }, 250); return; }
        done(openError);
        return;
      }
      function finish(err, value) {
        if (finished) return; finished = true;
        recordClientEvent('request', { endpoint: endpoint, method: method, ok: !err, status: xhr.status || 0, durationMs: new Date().getTime() - startedAt, error: err ? String(err.message || err).slice(0, 80) : '', online: navigator.onLine !== false, visibility: document.visibilityState || (document.hidden ? 'hidden' : 'visible') });
        if (err && allowFallback) { window.setTimeout(function () { attempt('GET', false); }, 250); return; }
        done(err, value);
      }
      xhr.onreadystatechange = function () { if (xhr.readyState === 4) { if (xhr.status >= 200 && xhr.status < 300) { try { finish(null, JSON.parse(xhr.responseText)); } catch (e) { finish(e); } } else finish(new Error('request failed')); } };
      xhr.ontimeout = function () { finish(new Error('request timeout')); };
      xhr.onerror = function () { finish(new Error('network error')); };
      xhr.onabort = function () { finish(new Error('request aborted')); };
      xhr.send(null);
    }
    attempt(firstMethod, useLegacyTransport);
  }
  function readStoredJson(key) {
    try { var raw = window.localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function writeStoredJson(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function glucoseNumber(value) {
    if (value === null || typeof value === 'undefined' || value === '') return null;
    var number = Number(value);
    return isFinite(number) ? number : null;
  }
  /* Some old iPad sessions receive a valid history payload while the worker is
     warming up and its `current` field is temporarily null.  The history is
     still authoritative: recover the newest numeric point before the UI
     decides that glucose is unavailable.  This also makes a cached response
     from an older API version usable after a deploy. */
  function newestGlucosePoint(data) {
    var points = data && data.points, newest = null, i, point, value, time;
    if (!points || typeof points.length !== 'number') return null;
    for (i = 0; i < points.length; i++) {
      point = points[i] || {};
      value = glucoseNumber(point.value); time = Number(point.time);
      if (value === null || !isFinite(time) || point.noData) continue;
      if (!newest || time > newest.time) newest = { value: value, time: time, direction: point.direction || null };
    }
    return newest;
  }
  function normaliseGlucoseData(data, fallback) {
    if (!data || typeof data !== 'object') return data;
    var current = data.current || {}, value = glucoseNumber(current.value), point;
    if ((!data.points || !data.points.length) && fallback && fallback.points && fallback.points.length) data.points = fallback.points;
    if (value !== null) return data;
    point = newestGlucosePoint(data) || newestGlucosePoint(fallback);
    if (point) {
      data.current = {
        value: point.value,
        time: point.time,
        unit: current.unit || 'mg/dL',
        direction: current.direction || point.direction || '→'
      };
      if (!Number(data.latestTime)) data.latestTime = point.time;
      data.noData = false;
    }
    return data;
  }
  function checkForUpdate() {
    requestJson('/api/version', function (err, data) {
      if (!err && data && data.version && data.version !== APP_VERSION) window.location.replace(window.location.pathname + '?v=' + new Date().getTime());
    });
  }
  function renderChart(data) {
    var end = new Date().getTime(), start = end - selectedHours * 3600000, points = [], i, point, value, time, duplicate;
    /* The server response is the source of truth.  Do not manufacture chart
       points for delivery gaps or for an empty window.  Older cached payloads
       could contain the same timestamp more than once, so collapse those
       duplicates before drawing; the last value is the one the server kept. */
    if (data && data.points) for (i = 0; i < data.points.length; i++) {
      point = data.points[i] || {};
      time = Number(point.time); value = Number(point.value);
      if (point.noData || !isFinite(time) || !isFinite(value) || time < start || time > end) continue;
      duplicate = -1;
      for (var existing = 0; existing < points.length; existing++) {
        if (points[existing].time === time) { duplicate = existing; break; }
      }
      var realPoint = { value: value, time: time, direction: point.direction || null };
      if (duplicate >= 0) points[duplicate] = realPoint;
      else points.push(realPoint);
    }
    points.sort(function (a, b) { return a.time - b.time; });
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
    /* Keep a visible break where Gluroo did not deliver a reading.  A single
       path across that interval would visually imply values the server never
       received.  Each filled segment is built only from real points. */
    var intervalMs = Number(data && data.estimatedIntervalMs) || 5 * 60 * 1000;
    var gapLimit = Math.max(intervalMs * 1.5, 10 * 60 * 1000);
    var segments = [], segment = [];
    for (i = 0; i < points.length; i++) {
      if (segment.length && points[i].time - segment[segment.length - 1].time > gapLimit) {
        segments.push(segment); segment = [];
      }
      segment.push(points[i]);
    }
    if (segment.length) segments.push(segment);
    var path = '', areaPath = '';
    for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
      var currentSegment = segments[segmentIndex], segmentPath = '';
      for (i = 0; i < currentSegment.length; i++) {
        segmentPath += (i ? ' L ' : 'M ') + x(currentSegment[i].time).toFixed(1) + ' ' + y(currentSegment[i].value).toFixed(1);
      }
      path += segmentPath;
      if (currentSegment.length > 1) {
        areaPath += segmentPath + ' L ' + x(currentSegment[currentSegment.length - 1].time).toFixed(1) + ' ' + height + ' L ' + x(currentSegment[0].time).toFixed(1) + ' ' + height + ' Z ';
      }
    }
    chartArea.setAttribute('d', areaPath);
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
    // The remaining production layout is a single dashboard.  The old
    // multi-dashboard build mirrored panel one into panel three; when the
    // first two panels were removed both references became the same DOM node.
    // Copying innerHTML back onto that node reparses the SVG after every
    // render, which drops the generated points/path and leaves a stale chart.
    if (!thirdReady || !dashboardFirst || !dashboardThird || dashboardFirst === dashboardThird) return;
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
      var hasFallback = glucoseNumber(fallback) !== null;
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
  function showGlucoseNoData(data) {
    var empty = data || { points: [], current: { value: null, noData: true } };
    latestData = empty;
    glucoseValue.textContent = '—';
    glucoseValue.className = 'no-data-reading';
    glucoseTrend.className = 'trend no-data';
    glucoseTrend.setAttribute('data-trend', 'no-data');
    glucoseTrend.setAttribute('aria-label', 'в Gluroo нет данных');
    var trendArrow = document.querySelector('#glucoseTrend .trend-arrow');
    if (trendArrow) { trendArrow.textContent = '•'; trendArrow.setAttribute('data-trend', 'no-data'); }
    if (glucoseValue2) { glucoseValue2.textContent = '—'; glucoseValue2.className = 'no-data-reading'; }
    if (glucoseText2) { glucoseText2.textContent = '—'; glucoseText2.className = 'trend-dial-value no-data-reading'; }
    if (glucoseTrend2) glucoseTrend2.setAttribute('aria-label', 'в Gluroo нет данных');
    if (trendStop2) trendStop2.style.display = 'none';
    updatedLabel.textContent = 'нет данных';
    renderChart(empty);
    mirrorThirdDashboard();
  }
  function applyGlucoseData(data, cached) {
    if (!data) return;
    if (!data.current || glucoseNumber(data.current.value) === null) { showGlucoseNoData(data); return; }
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
  function glucoseAgeMs(data) {
    var latest = data && Number(data.latestTime || (data.current && data.current.time));
    return isFinite(latest) && latest > 0 ? Math.max(0, new Date().getTime() - latest) : null;
  }
  function hasUsableGlucose(data) {
    return !!(data && data.current && glucoseNumber(data.current.value) !== null);
  }
  function markGlucoseStale(data, ageMs) {
    if (!hasUsableGlucose(data)) return;
    setGlucoseOffline(false);
    glucoseValue.className = 'stale-reading';
    if (glucoseValue2) glucoseValue2.className = 'stale-reading';
    if (glucoseText2) glucoseText2.className = 'trend-dial-value stale-reading';
    if (trendStop2) trendStop2.style.display = 'none';
    updatedLabel.textContent = ageMs !== null && ageMs >= GLUCOSE_STALE_AFTER_MS ? 'нет новых данных' : 'проверка обновления';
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
    cachedGlucose = normaliseGlucoseData(cachedGlucose, null);
    if (cachedGlucose && cachedGlucose.current && glucoseNumber(cachedGlucose.current.value) !== null) {
      applyGlucoseData(cachedGlucose, true);
      var cachedAgeMs = glucoseAgeMs(cachedGlucose);
      if (navigator.onLine === false) setGlucoseOffline(true);
      else if (cachedAgeMs !== null && cachedAgeMs >= GLUCOSE_STALE_AFTER_MS) markGlucoseStale(cachedGlucose, cachedAgeMs);
      else updatedLabel.textContent = 'проверка обновления';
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
    glucoseLastScheduledAt = new Date().getTime() + wait;
    recordClientEvent('glucose-scheduled', { delayMs: wait, dueAt: glucoseLastScheduledAt, online: navigator.onLine !== false, visibility: document.visibilityState || (document.hidden ? 'hidden' : 'visible') });
    glucosePollTimer = window.setTimeout(loadGlucose, wait);
  }
  function loadGlucose(trigger) {
    if (glucoseRequestInFlight) {
      recordClientEvent('glucose-refresh-skipped', { reason: 'request-in-flight', trigger: trigger || 'timer' });
      return;
    }
    var requestStartedAt = new Date().getTime();
    glucoseRequestInFlight = true;
    glucoseLastRequestAt = requestStartedAt;
    recordClientEvent('glucose-refresh-start', { trigger: trigger || 'timer', timerDriftMs: glucoseLastScheduledAt ? requestStartedAt - glucoseLastScheduledAt : null, online: navigator.onLine !== false, visibility: document.visibilityState || (document.hidden ? 'hidden' : 'visible') });
    requestJson('/api/glucose?client=' + new Date().getTime(), function (err, data) {
      glucoseRequestInFlight = false;
      data = normaliseGlucoseData(data, latestData);
      if (err || !data || !data.current || glucoseNumber(data.current.value) === null) {
        glucoseConsecutiveFailures += 1;
        var fallbackAgeMs = glucoseAgeMs(latestData), actualOffline = navigator.onLine === false;
        if (hasUsableGlucose(latestData)) {
          if (actualOffline) { updatedLabel.textContent = 'нет связи'; setGlucoseOffline(true); }
          else if (fallbackAgeMs !== null && fallbackAgeMs >= GLUCOSE_STALE_AFTER_MS) markGlucoseStale(latestData, fallbackAgeMs);
          else setGlucoseOffline(false);
          renderChart(latestData);
        }
        else showGlucoseNoData({ points: [], current: { value: null, noData: true } });
        recordClientEvent('glucose-unavailable', { reason: err ? String(err.message || err).slice(0, 80) : 'empty-response', actualOffline: actualOffline, fallbackAgeMs: fallbackAgeMs, consecutiveFailures: glucoseConsecutiveFailures, durationMs: new Date().getTime() - requestStartedAt, visibility: document.visibilityState || (document.hidden ? 'hidden' : 'visible') });
        queueClientLogFlush(30000);
        scheduleGlucosePoll(15000); return;
      }
      glucoseConsecutiveFailures = 0;
      glucoseLastResponseAt = new Date().getTime();
      writeStoredJson('glucoseDashboard.glucose', data);
      recordGlucoseResponse(data);
      /* `cached` means the shared server cache was reused, not that the reading
         is stale. A stale sensor reading is not the same as a lost browser
         connection, so never show STOP for it while transport is available. */
      applyGlucoseData(data, false);
      var latestAgeMs = glucoseAgeMs(data);
      var materiallyStale = !!data.stale || (latestAgeMs !== null && latestAgeMs > GLUCOSE_STALE_AFTER_MS);
      if (materiallyStale) {
        /* transportOk describes the Gluroo/worker leg, not the browser's
           connection.  A failed upstream refresh must never turn into a red
           STOP while this browser is online and has a usable reading. */
        if (navigator.onLine === false) { updatedLabel.textContent = 'нет связи'; setGlucoseOffline(true); }
        else markGlucoseStale(data, latestAgeMs);
        recordClientEvent('glucose-stale', { refreshError: !!data.refreshError, transportOk: data.transportOk !== false, ageMs: latestAgeMs, online: navigator.onLine !== false });
      } else if (data.refreshError) {
      /* Gluroo can miss one refresh while the cached point is still current.
         Keep the reading and trend usable, but leave a diagnostic trail. */
      recordClientEvent('glucose-refresh-warning', { ageMs: isFinite(latestAgeMs) ? latestAgeMs : null });
    }
    /* Follow the absolute schedule chosen by the shared worker. This keeps
       discovery/retry polling fast and lets every client wake just after the
       expected Dexcom update instead of inventing its own five-minute timer. */
      var nextDelay = Number(data.nextPollMs);
      if (!isFinite(nextDelay) || nextDelay <= 0) nextDelay = Number(data.nextPollAt) - new Date().getTime();
      scheduleGlucosePoll(nextDelay);
    });
  }
  function loadWeather() { requestJson('/api/weather', function (err, data) { if (err || !data) return; writeStoredJson('glucoseDashboard.weather', data); applyWeatherData(data); }); }
  function switchDashboard() {
    currentDashboard = 2;
    if (dashboardThird) {
      /* Apple touch browsers use the deterministic absolute-card composition
         in both orientations; Grid is only used by engines we have tested. */
      dashboardThird.style.display = (gridSupported && !touchAppleDevice) ? 'grid' : 'block';
      dashboardThird.setAttribute('aria-hidden', 'false');
    }
    try { window.localStorage.setItem('dashboardIndex', '2'); } catch (e) {}
    window.setTimeout(function () { fitViewport(); }, 0);
  }
  function setupDashboardSwitching() { switchDashboard(); }
  function setupOfflineSupport() {
    if (!('serviceWorker' in navigator)) return;
    try { navigator.serviceWorker.register('/sw.js', { scope: '/' }); } catch (e) {}
  }
  /* Let the browser paint the clock, date and cached shell before starting
     optional work.  requestIdleCallback is not available on older iPads, so
     the small timeout fallback is intentional and keeps this ES5-friendly. */
  function afterFirstPaint(fn, delay) {
    var wait = Number(delay);
    if (!isFinite(wait) || wait < 0) wait = 0;
    window.setTimeout(function () {
      /* A nested timeout after RAF lets one frame actually reach the screen
         before the first XHR is opened. */
      if (window.requestAnimationFrame) window.requestAnimationFrame(function () { window.setTimeout(fn, 0); });
      else fn();
    }, wait);
  }
  scheduleViewportFit(); setupWakeLock();
  window.addEventListener('resize', scheduleViewportFit);
  window.addEventListener('orientationchange', scheduleViewportFit);
  window.addEventListener('pageshow', function () {
    scheduleViewportFit();
    if (!document.hidden) {
      recordClientEvent('page-resume', { online: navigator.onLine !== false });
      scheduleGlucosePoll(0);
    }
  });
  window.addEventListener('focus', scheduleViewportFit);
  window.addEventListener('online', function () {
    recordClientEvent('network-online', {});
    scheduleGlucosePoll(0);
  });
  window.addEventListener('offline', function () {
    recordClientEvent('network-offline', {});
    if (hasUsableGlucose(latestData)) { updatedLabel.textContent = 'нет связи'; setGlucoseOffline(true); renderChart(latestData); }
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      scheduleViewportFit();
      recordClientEvent('visibility-resume', { online: navigator.onLine !== false });
      scheduleGlucosePoll(0);
    }
  });
  updateClock(); setupDashboardSwitching(); restoreStoredData(); setInterval(updateClock, 1000); if (!latestData) renderChart({ points: [] });
  /* Glucose is the first network task after the initial paint.  Weather and
     maintenance tasks follow in separate turns so a slow request cannot keep
     the old iPad from showing the dashboard itself. */
  afterFirstPaint(function () { loadGlucose(); }, 0);
  afterFirstPaint(function () { loadWeather(); setInterval(loadWeather, 600000); }, 250);
  afterFirstPaint(function () {
    setupOfflineSupport();
    startClientDiagnostics();
    checkForUpdate();
    setInterval(checkForUpdate, 60000);
  }, 1000);
  /* The graph itself is the period control.  Keep the old buttons in the DOM
     only as an internal state mirror for cached markup, but do not expose them
     to the user: one tap anywhere in the plot advances 3 → 6 → 12 → 24 hours.
     Using the plot wrapper (rather than both wrapper and SVG) avoids a bubbled
     double-advance when a dot or the SVG receives the tap. */
  function setChartPeriod(hours) {
    var normalized = Number(hours), buttons = document.querySelectorAll('.period');
    if (!isFinite(normalized) || periodOptions.indexOf(normalized) < 0) normalized = 3;
    selectedHours = normalized;
    periodIndex = periodOptions.indexOf(normalized);
    for (var j = 0; j < buttons.length; j++) buttons[j].classList.toggle('active', Number(buttons[j].getAttribute('data-hours')) === selectedHours);
    if (latestData) renderChart(latestData);
  }
  function cycleChartPeriod() {
    periodIndex = (periodIndex + 1) % periodOptions.length;
    setChartPeriod(periodOptions[periodIndex]);
  }
  var chartPlots = document.querySelectorAll('.chart-plot');
  for (var p = 0; p < chartPlots.length; p++) {
    chartPlots[p].setAttribute('role', 'button');
    chartPlots[p].setAttribute('aria-label', 'Сменить период графика');
    chartPlots[p].style.cursor = 'pointer';
    chartPlots[p].addEventListener('click', cycleChartPeriod);
  }
  setChartPeriod(3);
}());
