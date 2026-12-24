package com.yikatong.app

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * `window.AndroidBridge`：网页端可调用的原生能力。
 * 所有方法在 WebView 的 JS 线程回调，涉及 UI 的操作由 MainActivity 切回主线程。
 */
class NativeBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun isNative(): Boolean = true

    @JavascriptInterface
    fun getVersionName(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun toast(message: String) {
        activity.toast(message)
    }

    @JavascriptInterface
    fun openExternal(url: String) {
        activity.openExternalLink(url)
    }

    @JavascriptInterface
    fun openSettings() {
        activity.openNativeSettings()
    }

    @JavascriptInterface
    fun backupData() {
        activity.startBackup()
    }

    @JavascriptInterface
    fun restoreData() {
        activity.startRestore()
    }

    @JavascriptInterface
    fun retryLoad() {
        activity.reloadHome()
    }

    @JavascriptInterface
    fun setThemeColor(color: String) {
        activity.applyWebThemeColor(color)
    }

    @JavascriptInterface
    fun getClipboard(): String? {
        return try {
            val manager = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            manager.primaryClip?.getItemAt(0)?.coerceToText(activity)?.toString()
        } catch (_: Exception) {
            null
        }
    }

    @JavascriptInterface
    fun setClipboard(text: String): Boolean {
        return try {
            val manager = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            manager.setPrimaryClip(ClipData.newPlainText("亿卡通", text))
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun notificationPermission(): String =
        NotificationHelper.permissionState(activity, activity.prefs)

    @JavascriptInterface
    fun requestNotificationPermission(callbackName: String) {
        activity.requestWebNotificationPermission(callbackName)
    }

    @JavascriptInterface
    fun notify(title: String, body: String) {
        NotificationHelper.show(activity.applicationContext, title, body)
    }

    /**
     * 网页导出/回退下载：保存 base64 内容到系统下载目录。
     * Android 10+ 走 MediaStore（无需权限），旧系统尽量写公共 Download/亿卡通/。
     */
    @JavascriptInterface
    fun saveBase64(name: String, base64: String, mime: String): String {
        return try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val clean = sanitizeName(name)
            val type = mime.ifBlank { guessMime(clean) }
            val location = saveToDownloads(clean, bytes, type)
            "OK:$location"
        } catch (e: Exception) {
            "ERR:${e.message ?: "保存失败"}"
        }
    }

    /**
     * 端侧离线翻译。异步回调 `window.<callbackName>(string[] | null)`；
     * 关闭端侧翻译、无 GMS、模型下载失败时回调 null，网页自动回退服务端。
     */
    @JavascriptInterface
    fun translateAsync(json: String, callbackName: String) {
        if (!isValidCallback(callbackName)) return
        if (!activity.prefs.nativeTranslate) {
            activity.evaluateJs(
                "window." + callbackName + " && window." + callbackName + "(null);" +
                    "try { delete window." + callbackName + "; } catch (e) {}"
            )
            return
        }
        Thread {
            val texts = try {
                LocalTranslator.parseJsonArray(json)
            } catch (_: Exception) {
                emptyList()
            }
            val result = if (texts.isEmpty()) null else LocalTranslator.translateBatch(texts)
            val payload = if (result == null) "null" else JSONArray(result).toString()
            activity.evaluateJs(
                "window." + callbackName + " && window." + callbackName + "(" + payload + ");" +
                    "try { delete window." + callbackName + "; } catch (e) {}"
            )
        }.apply {
            name = "yk-translate"
            isDaemon = true
        }.start()
    }

    private fun saveToDownloads(name: String, bytes: ByteArray, mime: String): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = activity.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/亿卡通/")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IOException("无法创建下载文件")
            try {
                resolver.openOutputStream(uri)?.use { it.write(bytes) }
                    ?: throw IOException("无法写入下载文件")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } catch (e: Exception) {
                runCatching { resolver.delete(uri, null, null) }
                throw e
            }
            return uri.toString()
        }

        val canWritePublic = ContextCompat.checkSelfPermission(
            activity,
            Manifest.permission.WRITE_EXTERNAL_STORAGE
        ) == PackageManager.PERMISSION_GRANTED
        val publicDir = File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            "亿卡通"
        )
        val dir = if (canWritePublic && (publicDir.exists() || publicDir.mkdirs())) {
            publicDir
        } else {
            File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "亿卡通").apply { mkdirs() }
        }
        val file = File(dir, name)
        FileOutputStream(file).use { it.write(bytes) }
        MediaScannerConnection.scanFile(activity, arrayOf(file.absolutePath), arrayOf(mime), null)
        return file.absolutePath
    }

    private fun sanitizeName(raw: String): String {
        var name = raw.substringAfterLast('/').substringAfterLast('\\')
        name = Regex("[\\\\/:*?\"<>|\\r\\n\\t]").replace(name, "_").trim().trim('.')
        if (name.isBlank()) name = "yikatong-card"
        if (name.length > 120) {
            val ext = name.substringAfterLast('.', "")
            val base = name.substringBeforeLast('.')
            name = if (ext.isNotEmpty()) base.take(118 - ext.length) + "." + ext else name.take(120)
        }
        return name
    }

    private fun guessMime(name: String): String =
        when (name.substringAfterLast('.', "").lowercase()) {
            "png" -> "image/png"
            "json" -> "application/json"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            else -> "application/octet-stream"
        }

    private fun isValidCallback(name: String): Boolean {
        if (name.isEmpty() || name.length > 80) return false
        val first = name[0]
        if (!(first.isLetter() || first == '_' || first == '$')) return false
        return name.all { it.isLetterOrDigit() || it == '_' || it == '$' }
    }
}
