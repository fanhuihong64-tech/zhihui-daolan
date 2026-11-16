package com.zhijing.terminal.lab.scroll

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.EdgeKind
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.content.RouteGraph
import com.zhijing.core.content.RouteNode
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.hypot

/**
 * 三期样板①「地图像实物」序列帧（产物 build/outputs/roborazzi/t3b-*，拷到 scratch，不提交）：
 * 播放头 0 / 0.15 / 0.3 / 0.5 / 0.7 / 0.85 / 1.0 各一张，竖横各一套；
 * 另有「无字版」（牌面字与全名都遮掉）、「减少动效」终态、「低档」终态、
 * 以及四段各自单独触发（[ScrollMapSample] 的 only 参数）——证明四段不绑死在一起。
 *
 * 场景来自 fixture-v12：底图空间 1600×900、三个真实点位与真实路网（21 个节点 / 20 条边）；
 * 为了让牌位有 5–8 个，另沿同一张路网摆了两块地标牌（石桥 / 凉亭，只做样板构图，不属于任何内容包）。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScrollMapSampleScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    private val frames = listOf(0.0f to "000", 0.15f to "015", 0.30f to "030", 0.50f to "050", 0.70f to "070", 0.85f to "085", 1.0f to "100")

    private fun content(resource: String = "fixture-v12.zip"): GuideContent {
        val zip = File(tmp.root, resource)
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream(resource)!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated || result is ImportResult.Unchanged)
        return GuideContent(store.active()!!)
    }

    private fun poi(c: GuideContent, title: String): PackagePoi = c.pois.first { it.texts.first().title == title }

    /** 真实路网的主路：只取 kind = ROAD 的边，从最左端一路走到最右端 */
    private fun roadChain(routes: RouteGraph): List<RouteNode> {
        val byId = routes.nodes.associateBy { it.id }
        val roads = routes.edges.filter { it.kind == EdgeKind.ROAD }
        val adj = mutableMapOf<String, MutableList<String>>()
        roads.forEach { e ->
            adj.getOrPut(e.from) { mutableListOf() }.add(e.to)
            adj.getOrPut(e.to) { mutableListOf() }.add(e.from)
        }
        val nodes = adj.keys.mapNotNull { byId[it] }
        var cursor = nodes.filter { (adj[it.id]?.size ?: 0) == 1 }.minByOrNull { it.x } ?: nodes.minByOrNull { it.x } ?: error("夹具没有主路")
        val seen = mutableSetOf<String>()
        val out = mutableListOf<RouteNode>()
        while (true) {
            out += cursor
            seen += cursor.id
            val next = adj[cursor.id]?.firstOrNull { it !in seen } ?: break
            cursor = byId.getValue(next)
        }
        return out
    }

    private fun distance(node: RouteNode, x: Double, y: Double): Double = hypot(node.x - x, node.y - y)

    private fun landmark(id: String, name: String, x: Double, y: Double, basemapWidth: Long, basemapHeight: Long) =
        ScrollMapPoint(
            id = id,
            name = name,
            glyph = name.take(1),
            x = (x / basemapWidth).toFloat(),
            y = (y / basemapHeight).toFloat(),
        )

    private fun scene(): ScrollMapScene {
        val c = content()
        val space = c.space
        val basemap = space.basemap
        val gate = poi(c, "GATE A")
        val hall = poi(c, "HALL B")
        val view = poi(c, "VIEW C")
        val road = roadChain(c.routes)
        val start = road.indices.minByOrNull { distance(road[it], gate.x, gate.y) } ?: 0
        var end = road.indices.minByOrNull { distance(road[it], view.x, view.y) } ?: road.lastIndex
        if (end > start) {
            // 最近的路网节点在终点的另一边时，往前退一个：不让笔路先越过终点再折回来（会勾一个尾巴）
            val last = road[end]
            val prev = road[end - 1]
            val toViewX = view.x - last.x
            val toViewY = view.y - last.y
            val roadX = last.x - prev.x
            val roadY = last.y - prev.y
            if (toViewX * roadX + toViewY * roadY < 0.0) end -= 1
        }
        // 起笔落在离 GATE A 最近的路网节点上：不把入口的支路硬折进主路，笔锋不会起一个墨疙瘩
        val routePixels = buildList {
            for (i in start..end) add(road[i].x to road[i].y)
            add(view.x to view.y)
        }
        // 两块地标牌沿真实道路摆：石桥在 500,505；凉亭在 1010,276（路北侧一步），与相邻牌位留出触控间距
        val landmarks = listOf(
            landmark("lab-scroll-bridge", "石桥", 500.0, 505.0, basemap.width, basemap.height),
            landmark("lab-scroll-pavilion", "凉亭", 1010.0, 276.0, basemap.width, basemap.height),
        )
        val points = (listOf(gate, hall, view).map { ScrollMapPoint.of(it, basemap) } + landmarks).sortedBy { it.x }
        return ScrollMapScene(
            spaceName = space.names.firstOrNull()?.text.orEmpty(),
            aspect = basemap.width.toFloat() / basemap.height.toFloat(),
            points = points,
            route = ScrollMapScene.normalizeRoute(basemap, routePixels),
            destinationId = view.id,
        )
    }

    private fun capture(name: String) {
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(16)
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/t3b-$name.png")
    }

    private fun sample(
        prefix: String,
        withFrames: Boolean = true,
        withExtras: Boolean = true,
    ) {
        val scene = scene()
        var progress by mutableFloatStateOf(0f)
        var names by mutableStateOf(true)
        var reduced by mutableStateOf(false)
        var low by mutableStateOf(false)
        var only by mutableStateOf<ScrollMapStage?>(null)
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                ScrollMapSample(
                    scene = scene,
                    progress = progress,
                    only = only,
                    selectedId = scene.destinationId,
                    showNames = names,
                    reducedMotion = reduced,
                    lowTier = low,
                )
            }
        }

        if (withFrames) for ((value, label) in frames) {
            progress = value
            capture("$prefix-$label")
        }

        if (!withExtras) return

        // 无字版：连牌面首字与全名都遮掉，只剩形状
        progress = 1f
        names = false
        capture("$prefix-notext")
        names = true

        // 减少动效：播放头给 0 也直接是终态
        reduced = true
        progress = 0f
        capture("$prefix-reduced-motion")
        reduced = false

        // 低档：没有纸纹与飞白，终态
        low = true
        progress = 1f
        capture("$prefix-low-tier")
        low = false

        // 四段各自单独触发：展开拍到 45%、盖章拍到 25%（下压那一刻），其余拍 60%
        for (stage in ScrollMapStage.entries) {
            only = stage
            progress = when (stage) {
                ScrollMapStage.UNROLL -> 0.45f
                ScrollMapStage.SEAL -> 0.25f
                else -> 0.6f
            }
            capture("$prefix-stage-${stage.name.lowercase()}")
        }
        only = null
        progress = 1f
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitSequence() = sample("portrait", withFrames = true, withExtras = false)

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeSequence() = sample("landscape", withFrames = true, withExtras = false)

    /** 只拍终态相关的竖屏补充图（与整套分开，失败时不影响序列帧） */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitExtras() = sample("portrait", withFrames = false, withExtras = true)

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeExtras() = sample("landscape", withFrames = false, withExtras = true)

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
