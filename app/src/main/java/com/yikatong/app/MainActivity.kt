package com.yikatong.app

import org.json.JSONArray
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.io.File
import java.io.FileOutputStream

/**
 * 亿卡通 Android 版：WebView 壳 + 原生能力桥。
 *
 * 架构说明：
 * - 前端复用网页版全部功能（四站点浏览、翻译、收藏、导出标准 V2 卡）。
 * - 导出角色卡时前端生成真实 HTTP 下载链接，由 DownloadListener 接管，
 *   直接落到系统 Download 目录；无法直连时回退到 Bridge.saveBase64()。
 * - Bridge 预留端侧离线翻译接口（translate()），后续接 ML Kit 或 llama.cpp
 *   时无需改动前端调用方式。
 */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private var homeUrl: String = BuildConfig.DEFAULT_URL

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        web = WebView(this)
        setContentView(web)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true            // localStorage：收藏、标签权重、设置
            databaseEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = true
            mediaPlaybackRequiresUserGesture = false
            userAgentString = "$userAgentString YikatongAndroid/1.0"   // 前端可据此识别原生壳
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        // JS 桥：网页端通过 window.AndroidBridge 调用原生能力
        web.addJavascriptInterface(Bridge(this), "AndroidBridge")

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                // 站内链接留在壳内；外部站点（详情页"去原站"等）交给系统浏览器
                val host = Uri.parse(url).host ?: return false
                val inside = host.endsWith("workbuddy.host") ||
                        host.endsWith("wyvern.chat") ||
                        host.endsWith("taverncard.com") ||
                        host.endsWith("risuai.net") || host.endsWith("risuai.xyz") ||
                        host.endsWith("xstavern.com")
                return if (inside) false else tryOpenExternal(url)
            }
        }

        web.webChromeClient = WebChromeClient()

        // 角色卡下载：交给系统 DownloadManager 落到公共 Download/亿卡通/
        web.setDownloadListener(downloadListener())

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState == null) {
            web.loadUrl(homeUrl)
        } else {
            web.restoreState(savedInstanceState)
        }
    }

    override fun onDestroy() {
        LocalTranslator.closeAll()
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    /** 释放资源。 */
    fun destroy() {
        LocalTranslator.closeAll()
    }

    /** 在 WebView 主线程执行一段 JS（供桥回调使用）。 */
    fun evaluateJs(js: String) {
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    private fun tryOpenExternal(url: String): Boolean {
        return try {
            startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(url)))
            true
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, "未找到可打开该链接的应用", Toast.LENGTH_SHORT).show()
            true // 已在壳外处理，不再让 WebView 加载
        }
    }

    private fun downloadListener() = DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
        val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
        try {
            val req = DownloadManager.Request(Uri.parse(url)).apply {
                setTitle(name)
                setDescription("亿卡通角色卡下载")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(
                    Environment.DIRECTORY_DOWNLOADS,
                    "亿卡通/$name"
                )
                setMimeType(mimeType ?: "application/octet-stream")
                CookieManager.getInstance().apply {
                    setAcceptCookie(true)
                    val cookie = getCookie(url)
                    if (!cookie.isNullOrBlank()) addRequestHeader("Cookie", cookie)
                }
                addRequestHeader("User-Agent", userAgent ?: web.settings.userAgentString)
            }
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(req)
            Toast.makeText(this, "已开始下载：$name（Download/亿卡通/）", Toast.LENGTH_LONG).show()
        } catch (e: Exception) {
            // 回退：让前端经 Bridge.saveBase64() 走 JS 桥写入
            web.evaluateJavascript(
                "window.__ykDownloadFallback && window.__ykDownloadFallback(${JsSan.quote(url)})",
                null
            )
            Toast.makeText(this, "下载失败：${e.message}", Toast.LENGTH_SHORT).show()
        }
    }
}

/** JS 桥：网页端可调用的原生能力，全部方法在 JS 线程回调。 */
class Bridge(private val activity: MainActivity) {

    /** 保存 base64 内容到公共 Download/亿卡通/ 目录（导出兜底通道）。 */
    @JavascriptInterface
    fun saveBase64(name: String, base64: String, mime: String): String {
        return try {
            val clean = name.replace(Regex("[\\\\/:*?\"<>|]"), "_")
            val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            val sub = File(dir, "亿卡通").apply { mkdirs() }
            val f = File(sub, clean)
            FileOutputStream(f).use { it.write(android.util.Base64.decode(base64, android.util.Base64.DEFAULT)) }
            "OK:${f.absolutePath}"
        } catch (e: Exception) {
            "ERR:${e.message}"
        }
    }

    /** 读取纯文本剪贴板。 */
    @JavascriptInterface
    fun getClipboard(): String? = try {
        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.primaryClip?.getItemAt(0)?.text?.toString()
    } catch (e: Exception) { null }

    /** 弹原生 toast。 */
    @JavascriptInterface
    fun toast(msg: String) {
        activity.runOnUiThread { Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show() }
    }

    /**
     * 端侧离线翻译（ML Kit 本地模型，TFLite/GPU-NPU 加速）。
     * 异步回调：翻译完成后调用 window.<callbackName>(jsonArrayOrNull)。
     * 返回 null 时前端自动回退服务端翻译通道。
     */
    @JavascriptInterface
    fun translateAsync(json: String, callbackName: String) {
        Thread {
            val texts = try { LocalTranslator.parseJsonArray(json) } catch (e: Exception) { emptyList() }
            val result = if (texts.isEmpty()) null else LocalTranslator.translateBatch(texts)
            val payload = result?.let { JSONArray(it).toString() } ?: "null"
            activity.evaluateJs(
                "window.$callbackName && window.$callbackName($payload); delete window.$callbackName;"
            )
        }.start()
    }

    /** 是否为原生壳（前端用 window.AndroidBridge && AndroidBridge.isNative() 判断）。 */
    @JavascriptInterface
    fun isNative(): Boolean = true
}

/** JS 字符串安全转义小工具。 */
object JsSan {
    fun quote(s: String): String = "\"" + s
        .replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\""
}
