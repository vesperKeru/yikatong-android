package com.yikatong.app

import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentificationOptions
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import org.json.JSONArray
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * 端侧离线翻译（ML Kit On-device Translation）。
 *
 * - 自动识别批次里最长的文本，外语→中文；中文直接原样返回；
 * - 首次使用通过 downloadModelIfNeeded 同时确保「源语言 + 中文」语言包就绪，
 *   之后完全离线、零 token；无 GMS 或下载失败时返回 null，由网页回退服务端翻译；
 * - 实际调用在 JS 桥的后台线程里，不阻塞 UI。
 */
object LocalTranslator {

    private const val TIMEOUT_SECONDS = 90L

    private val translatorCache = HashMap<String, Translator>()

    fun translateBatch(texts: List<String>): List<String>? {
        if (texts.isEmpty()) return emptyList()
        return try {
            val source = detectSource(texts) ?: return null
            if (source == "zh") return texts

            val translator = obtainTranslator(source)

            // 同时准备源语言与目标语言模型（原实现只下载了源语言模型，
            // 首次离线翻译会因缺目标模型失败）。
            val conditions = DownloadConditions.Builder().build()
            val downloadError = AtomicReference<Exception?>(null)
            val downloadLatch = CountDownLatch(1)
            translator.downloadModelIfNeeded(conditions)
                .addOnSuccessListener { downloadLatch.countDown() }
                .addOnFailureListener { e ->
                    downloadError.set(e)
                    downloadLatch.countDown()
                }
            if (!downloadLatch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) return null
            if (downloadError.get() != null) return null

            val out = arrayOfNulls<String>(texts.size)
            val latch = CountDownLatch(texts.size)
            val error = AtomicReference<Exception?>(null)
            texts.forEachIndexed { index, text ->
                if (text.isBlank()) {
                    out[index] = text
                    latch.countDown()
                    return@forEachIndexed
                }
                translator.translate(text)
                    .addOnSuccessListener { out[index] = it }
                    .addOnFailureListener { e ->
                        error.compareAndSet(null, e)
                        out[index] = text
                    }
                    .addOnCompleteListener { latch.countDown() }
            }
            if (!latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) return null
            error.get()?.let { throw it }
            out.map { it ?: "" }
        } catch (_: Exception) {
            null
        }
    }

    /** 用批次中最长的非空文本做语言识别（短文本识别不稳）。 */
    private fun detectSource(texts: List<String>): String? {
        val sample = texts.filter { it.isNotBlank() }.maxByOrNull { it.length } ?: return null
        val identifier = LanguageIdentification.getClient(
            LanguageIdentificationOptions.Builder().setConfidenceThreshold(0.4f).build()
        )
        try {
            val code = AtomicReference<String?>(null)
            val latch = CountDownLatch(1)
            identifier.identifyLanguage(sample)
                .addOnSuccessListener {
                    code.set(it)
                    latch.countDown()
                }
                .addOnFailureListener { latch.countDown() }
            latch.await(15, TimeUnit.SECONDS)
            val raw = code.get() ?: return null
            if (raw == "und" || raw == "zh") return raw
            return TranslateLanguage.fromLanguageTag(raw)
        } catch (_: Exception) {
            return null
        } finally {
            identifier.close()
        }
    }

    private fun obtainTranslator(source: String): Translator {
        synchronized(translatorCache) {
            translatorCache[source]?.let { return it }
            val options = TranslatorOptions.Builder()
                .setSourceLanguage(source)
                .setTargetLanguage(TranslateLanguage.CHINESE)
                .build()
            val translator = Translation.getClient(options)
            translatorCache[source] = translator
            return translator
        }
    }

    /** 解析 JS 桥传入的 JSON 字符串数组。 */
    fun parseJsonArray(json: String): List<String> {
        val arr = JSONArray(json)
        return (0 until arr.length()).map { arr.optString(it, "") }
    }
}
