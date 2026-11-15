package com.zhijing.terminal.media

import android.graphics.Bitmap
import android.graphics.Color
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.zhijing.core.media.PixelSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.io.FileOutputStream

/**
 * 图片解码器：坏文件返回 null 不抛、按目标采样、OOM 降档（注入假解码器）、缓存复用。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class ImageDecoderTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun jpeg(width: Int, height: Int): File {
        val file = File(tmp.newFolder(), "img-${width}x$height.jpg")
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.rgb(0xC0, 0x46, 0x2C))
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.JPEG, 80, it) }
        bitmap.recycle()
        return file
    }

    @Test
    fun `文件不存在返回 null`() {
        assertNull(ImageDecoder().load(File(tmp.root, "nope.jpg"), PixelSize(500, 500)))
    }

    @Test
    fun `坏文件返回 null 不抛`() {
        val file = File(tmp.newFolder(), "broken.jpg")
        file.writeBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0x00, 0x01, 0x02, 0x03))
        assertNull(ImageDecoder().load(file, PixelSize(500, 500)))
        val text = File(tmp.newFolder(), "not-image.jpg")
        text.writeText("这不是图片")
        assertNull(ImageDecoder().load(text, PixelSize(500, 500)))
    }

    @Test
    fun `按目标尺寸采样后不超过目标`() {
        val file = jpeg(2000, 1500)
        val bitmap = ImageDecoder().load(file, PixelSize(500, 500))
        assertNotNull(bitmap)
        assertEquals(500, bitmap!!.width)
        assertEquals(375, bitmap.height)
    }

    @Test
    fun `采样上限内的小图原样返回`() {
        val file = jpeg(320, 200)
        val bitmap = ImageDecoder().load(file, PixelSize(1600, 1600))
        assertNotNull(bitmap)
        assertEquals(320, bitmap!!.width)
        assertEquals(200, bitmap.height)
    }

    @Test
    fun `OOM 时采样翻倍并换 RGB565 再试一次`() {
        val file = File(tmp.newFolder(), "fake.jpg")
        file.writeText("x")
        var calls = 0
        var lastSample = 0
        var sawRgb565 = false
        val decoder = ImageDecoder(
            readBounds = { PixelSize(8000, 6000) },
            sampler = BitmapSampler { _, sample, rgb565 ->
                calls++
                lastSample = sample
                sawRgb565 = rgb565
                if (calls == 1) throw OutOfMemoryError("boost")
                Bitmap.createBitmap(2000, 1500, Bitmap.Config.RGB_565)
            },
        )
        val bitmap = decoder.load(file, PixelSize(1080, 600))
        assertNotNull(bitmap)
        assertEquals(2, calls)
        assertTrue("降档后必须换 RGB_565", sawRgb565)
        assertTrue("采样必须再翻一倍：$lastSample", lastSample >= 8)
        // 第二次解出来比目标大，缩到目标以内（不放大）
        assertTrue(bitmap!!.width <= 1080 && bitmap.height <= 600)
    }

    @Test
    fun `两次都 OOM 返回 null 不崩`() {
        val file = File(tmp.newFolder(), "fake2.jpg")
        file.writeText("x")
        val decoder = ImageDecoder(
            readBounds = { PixelSize(8000, 6000) },
            sampler = BitmapSampler { _, _, _ -> throw OutOfMemoryError("always") },
        )
        assertNull(decoder.load(file, PixelSize(1080, 600)))
    }

    @Test
    fun `解码器抛普通异常返回 null`() {
        val file = File(tmp.newFolder(), "fake3.jpg")
        file.writeText("x")
        val decoder = ImageDecoder(
            readBounds = { PixelSize(100, 100) },
            sampler = BitmapSampler { _, _, _ -> throw IllegalStateException("codec") },
        )
        assertNull(decoder.load(file, PixelSize(100, 100)))
    }

    @Test
    fun `读尺寸失败返回 null`() {
        val file = File(tmp.newFolder(), "fake4.jpg")
        file.writeText("x")
        assertNull(ImageDecoder(readBounds = { null }).load(file, PixelSize(100, 100)))
    }

    @Test
    fun `同一文件同一目标只解一次`() {
        ImageStore.clear()
        val file = jpeg(1200, 900)
        val target = PixelSize(400, 400)
        val first = ImageStore.load(file, target)
        val second = ImageStore.load(file, target)
        assertNotNull(first)
        assertSame(first, second)
        assertEquals(1, ImageStore.cachedCount)
        assertTrue(ImageStore.cachedBytes > 0)
    }

    @Test
    fun `不同目标分别缓存`() {
        ImageStore.clear()
        val file = jpeg(1200, 900)
        val small = ImageStore.load(file, PixelSize(200, 200))
        val large = ImageStore.load(file, PixelSize(600, 600))
        assertNotNull(small)
        assertNotNull(large)
        assertTrue(large!!.width > small!!.width)
        assertEquals(2, ImageStore.cachedCount)
    }

    @Test
    fun `文件改过之后重新解码`() {
        ImageStore.clear()
        val file = jpeg(400, 300)
        val target = PixelSize(200, 200)
        val first = ImageStore.load(file, target)
        assertNotNull(first)
        // 内容包更新会换文件；这里只推进修改时间，缓存键就该失效、重新解一张
        assertTrue(file.setLastModified(file.lastModified() + 5_000))
        val second = ImageStore.load(file, target)
        assertNotNull(second)
        assertTrue(second !== first)
    }
}
