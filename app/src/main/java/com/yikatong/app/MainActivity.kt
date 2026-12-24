package com.yikatong.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 亿卡通 Android v1.1：网页版 v1.3 的 WebView 外壳 + 原生系统集成。
 *
 * 网页端保持原样，原生层补齐：
 *  - JS alert/confirm/prompt 对话框（网页清缓存、退出登录、批量下载确认都依赖 confirm）
 *  - 批量下载完成通知（网页 Notification -> 原生通知，背景可见性同步）
 *  - 返回键先关详情/弹窗；剪贴板、blob 导出、下载、外链分流
 *  - 离线兜底页（assets/offline.html）
 *  - 主题色同步系统栏；站点地址/sharecode/端侧翻译设置；收藏/API Key 备份恢复
 */
class MainActivity : ComponentActivity() {

    lateinit var prefs: AppPrefs

    private var webView: WebView? = null
    private var documentStartSupported = false
    private var pendingNotificationCallback: String? = null
    private var pendingRestoreData: String? = null
    private var lastMainFrameFailed = false

    private var webDark by mutableStateOf(false)
    private var showSettings by mutableStateOf(false)

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            prefs.notificationAsked = true
            val callback = pendingNotificationCallback
            pendingNotificationCallback = null
            if (callback != null) {
                sendNotificationPermission(callback, if (granted) "granted" else "denied")
            }
        }

    private val legacyStorageLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* 失败时回退应用专属目录 */ }

    private val createBackupLauncher =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
            if (uri != null) writeBackup(uri)
        }

    private val openBackupLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri != null) readBackup(uri)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = AppPrefs(this)
        NotificationHelper.ensureChannel(this)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

        requestLegacyStorageIfNeeded()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                handleBack()
            }
        })

        setContent {
            YkTheme(dark = webDark) {
                Box(Modifier.fillMaxSize()) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { createWebView() }
                    )
                    if (showSettings) {
                        NativeSettingsSheet(
                            prefs = prefs,
                            onDismiss = { showSettings = false },
                            onSaved = {
                                showSettings = false
                                reloadHome()
                            },
                            onBackup = { startBackup() },
                            onRestore = { startRestore() }
                        )
                    }
                }
            }
        }
    }

    // --------------------------------------------------------------------- WebView

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val web = WebView(this)
        webView = web
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(false)
            allowContentAccess = false
            allowFileAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            userAgentString = userAgentString + " YikatongAndroid/" + BuildConfig.VERSION_NAME
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            web.settings.safeBrowsingEnabled = true
        }

        android.webkit.CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, true)
        }

        web.addJavascriptInterface(NativeBridge(this), "AndroidBridge")

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (!request.isForMainFrame) return false
                if (!UrlPolicy.isHttp(url)) {
                    openExternalOnUi(url)
                    return true
                }
                val baseHost = Uri.parse(prefs.homeUrl()).host
                if (UrlPolicy.isInside(url, baseHost)) return false
                openExternalOnUi(url)
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                try {
                    if (!documentStartSupported) {
                        view.evaluateJavascript(JsBootstrap.SCRIPT, null)
                    }
                    if (url.startsWith("file:///android_asset/")) {
                        view.clearHistory()
                        return
                    }
                    if (url.startsWith("http://") || url.startsWith("https://")) {
                        if (lastMainFrameFailed) {
                            lastMainFrameFailed = false
                            return
                        }
                        pendingRestoreData?.let { data ->
                            pendingRestoreData = null
                            applyWebBackupData(data)
                        }
                    }
                } catch (_: Exception) {
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (!request.isForMainFrame) return
                if (request.url.toString().startsWith("file:///android_asset/")) return
                lastMainFrameFailed = true
                showOfflinePage()
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: RenderProcessGoneDetail
            ): Boolean {
                if (webView === view) {
                    webView = null
                    view.destroy()
                }
                Toast.makeText(
                    applicationContext,
                    "页面渲染进程已退出，正在重新加载",
                    Toast.LENGTH_SHORT
                ).show()
                if (!isFinishing && !isDestroyed) recreate()
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onJsAlert(
                view: WebView,
                url: String,
                message: String,
                result: JsResult
            ): Boolean {
                showJsDialog(message, result, isConfirm = false)
                return true
            }

            override fun onJsConfirm(
                view: WebView,
                url: String,
                message: String,
                result: JsResult
            ): Boolean {
                showJsDialog(message, result, isConfirm = true)
                return true
            }

            override fun onJsPrompt(
                view: WebView,
                url: String,
                message: String,
                defaultValue: String?,
                result: JsPromptResult
            ): Boolean {
                showJsPrompt(message, defaultValue, result)
                return true
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (BuildConfig.DEBUG) {
                    Log.d(
                        "YkWeb",
                        "${message.message()} @${message.lineNumber()} ${message.sourceId()}"
                    )
                }
                return true
            }
        }

        web.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            handleDownload(url, userAgent, contentDisposition, mimeType)
        }

        installBootstrap(web)
        web.setBackgroundColor(
            if (webDark) Color.parseColor("#0E0C17") else Color.parseColor("#F7F5FB")
        )
        web.loadUrl(prefs.homeUrl())
        return web
    }

    private fun installBootstrap(web: WebView) {
        documentStartSupported = try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(web, JsBootstrap.SCRIPT, setOf("*"))
                true
            } else {
                false
            }
        } catch (_: Throwable) {
            false
        }
    }

    // --------------------------------------------------------------------- 对话框 / 返回 / 剪贴板

    private fun showJsDialog(message: String, result: JsResult, isConfirm: Boolean) {
        if (isFinishing || isDestroyed) {
            result.cancel()
            return
        }
        val builder = MaterialAlertDialogBuilder(this)
            .setTitle("亿卡通")
            .setMessage(message)
            .setOnCancelListener { result.cancel() }
        if (isConfirm) {
            builder.setPositiveButton("确定") { _, _ -> result.confirm() }
                .setNegativeButton("取消") { _, _ -> result.cancel() }
        } else {
            builder.setPositiveButton("知道了") { _, _ -> result.confirm() }
        }
        builder.show()
    }

    private fun showJsPrompt(message: String, defaultValue: String?, result: JsPromptResult) {
        if (isFinishing || isDestroyed) {
            result.cancel()
            return
        }
        val input = EditText(this).apply {
            setText(defaultValue ?: "")
            setSelection(text.length)
        }
        val density = resources.displayMetrics.density
        val container = FrameLayout(this).apply {
            val pad = (20 * density).toInt()
            setPadding(pad, pad / 2, pad, 0)
            addView(input)
        }
        MaterialAlertDialogBuilder(this)
            .setTitle("亿卡通")
            .setMessage(message)
            .setView(container)
            .setPositiveButton("确定") { _, _ -> result.confirm(input.text.toString()) }
            .setNegativeButton("取消") { _, _ -> result.cancel() }
            .setOnCancelListener { result.cancel() }
            .show()
    }

    private fun handleBack() {
        if (showSettings) {
            showSettings = false
            return
        }
        val view = webView
        if (view == null) {
            finish()
            return
        }
        if (view.url?.startsWith("file:///android_asset/offline.html") == true) {
            finish()
            return
        }
        try {
            view.evaluateJavascript(
                "(function(){try{return window.__ykHandleBack ? window.__ykHandleBack() : false;}catch(e){return false;}})()"
            ) { result ->
                if (result == "true") return@evaluateJavascript
                if (view.canGoBack()) view.goBack() else finish()
            }
        } catch (_: Exception) {
            finish()
        }
    }

    // --------------------------------------------------------------------- 下载 / 外链

    private fun handleDownload(
        url: String,
        userAgent: String?,
        contentDisposition: String?,
        mimeType: String?
    ) {
        if (url.startsWith("blob:", ignoreCase = true) || url.startsWith("data:", ignoreCase = true)) {
            val name = DownloadHelper.resolveFileName(
                if (url.startsWith("blob:", ignoreCase = true)) "yikatong-card" else url,
                contentDisposition,
                mimeType
            )
            evaluateJs(
                "window.__ykSaveAnchor && window.__ykSaveAnchor(" +
                    JSONObject.quote(url) + "," + JSONObject.quote(name) + ")"
            )
            return
        }
        if (!UrlPolicy.isHttp(url)) {
            toast("不支持下载该链接")
            return
        }
        val result = DownloadHelper.enqueue(this, url, userAgent, contentDisposition, mimeType)
        if (result.ok) {
            toast("已开始下载：${result.fileName} → ${result.location}")
        } else {
            toast("下载失败：${result.message}")
        }
    }

    fun openExternalLink(url: String) {
        runOnUiThread { openExternalOnUi(url) }
    }

    private fun openExternalOnUi(url: String) {
        if (isFinishing || isDestroyed) return
        if (!UrlPolicy.isSafeExternal(url)) {
            Toast.makeText(this, "已拦截不安全的链接", Toast.LENGTH_SHORT).show()
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "未找到可打开该链接的应用", Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            Toast.makeText(this, "无法打开该链接", Toast.LENGTH_SHORT).show()
        }
    }

    // --------------------------------------------------------------------- 设置 / 主题 / 通知

    fun openNativeSettings() {
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            showSettings = true
        }
    }

    fun reloadHome() {
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            val view = webView
            if (view == null) {
                Toast.makeText(this, "页面尚未就绪", Toast.LENGTH_SHORT).show()
            } else {
                lastMainFrameFailed = false
                view.loadUrl(prefs.homeUrl())
            }
        }
    }

    fun applyWebThemeColor(colorString: String) {
        val parsed = try {
            Color.parseColor(colorString)
        } catch (_: Exception) {
            return
        }
        runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            val dark = ColorUtils.calculateLuminance(parsed) < 0.5
            webDark = dark
            @Suppress("DEPRECATION")
            window.statusBarColor = parsed
            @Suppress("DEPRECATION")
            window.navigationBarColor = parsed
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = !dark
            controller.isAppearanceLightNavigationBars = !dark
            webView?.setBackgroundColor(parsed)
        }
    }

    fun requestWebNotificationPermission(callbackName: String) {
        if (!isValidCallback(callbackName)) return
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            if (NotificationHelper.isEnabled(this)) {
                sendNotificationPermission(callbackName, "granted")
                return@runOnUiThread
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                pendingNotificationCallback = callbackName
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                prefs.notificationAsked = true
                NotificationHelper.openSystemNotificationSettings(this)
                sendNotificationPermission(callbackName, "denied")
            }
        }
    }

    private fun sendNotificationPermission(callbackName: String, state: String) {
        evaluateJs(
            "window." + callbackName + " && window." + callbackName + "(" +
                JSONObject.quote(state) + ")"
        )
    }

    // --------------------------------------------------------------------- 备份 / 恢复

    fun startBackup() {
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            val stamp = SimpleDateFormat("yyyyMMdd-HHmm", Locale.getDefault()).format(Date())
            createBackupLauncher.launch("yikatong-backup-$stamp.json")
        }
    }

    fun startRestore() {
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            openBackupLauncher.launch(arrayOf("*/*"))
        }
    }

    private fun writeBackup(uri: Uri) {
        val view = webView
        if (view == null || view.url?.startsWith("http") != true) {
            toast("页面尚未就绪，无法备份")
            return
        }
        view.evaluateJavascript(COLLECT_BACKUP_JS) { raw ->
            val data = decodeJsString(raw)
            if (data == null) {
                toast("备份失败：无法读取网页数据")
                return@evaluateJavascript
            }
            val backup = try {
                JSONObject(data)
            } catch (_: Exception) {
                toast("备份失败：数据格式异常")
                return@evaluateJavascript
            }
            try {
                backup.put(
                    "prefs",
                    JSONObject().apply {
                        put("baseUrl", prefs.baseUrl)
                        put("shareCode", prefs.shareCode)
                        put("nativeTranslate", prefs.nativeTranslate)
                    }
                )
                backup.put("androidVersion", BuildConfig.VERSION_NAME)
            } catch (_: Exception) {
            }
            Thread {
                val ok = try {
                    val bytes = backup.toString(2).toByteArray(Charsets.UTF_8)
                    contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes) } != null
                } catch (_: Exception) {
                    false
                }
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        toast(if (ok) "备份已保存" else "备份写入失败")
                    }
                }
            }.start()
        }
    }

    private fun readBackup(uri: Uri) {
        Thread {
            val text = try {
                contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { reader ->
                    val sb = StringBuilder()
                    var line = reader.readLine()
                    while (line != null) {
                        sb.append(line).append('\n')
                        if (sb.length > 8_000_000) throw IOException("备份文件过大")
                        line = reader.readLine()
                    }
                    sb.toString()
                }
            } catch (_: Exception) {
                null
            }
            if (text.isNullOrBlank()) {
                runOnUiThread { if (!isDestroyed) toast("读取备份失败") }
                return@Thread
            }
            val backup = try {
                JSONObject(text)
            } catch (_: Exception) {
                runOnUiThread { if (!isDestroyed) toast("不是有效的备份 JSON") }
                return@Thread
            }
            if (backup.optString("app") != BACKUP_APP) {
                runOnUiThread { if (!isDestroyed) toast("不是亿卡通安卓版的备份文件") }
                return@Thread
            }
            val localStorage = backup.optJSONObject("localStorage")
            if (localStorage == null) {
                runOnUiThread { if (!isDestroyed) toast("备份中没有网页数据") }
                return@Thread
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                MaterialAlertDialogBuilder(this)
                    .setTitle("恢复备份")
                    .setMessage("将用备份覆盖当前收藏、网页设置、偏好与 API Key，并恢复站点地址。是否继续？")
                    .setNegativeButton("取消", null)
                    .setPositiveButton("恢复") { _, _ ->
                        applyBackupPrefs(backup)
                        pendingRestoreData = localStorage.toString()
                        reloadHome()
                    }
                    .show()
            }
        }.start()
    }

    private fun applyBackupPrefs(backup: JSONObject) {
        val nativePrefs = backup.optJSONObject("prefs") ?: return
        val url = nativePrefs.optString("baseUrl")
        if (url.isNotBlank() && UrlPolicy.isValidBase(url)) prefs.baseUrl = url
        if (nativePrefs.has("shareCode")) prefs.shareCode = nativePrefs.optString("shareCode")
        if (nativePrefs.has("nativeTranslate")) {
            prefs.nativeTranslate = nativePrefs.optBoolean("nativeTranslate", true)
        }
    }

    private fun applyWebBackupData(data: String) {
        val view = webView ?: return
        val script = "(function(d){try{var n=0;for(var k in d){if(Object.prototype.hasOwnProperty.call(d,k)&&typeof d[k]==='string'){localStorage.setItem(k,d[k]);n++;}}return 'OK:'+n;}catch(e){return 'ERR:'+(e&&e.message);}})(" +
            data + ")"
        try {
            view.evaluateJavascript(script) { raw ->
                val result = decodeJsString(raw)
                if (result != null && result.startsWith("OK:")) {
                    toast("已恢复备份，正在重新加载")
                    view.reload()
                } else {
                    toast("恢复失败：备份数据无法写入当前站点")
                }
            }
        } catch (_: Exception) {
            toast("恢复失败")
        }
    }

    // --------------------------------------------------------------------- 工具

    fun evaluateJs(js: String) {
        runOnUiThread {
            if (isFinishing || isDestroyed) return@runOnUiThread
            try {
                webView?.evaluateJavascript(js, null)
            } catch (_: Exception) {
            }
        }
    }

    fun toast(message: String) {
        runOnUiThread {
            if (!isFinishing && !isDestroyed) {
                Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun requestLegacyStorageIfNeeded() {
        if (Build.VERSION.SDK_INT > Build.VERSION_CODES.P) return
        if (ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        ) return
        if (prefs.legacyStorageAsked) return
        prefs.legacyStorageAsked = true
        legacyStorageLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
    }

    private fun showOfflinePage() {
        val view = webView ?: return
        val current = view.url ?: ""
        if (current.startsWith("file:///android_asset/offline.html")) return
        view.loadUrl("file:///android_asset/offline.html")
    }

    private fun decodeJsString(raw: String?): String? {
        if (raw == null || raw == "null") return null
        return try {
            JSONTokener(raw).nextValue() as? String
        } catch (_: Exception) {
            null
        }
    }

    private fun isValidCallback(name: String): Boolean {
        if (name.isEmpty() || name.length > 80) return false
        val first = name[0]
        if (!(first.isLetter() || first == '_' || first == '$')) return false
        return name.all { it.isLetterOrDigit() || it == '_' || it == '$' }
    }

    // --------------------------------------------------------------------- 生命周期

    override fun onResume() {
        super.onResume()
        evaluateJs(
            "window.__ykSetHidden && window.__ykSetHidden(false);" +
                "window.__ykRefreshNotifyPermission && window.__ykRefreshNotifyPermission();"
        )
    }

    override fun onPause() {
        // 不调用 WebView.onPause()：批量下载任务依赖网页定时轮询，
        // 退到后台后仍需继续轮询才能触发“下载完成”系统通知。
        evaluateJs("window.__ykSetHidden && window.__ykSetHidden(true);")
        super.onPause()
    }

    override fun onDestroy() {
        webView?.let { view ->
            try {
                view.removeJavascriptInterface("AndroidBridge")
                view.stopLoading()
                view.destroy()
            } catch (_: Exception) {
            }
        }
        webView = null
        super.onDestroy()
    }

    private companion object {
        const val BACKUP_APP = "yikatong-android"

        const val COLLECT_BACKUP_JS =
            """(function(){try{var out={};for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(!k)continue;if(k.indexOf("wyvern_zh_cache_")===0)continue;if(k.indexOf("wyvern_zh_")===0||k==="yk_notify_asked")out[k]=localStorage.getItem(k);}return JSON.stringify({app:"yikatong-android",schema:1,exportedAt:new Date().toISOString(),localStorage:out});}catch(e){return null;}})()"""
    }
}
