package com.zhijing.terminal

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.content.RoutePlan
import com.zhijing.core.content.TakeawayLink
import com.zhijing.core.content.TakeawayLinks
import com.zhijing.core.map.ConnectorRoute
import com.zhijing.core.map.ViewPoint
import com.zhijing.terminal.guide.GuideMode
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.LocalTakeaway
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.RouteChoice
import com.zhijing.terminal.guide.planNav
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 终端导航与扫码带走（M3，CI 产物文件名 term-m3-nav-*）。
 *
 * 夹具 fixture-v12.zip 由 web/tools/package-build/src/fixture-v11.ts --routes 生成：底图、点位名、讲解同 fixture-v11，
 * 路网沿测试底图上印着的白色道路取中心线画出。测试底图没有配准与比例尺，所以界面如实只给路线与相对长短，不出米数与时间。
 * 流动点固定在一帧（flowPhase），二维码用固定短链（截图里不连服务器）。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GuideNavScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // 2026-11-08 10:30 Asia/Shanghai
    private val now = 1_762_569_000_000L

    private fun content(): GuideContent {
        val zip = File(tmp.root, "fixture-v12.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v12.zip")!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun poi(c: GuideContent, title: String) = c.pois.first { it.texts.first().title == title }

    private val fixedLink = object : TakeawayLinks {
        override suspend fun create(
            poiIds: List<String>,
            route: Boolean,
            startNodeId: String?,
            accessible: Boolean,
            optimizeOrder: Boolean,
            lang: String,
            releaseSeq: Long?,
        ) = TakeawayLink("Zx3QeV8rT1mKpA9sLw2NbY", "https://h5.zhijing.example/t/Zx3QeV8rT1mKpA9sLw2NbY", "2026-11-15T02:30:00.000Z")
    }

    private fun shoot(name: String, lang: String = "zh-Hans", takeaway: TakeawayLinks? = fixedLink, setup: (GuideContent, GuideSession) -> Unit) {
        val content = content()
        val session = GuideSession(content, now)
        session.lang = lang
        setup(content, session)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                CompositionLocalProvider(LocalTakeaway provides takeaway) {
                    GuideScreen(content, session, camera, now, flowPhase = 0.4f)
                }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/term-m3-nav-$name.png")
    }

    /** 竖屏：从「您在这里」到 HALL B，推荐路线；没有尺度，只给路线与相对长短 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun navigatePortrait() = shoot("portrait") { c, s -> s.startNav(listOf(poi(c, "HALL B").id), tour = false) }

    /** 横屏英文：到 VIEW C */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun navigateLandscape() = shoot("landscape-en", "en") { c, s -> s.startNav(listOf(poi(c, "VIEW C").id), tour = false) }

    /** 竖屏无障碍：首页开了「无障碍」再导航，默认无台阶路线（夹具全程是步道与道路，写明全程无台阶） */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun navigateStepFreePortrait() = shoot("accessible") { c, s ->
        s.stepFree = true
        s.startNav(listOf(poi(c, "GATE A").id), tour = false)
        assertEquals(RouteChoice.STEP_FREE, s.routeChoice)
    }

    /** 横屏顺路游：三站按路网求最优顺序，地图编号 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun tourLandscape() = shoot("tour-landscape") { c, s ->
        listOf("VIEW C", "GATE A", "HALL B").forEach { s.toggleTrip(poi(c, it).id) }
        s.startNav(s.trip, tour = true)
    }

    /** 竖屏顺路游 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun tourPortrait() = shoot("tour-portrait") { c, s ->
        s.startNav(listOf(poi(c, "VIEW C").id, poi(c, "GATE A").id, poi(c, "HALL B").id), tour = true)
    }

    /** 竖屏扫码带走：导航中生成的二维码面板 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun takeawayPortrait() = shoot("takeaway-portrait") { c, s ->
        s.startNav(listOf(poi(c, "HALL B").id), tour = false)
        s.takeawayOpen = true
    }

    /** 横屏扫码带走（断网）：如实写「联网后可用」，导航照常 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun takeawayOfflineLandscape() = shoot("takeaway-offline-landscape", takeaway = null) { c, s ->
        s.startNav(listOf(poi(c, "HALL B").id), tour = false)
        s.takeawayOpen = true
    }

    /** 竖屏详情：「到这去」可用，「加入顺路游」「扫码带走」 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailWithDirectionsPortrait() = shoot("detail-portrait") { c, s ->
        s.toggleTrip(poi(c, "GATE A").id)
        s.select(poi(c, "HALL B").id)
    }

    /** 横屏首页：底栏「无障碍」「顺路游」 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun homeRouteBarLandscape() = shoot("home-landscape") { c, s -> s.toggleTrip(poi(c, "VIEW C").id) }

    /** 终点收尾（T38）：实线截在目的地印字区外，引线末端是标记锚点，两者都不穿印字区 */
    @Test
    @Config(sdk = [35])
    fun navEndStopsOutsidePrintedLabel() {
        val c = content()
        val s = GuideSession(c, now)
        val hall = poi(c, "HALL B")
        s.startNav(listOf(hall.id), tour = false)
        val nav = planNav(c, s, "10:30")!!
        val scale = 0.78
        val density = 2.0
        val end = nav.end(scale, density)
        val target = ViewPoint(hall.x, hall.y)
        val margin = 8.0 * density / scale
        val box = ConnectorRoute.labelBox(target).grown(margin, 0.0, margin, margin)
        assertNotEquals("实线要截在印字区外", end.node, end.lines.last().last())
        for (line in end.lines) {
            line.zipWithNext().forEach { (a, b) ->
                assertFalse(
                    "实线段 $a→$b 压到印字区",
                    ConnectorRoute.crossesInterior(ViewPoint(a.first, a.second), ViewPoint(b.first, b.second), box),
                )
            }
        }
        val connector = end.connector!!
        assertEquals("引线末端是标记锚点", hall.x, connector.points.last().first, 1e-9)
        assertEquals("引线末端是标记锚点", hall.y, connector.points.last().second, 1e-9)
        connector.points.zipWithNext().forEach { (a, b) ->
            assertFalse(
                "引线段 $a→$b 压到印字区",
                ConnectorRoute.crossesInterior(ViewPoint(a.first, a.second), ViewPoint(b.first, b.second), box),
            )
        }
        val dot = connector.dot!!
        assertFalse("端点圆点也要在印字区外", box.containsStrict(ViewPoint(dot.first, dot.second)))
    }

    @Test
    @Config(sdk = [35])
    fun sessionNavLifecycle() {
        val c = content()
        val s = GuideSession(c, now)
        val hall = poi(c, "HALL B").id
        s.select(hall)
        s.startNav(listOf(hall), tour = false)
        assertEquals(GuideMode.NAV, s.mode)
        val nav = planNav(c, s, "10:30")!!
        assertTrue(nav.plan is RoutePlan.Reachable)
        assertFalse(nav.metric)
        assertNull((nav.plan as RoutePlan.Reachable).seconds)
        assertTrue(nav.steps.isNotEmpty())
        // 结束导航回到详情
        s.exitNav()
        assertEquals(GuideMode.DETAIL, s.mode)
        assertEquals(hall, s.selectedId)
        // 闲置清理：退出导航、清掉顺路游与无障碍
        s.toggleTrip(hall)
        s.stepFree = true
        s.startNav(listOf(hall), tour = false)
        s.takeawayOpen = true
        assertFalse(s.isClean)
        s.resetToHome()
        assertEquals(GuideMode.HOME, s.mode)
        assertTrue(s.navStops.isEmpty() && s.trip.isEmpty() && !s.stepFree && !s.takeawayOpen)
        assertTrue(s.isClean)
        // 顺路游上限 8 个
        val ids = (1..9).map { "p$it" }
        ids.take(8).forEach { assertTrue(s.toggleTrip(it)) }
        assertFalse(s.toggleTrip(ids[8]))
        assertEquals(8, s.trip.size)
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
