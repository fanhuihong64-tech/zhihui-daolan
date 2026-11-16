package com.zhijing.terminal.media

import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color as ComposeColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.media.PixelSize
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.VideoPoster
import com.zhijing.terminal.guide.ZjImage
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import kotlin.math.abs

/**
 * 二期 2D 大图大视频压力用例：8000×6000 大图、20000×1000 长图、坏 jpg、坏 mp4，
 * 详情页媒体区与屏保各走一遍不崩；截图放 build/outputs/roborazzi/t2r-*.png。
 *
 * 素材代码生成（不把几十 MB 文件提交进仓库）：暖白底 + 朱砂块 + 墨黑细线压 JPEG，
 * 降采样后仍能看出线条清楚；坏文件就是随机字节。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class MediaStressTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // ── 素材：只生成一次（每个测试方法一个新实例，不能放实例字段）──
    private val big: File get() = Assets.big
    private val pano: File get() = Assets.pano
    private val poster: File get() = Assets.poster
    private val brokenJpg: File get() = Assets.brokenJpg
    private val brokenMp4: File get() = Assets.brokenMp4

    private object Assets {
        val dir: File by lazy { Files.createTempDirectory("t2r-media").toFile() }
        val big: File by lazy { jpeg(8000, 6000, "big-8000x6000.jpg") }
        val pano: File by lazy { jpeg(20000, 1000, "pano-20000x1000.jpg") }
        val poster: File by lazy { jpeg(960, 540, "poster-960x540.jpg") }
        val brokenJpg: File by lazy { randomBytes("broken.jpg", 4096) }
        val brokenMp4: File by lazy { randomBytes("broken.mp4", 8192) }

        private fun jpeg(width: Int, height: Int, name: String): File {
            val file = File(dir, name)
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.RGB_565)
            val canvas = Canvas(bitmap)
            canvas.drawColor(Color.rgb(0xEF, 0xE9, 0xDF))
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            paint.color = Color.rgb(0xC0, 0x46, 0x2C)
            canvas.drawRect(width * 0.08f, height * 0.12f, width * 0.92f, height * 0.88f, paint)
            paint.color = Color.rgb(0x1F, 0x1B, 0x16)
            paint.strokeWidth = maxOf(2f, width / 400f)
            for (i in 1..6) {
                val y = height * (0.12f + 0.76f * i / 7f)
                canvas.drawLine(width * 0.12f, y, width * 0.88f, y, paint)
            }
            FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.JPEG, 92, it) }
            bitmap.recycle()
            return file
        }

        private fun randomBytes(name: String, size: Int): File {
            val file = File(dir, name)
            val random = java.util.Random(7)
            file.writeBytes(ByteArray(size).also { random.nextBytes(it) })
            return file
        }
    }

    // ── 解码断言 ──
    @Test
    fun `8000x6000 按详情媒体区只解中间一块`() {
        ImageStore.clear()
        val bitmap = ImageStore.load(big, PixelSize(984, 320), cover = true)
        assertNotNull(bitmap)
        assertEquals(984, bitmap!!.width)
        assertEquals(320, bitmap.height)
        assertEquals(984 * 320 * 4, bitmap.allocationByteCount)
        println("T2R detail ${bitmap.width}x${bitmap.height} bytes=${bitmap.allocationByteCount} cache=${ImageStore.cachedBytes}")
    }

    @Test
    fun `8000x6000 按竖屏屏保只解中间一块且不放大`() {
        ImageStore.clear()
        val bitmap = ImageStore.load(big, PixelSize(1080, 1920), cover = true, edgeLimit = 1920)
        assertNotNull(bitmap)
        assertEquals(1080, bitmap!!.width)
        assertEquals(1920, bitmap.height)
        assertTrue(bitmap.allocationByteCount <= 1080 * 1920 * 4)
        println("T2R standby-portrait ${bitmap.width}x${bitmap.height} bytes=${bitmap.allocationByteCount}")
    }

    @Test
    fun `8000x6000 按横屏屏保只解中间一块`() {
        ImageStore.clear()
        val bitmap = ImageStore.load(big, PixelSize(1920, 1080), cover = true, edgeLimit = 1920)
        assertNotNull(bitmap)
        assertEquals(1920, bitmap!!.width)
        assertEquals(1080, bitmap.height)
        println("T2R standby-landscape ${bitmap.width}x${bitmap.height} bytes=${bitmap.allocationByteCount}")
    }

    @Test
    fun `20000x1000 全景按详情媒体区裁中间块且比例正确`() {
        ImageStore.clear()
        val bitmap = ImageStore.load(pano, PixelSize(984, 320), cover = true, edgeLimit = 1080)
        assertNotNull(bitmap)
        assertEquals(984, bitmap!!.width)
        assertEquals(320, bitmap.height)
        // 位图比例 = 容器比例（±1px 取整误差）
        assertEquals(984.0 / 320.0, bitmap.width.toDouble() / bitmap.height, 1.0 / 320)
        println("T2R pano ${bitmap.width}x${bitmap.height} bytes=${bitmap.allocationByteCount}")
    }

    @Test
    fun `20000x1000 全景盖竖屏屏保不放大短边`() {
        ImageStore.clear()
        val bitmap = ImageStore.load(pano, PixelSize(1080, 1920), cover = true, edgeLimit = 1920)
        assertNotNull(bitmap)
        // 源图只有 1000 高：不放大，按能取到的最大块给
        assertTrue("不该超出容器：${bitmap!!.width}x${bitmap.height}", bitmap.width <= 1080 && bitmap.height <= 1920)
        assertEquals(1000, bitmap.height)
        println("T2R standby-pano ${bitmap.width}x${bitmap.height} bytes=${bitmap.allocationByteCount}")
    }

    @Test
    fun `全景降采样后线条边缘不发虚`() {
        ImageStore.clear()
        val bitmap = ImageStore.load(pano, PixelSize(984, 320), cover = true, edgeLimit = 1080)!!
        // 取中间一列，量朱砂→墨黑过渡带宽度：≤3px 说明不是被放大拉糊的
        val width = transitionBand(bitmap, bitmap.width / 2)
        println("T2R sharpness transition=${width}px")
        assertTrue("过渡带宽 ${width}px，说明还在放大发虚", width <= 3)
    }

    @Test
    fun `坏 jpg 与坏 mp4 都不抛，图片给 null`() {
        ImageStore.clear()
        assertNull(ImageStore.load(brokenJpg, PixelSize(984, 320), cover = true, edgeLimit = 1080))
        assertNull(ImageStore.load(brokenMp4, PixelSize(200, 200)))
        assertTrue(brokenMp4.length() > 0)
    }

    /** 一条竖线上「既不像朱砂也不像墨黑」的最长连续像素数（边缘过渡带宽） */
    private fun transitionBand(bitmap: Bitmap, x: Int): Int {
        val cinnabar = luma(0xC0, 0x46, 0x2C)
        val ink = luma(0x1F, 0x1B, 0x16)
        val low = ink + 16
        val high = cinnabar - 16
        var best = 0
        var run = 0
        for (y in 0 until bitmap.height) {
            val pixel = bitmap.getPixel(x, y)
            val l = luma(Color.red(pixel), Color.green(pixel), Color.blue(pixel))
            if (l > low && l < high) {
                run++
                best = maxOf(best, run)
            } else {
                run = 0
            }
        }
        return best
    }

    private fun luma(r: Int, g: Int, b: Int): Int = (0.299 * r + 0.587 * g + 0.114 * b).toInt()

    // ── 截图：详情媒体区（无字）──
    @Composable
    private fun DetailMedia(file: File?) {
        val c = LocalTerminalColors.current
        val portrait = LocalConfiguration.current.orientation == Configuration.ORIENTATION_PORTRAIT
        Box(Modifier.fillMaxSize().background(c.surfacePage).padding(48.dp)) {
            ZjImage(
                file,
                Modifier
                    .fillMaxWidth()
                    .height(if (portrait) 320.dp else 200.dp)
                    .clip(RoundedCornerShape(20.dp)),
                crossfade = true,
            )
        }
    }

    @Composable
    private fun StandbyPicture(file: File?) {
        Box(Modifier.fillMaxSize().background(ComposeColor.Black)) {
            ZjImage(file, Modifier.fillMaxSize())
        }
    }

    @Composable
    private fun DetailVideoPoster(file: File?) {
        val c = LocalTerminalColors.current
        val portrait = LocalConfiguration.current.orientation == Configuration.ORIENTATION_PORTRAIT
        Box(Modifier.fillMaxSize().background(c.surfacePage).padding(48.dp)) {
            VideoPoster(
                file,
                Modifier
                    .fillMaxWidth()
                    .height(if (portrait) 320.dp else 200.dp)
                    .clip(RoundedCornerShape(20.dp)),
            )
        }
    }

    private fun capture(name: String, content: @Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        // 解码在 Dispatchers.IO 上，主时钟推不动它：多轮「推时钟 + 等空闲 + 让出线程」，最后再走完淡入
        repeat(12) {
            compose.mainClock.advanceTimeBy(250)
            compose.waitForIdle()
            Thread.sleep(40)
        }
        compose.mainClock.advanceTimeBy(400)
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/t2r-$name.png")
    }

    private fun preload(file: File, target: PixelSize, edgeLimit: Int) {
        ImageStore.load(file, target, cover = true, edgeLimit = edgeLimit)
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailBigPortrait() {
        preload(big, PixelSize(984, 320), 1920)
        capture("detail-big-portrait") { DetailMedia(big) }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailBigLandscape() {
        preload(big, PixelSize(1824, 200), 1920)
        capture("detail-big-landscape") { DetailMedia(big) }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailPanoPortrait() {
        preload(pano, PixelSize(984, 320), 1920)
        capture("detail-pano-portrait") { DetailMedia(pano) }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailPanoLandscape() {
        preload(pano, PixelSize(1824, 200), 1920)
        capture("detail-pano-landscape") { DetailMedia(pano) }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailBrokenPortrait() {
        capture("detail-broken-portrait") { DetailMedia(brokenJpg) }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailBrokenLandscape() {
        capture("detail-broken-landscape") { DetailMedia(brokenJpg) }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailVideoPosterPortrait() {
        preload(poster, PixelSize(984, 320), 1920)
        capture("detail-video-poster-portrait") { DetailVideoPoster(poster) }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailVideoPosterLandscape() {
        preload(poster, PixelSize(1824, 200), 1920)
        capture("detail-video-poster-landscape") { DetailVideoPoster(poster) }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun standbyBigPortrait() {
        preload(big, PixelSize(1080, 1920), 1920)
        capture("standby-big-portrait") { StandbyPicture(big) }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun standbyBigLandscape() {
        preload(big, PixelSize(1920, 1080), 1920)
        capture("standby-big-landscape") { StandbyPicture(big) }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun standbyPanoPortrait() {
        preload(pano, PixelSize(1080, 1920), 1920)
        capture("standby-pano-portrait") { StandbyPicture(pano) }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun standbyVideoPosterPortrait() {
        preload(poster, PixelSize(1080, 1920), 1920)
        capture("standby-video-poster-portrait") {
            Box(Modifier.fillMaxSize().background(ComposeColor.Black)) { VideoPoster(poster, Modifier.fillMaxSize()) }
        }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun standbyVideoPosterLandscape() {
        preload(poster, PixelSize(1920, 1080), 1920)
        capture("standby-video-poster-landscape") {
            Box(Modifier.fillMaxSize().background(ComposeColor.Black)) { VideoPoster(poster, Modifier.fillMaxSize()) }
        }
    }

    // ── 真实详情页（夹具 v11 有图片）：确认整页没被这次改动弄坏 ──
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailPagePortrait() = detailPage("detail-page-portrait")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailPageLandscape() = detailPage("detail-page-landscape")

    private fun detailPage(name: String) {
        val dir = tmp.newFolder()
        val zip = File(dir, "fixture-v11.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v11.zip")!!.readBytes())
        val store = PackageStore(File(dir, "content"), PackageTrust.parse(DEV_KEY))
        assertTrue(store.importPackage(FilePackageSource(zip)).let { it is ImportResult.Activated })
        val content = GuideContent(store.active()!!)
        val session = GuideSession(content, NOW)
        val withImages = content.pois.first { content.images(it).isNotEmpty() }
        session.select(withImages.id)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        capture(name) { GuideScreen(session.content, session, camera, NOW) }
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
        const val NOW = 1_762_569_000_000L
    }
}
