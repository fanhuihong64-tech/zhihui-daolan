package com.zhijing.hal

import android.content.Context
import android.os.Build
import android.util.DisplayMetrics
import android.view.WindowManager
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * 屏幕的物理信息。
 *
 * 一体机上 EDID / xdpi 经常是错的（终端体验设计 §2.1），所以 [reportedDiagonalInches] 只作参考；
 * 字号系数优先用后台「设备位」里填的屏幕尺寸，没有时才退到这里。
 */
data class ScreenInfo(
    val widthPx: Int,
    val heightPx: Int,
    val densityDpi: Int,
    val xdpi: Float,
    val ydpi: Float,
) {
    val shortEdgePx: Int get() = min(widthPx, heightPx)
    val longEdgePx: Int get() = max(widthPx, heightPx)

    /** 系统报告的对角线英寸数；dpi 明显不可信（<= 0 或离谱）时为 null。 */
    val reportedDiagonalInches: Float?
        get() {
            if (xdpi <= 1f || ydpi <= 1f) return null
            val w = widthPx / xdpi
            val h = heightPx / ydpi
            val d = sqrt(w * w + h * h)
            return d.takeIf { it in MIN_PLAUSIBLE_INCHES..MAX_PLAUSIBLE_INCHES }
        }

    private companion object {
        const val MIN_PLAUSIBLE_INCHES = 7f
        const val MAX_PLAUSIBLE_INCHES = 120f
    }
}

interface ScreenInfoProvider {
    fun current(): ScreenInfo
}

/** 默认实现：读整块屏幕的真实像素（不扣系统栏），终端是全屏 Kiosk。 */
class DefaultScreenInfoProvider(private val context: Context) : ScreenInfoProvider {
    override fun current(): ScreenInfo {
        val wm = context.getSystemService(WindowManager::class.java)
        val metrics = context.resources.displayMetrics
        val (w, h) = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = wm.maximumWindowMetrics.bounds
            bounds.width() to bounds.height()
        } else {
            val real = DisplayMetrics()
            @Suppress("DEPRECATION")
            wm.defaultDisplay.getRealMetrics(real)
            real.widthPixels to real.heightPixels
        }
        return ScreenInfo(
            widthPx = w,
            heightPx = h,
            densityDpi = metrics.densityDpi,
            xdpi = metrics.xdpi,
            ydpi = metrics.ydpi,
        )
    }
}
