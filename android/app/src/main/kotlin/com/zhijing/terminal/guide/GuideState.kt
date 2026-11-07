package com.zhijing.terminal.guide

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.zhijing.core.content.GuideContent
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** 导览界面的四种状态（终端体验设计 §3.2） */
enum class GuideMode { HOME, SEARCH, DETAIL, ATTRACT }

/** 闲置阶段：无操作 idleHome 秒回首页（前 10 秒出倒计时条），再 idleAttract 秒进屏保 */
sealed interface IdlePhase {
    data object Active : IdlePhase
    data class Countdown(val secondsLeft: Int) : IdlePhase
    data object ResetHome : IdlePhase
    data object Attract : IdlePhase
}

object IdlePolicy {
    const val COUNTDOWN_SECONDS = 10

    /**
     * @param elapsedMs 距上次触摸
     * @param clean 当前已是干净的首页（没有选中、搜索、分类、语言是默认）：不再倒计时，直接等屏保
     */
    fun phase(elapsedMs: Long, homeSeconds: Int, attractSeconds: Int, clean: Boolean): IdlePhase {
        val s = elapsedMs / 1000
        if (clean) return if (s >= homeSeconds + attractSeconds) IdlePhase.Attract else IdlePhase.Active
        return when {
            s >= homeSeconds -> IdlePhase.ResetHome
            s >= homeSeconds - COUNTDOWN_SECONDS -> IdlePhase.Countdown((homeSeconds - s).toInt())
            else -> IdlePhase.Active
        }
    }
}

/**
 * 一次游客会话的全部状态。回首页（闲置或点「首页」）时 [resetToHome] 清空：搜索词、选中、分类、语言恢复默认
 * （终端体验设计 §3.2「闲置回收与隐私清理」）。
 */
class GuideSession(private val content: GuideContent, now: Long) {
    var mode by mutableStateOf(GuideMode.HOME)
    var lang by mutableStateOf(content.defaultLanguage)
    var category by mutableStateOf<String?>(null)
    var selectedId by mutableStateOf<String?>(null)
    var query by mutableStateOf("")
    var lastTouchMs by mutableLongStateOf(now)

    /** 每次回首页 +1：地图相机据此飞回「您在这里」 */
    var homeRevision by mutableIntStateOf(0)

    val selected get() = selectedId?.let { id -> content.pois.firstOrNull { it.id == id } }

    val isClean get() = mode != GuideMode.ATTRACT && selectedId == null && query.isEmpty() && category == null && lang == content.defaultLanguage && mode == GuideMode.HOME

    /** 触摸：屏保中的第一下只唤醒，不当作点击（返回 true 表示这一下被唤醒吃掉） */
    fun touch(now: Long): Boolean {
        lastTouchMs = now
        if (mode == GuideMode.ATTRACT) {
            mode = GuideMode.HOME
            return true
        }
        return false
    }

    fun select(id: String?) {
        selectedId = id
        mode = if (id == null) GuideMode.HOME else GuideMode.DETAIL
    }

    fun toggleCategory(key: String) {
        category = if (category == key) null else key
        if (selectedId != null && selected?.let { content.inCategory(it, category) } == false) selectedId = null
    }

    fun openSearch() {
        selectedId = null
        mode = GuideMode.SEARCH
    }

    fun closeSearch() {
        query = ""
        mode = GuideMode.HOME
    }

    fun resetToHome() {
        mode = GuideMode.HOME
        lang = content.defaultLanguage
        category = null
        selectedId = null
        query = ""
        homeRevision++
    }

    fun enterAttract() {
        resetToHome()
        mode = GuideMode.ATTRACT
    }
}

/**
 * 地图相机：中心（底图像素）+ 缩放（每底图像素多少屏幕像素）。所有引擎共用：
 * Compose 后备渲染器直接按它画；MapLibre 引擎在 [revision] 变化时跟随它，手势再把结果写回来（[report]）。
 */
class MapCamera(val basemapWidth: Double, val basemapHeight: Double) {
    var cx by mutableDoubleStateOf(basemapWidth / 2)
    var cy by mutableDoubleStateOf(basemapHeight / 2)
    var scale by mutableDoubleStateOf(1.0)
    var viewWidth by mutableDoubleStateOf(0.0)
    var viewHeight by mutableDoubleStateOf(0.0)

    /** 程序设置相机时 +1（MapLibre 据此 moveCamera；手势回报不加） */
    var revision by mutableIntStateOf(0)
    var initialized by mutableStateOf(false)

    /** 下限：整张底图刚好铺满视口；上限：原图 ×2（终端体验设计 §5） */
    val minScale get() = if (viewWidth <= 0) 1.0 else max(viewWidth / basemapWidth, viewHeight / basemapHeight)
    val maxScale get() = max(2.0, minScale)

    fun setView(width: Double, height: Double) {
        if (width == viewWidth && height == viewHeight) return
        viewWidth = width
        viewHeight = height
        scale = scale.coerceIn(minScale, maxScale)
        clampCenter()
        revision++
    }

    private fun clampCenter() {
        val hw = viewWidth / 2 / scale
        val hh = viewHeight / 2 / scale
        cx = if (hw * 2 >= basemapWidth) basemapWidth / 2 else cx.coerceIn(hw, basemapWidth - hw)
        cy = if (hh * 2 >= basemapHeight) basemapHeight / 2 else cy.coerceIn(hh, basemapHeight - hh)
    }

    fun screenX(x: Double) = (x - cx) * scale + viewWidth / 2
    fun screenY(y: Double) = (y - cy) * scale + viewHeight / 2
    fun mapX(sx: Double) = (sx - viewWidth / 2) / scale + cx
    fun mapY(sy: Double) = (sy - viewHeight / 2) / scale + cy

    fun moveTo(x: Double, y: Double, newScale: Double = scale) {
        scale = newScale.coerceIn(minScale, maxScale)
        cx = x
        cy = y
        clampCenter()
        revision++
    }

    /** 手势：以 (fx, fy) 屏幕点为不动点缩放，再平移 (dx, dy) 屏幕像素 */
    fun gesture(fx: Double, fy: Double, zoom: Double, dx: Double, dy: Double) {
        val mx = mapX(fx)
        val my = mapY(fy)
        scale = (scale * zoom).coerceIn(minScale, maxScale)
        cx = mx - (fx - viewWidth / 2) / scale - dx / scale
        cy = my - (fy - viewHeight / 2) / scale - dy / scale
        clampCenter()
    }

    fun zoomBy(factor: Double) = moveTo(cx, cy, scale * factor)

    /** MapLibre 手势结束后回写（不加 revision，避免来回设置） */
    fun report(x: Double, y: Double, newScale: Double) {
        cx = x
        cy = y
        scale = newScale
    }

    val canZoomIn get() = scale < maxScale - 1e-6
    val canZoomOut get() = scale > minScale + 1e-6

    /**
     * 首页视野：以「您在这里」为中心偏上（竖屏偏上 1/6 视口），缩放到能看到最近 3–5 个点位（终端体验设计 §4.2）。
     */
    fun home(content: GuideContent, portrait: Boolean) {
        val here = content.here ?: (basemapWidth / 2 to basemapHeight / 2)
        val near = content.nearby().take(4)
        var target = minScale
        if (near.isNotEmpty() && viewWidth > 0) {
            val xs = near.map { it.poi.x } + here.first
            val ys = near.map { it.poi.y } + here.second
            val w = (xs.max() - xs.min()) * 1.5 + 200
            val h = (ys.max() - ys.min()) * 1.5 + 200
            target = min(viewWidth / w, viewHeight / h)
        }
        val s = target.coerceIn(minScale, maxScale)
        val offset = if (portrait) viewHeight / 6 / s else 0.0
        moveTo(here.first, here.second + offset, s)
        initialized = true
    }

    /** 选中点位：让它落在可视区中上部 */
    fun focus(x: Double, y: Double) {
        moveTo(x, y + viewHeight / 8 / scale)
    }

    fun distanceFromHereOnScreen(content: GuideContent): Double? {
        val (hx, hy) = content.here ?: return null
        return hypot(screenX(hx) - viewWidth / 2, screenY(hy) - viewHeight / 2)
    }
}
