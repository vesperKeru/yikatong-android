package com.yikatong.app

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = Color(0xFF6C3EF5),
    onPrimary = Color.White,
    secondary = Color(0xFFEA6EAE),
    background = Color(0xFFF7F5FB),
    surface = Color(0xFFFFFFFF),
    surfaceVariant = Color(0xFFF4F2FA),
    onSurface = Color(0xFF221D38),
    onSurfaceVariant = Color(0xFF4A4462),
    outline = Color(0xFFD9D4E8),
    error = Color(0xFFDC3D43)
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFA78BFA),
    onPrimary = Color(0xFF1B1233),
    secondary = Color(0xFFF08AB8),
    background = Color(0xFF0E0C17),
    surface = Color(0xFF171423),
    surfaceVariant = Color(0xFF211C33),
    onSurface = Color(0xFFE9E5F5),
    onSurfaceVariant = Color(0xFFBDB6D4),
    outline = Color(0xFF3B3354),
    error = Color(0xFFFF8A8F)
)

/** 原生设置面板跟随网页主题（由 JS 桥同步 theme-color）。 */
@Composable
fun YkTheme(dark: Boolean, content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (dark) DarkColors else LightColors,
        content = content
    )
}
