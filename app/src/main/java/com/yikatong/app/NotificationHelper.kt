package com.yikatong.app

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * 系统通知：把网页版的 `new Notification(...)` 通过 JS 桥接到 Android 通知栏。
 * 网页版只在「下载推荐榜完成」时发通知，因此统一归到下载完成渠道。
 */
object NotificationHelper {

    private const val CHANNEL_ID = "yikatong_downloads"
    private const val NOTIFY_ID = 1001

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "下载与任务提醒",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "角色卡批量下载完成等提醒"
        }
        manager.createNotificationChannel(channel)
    }

    fun isEnabled(context: Context): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled()

    /**
     * 给网页 `Notification.permission` 用：
     * - granted：已允许
     * - default：还没问过（Android 13+ 可弹系统授权框）
     * - denied：用户拒绝或系统里关闭
     */
    fun permissionState(context: Context, prefs: AppPrefs): String {
        if (isEnabled(context)) return "granted"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return if (prefs.notificationAsked) "denied" else "default"
        }
        return "denied"
    }

    @SuppressLint("MissingPermission")
    fun show(context: Context, title: String, body: String) {
        if (!isEnabled(context)) return
        ensureChannel(context)
        val launch = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pending = PendingIntent.getActivity(
            context,
            0,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_yk)
            .setContentTitle(title.take(80).ifBlank { "亿卡通" })
            .setContentText(body.take(400))
            .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(400)))
            .setAutoCancel(true)
            .setContentIntent(pending)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(NOTIFY_ID, notification)
        } catch (_: SecurityException) {
            // 无通知权限时静默跳过，不影响下载本身。
        }
    }

    fun openSystemNotificationSettings(context: Context) {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.parse("package:${context.packageName}"))
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (_: Exception) {
            // 个别 ROM 没有对应设置页，忽略即可。
        }
    }
}
