package com.zhijing.terminal.standby

import android.content.Context
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.RoborazziComposeOptions
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.size
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.design.TerminalColors
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.IdlePhase
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.lab.ambient.AmbientParams
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * t3h 截图：首页的晨昏四季（竖 / 横、浅 / 深）、待机长卷三帧、低档静态帧、无字版，
 * 以及「触摸回首页」的前后两张。产物在 `build/outputs/roborazzi/t3h-*.png`，验收时拷出拼联系图，不进仓库。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StandbyScreenshotTest {
    @get:Rule
    val tmp = TemporaryFolder()

    @Before
    fun stopAnimations() {
        // 首页的「您在这里」是唯一允许的循环呼吸；截图时把系统动画关掉，Roborazzi 才能等到 idle
        val context = ApplicationProvider.getApplicationContext<Context>()
        Settings.Global.putFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
    }

    @After
    fun restoreAnimations() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        Settings.Global.putFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
    }

    private val zone = ZoneId.of("Asia/Shanghai")
    private val now = 1_762_569_000_000L

    private val guideContent: GuideContent by lazy { loadContent() }

    private fun loadContent(): GuideContent {
        val dir = tmp.newFolder()
        val zip = File(dir, "fixture-v1.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v1.zip")!!.readBytes())
        val store = PackageStore(File(dir, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun capture(name: String, width: Int, height: Int, colors: TerminalColors, content: @androidx.compose.runtime.Composable () -> Unit) {
        captureRoboImage(
            "build/outputs/roborazzi/t3h-$name.png",
            RoborazziOptions(),
            RoborazziComposeOptions { size(width, height) },
        ) {
            CompositionLocalProvider(LocalTerminalPerf provides TerminalPerfTier.NORMAL) {
                TerminalTheme(colors = colors) { content() }
            }
        }
    }

    private fun home(name: String, width: Int, height: Int, time: ZonedDateTime, colors: TerminalColors = TerminalTokens.Light) {
        val ms = time.toInstant().toEpochMilli()
        val camera = MapCamera(guideContent.basemap.width.toDouble(), guideContent.basemap.height.toDouble())
        capture(name, width, height, colors) {
            GuideScreen(guideContent, GuideSession(guideContent, ms), camera, ms, IdlePhase.Active)
        }
    }

    private fun seasonAt(season: Int, hour: Int): ZonedDateTime {
        val date = when (season) {
            0 -> ZonedDateTime.of(2027, 3, 20, hour, 0, 0, 0, zone) // 春分
            1 -> ZonedDateTime.of(2027, 6, 21, hour, 0, 0, 0, zone) // 夏至
            2 -> ZonedDateTime.of(2027, 9, 23, hour, 0, 0, 0, zone) // 秋分
            else -> ZonedDateTime.of(2027, 12, 21, hour, 0, 0, 0, zone) // 冬至
        }
        return date
    }

    @Test
    @Config(sdk = [35])
    fun homeFourSeasonsAcrossTheDayPortrait() {
        val names = listOf("spring", "summer", "autumn", "winter")
        for (season in 0..3) {
            for (hour in listOf(7, 12, 18, 22)) {
                home("home-p-${names[season]}-$hour", 1080, 1920, seasonAt(season, hour))
            }
        }
    }

    @Test
    @Config(sdk = [35])
    fun homeFourSeasonsDayAndNightLandscape() {
        val names = listOf("spring", "summer", "autumn", "winter")
        for (season in 0..3) {
            for (hour in listOf(7, 12, 18, 22)) {
                home("home-l-${names[season]}-$hour", 1920, 1080, seasonAt(season, hour))
            }
        }
    }

    @Test
    @Config(sdk = [35])
    fun homeDarkThemeStillReads() {
        home("home-p-dark-noon", 1080, 1920, seasonAt(1, 12), TerminalTokens.Dark)
        home("home-p-dark-night", 1080, 1920, seasonAt(3, 22), TerminalTokens.Dark)
        home("home-l-dark-noon", 1920, 1080, seasonAt(1, 12), TerminalTokens.Dark)
        home("home-l-dark-night", 1920, 1080, seasonAt(3, 22), TerminalTokens.Dark)
    }

    @Test
    @Config(sdk = [35])
    fun homeClockSkewFallsBackToNeutralNoon() {
        // 内容包生成于 2026-11-08；把本机时间放到更早的清晨，应退回中性午间色而不是画清晨
        home("home-p-clock-skew", 1080, 1920, ZonedDateTime.of(2026, 1, 1, 7, 0, 0, 0, zone))
    }

    @Test
    @Config(sdk = [35])
    fun homeTextHiddenStillShowsWhatToPress() {
        val params = AmbientParams(12f, 0.5f)
        capture("home-p-notext", 1080, 1920, TerminalTokens.Light) {
            Box(Modifier.fillMaxSize()) {
                AmbientHomeBackdrop(params, TerminalPerfTier.NORMAL, Modifier.fillMaxSize())
                Column(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(48.dp),
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                ) {
                    ZjCard(
                        modifier = Modifier.fillMaxWidth().height(160.dp),
                        onClick = {},
                        contentPadding = 0.dp,
                    ) { Spacer(Modifier.fillMaxSize()) }
                    ZjButton(variant = ZjButtonVariant.Primary, onClick = {}) {
                        Spacer(Modifier.width(96.dp).height(24.dp))
                    }
                }
            }
        }
        capture("home-l-notext", 1920, 1080, TerminalTokens.Light) {
            Box(Modifier.fillMaxSize()) {
                AmbientHomeBackdrop(params, TerminalPerfTier.NORMAL, Modifier.fillMaxSize())
                Column(
                    Modifier
                        .align(Alignment.BottomStart)
                        .width(720.dp)
                        .padding(48.dp),
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                ) {
                    ZjCard(
                        modifier = Modifier.fillMaxWidth().height(160.dp),
                        onClick = {},
                        contentPadding = 0.dp,
                    ) { Spacer(Modifier.fillMaxSize()) }
                    ZjButton(variant = ZjButtonVariant.Primary, onClick = {}) {
                        Spacer(Modifier.width(96.dp).height(24.dp))
                    }
                }
            }
        }
    }

    private fun standby(
        name: String,
        width: Int,
        height: Int,
        elapsed: Long,
        tier: TerminalPerfTier = TerminalPerfTier.NORMAL,
        showNames: Boolean = true,
    ) {
        capture(name, width, height, TerminalTokens.Light) {
            StandbyScrollScreen(
                content = guideContent,
                nowMs = now,
                tier = tier,
                reduceMotion = false,
                dark = false,
                showNames = showNames,
                frameTimeMs = elapsed,
            )
        }
    }

    @Test
    @Config(sdk = [35])
    fun standbyThreeFramesPortrait() {
        standby("standby-p-000", 1080, 1920, 0L)
        standby("standby-p-060", 1080, 1920, StandbyMotion.SLOW_PAN_PERIOD_MS / 4)
        standby("standby-p-900", 1080, 1920, StandbyMotion.BURN_IN_PERIOD_MS)
    }

    @Test
    @Config(sdk = [35])
    fun standbyThreeFramesLandscape() {
        standby("standby-l-000", 1920, 1080, 0L)
        standby("standby-l-060", 1920, 1080, StandbyMotion.SLOW_PAN_PERIOD_MS / 4)
        standby("standby-l-900", 1920, 1080, StandbyMotion.BURN_IN_PERIOD_MS)
    }

    @Test
    @Config(sdk = [35])
    fun standbyLowTierIsOneStaticFrame() {
        standby("standby-p-low", 1080, 1920, StandbyMotion.BURN_IN_PERIOD_MS, TerminalPerfTier.LOW)
        standby("standby-l-low", 1920, 1080, StandbyMotion.BURN_IN_PERIOD_MS, TerminalPerfTier.LOW)
    }

    @Test
    @Config(sdk = [35])
    fun standbyTextHiddenStillShowsTheScroll() {
        standby("standby-p-notext", 1080, 1920, StandbyMotion.SLOW_PAN_PERIOD_MS / 4, showNames = false)
        standby("standby-l-notext", 1920, 1080, StandbyMotion.SLOW_PAN_PERIOD_MS / 4, showNames = false)
    }

    @Test
    @Config(sdk = [35])
    fun touchReturnsHomeBeforeAndAfter() {
        standby("return-before-p", 1080, 1920, StandbyMotion.SLOW_PAN_PERIOD_MS / 4)
        home("return-after-p", 1080, 1920, ZonedDateTime.ofInstant(java.time.Instant.ofEpochMilli(now), zone))
        standby("return-before-l", 1920, 1080, StandbyMotion.SLOW_PAN_PERIOD_MS / 4)
        home("return-after-l", 1920, 1080, ZonedDateTime.ofInstant(java.time.Instant.ofEpochMilli(now), zone))
    }

    private companion object {
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
