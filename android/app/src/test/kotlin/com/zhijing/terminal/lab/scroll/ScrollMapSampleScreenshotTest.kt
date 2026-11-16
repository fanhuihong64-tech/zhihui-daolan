package com.zhijing.terminal.lab.scroll

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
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

    /**
     * 场景来自 fixture-v12：底图空间 1600×900、三个真实点位与真实路网。
     * 路线从 GATE A 牌脚出发，经过石桥、HALL B、凉亭的牌脚，收到 VIEW C 牌脚；
     * 石桥 / 凉亭是沿同一张路网补的构图地标（只做样板，不属于任何内容包）。
     * 纸上的水塘位置取自夹具底图（1030,620，半径 90）；区块与树丛是样板的地图陈设，不含业务数据。
     */
    private fun scene(): ScrollMapScene {
        val c = content()
        val space = c.space
        val basemap = space.basemap
        val w = basemap.width.toFloat()
        val h = basemap.height.toFloat()
        val gate = ScrollMapPoint.of(poi(c, "GATE A"), basemap)
        val hall = ScrollMapPoint.of(poi(c, "HALL B"), basemap).copy(x = 842f / w, y = 354f / h)
        val view = ScrollMapPoint.of(poi(c, "VIEW C"), basemap)
        val bridge = ScrollMapPoint("lab-scroll-bridge", "石桥", 470f / w, 535f / h)
        val pavilion = ScrollMapPoint("lab-scroll-pavilion", "凉亭", 1010f / w, 306f / h)
        val points = listOf(gate, bridge, hall, pavilion, view)
        val routePixels = listOf(
            298.0 to 638.0,
            300.0 to 595.0,
            470.0 to 535.0,
            591.0 to 459.0,
            600.0 to 455.0,
            750.0 to 393.0,
            842.0 to 354.0,
            900.0 to 330.0,
            1010.0 to 306.0,
            1100.0 to 320.0,
            1200.0 to 365.0,
            // 收到 VIEW C 牌脚：先从牌面左侧下来，再从牌脚前方横向收进去，墨不被牌面挡住
            1180.0 to 520.0,
            1185.0 to 558.0,
            1259.0 to 558.0,
        )
        return ScrollMapScene(
            spaceName = space.names.firstOrNull()?.text.orEmpty(),
            aspect = w / h,
            points = points,
            route = ScrollMapScene.normalizeRoute(basemap, routePixels),
            destinationId = view.id,
            ink = ScrollMapInk(
                water = ScrollMapWater(1030f / w, 620f / h, 90f / h),
                blocks = listOf(
                    ScrollMapBlock(0.06f, 0.08f, 0.20f, 0.16f),
                    ScrollMapBlock(0.56f, 0.10f, 0.16f, 0.12f),
                    ScrollMapBlock(0.10f, 0.76f, 0.16f, 0.14f),
                    ScrollMapBlock(0.78f, 0.06f, 0.16f, 0.12f),
                ),
                trees = listOf(
                    Offset(0.55f, 0.60f),
                    Offset(0.72f, 0.62f),
                    Offset(0.65f, 0.80f),
                    Offset(0.22f, 0.55f),
                    Offset(0.85f, 0.72f),
                    Offset(0.45f, 0.18f),
                    Offset(0.30f, 0.75f),
                    Offset(0.90f, 0.30f),
                ),
            ),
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
