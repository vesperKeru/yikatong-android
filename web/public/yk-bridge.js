/* ============================================================
   亿卡通 · 规范化网页↔原生桥接层（yk-bridge.js）
   - 全程 ES5（var/function），可在 Chrome 50 级别系统 WebView 运行
   - 统一桥接入口 window.YKB：原生环境走 AndroidBridge，网页环境降级浏览器 API
   - 全局错误捕获（window.__ykErrors）+ 首错非阻塞诊断条
   - 启动看门狗：6 秒内 __ykAppReady 未被调用 → 诊断条 + 详情面板 + 清缓存自救
   - 兼容原生壳 JsBootstrap：不重复实现 __ykInjectSettings/__ykSyncTheme/__ykHandleBack，
     三者保持独立存在，插件不做相同 hook，避免双监听。
   ============================================================ */
(function () {
  'use strict';
  if (window.YKB) return; // 防重复注入

  /* ---------- 0. 基础工具 ---------- */
  var VERSION = '20';
  function nowStr() {
    try {
      var d = new Date();
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    } catch (e) { return ''; }
  }
  function $(id) { return document.getElementById(id); }

  /* ---------- 1. 桥接对象与原生环境探测 ---------- */
  var YKB = { env: 'web', version: VERSION, ver: VERSION };
  window.YKB = YKB;

  function hasBridge() {
    try { return !!(window.AndroidBridge && window.AndroidBridge.isNative && window.AndroidBridge.isNative()); }
    catch (e) { return false; }
  }
  function detectEnv() {
    YKB.env = hasBridge() ? 'native' : 'web';
    return YKB.env;
  }
  detectEnv();

  // 供原生壳稍后注入 AndroidBridge 时重新探测（onPageFinished 时序差异兜底）
  YKB.redetect = function () { return detectEnv(); };

  /* ---------- 2. 事件协议：YKB.on / YKB.emit ---------- */
  var listeners = {};
  YKB.on = function (event, fn) {
    if (!listeners[event]) listeners[event] = [];
    listeners[event].push(fn);
    return function off() { // 返回解绑函数，便于一次性订阅
      var arr = listeners[event] || [];
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] === fn) { arr.splice(i, 1); break; }
      }
    };
  };
  YKB.emit = function (event, data) {
    var arr = (listeners[event] || []).slice();
    for (var i = 0; i < arr.length; i++) {
      try { arr[i](data); } catch (e) { recordError('yk-bridge listener ' + event, String(e && e.message || e), 0); }
    }
  };

  /* ---------- 3. 标准方法（native → AndroidBridge，web → 浏览器降级） ---------- */
  function pageToastEl() { return $('toast') || $('tavToast'); }
  YKB.toast = function (msg) {
    var text = String(msg == null ? '' : msg);
    if (YKB.env === 'native') {
      try { window.AndroidBridge.toast(text); return; } catch (e) { /* 落到网页降级 */ }
    }
    try {
      var el = pageToastEl();
      if (el) {
        el.textContent = text;
        el.hidden = false;
        if (YKB.toast._t) { try { clearTimeout(YKB.toast._t); } catch (e2) {} }
        YKB.toast._t = setTimeout(function () { try { el.hidden = true; } catch (e3) {} }, 2800);
        return;
      }
    } catch (e) {}
    try { console.log('[YKB toast]', text); } catch (e2) {}
  };

  YKB.openExternal = function (url) {
    var u = String(url || '');
    if (!/^https?:/i.test(u)) return;
    if (YKB.env === 'native') {
      try { if (window.AndroidBridge && window.AndroidBridge.openExternal) { window.AndroidBridge.openExternal(u); return; } } catch (e) {}
    }
    try { window.open(u, '_blank'); } catch (e2) {}
  };

  YKB.clipboardRead = function () {
    if (YKB.env === 'native') {
      try { return Promise.resolve(String(window.AndroidBridge.getClipboard() || '')); }
      catch (e) { return Promise.resolve(''); }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.readText) return navigator.clipboard.readText();
    } catch (e2) {}
    return Promise.resolve('');
  };

  YKB.clipboardWrite = function (text) {
    var t = String(text == null ? '' : text);
    if (YKB.env === 'native') {
      try { window.AndroidBridge.setClipboard(t); return Promise.resolve(true); } catch (e) { /* 降级 */ }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(t).then(function () { return true; }, function () { return legacyCopy(t); });
      }
    } catch (e2) {}
    return Promise.resolve(legacyCopy(t));
  };
  function legacyCopy(text) { // 老内核 execCommand 降级
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  YKB.saveBase64 = function (name, base64, mime) {
    var n = String(name || 'yikatong-card');
    var b = String(base64 || '');
    var m = String(mime || 'application/octet-stream');
    if (YKB.env === 'native') {
      try {
        if (window.AndroidBridge && window.AndroidBridge.saveBase64) {
          return Promise.resolve(window.AndroidBridge.saveBase64(n, b, m));
        }
      } catch (e) { /* 降级 a[download] */ }
    }
    try { // web 降级：data URL + a[download]
      var a = document.createElement('a');
      a.href = 'data:' + m + ';base64,' + b;
      a.download = n;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { try { document.body.removeChild(a); } catch (e2) {} }, 100);
      return Promise.resolve('download');
    } catch (e3) { return Promise.reject(e3); }
  };

  YKB.notify = function (title, body) {
    var t = String(title || '亿卡通');
    var b = String(body || '');
    if (YKB.env === 'native') {
      try {
        if (window.AndroidBridge && window.AndroidBridge.notify) { window.AndroidBridge.notify(t, b); return Promise.resolve('native'); }
      } catch (e) { /* 降级 Notification */ }
    }
    try {
      if (window.Notification) {
        if (window.Notification.permission === 'granted') {
          new window.Notification(t, { body: b });
          return Promise.resolve('granted');
        }
        if (window.Notification.permission === 'default' && window.Notification.requestPermission) {
          return window.Notification.requestPermission().then(function (p) {
            if (p === 'granted') { try { new window.Notification(t, { body: b }); } catch (e2) {} }
            return p;
          });
        }
        return Promise.resolve(window.Notification.permission);
      }
    } catch (e3) {}
    return Promise.resolve('unsupported');
  };

  YKB.openSettings = function () {
    if (YKB.env === 'native') {
      try {
        if (window.AndroidBridge && window.AndroidBridge.openSettings) { window.AndroidBridge.openSettings(); return; }
      } catch (e) { /* 降级打开网页设置弹窗 */ }
    }
    try { // web 降级：复用现有设置入口（主站 / 酒馆页）
      var btn = $('settingsBtn') || $('tavSettingsBtn');
      if (btn) { btn.click(); return; }
      var ov = $('settingsOverlay') || $('tavSettingsOverlay');
      if (ov) ov.hidden = false;
    } catch (e2) {}
  };

  YKB.vibrate = function (ms) {
    var n = Number(ms) || 20;
    if (YKB.env === 'native') {
      try { if (window.AndroidBridge && window.AndroidBridge.vibrate) { window.AndroidBridge.vibrate(n); return true; } } catch (e) {}
    }
    try { if (navigator.vibrate) return navigator.vibrate(n); } catch (e2) {}
    return false;
  };

  /* ---------- 4. 全局错误捕获（诊断核心） ---------- */
  var errors = [];
  window.__ykErrors = errors;
  var diagBarShown = false;

  function recordError(message, source, line) {
    try {
      errors.push({ message: String(message || '').slice(0, 300), source: String(source || ''), line: Number(line) || 0, time: nowStr() });
      if (errors.length > 20) errors.splice(0, errors.length - 20);
      showDiagBar(); // 内部已做一次性判断：只在首错时出现，不 toast 轰炸
    } catch (e) {}
  }

  window.onerror = function (msg, source, line, col, err) {
    recordError(err && err.message ? err.message : msg, source, line);
    return false; // 不吞错误，交还默认处理
  };

  // unhandledrejection 兼容注册：存在才挂（老内核没有该事件，直接跳过）
  try {
    if (window.addEventListener && typeof Promise !== 'undefined') {
      var probe = Promise.resolve();
      probe.then(function () {}, function () {});
      var supportsUR = false;
      try { supportsUR = 'onunhandledrejection' in window; } catch (e) {}
      if (supportsUR) {
        window.addEventListener('unhandledrejection', function (event) {
          var reason = event && event.reason;
          recordError('Unhandled rejection: ' + (reason && reason.message ? reason.message : String(reason || '')), '', 0);
        });
      }
    }
  } catch (e) {}

  /* ---------- 5. 诊断条与诊断面板（内联样式 + 现有 CSS 变量，浅深主题均可读） ---------- */
  function varColor(name, fallback) { return 'var(' + name + ', ' + fallback + ')'; }

  function ensureDiagBar(kind, messageText) {
    if (!document.body) { setTimeout(function () { ensureDiagBar(kind, messageText); }, 200); return; }
    var bar = $('ykDiagBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ykDiagBar';
      bar.setAttribute('role', 'status');
      bar.style.cssText =
        'position:fixed;top:0;left:0;right:0;z-index:9998;display:flex;align-items:center;gap:10px;' +
        'flex-wrap:wrap;padding:10px 14px;font-size:13px;line-height:1.4;' +
        'background:' + varColor('--surface-3', '#EBE8F4') + ';color:' + varColor('--text', '#221D38') + ';' +
        'border-bottom:1px solid ' + varColor('--border', '#D9D2EC') + ';' +
        'box-shadow:0 2px 8px rgba(0,0,0,.18);';
      document.body.appendChild(bar);
    }
    return bar;
  }

  function barButton(label, onClick, strong) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText =
      'min-height:44px;min-width:44px;padding:6px 14px;border-radius:10px;font-size:13px;cursor:pointer;' +
      'border:1px solid ' + varColor('--border', '#D9D2EC') + ';' +
      'background:' + (strong ? varColor('--accent-strong', '#6C3EF5') : varColor('--surface', '#FFFFFF')) + ';' +
      'color:' + (strong ? varColor('--on-accent', '#FFFFFF') : varColor('--text', '#221D38')) + ';';
    b.addEventListener('click', function () {
      try { onClick(); } catch (e) { recordError('diag button', String(e && e.message || e), 0); }
    });
    return b;
  }

  // 首错诊断内容（非阻塞、不自动消失，带关闭）；看门狗条已存在时直接在其上追加
  function showDiagBar() {
    var bar = ensureDiagBar('error');
    if (!bar) return;
    if (bar.getAttribute('data-yk-error')) return; // 错误内容已挂载，不重复
    diagBarShown = true;
    bar.setAttribute('data-yk-error', '1');
    var text = document.createElement('span');
    text.style.cssText = 'flex:1 1 200px;';
    text.textContent = '页面捕获到脚本错误 · 功能可能受影响';
    bar.appendChild(text);
    bar.appendChild(barButton('查看详情', function () { openDiagPanel(); }, false));
    bar.appendChild(barButton('清理缓存并刷新', function () { hardResetCaches(); }, false));
    var close = barButton('×', function () { hideDiagBar(); }, false);
    close.setAttribute('aria-label', '关闭诊断条');
    bar.appendChild(close);
  }

  function hideDiagBar() {
    var bar = $('ykDiagBar');
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
  }

  // 看门狗诊断条（醒目版）：脚本未在期限内启动
  function showWatchdogBar() {
    var bar = ensureDiagBar('watchdog');
    if (!bar) return;
    diagBarShown = true;
    bar.style.background = varColor('--accent-soft', 'rgba(124,92,255,.10)');
    bar.style.borderBottom = '2px solid ' + varColor('--accent-strong', '#6C3EF5');
    var text = document.createElement('span');
    text.style.cssText = 'flex:1 1 220px;font-weight:600;';
    text.textContent = '页面脚本未能启动 · 可能是 WebView 版本过旧或缓存异常';
    bar.appendChild(text);
    bar.appendChild(barButton('查看详情', function () { openDiagPanel(); }, false));
    bar.appendChild(barButton('清理缓存并刷新', function () { hardResetCaches(); }, true));
  }

  function chromeVerFromUA() {
    try {
      var m = /Chrome\/(\d+)/.exec(navigator.userAgent || '');
      if (m) return m[1];
      m = /CriOS\/(\d+)/.exec(navigator.userAgent || '');
      if (m) return m[1] + ' (iOS)';
    } catch (e) {}
    return '';
  }

  function kvRow(label, value) {
    var row = document.createElement('div');
    row.style.cssText = 'margin:0 0 10px 0;word-break:break-all;';
    var l = document.createElement('div');
    l.style.cssText = 'font-size:11px;color:' + varColor('--text-soft', '#4A4462') + ';margin-bottom:2px;';
    l.textContent = label;
    var v = document.createElement('div');
    v.style.cssText = 'font-size:13px;color:' + varColor('--text', '#221D38') + ';white-space:pre-wrap;';
    v.textContent = value;
    row.appendChild(l); row.appendChild(v);
    return row;
  }

  // 诊断面板：复用 .modal-overlay/.modal/.modal-head/.modal-body 现有类名（视觉与设置弹窗一致）
  function openDiagPanel() {
    if (!document.body) return;
    var old = $('ykDiagOverlay');
    if (old) { old.parentNode.removeChild(old); }
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'ykDiagOverlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '运行诊断');

    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.addEventListener('click', function () { closeDiagPanel(); });
    overlay.appendChild(backdrop);

    var modal = document.createElement('div');
    modal.className = 'modal';

    var head = document.createElement('div');
    head.className = 'modal-head';
    var h2 = document.createElement('h2');
    h2.textContent = '运行诊断';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.style.minHeight = '44px';
    closeBtn.style.minWidth = '44px';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', function () { closeDiagPanel(); });
    head.appendChild(h2); head.appendChild(closeBtn);
    modal.appendChild(head);

    var body = document.createElement('div');
    body.className = 'modal-body';

    var ver = chromeVerFromUA();
    body.appendChild(kvRow('WebView 内核（UA 解析 Chrome 版本）',
      ver ? 'Chrome / ' + ver + (Number(ver) && Number(ver) < 80 ? ' · 低于 80，部分新语法页面将无法运行' : '') : '未检测到 Chrome 内核'));
    body.appendChild(kvRow('运行环境 YKB.env', YKB.env + (hasBridge() ? '（检测到 AndroidBridge）' : '（浏览器环境）')));
    body.appendChild(kvRow('页面启动状态', window.__ykAppReadyCalled ? '页面脚本已启动（__ykAppReady 已调用）' : '未启动：__ykAppReady 未在期限内被调用'));
    body.appendChild(kvRow('当前页面 URL', location.href));
    body.appendChild(kvRow('userAgent', navigator.userAgent || ''));

    var errTitle = document.createElement('div');
    errTitle.style.cssText = 'font-size:11px;color:' + varColor('--text-soft', '#4A4462') + ';margin:14px 0 6px 0;';
    errTitle.textContent = '捕获的错误（最近 ' + errors.length + ' 条，上限 20）';
    body.appendChild(errTitle);

    if (!errors.length) {
      var none = document.createElement('div');
      none.style.cssText = 'font-size:13px;color:' + varColor('--text-soft', '#4A4462') + ';';
      none.textContent = '暂无捕获的错误。若按钮无响应且无错误，多为旧版本缓存：点下方「清理缓存并刷新」。';
      body.appendChild(none);
    } else {
      var list = document.createElement('div');
      list.style.cssText = 'max-height:220px;overflow-y:auto;border:1px solid ' + varColor('--border', '#D9D2EC') + ';' +
        'border-radius:10px;padding:8px 10px;font-size:12px;line-height:1.6;color:' + varColor('--text', '#221D38') + ';';
      for (var i = 0; i < errors.length; i++) {
        var e = errors[i];
        var line = document.createElement('div');
        line.textContent = '[' + e.time + '] ' + e.message + (e.source ? ' @ ' + e.source + ':' + e.line : '');
        line.style.marginBottom = '6px';
        list.appendChild(line);
      }
      body.appendChild(list);
    }

    var btnRow = document.createElement('div');
    btnRow.className = 'btn-row';
    btnRow.style.marginTop = '14px';
    var resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn danger';
    resetBtn.style.minHeight = '44px';
    resetBtn.textContent = '清理缓存并刷新';
    resetBtn.addEventListener('click', function () { hardResetCaches(); });
    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn secondary';
    copyBtn.style.minHeight = '44px';
    copyBtn.textContent = '复制诊断信息';
    copyBtn.addEventListener('click', function () {
      YKB.clipboardWrite(buildDiagText()).then(function () { YKB.toast('诊断信息已复制'); });
    });
    btnRow.appendChild(resetBtn); btnRow.appendChild(copyBtn);
    body.appendChild(btnRow);

    modal.appendChild(body);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }
  function closeDiagPanel() {
    var ov = $('ykDiagOverlay');
    if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
  }
  function buildDiagText() {
    var ver = chromeVerFromUA();
    var lines = [
      '亿卡通诊断 v' + VERSION,
      'URL: ' + location.href,
      'env: ' + YKB.env,
      'Chrome内核: ' + (ver || '未知'),
      'AppReady: ' + (window.__ykAppReadyCalled ? 'yes' : 'no'),
      'UA: ' + (navigator.userAgent || ''),
      '错误数: ' + errors.length
    ];
    for (var i = 0; i < errors.length; i++) {
      lines.push('[' + errors[i].time + '] ' + errors[i].message + (errors[i].source ? ' @ ' + errors[i].source + ':' + errors[i].line : ''));
    }
    return lines.join('\n');
  }

  /* ---------- 6. 清缓存自救（ES5 版 hardResetCaches：清 caches + 注销 SW + 保留设置/收藏后强刷） ---------- */
  var LS_KEEP = {
    // 设置与收藏（主站）
    wyvern_zh_settings_v1: 1,
    wyvern_zh_favs_v1: 1,
    wyvern_zh_weights_v1: 1,
    // 酒馆页用户数据（设置含 API Key / 导入卡 / 会话 / 分享码），同样不属于「缓存」
    yk_tavern_settings_v1: 1,
    yk_tavern_cards_v1: 1,
    yk_tavern_sessions_v1: 1,
    yk_sharecode_v1: 1
  };
  function clearNonKeepLocalStorage() {
    try {
      var removeKeys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && !LS_KEEP[k]) removeKeys.push(k);
      }
      for (var j = 0; j < removeKeys.length; j++) {
        try { localStorage.removeItem(removeKeys[j]); } catch (e2) {}
      }
    } catch (e) {}
  }
  function hardResetCaches() {
    var p1 = Promise.resolve();
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        p1 = navigator.serviceWorker.getRegistrations().then(function (regs) {
          var jobs = [];
          for (var i = 0; i < regs.length; i++) {
            try { jobs.push(regs[i].unregister()); } catch (e) {}
          }
          return Promise.all(jobs);
        }).catch(function () { return null; });
      }
    } catch (e1) {}
    var p2 = Promise.resolve();
    try {
      if (window.caches && window.caches.keys) {
        p2 = window.caches.keys().then(function (keys) {
          var jobs = [];
          for (var i = 0; i < keys.length; i++) {
            try { jobs.push(window.caches.delete(keys[i])); } catch (e) {}
          }
          return Promise.all(jobs);
        }).catch(function () { return null; });
      }
    } catch (e2) {}
    clearNonKeepLocalStorage();
    try { sessionStorage.removeItem('yk_ver_reload'); } catch (e3) {}
    try { localStorage.removeItem('yk_ver_reload'); } catch (e4) {}
    var reloaded = false;
    function finish() {
      if (reloaded) return;
      reloaded = true;
      try { location.reload(); } catch (e) { try { location.href = location.href; } catch (e2) {} }
    }
    Promise.all([p1, p2]).then(finish, finish);
    setTimeout(finish, 3000); // SW/Cache API 异常时兜底强刷
  }
  YKB.hardReset = hardResetCaches;

  /* ---------- 7. 启动看门狗（6 秒） ---------- */
  window.__ykAppReadyCalled = false;
  window.__ykAppReady = function () {
    window.__ykAppReadyCalled = true;
    // 若看门狗条已因超时出现，而页面此刻才就绪：撤掉看门狗条（含错误内容的条保留）
    var bar = $('ykDiagBar');
    if (bar && !bar.getAttribute('data-yk-error')) {
      hideDiagBar();
      diagBarShown = false;
    }
  };
  setTimeout(function () {
    if (!window.__ykAppReadyCalled) showWatchdogBar();
  }, 6000);

  /* ---------- 8. 核心事件：yk:ready / yk:theme-change / yk:back-request ---------- */
  function currentTheme() {
    try {
      var t = document.documentElement.getAttribute('data-theme');
      return t || 'light';
    } catch (e) { return 'light'; }
  }
  function emitThemeChange() {
    YKB.emit('yk:theme-change', { theme: currentTheme() });
    // 原生壳依赖 meta theme-color 同步状态栏；此处只发事件，不重复实现 __ykSyncTheme
  }
  try {
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) {
        mq.addEventListener('change', function () { emitThemeChange(); });
      } else if (mq.addListener) { // 老 Safari/老内核兼容
        mq.addListener(function () { emitThemeChange(); });
      }
    }
  } catch (e) {}
  try {
    if (window.MutationObserver) {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        new MutationObserver(function () { emitThemeChange(); }).observe(meta, { attributes: true, attributeFilter: ['content'] });
      }
    }
  } catch (e2) {}

  try {
    document.addEventListener('keydown', function (event) {
      if (event && event.key === 'Escape') YKB.emit('yk:back-request', { via: 'escape' });
    });
    window.addEventListener('popstate', function () {
      YKB.emit('yk:back-request', { via: 'popstate' });
    });
  } catch (e3) {}

  function emitReady() { YKB.emit('yk:ready', { env: YKB.env, version: VERSION }); }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', emitReady);
  } else {
    setTimeout(emitReady, 0);
  }

  /* ---------- 9. 兼容声明（不重复实现原生壳 hook） ----------
   * JsBootstrap 注入并维护：__ykInjectSettings / __ykSyncTheme / __ykHandleBack
   * 本插件不注册相同 hook、不重复监听相同事件，三者继续独立生效。
   * 若原生壳在 YKB 之后才注入 AndroidBridge，原生侧可调用 window.YKB.redetect()。 */
  YKB.openDiagPanel = openDiagPanel;
  YKB.diagErrors = errors;
})();
