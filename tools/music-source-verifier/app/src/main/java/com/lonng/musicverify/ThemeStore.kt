package com.lonng.musicverify

import android.content.Context

/**
 * 主题偏好：跟随系统 / 始终浅色 / 始终深色。
 *
 * long: 只存一个字符串枚举；不引入 DataStore 依赖，也不改系统设置。
 */
class ThemeStore(context: Context) {
    private val prefs = context.getSharedPreferences("musicverify_theme", Context.MODE_PRIVATE)

    /** 返回 null 表示跟随系统。 */
    fun forcedDark(): Boolean? = when (prefs.getString(KEY_MODE, MODE_SYSTEM)) {
        MODE_LIGHT -> false
        MODE_DARK -> true
        else -> null
    }

    fun mode(): String = prefs.getString(KEY_MODE, MODE_SYSTEM) ?: MODE_SYSTEM

    fun setMode(mode: String) {
        prefs.edit().putString(KEY_MODE, mode).apply()
    }

    fun label(): String = when (mode()) {
        MODE_LIGHT -> "浅色"
        MODE_DARK -> "深色"
        else -> "跟随系统"
    }

    companion object {
        const val MODE_SYSTEM = "system"
        const val MODE_LIGHT = "light"
        const val MODE_DARK = "dark"
        private const val KEY_MODE = "theme_mode"
    }
}
