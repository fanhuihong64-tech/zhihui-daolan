package com.zhijing.terminal

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.ContentSyncPhase
import com.zhijing.core.content.ContentSyncProgress
import com.zhijing.core.generated.pkg.UpdateContentProgressVia
import com.zhijing.hal.DeviceHardware
import com.zhijing.terminal.ui.screens.ContentProgressScreen
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 下载 / 刷新内容进度页截图（竖屏 1080×1920、横屏 1920×1080），产物 android-content-*.png。
 * 进度快照是界面状态（字节数、速度、文件计数），不含业务数据；包内路径取内容包格式里的固定文件名。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ContentProgressScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun info(resolution: String) = DeviceHardware.current().let {
        TerminalInfo(model = it.displayName, androidRelease = "Android ${it.androidRelease}", resolution = resolution, appVersion = BuildConfig.VERSION_NAME)
    }

    private fun shoot(name: String, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-$name.png")
    }

    private val total = 48L * 1024 * 1024

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun downloadingPortrait() = shoot("content-downloading-portrait") {
        ContentProgressScreen(
            ContentSyncProgress(
                phase = ContentSyncPhase.DOWNLOADING,
                via = UpdateContentProgressVia.FULL,
                releaseSeq = 7,
                bytes = total * 43 / 100,
                total = total,
                currentFile = ContentSyncProgress.FILE_FULL,
                bytesPerSecond = 2_400_000,
                remainingSeconds = 12,
            ),
            hasContent = false,
            info = info("1080×1920"),
            onClose = null,
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun verifyingLandscape() = shoot("content-verifying-landscape") {
        ContentProgressScreen(
            ContentSyncProgress(
                phase = ContentSyncPhase.VERIFYING,
                via = UpdateContentProgressVia.DELTA,
                releaseSeq = 8,
                bytes = total,
                total = total,
                currentFile = "pois.json",
                filesChecked = 4,
                filesTotal = 7,
            ),
            hasContent = true,
            info = info("1920×1080"),
            onClose = {},
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun retryingPortrait() = shoot("content-retrying-portrait") {
        ContentProgressScreen(
            ContentSyncProgress(
                phase = ContentSyncPhase.RETRYING,
                via = UpdateContentProgressVia.FULL,
                releaseSeq = 7,
                bytes = total * 61 / 100,
                total = total,
                currentFile = ContentSyncProgress.FILE_FULL,
                attempt = 2,
                retryInMs = 4_000,
            ),
            hasContent = true,
            info = info("1080×1920"),
            onClose = {},
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun failedLandscape() = shoot("content-failed-landscape") {
        ContentProgressScreen(
            ContentSyncProgress(
                phase = ContentSyncPhase.FAILED,
                via = UpdateContentProgressVia.FULL,
                releaseSeq = 7,
                bytes = total,
                total = total,
                currentFile = "spaces.json",
                filesChecked = 2,
                filesTotal = 7,
                errorKey = "SWITCH_FAILED",
            ),
            hasContent = true,
            info = info("1920×1080"),
            onClose = {},
        )
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
    }
}
