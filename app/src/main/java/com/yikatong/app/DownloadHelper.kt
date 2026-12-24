package com.yikatong.app

import android.Manifest
import android.app.DownloadManager
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.webkit.CookieManager
import android.webkit.URLUtil
import androidx.core.content.ContextCompat

/** 把网页触发的下载交给系统 DownloadManager，统一落到 Download/亿卡通/。 */
object DownloadHelper {

    data class Result(
        val ok: Boolean,
        val fileName: String = "",
        val location: String = "",
        val message: String = ""
    )

    private val FILENAME_STAR = Regex("filename\\*\\s*=\\s*(?:UTF-8'')?([^;]+)", RegexOption.IGNORE_CASE)
    private val FILENAME_PLAIN = Regex("filename\\s*=\\s*\"?([^\";]+)\"?", RegexOption.IGNORE_CASE)
    private val BAD_CHARS = Regex("[\\\\/:*?\"<>|\\r\\n\\t]")

    fun enqueue(
        context: Context,
        url: String,
        userAgent: String?,
        contentDisposition: String?,
        mimeType: String?
    ): Result {
        return try {
            val name = resolveFileName(url, contentDisposition, mimeType)
            val mime = resolveMime(name, mimeType)
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setTitle(name)
                setDescription("亿卡通角色卡下载")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setMimeType(mime)
                setAllowedOverMetered(true)
                setAllowedOverRoaming(true)
                val ua = userAgent ?: System.getProperty("http.agent")
                if (!ua.isNullOrBlank()) addRequestHeader("User-Agent", ua)
                CookieManager.getInstance().getCookie(url)
                    ?.takeIf { it.isNotBlank() }
                    ?.let { addRequestHeader("Cookie", it) }
            }

            val canWritePublic = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ||
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
                ) == PackageManager.PERMISSION_GRANTED

            val location = if (canWritePublic) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "亿卡通/$name")
                "Download/亿卡通/"
            } else {
                request.setDestinationInExternalFilesDir(
                    context,
                    Environment.DIRECTORY_DOWNLOADS,
                    "亿卡通/$name"
                )
                "应用专属下载目录"
            }

            val manager = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            manager.enqueue(request)
            Result(ok = true, fileName = name, location = location)
        } catch (e: Exception) {
            Result(ok = false, message = e.message ?: "下载失败")
        }
    }

    fun resolveFileName(url: String, contentDisposition: String?, mimeType: String?): String {
        val fromHeader = contentDisposition?.let { cd ->
            FILENAME_STAR.find(cd)?.groupValues?.getOrNull(1)?.trim()?.trim('"')
                ?: FILENAME_PLAIN.find(cd)?.groupValues?.getOrNull(1)?.trim()?.trim('"')
        }
        var name = fromHeader?.takeIf { it.isNotBlank() }
            ?: Uri.decode(url.substringBefore('?').substringAfterLast('/').ifBlank {
                URLUtil.guessFileName(url, contentDisposition, mimeType)
            })
        name = name.substringAfterLast('/').substringAfterLast('\\')
        name = BAD_CHARS.replace(name, "_").trim().trim('.')
        if (name.isBlank()) name = "yikatong-card"
        if (!name.contains('.')) {
            when {
                mimeType?.contains("png", ignoreCase = true) == true -> name += ".png"
                mimeType?.contains("json", ignoreCase = true) == true -> name += ".json"
            }
        }
        if (name.length > 120) {
            val ext = name.substringAfterLast('.', "")
            val base = name.substringBeforeLast('.')
            name = if (ext.isNotEmpty()) {
                base.take(118 - ext.length) + "." + ext
            } else {
                name.take(120)
            }
        }
        return name
    }

    private fun resolveMime(name: String, declared: String?): String {
        if (!declared.isNullOrBlank() && declared != "application/octet-stream") return declared
        return when (name.substringAfterLast('.', "").lowercase()) {
            "png" -> "image/png"
            "json" -> "application/json"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            else -> declared?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
        }
    }
}
