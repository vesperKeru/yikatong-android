package com.yikatong.app

import android.content.Context
import android.net.Uri

/**
 * 应用级设置（不包含网页端收藏/API Key）。
 *
 * 网页版的收藏、翻译引擎与 API Key 仍保存在 WebView 的 localStorage 中，
 * 这里只存「壳」自己的配置：站点地址、sharecode、是否启用端侧翻译等。
 */
class AppPrefs(context: Context) {

    private val sp = context.applicationContext
        .getSharedPreferences("yk_app_prefs", Context.MODE_PRIVATE)

    var baseUrl: String
        get() = sp.getString(KEY_BASE_URL, BuildConfig.DEFAULT_BASE_URL)
            ?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_BASE_URL
        set(value) = sp.edit().putString(KEY_BASE_URL, value).apply()

    var shareCode: String
        get() = sp.getString(KEY_SHARE_CODE, BuildConfig.DEFAULT_SHARE_CODE) ?: ""
        set(value) = sp.edit().putString(KEY_SHARE_CODE, value).apply()

    /** 是否优先使用 ML Kit 端侧离线翻译；关闭后网页会自动回退服务端翻译。 */
    var nativeTranslate: Boolean
        get() = sp.getBoolean(KEY_NATIVE_TRANSLATE, true)
        set(value) = sp.edit().putBoolean(KEY_NATIVE_TRANSLATE, value).apply()

    var notificationAsked: Boolean
        get() = sp.getBoolean(KEY_NOTIFICATION_ASKED, false)
        set(value) = sp.edit().putBoolean(KEY_NOTIFICATION_ASKED, value).apply()

    var legacyStorageAsked: Boolean
        get() = sp.getBoolean(KEY_LEGACY_STORAGE_ASKED, false)
        set(value) = sp.edit().putBoolean(KEY_LEGACY_STORAGE_ASKED, value).apply()

    /** 当前应打开的首页（自动带上 sharecode）。 */
    fun homeUrl(): String {
        val raw = baseUrl.trim().ifEmpty { BuildConfig.DEFAULT_BASE_URL }
        val builder = Uri.parse(raw).buildUpon()
        val code = shareCode.trim()
        if (code.isNotEmpty()) builder.appendQueryParameter("sharecode", code)
        return builder.build().toString()
    }

    fun resetToDefaults() {
        baseUrl = BuildConfig.DEFAULT_BASE_URL
        shareCode = BuildConfig.DEFAULT_SHARE_CODE
        nativeTranslate = true
    }

    private companion object {
        const val KEY_BASE_URL = "base_url"
        const val KEY_SHARE_CODE = "share_code"
        const val KEY_NATIVE_TRANSLATE = "native_translate"
        const val KEY_NOTIFICATION_ASKED = "notification_asked"
        const val KEY_LEGACY_STORAGE_ASKED = "legacy_storage_asked"
    }
}
