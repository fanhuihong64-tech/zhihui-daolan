package com.zhijing.terminal.guide

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.PhraseBoard
import com.zhijing.core.map.CameraView
import com.zhijing.core.map.FitAllInput
import com.zhijing.core.map.MapViewport
import com.zhijing.core.map.ScaleRange
import com.zhijing.core.map.ViewInsets
import com.zhijing.core.map.ViewPoint
import com.zhijing.core.map.ViewportFocus
import com.zhijing.core.map.ViewportInput
import com.zhijing.core.map.ViewportOptions
import com.zhijing.core.map.ViewportResult
import kotlin.math.hypot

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
 * （终端体验设计 §3.2「闲置回收与隐私清理」），空间回到本设备位所在的那个。
 */
class GuideSession(initial: GuideContent, now: Long) {
    /** 当前内容（热更新时换成新版本，会话与相机保留，见 [replaceContent]；切空间时换成同包的另一个空间） */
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

    /** 语言面板（第七件·5）：顶栏「语言」按钮（或主页大按钮）打开，选完 / 点外面关掉；回首页时一并收起 */
    var langPanelOpen by mutableStateOf(false)

    /** 常用语（「对话」最小版）：方向（游客说 / 工作人员说）、当前分类、刚点的那一条 */
    var phraseDirection by mutableStateOf(PhraseBoard.Direction.VISITOR)
    var phraseCategory by mutableStateOf<String?>(null)
    var phraseSpokenId by mutableStateOf<String?>(null)

    /** 每次开始导航 +1：地图相机据此缩放到能看全程 */
    var navRevision by mutableIntStateOf(0)

    val selected get() = selectedId?.let { id -> content.poi(id) }

    /** 全部空间（切换条按这个顺序排） */
    val spaces get() = content.spaces

    /** 多于一个空间才出切换条 */
    val multiSpace get() = content.multiSpace

    /** 当前空间 id */
    val spaceId get() = content.space.id

    val isClean get() = mode != GuideMode.ATTRACT && selectedId == null && query.isEmpty() && category == null && lang == content.uiDefaultLanguage && mode == GuideMode.HOME &&
        trip.isEmpty() && !stepFree && navStops.isEmpty() && !takeawayOpen && !langPanelOpen && a11yAtDefaults &&
        content.space.id == content.defaultSpaceId

    private val a11yAtDefaults get() = content.custom.a11y.let { largeText == it.largeText && highContrast == it.highContrast && voice == it.voice }

    /**
     * 收到新内容包（网络下发 / U 盘 / 换设备层）且底图没变：换内容、保留会话。
     * 游客正在看的点位、导航目的地、顺路游里已经不存在的去掉；语言不再可选时回到默认语言；
     * 首页是干净的（没人在用）时，无障碍选项跟着新定制的默认值走。
     */
    fun replaceContent(next: GuideContent) {
        if (next.pkg === content.pkg) return
        val wasClean = isClean
        val keepSpace = content.space.id
        content = next.inSpace(keepSpace)
        val ids = next.allPois.mapTo(HashSet()) { it.id }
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

    /**
     * 选中点位（详情页）。别的空间的点位也能点：先把当前空间切到它所在的那一个，再选中并让相机飞过去
     * （列表 / 搜索里跨空间的点位就走这条路）。
     */
    fun select(id: String?) {
        takeawayOpen = false
        langPanelOpen = false
        if (id == null) {
            selectedId = null
            mode = GuideMode.HOME
            return
        }
        val poi = content.poi(id) ?: return
        if (poi.spaceId != content.space.id) {
            content = content.inSpace(poi.spaceId)
            navStops = emptyList()
            navTour = false
            trip = emptyList()
        }
        selectedId = id
        mode = GuideMode.DETAIL
    }

    /**
     * 切到另一个空间（切换条）：地图、附近、路网、导航都跟着换；导航与顺路游属于原空间，一并收起。
     * 搜索词与分类留着（它们是全包的，换层后仍可继续看）。
     */
    fun switchSpace(id: String) {
        if (id == content.space.id) return
        val next = content.inSpace(id)
        if (next.space.id != id) return
        content = next
        selectedId = null
        navStops = emptyList()
        navTour = false
        trip = emptyList()
        takeawayOpen = false
        langPanelOpen = false
        if (mode == GuideMode.NAV || mode == GuideMode.DETAIL) mode = GuideMode.HOME
    }

    /** 「到这去」或「顺路游」：从「您在这里」出发；无障碍开着时默认无台阶路线。目的地不在当前空间时先切过去 */
    fun startNav(stops: List<String>, tour: Boolean) {
        if (stops.isEmpty()) return
        content.poi(stops.first())?.let { first ->
            if (first.spaceId != content.space.id) {
                content = content.inSpace(first.spaceId)
                selectedId = null
            }
        }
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
        // 待机 / 闲置回首页时回到本设备位所在的空间（切过楼层也回默认那一层）
        content = content.inSpace(content.defaultSpaceId)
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
        langPanelOpen = false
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
 * 默认视角、夹取、留白与自动回中的规则在 :core 的 [MapViewport]（与网页预览同一算法，终端体验设计 §5.3）。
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

    /** 屏幕短边的物理长度（毫米），按它决定「周边看多远」；不知道为 null */
    var shortSideMm: Double? = null

    /** 底图外留白的填色（底图边缘主色，大写 #RRGGBB）；没取到为 null，用页面底色 */
    var edgeColor by mutableStateOf<String?>(null)

    /** 最近一次手指碰地图（含地图上的按钮、点位）的时刻；0 = 开机后还没人碰过 */
    var lastTouchMs by mutableLongStateOf(0L)

    /** 当前视角由程序摆好（可能为保「您在这里」可见露了一点边），引擎不回弹；手指一碰就变 false */
    var programmatic by mutableStateOf(true)

    /** 回中动画的目标与序号：[animRevision] +1 时引擎用 600 ms 缓动飞过去；被触摸打断时目标清空 */
    var animTarget by mutableStateOf<CameraView?>(null)
    var animRevision by mutableIntStateOf(0)

    private val range get() = if (viewWidth <= 0) ScaleRange(1.0, 2.0) else MapViewport.scaleRange(basemapWidth, basemapHeight, viewWidth, viewHeight)

    /** 下限：整张底图铺满视口（底图太小、铺满会糊时停在最大清晰缩放并留白）；上限：最大清晰缩放（原图 ×2） */
    val minScale get() = range.min
    val maxScale get() = range.max

    fun setView(width: Double, height: Double) {
        if (width == viewWidth && height == viewHeight) return
        viewWidth = width
        viewHeight = height
        scale = scale.coerceIn(minScale, maxScale)
        clampCenter()
        revision++
    }

    private fun clampCenter() {
        if (viewWidth <= 0) return
        val p = MapViewport.settleCenter(basemapWidth, basemapHeight, viewWidth, viewHeight, scale, cx, cy)
        cx = p.x
        cy = p.y
    }

    fun screenX(x: Double) = (x - cx) * scale + viewWidth / 2
    fun screenY(y: Double) = (y - cy) * scale + viewHeight / 2
    fun mapX(sx: Double) = (sx - viewWidth / 2) / scale + cx
    fun mapY(sy: Double) = (sy - viewHeight / 2) / scale + cy

    fun moveTo(x: Double, y: Double, newScale: Double = scale) {
        animTarget = null
        scale = newScale.coerceIn(minScale, maxScale)
        cx = x
        cy = y
        clampCenter()
        revision++
    }

    /** 直接摆到算好的视角（不再夹取：默认视角可能为保「您在这里」可见露一点边） */
    fun place(view: CameraView) {
        animTarget = null
        scale = view.scale
        cx = view.cx
        cy = view.cy
        programmatic = true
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

    /** 手指碰到地图：记时刻、打断回中动画、之后由引擎负责回弹 */
    fun touched(nowMs: Long) {
        lastTouchMs = nowMs
        programmatic = false
        animTarget = null
    }

    val canZoomIn get() = scale < maxScale - 1e-6
    val canZoomOut get() = scale > minScale + 1e-6

    /**
     * 算默认视角：[fit] 为空时以「您在这里」为中心，缩放到能看清周边（有比例尺按米，否则至少看到最近 4 个点位）；
     * [fit] 不为空时把这些点（路线、选中的点位）连同「您在这里」整段放进视野。
     * [insets] 是被界面挡住的四边（屏幕像素），取景会把这部分让出来，避免名牌或点位压到右侧按钮列。
     */
    fun defaultView(
        content: GuideContent,
        fit: List<Pair<Double, Double>> = emptyList(),
        insets: ViewInsets = ViewInsets.NONE,
        anchorX: Double = 0.5,
        anchorY: Double = 0.5,
    ): ViewportResult {
        val here = content.here?.let { ViewPoint(it.first, it.second) }
        val near = if (here == null) emptyList() else content.nearby().take(ViewportOptions().nearestCount).map { ViewPoint(it.poi.x, it.poi.y) }
        return MapViewport.defaultViewport(
            ViewportInput(
                basemapWidth = basemapWidth,
                basemapHeight = basemapHeight,
                viewWidth = viewWidth,
                viewHeight = viewHeight,
                here = here,
                nearby = near,
                metersPerPixel = content.georef?.metersPerPixel,
                viewShortSideMm = shortSideMm,
                fit = fit.map { ViewPoint(it.first, it.second) },
                insets = insets,
                anchorX = anchorX,
                anchorY = anchorY,
            ),
        )
    }

    /**
     * 默认取景 / 「回到这里」按钮 / 闲置回中 / 导航全程预览：把所有点连同印刷字缓冲区放进控件安全区。
     * 见 [MapViewport.fitAll]：放不下允许比「铺满」更小，宁可四周露底色也不裁字、不压控件。
     */
    fun cleanView(content: GuideContent, extra: List<Pair<Double, Double>> = emptyList(), insets: ViewInsets = ViewInsets.NONE): ViewportResult {
        val pts = ArrayList<ViewPoint>(content.pois.size + extra.size + 1)
        content.pois.forEach { pts += ViewPoint(it.x, it.y) }
        content.here?.let { pts += ViewPoint(it.first, it.second) }
        extra.forEach { pts += ViewPoint(it.first, it.second) }
        return MapViewport.fitAll(
            FitAllInput(
                basemapWidth = basemapWidth,
                basemapHeight = basemapHeight,
                viewWidth = viewWidth,
                viewHeight = viewHeight,
                points = pts,
                insets = insets,
            ),
        )
    }

    /**
     * 首页视野 / 「回到您在这里」按钮：立即摆到默认视角。
     * 取景包含当前空间全部点位与它们周围的印刷字缓冲区，右下按钮列与切换条整段让出。
     */
    @Suppress("UNUSED_PARAMETER")
    fun home(content: GuideContent, portrait: Boolean, insets: ViewInsets = ViewInsets.NONE) {
        if (viewWidth <= 0) return
        place(cleanView(content, emptyList(), insets).camera)
        initialized = true
    }

    /**
     * 导航全程预览：当前空间全部点位（连同印刷字缓冲区）加上路线起终点、沿途点，整段放进安全区。
     * 与首页同一套取景规则：宁可小一点也不裁字、不压控件。
     */
    fun fit(content: GuideContent, points: List<Pair<Double, Double>>, insets: ViewInsets = ViewInsets.NONE) {
        if (viewWidth <= 0) return
        place(cleanView(content, points, insets).camera)
    }

    /** 导航取景的目标视角（自动回中用，不直接摆相机）；视口未定时返回 null */
    fun fitCamera(content: GuideContent, points: List<Pair<Double, Double>>, insets: ViewInsets = ViewInsets.NONE): CameraView? {
        if (viewWidth <= 0) return null
        return cleanView(content, points, insets).camera
    }

    /** 自动回中：600 ms 缓动飞到目标（已经在附近就不动）；触摸会打断 */
    fun recenter(target: CameraView) {
        if (viewWidth <= 0) return
        if (MapViewport.near(CameraView(cx, cy, scale), target)) return
        animTarget = target
        animRevision++
    }

    /** 回中动画走完（或 MapLibre 动画结束）：落到目标、视角算程序摆的 */
    fun finishAnimation(view: CameraView) {
        if (animTarget != view) return
        animTarget = null
        cx = view.cx
        cy = view.cy
        scale = view.scale
        programmatic = true
    }

    /** 选中点位：让它落在可视区中上部 */
    fun focus(x: Double, y: Double) {
        moveTo(x, y + viewHeight / 8 / scale)
    }

    /**
     * 选中点位（动画版，第七件·4）：沿回中动画的同一条轨道（[MapViewport.RECENTER_ANIMATION_MS] 缓动，两个引擎共用）
     * 把点位移到可视区中上部，而不是瞬移；手指一碰地图就打断（[touched] 清目标）。已经在附近就不动。
     */
    fun focusAnimated(x: Double, y: Double) {
        if (viewWidth <= 0) {
            focus(x, y)
            return
        }
        val p = MapViewport.settleCenter(basemapWidth, basemapHeight, viewWidth, viewHeight, scale, x, y + viewHeight / 8 / scale)
        val target = CameraView(p.x, p.y, scale)
        if (MapViewport.near(CameraView(cx, cy, scale), target)) return
        animTarget = target
        animRevision++
    }

    /**
     * 选中点位放在**可见区**正中（扣掉右侧详情栏 / 底部面板等 insets），
     * 不再放在整屏中上部。`keep` 里的点（通常「您在这里」）若在当前缩放下能一起放进可见区，
     * 就按两点外框居中；放不下时仍以选中点位为中心。
     * [animate] 为真走回中同一条 600 ms 轨道；减弱动效时调用方传 false 直接到位。
     */
    fun focusInInsets(
        x: Double,
        y: Double,
        insets: ViewInsets = ViewInsets.NONE,
        keep: List<Pair<Double, Double>> = emptyList(),
        animate: Boolean = true,
    ) {
        if (viewWidth <= 0) {
            if (!animate) return
            focus(x, y)
            return
        }
        val target = ViewportFocus.cameraFor(
            viewWidth = viewWidth,
            viewHeight = viewHeight,
            scale = scale,
            x = x,
            y = y,
            insets = insets,
            keep = keep.map { ViewPoint(it.first, it.second) },
        )
        if (!animate) {
            place(target)
            return
        }
        if (MapViewport.near(CameraView(cx, cy, scale), target)) return
        animTarget = target
        animRevision++
    }

    fun distanceFromHereOnScreen(content: GuideContent): Double? {
        val (hx, hy) = content.here ?: return null
        return hypot(screenX(hx) - viewWidth / 2, screenY(hy) - viewHeight / 2)
    }
}
