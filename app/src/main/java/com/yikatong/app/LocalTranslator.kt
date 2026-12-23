package com.yikatong.app

import android.content.Context
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentificationOptions
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.TranslatorOptions
import com.google.mlkit.nl.translate.TranslateRemoteModel
import org.json.JSONArray
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * 端侧离线翻译引擎（ML Kit On-device Translation）。
 *
 * 特性：
 * - 模型完全运行在手机本地（TensorFlow Lite，GMS 设备自动启用 GPU/NPU 委托加速），
 *   首次使用自动下载对应语言包（约 30MB/语言），之后永久离线、零 token 消耗；
 * - 自动语言识别（Language ID），英文等外语卡自动译为中文，中文内容原样返回；
 * - 翻译结果经同步等待返回给 JS 桥；无 GMS 设备（部分国产 ROM）抛异常时
 *   返回 null，前端自动回退到服务端翻译通道，互不影响。
 */
object LocalTranslator {

    private const val TIMEOUT_SECONDS = 90L
    private val translatorCache = HashMap<String, com.google.mlkit.nl.translate.Translator>()

    /** 批量翻译：texts 中每个元素译为中文，返回与输入等长的数组；失败返回 null。 */
    fun translateBatch(texts: List<String>): List<String>? {
        if (texts.isEmpty()) return emptyList()
        return try {
            val source = detectSource(texts) ?: return null
            // 中文内容无需翻译，直接原样返回
            if (source == "zh") return texts

            val translator = obtainTranslator(source)
            val conditions = DownloadConditions.Builder().build()

            // 确保端侧语言包就绪（首次会下载，之后秒过）
            val model = TranslateRemoteModel.Builder(source).build()
            val dl = AtomicReference<Exception?>(null)
            val dlLatch = CountDownLatch(1)
            RemoteModelManager.getInstance()
                .downloadModelIfNeeded(model, conditions)
                .addOnSuccessListener { dlLatch.countDown() }
                .addOnFailureListener { e -> dl.set(e); dlLatch.countDown() }
            if (!dlLatch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) return null
            dl.get()?.let { if (!it.message.orEmpty().contains("already")) throw it }

            val out = arrayOfNulls<String>(texts.size)
            val latch = CountDownLatch(texts.size)
            val error = AtomicReference<Exception?>(null)
            texts.forEachIndexed { i, text ->
                if (text.isBlank()) {
                    out[i] = text
                    latch.countDown()
                    return@forEachIndexed
                }
                translator.translate(text)
                    .addOnSuccessListener { out[i] = it }
                    .addOnFailureListener { e -> error.compareAndSet(null, e); out[i] = text }
                    .addOnCompleteListener { latch.countDown() }
            }
            if (!latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) return null
            error.get()?.let { throw it }
            out.map { it ?: "" }
        } catch (e: Exception) {
            null // 无 GMS / 模型下载失败 / 超时 → 前端回退服务端
        }
    }

    /** 用批次中最长的非空文本做语言识别（短文本识别不稳）。 */
    private fun detectSource(texts: List<String>): String? {
        val sample = texts.filter { it.isNotBlank() }.maxByOrNull { it.length } ?: return null
        val id = LanguageIdentification.getClient(
            LanguageIdentificationOptions.Builder().setConfidenceThreshold(0.4f).build()
        )
        val code = AtomicReference<String?>(null)
        val latch = CountDownLatch(1)
        id.identifyLanguage(sample)
            .addOnSuccessListener { code.set(it); latch.countDown() }
            .addOnFailureListener { latch.countDown() }
        latch.await(15, TimeUnit.SECONDS)
        val raw = code.get() ?: return null
        if (raw == "und" || raw == "zh") return raw // und=无法识别，zh=中文
        // 语言 ID 返回 BCP-47，TranslateLanguage 支持 fromLanguageTag 转换
        return TranslateLanguage.fromLanguageTag(raw) ?: return null
    }

    private fun obtainTranslator(source: String): com.google.mlkit.nl.translate.Translator {
        synchronized(translatorCache) {
            translatorCache[source]?.let { return it }
            val options = TranslatorOptions.Builder()
                .setSourceLanguage(source)
                .setTargetLanguage(TranslateLanguage.CHINESE)
                .build()
            val t = Translation.getClient(options)
            translatorCache[source] = t
            return t
        }
    }

    /** 释放全部翻译器资源（Activity 销毁时调用）。 */
    fun closeAll() {
        synchronized(translatorCache) {
            translatorCache.values.forEach { it.close() }
            translatorCache.clear()
        }
    }

    /** 解析 JS 桥传入的 JSON 字符串数组。 */
    fun parseJsonArray(json: String): List<String> {
        val arr = JSONArray(json)
        return (0 until arr.length()).map { arr.optString(it, "") }
    }
}
