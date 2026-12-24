package com.yikatong.app

/**
 * 注入到 WebView 的引导脚本（document-start / onPageFinished）。
 *
 * 网页版 v1.3 本身不需要改：这里直接把原生能力接到它现有的
 * `window.AndroidBridge` 与浏览器 API 上。
 */
object JsBootstrap {

    val SCRIPT: String = """
(function () {
  "use strict";
  if (window.__ykBootstrap) {
    try { if (window.__ykInjectSettings) window.__ykInjectSettings(); } catch (e) {}
    try { if (window.__ykSyncTheme) window.__ykSyncTheme(); } catch (e) {}
    return;
  }
  window.__ykBootstrap = true;

  /* 1. 网页 Notification -> 原生通知 */
  try {
    var seq = 0;
    var nativePermission = "default";
    try {
      if (window.AndroidBridge && AndroidBridge.notificationPermission) {
        nativePermission = String(AndroidBridge.notificationPermission() || "default");
      }
    } catch (e) {}
    function YkNotification(title, options) {
      try {
        if (window.AndroidBridge && AndroidBridge.notify) {
          AndroidBridge.notify(String(title || "亿卡通"), String((options && options.body) || ""));
        }
      } catch (e) {}
      try {
        this.title = title;
        this.body = (options && options.body) || "";
        this.onclick = null;
      } catch (e) {}
    }
    YkNotification.permission = nativePermission;
    YkNotification.requestPermission = function (callback) {
      return new Promise(function (resolve) {
        try {
          var id = "__ykNotify" + (++seq);
          window[id] = function (result) {
            try { YkNotification.permission = result; } catch (e) {}
            try { delete window[id]; } catch (e) {}
            resolve(result);
            if (typeof callback === "function") callback(result);
          };
          AndroidBridge.requestNotificationPermission(id);
        } catch (e) {
          try { YkNotification.permission = "denied"; } catch (e2) {}
          resolve("denied");
        }
      });
    };
    try { window.Notification = YkNotification; } catch (e) {
      try { Object.defineProperty(window, "Notification", { value: YkNotification, configurable: true }); } catch (e2) {}
    }
    window.__ykRefreshNotifyPermission = function () {
      try {
        if (window.AndroidBridge && AndroidBridge.notificationPermission) {
          YkNotification.permission = AndroidBridge.notificationPermission();
        }
      } catch (e) {}
    };
  } catch (e) {}

  /* 2. App 退到后台时让网页知道（批量下载完成通知依赖 document.hidden） */
  try {
    window.__ykHidden = false;
    try {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: function () { return !!window.__ykHidden; }
      });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: function () { return window.__ykHidden ? "hidden" : "visible"; }
      });
    } catch (e) {}
    window.__ykSetHidden = function (hidden) {
      window.__ykHidden = !!hidden;
      try { document.dispatchEvent(new Event("visibilitychange")); } catch (e) {}
    };
  } catch (e) {}

  /* 3. 剪贴板走原生桥（WebView 的 navigator.clipboard 可能不可用） */
  try {
    var clipboardApi = navigator.clipboard;
    if (!clipboardApi) {
      clipboardApi = {};
      Object.defineProperty(navigator, "clipboard", { value: clipboardApi, configurable: true });
    }
    var clipboardWrite = function (text) {
      try {
        AndroidBridge.setClipboard(String(text));
        return Promise.resolve();
      } catch (e) { return Promise.reject(e); }
    };
    var clipboardRead = function () {
      try { return Promise.resolve(AndroidBridge.getClipboard() || ""); }
      catch (e) { return Promise.resolve(""); }
    };
    try {
      clipboardApi.writeText = clipboardWrite;
      clipboardApi.readText = clipboardRead;
    } catch (e) {
      try { Object.defineProperty(clipboardApi, "writeText", { value: clipboardWrite, configurable: true }); } catch (e2) {}
      try { Object.defineProperty(clipboardApi, "readText", { value: clipboardRead, configurable: true }); } catch (e2) {}
    }
  } catch (e) {}

  /* 4. blob: 下载交给原生保存（网页导出失败回退时使用） */
  try {
    window.__ykSaveAnchor = function (url, name) {
      try {
        var a = document.createElement("a");
        a.href = url;
        a.download = name || "yikatong-card";
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch (e) {}
    };
    document.addEventListener("click", function (event) {
      try {
        var link = event.target && event.target.closest ? event.target.closest("a[download]") : null;
        if (!link || !link.href || link.href.indexOf("blob:") !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        fetch(link.href).then(function (response) { return response.blob(); }).then(function (blob) {
          var reader = new FileReader();
          reader.onload = function () {
            try {
              var data = String(reader.result || "");
              var comma = data.indexOf(",");
              var base64 = comma >= 0 ? data.slice(comma + 1) : data;
              AndroidBridge.saveBase64(
                String(link.getAttribute("download") || "yikatong-card"),
                base64,
                blob.type || "application/octet-stream"
              );
            } catch (e) {}
          };
          reader.readAsDataURL(blob);
        }).catch(function () {});
      } catch (e) {}
    }, true);
  } catch (e) {}

  /* 5. 外链与 target=_blank 交给系统浏览器 */
  try {
    document.addEventListener("click", function (event) {
      try {
        var link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
        if (!link) return;
        var href = link.href || "";
        if (!/^https?:/i.test(href)) return;
        var sameOrigin = false;
        try { sameOrigin = (new URL(href).origin === location.origin); } catch (e) {}
        if (!sameOrigin || link.target === "_blank") {
          event.preventDefault();
          if (window.AndroidBridge && AndroidBridge.openExternal) AndroidBridge.openExternal(href);
        }
      } catch (e) {}
    }, true);
  } catch (e) {}

  /* 6. 返回键：先关详情/弹窗，再由原生决定是否走网页历史 */
  window.__ykHandleBack = function () {
    try {
      var detail = document.getElementById("detailOverlay");
      if (detail && !detail.hidden) {
        if (typeof closeDetail === "function") closeDetail();
        else {
          detail.hidden = true;
          document.body.style.overflow = "";
        }
        return true;
      }
      var overlays = document.querySelectorAll(".modal-overlay");
      for (var i = overlays.length - 1; i >= 0; i--) {
        var overlay = overlays[i];
        if (!overlay.hidden) {
          if (overlay.id && typeof closeModal === "function") {
            closeModal(overlay.id.replace("Overlay", ""));
            return true;
          }
          var closer = overlay.querySelector("[data-close]");
          if (closer) { closer.click(); return true; }
          overlay.hidden = true;
          return true;
        }
      }
      return false;
    } catch (e) { return false; }
  };

  /* 7. 把「安卓版设置」入口注入网页版设置弹窗 */
  window.__ykInjectSettings = function () {
    try {
      var body = document.querySelector("#settingsOverlay .modal-body");
      if (!body || body.querySelector("#ykNativeGroup")) return;
      var version = "";
      try { version = AndroidBridge.getVersionName(); } catch (e) {}
      var group = document.createElement("div");
      group.className = "setting-group";
      group.id = "ykNativeGroup";
      group.innerHTML =
        '<h3>安卓版</h3>' +
        '<p class="hint">原生壳 v' + version + ' · 系统通知、返回键、剪贴板、文件下载与离线兜底已接通。</p>' +
        '<div class="btn-row">' +
          '<button class="btn secondary" id="ykNativeSettingsBtn">安卓版设置</button>' +
          '<button class="btn secondary" id="ykNativeBackupBtn">备份数据</button>' +
          '<button class="btn secondary" id="ykNativeRestoreBtn">恢复数据</button>' +
        '</div>' +
        '<p class="hint">备份包含收藏、设置与 API Key，写入你选择的文件；恢复会覆盖当前收藏与设置。</p>';
      body.appendChild(group);
      var settingsBtn = group.querySelector("#ykNativeSettingsBtn");
      var backupBtn = group.querySelector("#ykNativeBackupBtn");
      var restoreBtn = group.querySelector("#ykNativeRestoreBtn");
      if (settingsBtn) settingsBtn.addEventListener("click", function () {
        try { AndroidBridge.openSettings(); } catch (e) {}
      });
      if (backupBtn) backupBtn.addEventListener("click", function () {
        try { AndroidBridge.backupData(); } catch (e) {}
      });
      if (restoreBtn) restoreBtn.addEventListener("click", function () {
        try { AndroidBridge.restoreData(); } catch (e) {}
      });
    } catch (e) {}
  };

  /* 8. 主题色同步到系统状态栏/导航栏 */
  window.__ykSyncTheme = function () {
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta && meta.content && window.AndroidBridge && AndroidBridge.setThemeColor) {
        AndroidBridge.setThemeColor(meta.content);
      }
    } catch (e) {}
  };

  try {
    document.addEventListener("DOMContentLoaded", function () {
      window.__ykSyncTheme();
      window.__ykInjectSettings();
      try {
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta && window.MutationObserver) {
          new MutationObserver(window.__ykSyncTheme).observe(meta, {
            attributes: true,
            attributeFilter: ["content"]
          });
        }
      } catch (e) {}
    });
    document.addEventListener("click", function (event) {
      try {
        var target = event.target;
        if (target && target.closest && target.closest("#settingsBtn")) {
          setTimeout(window.__ykInjectSettings, 60);
        }
      } catch (e) {}
    }, true);
    setTimeout(window.__ykSyncTheme, 300);
    window.__ykSyncTheme();
    window.__ykInjectSettings();
    setInterval(function () {
      window.__ykInjectSettings();
      window.__ykSyncTheme();
    }, 4000);
  } catch (e) {}
})();
""".trimIndent()
}
