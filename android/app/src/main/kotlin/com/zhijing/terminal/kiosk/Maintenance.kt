package com.zhijing.terminal.kiosk

import android.content.Context
import androidx.core.content.edit
import com.zhijing.terminal.BuildConfig
import java.security.MessageDigest

/** 屏幕四角 */
enum class Corner { TOP_LEFT, TOP_RIGHT, BOTTOM_RIGHT, BOTTOM_LEFT }

/**
 * 隐藏维护入口的手势（终端体验设计 §3.3）：四角按 左上 → 右上 → 右下 → 左下 的顺序各连点 3 次，整套在 [windowMs] 内完成。
 * 点错角或超时从头开始。游客误触几乎不可能凑齐 12 下。
 */
class CornerSequence(private val tapsPerCorner: Int = 3, private val windowMs: Long = 10_000) {
    private val order = Corner.entries
    private var index = 0
    private var startedAt = 0L

    /** 记一下点击；凑齐整套返回 true 并重置 */
    fun tap(corner: Corner?, nowMs: Long): Boolean {
        if (index > 0 && nowMs - startedAt > windowMs) index = 0
        val expected = order[index / tapsPerCorner]
        if (corner != expected) {
            index = 0
            // 这一下可能正好是新一轮的开头
            if (corner == order[0]) {
                startedAt = nowMs
                index = 1
            }
            return false
        }
        if (index == 0) startedAt = nowMs
        index++
        if (index == order.size * tapsPerCorner) {
            index = 0
            return true
        }
        return false
    }

    companion object {
        /** 角落热区占短边的比例 */
        const val CORNER_FRACTION = 0.12f

        fun cornerOf(x: Float, y: Float, width: Float, height: Float): Corner? {
            val edge = minOf(width, height) * CORNER_FRACTION
            val left = x <= edge
            val right = x >= width - edge
            val top = y <= edge
            val bottom = y >= height - edge
            return when {
                top && left -> Corner.TOP_LEFT
                top && right -> Corner.TOP_RIGHT
                bottom && right -> Corner.BOTTOM_RIGHT
                bottom && left -> Corner.BOTTOM_LEFT
                else -> null
            }
        }
    }
}

/**
 * 维护密码（本地占位）。正式方案是后台下发的一次性维护码（M1 收尾 / M2 随后台「设备 → 维护」接入）；
 * 在那之前用构建参数 `-Pzhijing.maintenancePin=` 给一个本地 PIN（只存 SHA-256）。没有配置时维护入口只显示说明。
 * 服务器设置入口复用同一套：没配置时先现场设置 4–6 位（[save] 只存 SHA-256 摘要，不存原文）。
 */
class MaintenancePin(private val context: Context) {
    private val prefs get() = context.getSharedPreferences("zj_maintenance", Context.MODE_PRIVATE)

    private fun digest(pin: String): String =
        MessageDigest.getInstance("SHA-256").digest("zhijing-maintenance\n$pin".toByteArray()).joinToString("") { "%02x".format(it.toInt() and 0xFF) }

    private fun storedDigest(): String? =
        prefs.getString(KEY, null) ?: BuildConfig.ZJ_MAINTENANCE_PIN.takeIf { it.length >= 4 }?.let { digest(it) }

    val isConfigured: Boolean get() = storedDigest() != null

    fun verify(pin: String): Boolean = storedDigest()?.let { it == digest(pin) } ?: false

    /** 首次现场设置：本地存 SHA-256 摘要（不存原文），下次进入服务器设置 / 维护都要用 */
    fun save(pin: String) {
        prefs.edit { putString(KEY, digest(pin)) }
    }

    private companion object {
        const val KEY = "pin_sha256"
    }
}
