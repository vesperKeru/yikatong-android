package com.yikatong.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NativeSettingsSheet(
    prefs: AppPrefs,
    onDismiss: () -> Unit,
    onSaved: () -> Unit,
    onBackup: () -> Unit,
    onRestore: () -> Unit
) {
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var baseUrl by remember { mutableStateOf(prefs.baseUrl) }
    var shareCode by remember { mutableStateOf(prefs.shareCode) }
    var nativeTranslate by remember { mutableStateOf(prefs.nativeTranslate) }
    var error by remember { mutableStateOf<String?>(null) }
    var notificationsEnabled by remember { mutableStateOf(NotificationHelper.isEnabled(context)) }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                notificationsEnabled = NotificationHelper.isEnabled(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    fun save() {
        val raw = baseUrl.trim()
        if (!UrlPolicy.isValidBase(raw)) {
            error = "请输入有效的 https 地址；本机服务可用 http://127.0.0.1:8787"
            return
        }
        val (cleanBase, codeFromUrl) = UrlPolicy.splitShareCode(raw)
        prefs.baseUrl = cleanBase.trim()
        prefs.shareCode = (codeFromUrl ?: shareCode).trim()
        prefs.nativeTranslate = nativeTranslate
        error = null
        onSaved()
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp)
        ) {
            Text(
                text = "安卓版设置",
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                text = "亿卡通安卓壳 v${BuildConfig.VERSION_NAME} · 配合网页版 v1.3",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.height(14.dp))

            Text("站点", style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(6.dp))
            OutlinedTextField(
                value = baseUrl,
                onValueChange = {
                    baseUrl = it
                    error = null
                },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("服务器地址") },
                isError = error != null,
                supportingText = {
                    Text(error ?: "支持 https；本机 Node 服务可用 http://127.0.0.1:8787")
                }
            )
            Spacer(Modifier.height(4.dp))
            OutlinedTextField(
                value = shareCode,
                onValueChange = { shareCode = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("sharecode（可选）") },
                supportingText = { Text("也可以把带 sharecode 的完整链接粘到上面的地址，会自动拆出") }
            )
            Spacer(Modifier.height(8.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f)) {
                    Text("端侧离线翻译")
                    Text(
                        "使用 ML Kit 本地模型，首次需要下载语言包；关闭后改走服务端翻译",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                Switch(
                    checked = nativeTranslate,
                    onCheckedChange = { nativeTranslate = it }
                )
            }
            Spacer(Modifier.height(10.dp))

            Button(
                onClick = { save() },
                modifier = Modifier.fillMaxWidth()
            ) { Text("保存并重新加载") }
            TextButton(
                onClick = {
                    baseUrl = BuildConfig.DEFAULT_BASE_URL
                    shareCode = BuildConfig.DEFAULT_SHARE_CODE
                    nativeTranslate = true
                    error = null
                },
                modifier = Modifier.fillMaxWidth()
            ) { Text("恢复默认地址") }

            HorizontalDivider(Modifier.padding(vertical = 12.dp))
            Text("数据与备份", style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(4.dp))
            Text(
                "收藏、网页设置、偏好与 API Key 保存在网页本地存储；切换服务器后各自独立。备份会写入你选择的 JSON 文件，包含明文 API Key，请妥善保管。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth()) {
                OutlinedButton(
                    onClick = onBackup,
                    modifier = Modifier.weight(1f)
                ) { Text("备份数据") }
                OutlinedButton(
                    onClick = onRestore,
                    modifier = Modifier
                        .weight(1f)
                        .padding(start = 8.dp)
                ) { Text("恢复数据") }
            }

            HorizontalDivider(Modifier.padding(vertical = 12.dp))
            Text("系统通知", style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(4.dp))
            Text(
                if (notificationsEnabled) "通知已开启：批量下载完成时可在通知栏提醒"
                else "通知未开启：网页请求通知时会弹出系统授权；也可在系统设置里开启",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.height(8.dp))
            OutlinedButton(
                onClick = { NotificationHelper.openSystemNotificationSettings(context) },
                modifier = Modifier.fillMaxWidth()
            ) { Text("打开系统通知设置") }

            HorizontalDivider(Modifier.padding(vertical = 12.dp))
            Text(
                "安全提示：应用默认只允许 https 站点；仅本机 localhost / 127.0.0.1 允许 http。启动参数与阅读进度不上传。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}
