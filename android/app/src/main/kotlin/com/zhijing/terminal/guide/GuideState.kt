package com.zhijing.terminal.guide

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.PhraseBoard
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** 导览界面的状态（终端体验设计 §3.2；NAV = 导航，§6；PHRASES = 「对话」最小版：常用语点选，多语言与语音 §6.4） */
enum class GuideMode { HOME, SEARCH, DETAIL, NAV, ATTRACT, PHRASES }

/** 路线选项（终端体验设计 §6.2）：推荐 = 台阶按路网设置加惩罚；无台阶 = 只走无障碍路段；最短 = 不罚台阶 */
enum class RouteChoice { RECOMMENDED, STEP_FREE, SHORTEST }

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
class GuideSession(initial: GuideContent, now: Long) {
    /** 当前内容（热更新时换成新版本，会话与相机保留，见 [replaceContent]） */
    var content by mutableStateOf(initial)
        private set
    var mode by mutableStateOf(GuideMode.HOME)
    var lang by mutableStateOf(initial.uiDefaultLanguage)

    /** 游客临时切换的无障碍选项（默认值来自终端定制，闲置回首页后复原） */
    var largeText by mutableStateOf(initial.custom.a11y.largeText)
    var highContrast by mutableStateOf(initial.custom.a11y.highContrast)
    var voice by mutableStateOf(initial.custom.a11y.voice)
    var category by mutableStateOf<String?>(null)
    var selectedId by mutableStateOf<String?>(null)
    var query by mutableStateOf("")
    var lastTouchMs by mutableLongStateOf(now)

    /** 每次回首页 +1：地图相机据此飞回「您在这里」 */
    var homeRevision by mutableIntStateOf(0)

    /** 导航目的地（点位 ID，顺序 = 勾选顺序；顺游时按路网重排） */
    var navStops by mutableStateOf<List<String>>(emptyList())
    var navTour by mutableStateOf(false)
    var routeChoice by mutableStateOf(RouteChoice.RECOMMENDED)

    /** 首页底栏「无障碍」：开着时导航默认走无台阶路线 */
    var stepFree by mutableStateOf(false)

    /** 顺路游勾选的点位（最多 [TRIP_MAX] 个） */
    var trip by mutableStateOf<List<String>>(emptyList())

    /** 扫码带走面板 */
    var takeawayOpen by mutableStateOf(false)

    /** 常用语（「对话」最小版）：方向（游客说 / 工作人员说）、当前分类、刚点的那一条 */
    var phraseDirection by mutableStateOf(PhraseBoard.Direction.VISITOR)
    var phraseCategory by mutableStateOf<String?>(null)
    var phraseSpokenId by mutableStateOf<String?>(null)

    /** 每次开始导航 +1：地图相机据此缩放到能看全程 */
    var navRevision by mutableIntStateOf(0)

    val selected get() = selectedId?.let { id -> content.pois.firstOrNull { it.id == id } }

    val isClean get() = mode != GuideMode.ATTRACT && selectedId == null && query.isEmpty() && category == null && lang == content.uiDefaultLanguage && mode == GuideMode.HOME &&
        trip.isEmpty() && !stepFree && navStops.isEmpty() && !takeawayOpen && a11yAtDefaults

    private val a11yAtDefaults get() = content.custom.a11y.let { largeText == it.largeText && highContrast == it.highContrast && voice == it.voice }

    /**
     * 收到新内容包（网络下发 / U 盘 / 换设备层）且底图没变：换内容、保留会话。
     * 游客正在看的点位、导航目的地、顺路游里已经不存在的去掉；语言不再可选时回到默认语言；
     * 首页是干净的（没人在用）时，无障碍选项跟着新定制的默认值走。
     */
    fun replaceContent(next: GuideContent) {
        if (next === content) return
        val wasClean = isClean
        content = next
        val ids = next.pois.mapTo(HashSet()) { it.id }
        if (lang !in next.languages) lang = next.uiDefaultLanguage
        if (category != null && next.categories.none { it.key == category }) category = null
        trip = trip.filter { it in ids }
        if (navStops.isNotEmpty() && navStops.any { it !in ids }) {
            navStops = navStops.filter { it in ids }
            if (navStops.isEmpty()) {
                navTour = false
                if (mode == GuideMode.NAV) mode = GuideMode.HOME
            }
        }
        val book = next.phrasebook
        if (book == null || book.phrases.isEmpty()) {
            clearPhrases()
            if (mode == GuideMode.PHRASES) mode = GuideMode.HOME
        } else {
            if (phraseSpokenId != null && book.phrases.none { it.id == phraseSpokenId }) phraseSpokenId = null
            if (phraseCategory != null && book.categories.none { it.key == phraseCategory }) phraseCategory = null
        }
        if (selectedId != null && selectedId !in ids) {
            selectedId = null
            if (mode == GuideMode.DETAIL) mode = GuideMode.HOME
        }
        if (wasClean) {
            lang = next.uiDefaultLanguage
            largeText = next.custom.a11y.largeText
            highContrast = next.custom.a11y.highContrast
            voice = next.custom.a11y.voice
        }
    }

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
        takeawayOpen = false
        mode = if (id == null) GuideMode.HOME else GuideMode.DETAIL
    }

    /** 「到这去」或「顺路游」：从「您在这里」出发；无障碍开着时默认无台阶路线 */
    fun startNav(stops: List<String>, tour: Boolean) {
        if (stops.isEmpty()) return
        navStops = stops
        navTour = tour && stops.size > 1
        routeChoice = if (stepFree) RouteChoice.STEP_FREE else RouteChoice.RECOMMENDED
        takeawayOpen = false
        mode = GuideMode.NAV
        navRevision++
    }

    /** 退出导航：回到出发前的详情（单个目的地）或首页 */
    fun exitNav() {
        val back = if (!navTour) navStops.firstOrNull() else null
        navStops = emptyList()
        navTour = false
        takeawayOpen = false
        selectedId = back
        mode = if (back != null) GuideMode.DETAIL else GuideMode.HOME
    }

    fun inTrip(id: String) = id in trip

    /** 加入 / 移出顺路游；满 [TRIP_MAX] 个时不再加入（返回 false） */
    fun toggleTrip(id: String): Boolean {
        if (id in trip) {
            trip = trip - id
            return true
        }
        if (trip.size >= TRIP_MAX) return false
        trip = trip + id
        return true
    }

    fun toggleCategory(key: String) {
        category = if (category == key) null else key
        if (selectedId != null && selected?.let { content.inCategory(it, category) } == false) selectedId = null
    }

    /** 打开常用语页（「对话」最小版）：关掉详情、搜索与二维码；方向从「游客说」开始 */
    fun openPhrases() {
        selectedId = null
        query = ""
        takeawayOpen = false
        clearPhrases()
        mode = GuideMode.PHRASES
    }

    fun closePhrases() {
        clearPhrases()
        mode = GuideMode.HOME
    }

    /** 切换方向（游客说 / 工作人员说）：刚点的那条不再对应列表，清掉 */
    fun switchPhraseDirection(direction: PhraseBoard.Direction) {
        if (direction == phraseDirection) return
        phraseDirection = direction
        phraseSpokenId = null
    }

    private fun clearPhrases() {
        phraseDirection = PhraseBoard.Direction.VISITOR
        phraseCategory = null
        phraseSpokenId = null
    }

    fun openSearch() {
        selectedId = null
        mode = GuideMode.SEARCH
    }

    fun closeSearch() {
        query = ""
        mode = GuideMode.HOME
    }

    /** 回首页并清空（闲置清理也走这里：退出导航、清掉顺路游与无障碍选择、关掉二维码、清掉常用语页的方向与刚点的那条） */
    fun resetToHome() {
        mode = GuideMode.HOME
        lang = content.uiDefaultLanguage
        largeText = content.custom.a11y.largeText
        highContrast = content.custom.a11y.highContrast
        voice = content.custom.a11y.voice
        category = null
        selectedId = null
        query = ""
        navStops = emptyList()
        navTour = false
        routeChoice = RouteChoice.RECOMMENDED
        stepFree = false
        trip = emptyList()
        takeawayOpen = false
        clearPhrases()
        homeRevision++
    }

    companion object {
        /** 顺路游最多勾选 8 个：寻路对 ≤ 8 个目的地求精确最优顺序 */
        const val TRIP_MAX = 8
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

    /** 导航：缩放到能完整看到全程（底图像素外接框 + 留白），开始导航时调用 */
    fun fit(xs: List<Double>, ys: List<Double>, padding: Double = 0.18) {
        if (xs.isEmpty() || viewWidth <= 0) return
        val w = (xs.max() - xs.min()).coerceAtLeast(40.0)
        val h = (ys.max() - ys.min()).coerceAtLeast(40.0)
        val s = min(viewWidth / (w * (1 + padding * 2)), viewHeight / (h * (1 + padding * 2)))
        moveTo((xs.max() + xs.min()) / 2, (ys.max() + ys.min()) / 2, s)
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
