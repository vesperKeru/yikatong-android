package com.yikatong.app

import android.net.Uri

/** URL 白名单与地址规范化（设置页、WebView 与外链共用）。 */
object UrlPolicy {

    private val LOCAL_HOSTS = setOf("localhost", "127.0.0.1")

    fun isHttp(url: String): Boolean =
        url.startsWith("http://", ignoreCase = true) || url.startsWith("https://", ignoreCase = true)

    /** 仅允许 http/https/mailto/tel 交给系统处理，拒绝 file/content/javascript 等。 */
    fun isSafeExternal(url: String): Boolean {
        val scheme = Uri.parse(url).scheme?.lowercase() ?: return false
        return scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel"
    }

    /** 设置页校验：只接受 https；本机服务可用 http://127.0.0.1 或 localhost。 */
    fun isValidBase(raw: String): Boolean {
        val uri = Uri.parse(raw.trim())
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (uri.userInfo != null) return false
        if (scheme == "https") return host.isNotBlank()
        if (scheme == "http") return host in LOCAL_HOSTS
        return false
    }

    /**
     * 如果用户把带 ?sharecode=... 的完整链接粘到「服务器地址」里，
     * 自动拆出 sharecode 并返回去掉该参数后的地址。
     */
    fun splitShareCode(raw: String): Pair<String, String?> {
        val trimmed = raw.trim()
        val uri = Uri.parse(trimmed)
        val code = uri.getQueryParameter("sharecode")
        if (code == null) return trimmed to null
        val builder = uri.buildUpon().clearQuery()
        uri.queryParameterNames.forEach { name ->
            if (name != "sharecode") {
                uri.getQueryParameters(name).forEach { value ->
                    builder.appendQueryParameter(name, value)
                }
            }
        }
        return builder.build().toString() to code
    }

    /** 判断链接是否仍属于当前站点（只把同源链接留在壳内，其余交系统浏览器）。 */
    fun isInside(url: String, baseHost: String?): Boolean {
        if (!isHttp(url) || baseHost.isNullOrBlank()) return false
        val host = Uri.parse(url).host?.lowercase() ?: return false
        val base = baseHost.lowercase()
        return host == base || host.endsWith(".$base")
    }
}
