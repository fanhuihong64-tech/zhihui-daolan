package com.zhijing.terminal.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.zhijing.core.media.ByteBudgetCache
import com.zhijing.core.media.ImageSampling
import com.zhijing.core.media.MediaLimits
import com.zhijing.core.media.PixelSize
import timber.log.Timber
import java.io.File

/** 真正取像素的一步（可注入：单测用假解码器走 OOM 路径） */
fun interface BitmapSampler {
    fun decode(file: File, sampleSize: Int, rgb565: Boolean): Bitmap?
}

/**
 * 大图解码器：先只读尺寸（inJustDecodeBounds），按目标算 2 的幂 inSampleSize，解出来仍比目标大时再等比缩；
 * ARGB_8888 撑不住（OutOfMemory）时降档：采样翻倍 + RGB_565 再试一次；坏文件、不支持格式都返回 null，不抛。
 *
 * 不在主线程跑：调用方负责放 Dispatchers.IO（[ImageStore] 的调用点都在 IO 上）。
 */
class ImageDecoder(
    private val readBounds: (File) -> PixelSize? = ::bitmapBounds,
    private val sampler: BitmapSampler = BitmapFactorySampler,
) {
    /**
     * [cover] 为 true 时按裁切填满算解码目标（竖图/方图在宽容器里不会被缩小再拉大）；
     * [edgeLimit] 是长边上限，调用方传屏幕长边，超大图不会解出比屏幕大几倍的图。
     */
    fun load(file: File, target: PixelSize, cover: Boolean = false, edgeLimit: Int = ImageSampling.MAX_EDGE): Bitmap? {
        if (!file.isFile) return null
        val source = runCatching { readBounds(file) }.getOrNull()
        if (source == null || !source.isUsable) {
            Timber.w("image unreadable: %s", file.name)
            return null
        }
        val effective = if (cover) {
            ImageSampling.coverTarget(source.width, source.height, target.width, target.height, edgeLimit)
        } else {
            target
        }
        val plan = ImageSampling.plan(source.width, source.height, effective.width, effective.height)
        val bitmap = when (val first = attempt(file, plan.sampleSize, rgb565 = false)) {
            is Attempt.Ok -> first.bitmap
            Attempt.Failed -> {
                Timber.w("image decode failed: %s (%dx%d)", file.name, source.width, source.height)
                return null
            }
            Attempt.OutOfMemory -> {
                // 内存吃紧：采样再翻一倍、换 RGB_565（不透明图不要 alpha 通道）再试一次
                val retrySample = (plan.sampleSize * 2).coerceAtMost(ImageSampling.MAX_SAMPLE)
                when (val retry = attempt(file, retrySample, rgb565 = true)) {
                    is Attempt.Ok -> retry.bitmap
                    else -> {
                        Timber.w("image out of memory: %s (%dx%d)", file.name, source.width, source.height)
                        return null
                    }
                }
            }
        }
        return scaleDown(bitmap, plan.width, plan.height)
    }

    private fun attempt(file: File, sample: Int, rgb565: Boolean): Attempt = try {
        val bitmap = sampler.decode(file, sample, rgb565)
        if (bitmap != null && bitmap.width > 0 && bitmap.height > 0) Attempt.Ok(bitmap) else Attempt.Failed
    } catch (e: OutOfMemoryError) {
        Attempt.OutOfMemory
    } catch (e: Exception) {
        Attempt.Failed
    }

    /** 采样是 2 的幂，可能比目标大一倍，等比缩掉；缩放出的新图接管旧图（旧图还没交给界面，可以回收） */
    private fun scaleDown(bitmap: Bitmap, maxWidth: Int, maxHeight: Int): Bitmap {
        // 用实际解出来的尺寸算，绝不放大（OOM 降档后解出来的可能更小）
        val final = ImageSampling.scaledSize(bitmap.width, bitmap.height, maxWidth, maxHeight)
        if (bitmap.width == final.width && bitmap.height == final.height) return bitmap
        return try {
            val scaled = Bitmap.createScaledBitmap(bitmap, final.width, final.height, true)
            if (scaled !== bitmap) bitmap.recycle()
            scaled
        } catch (e: OutOfMemoryError) {
            // 缩不了就用采样结果（至少已经小过原图），宁可清晰度差一点也不 OOM
            Timber.w("image scale out of memory: %dx%d -> %dx%d", bitmap.width, bitmap.height, final.width, final.height)
            bitmap
        }
    }

    private sealed interface Attempt {
        class Ok(val bitmap: Bitmap) : Attempt
        object OutOfMemory : Attempt
        object Failed : Attempt
    }
}

/** BitmapFactory 的默认取像素实现（采样 + 可选 RGB_565） */
val BitmapFactorySampler = BitmapSampler { file, sampleSize, rgb565 ->
    val options = BitmapFactory.Options().apply {
        inSampleSize = sampleSize.coerceAtLeast(1)
        inPreferredConfig = if (rgb565) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
    }
    BitmapFactory.decodeFile(file.path, options)
}

/** 只读尺寸，不解像素 */
private fun bitmapBounds(file: File): PixelSize? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, options)
    return if (options.outWidth > 0 && options.outHeight > 0) PixelSize(options.outWidth, options.outHeight) else null
}

/**
 * 全 App 的图片入口：按「文件 + 目标尺寸」缓存解码结果，缓存按字节上限（堆的 1/8）淘汰。
 * 详情大图、屏保、图集、Logo、地图图标都走这里，同一张图在几个页面重复出现时只解一次。
 */
object ImageStore {
    private val decoder = ImageDecoder()

    private val cache: ByteBudgetCache<String, Bitmap> by lazy {
        ByteBudgetCache(MediaLimits.imageCacheBytes(Runtime.getRuntime().maxMemory())) { it.allocationByteCount }
    }

    /** 当前缓存占用字节（回报里的内存对比与单测用） */
    val cachedBytes: Int get() = cache.usedBytes
    val cachedCount: Int get() = cache.size
    val cacheLimitBytes: Int get() = cache.maxBytes

    fun load(
        file: File,
        target: PixelSize,
        cover: Boolean = false,
        edgeLimit: Int = ImageSampling.MAX_EDGE,
    ): Bitmap? {
        val limit = edgeLimit.coerceIn(1, ImageSampling.MAX_EDGE)
        val key = "${file.path}|${file.lastModified()}|${target.width}x${target.height}|${if (cover) "crop$limit" else "fit"}"
        cache.get(key)?.let { return it }
        val bitmap = decoder.load(file, target, cover, limit) ?: return null
        cache.put(key, bitmap)
        return bitmap
    }

    /** 只要不超过 [maxEdge] 的小图（地图图标）：长宽都按这个上限算 */
    fun loadShrunk(file: File, maxEdge: Int): Bitmap? =
        load(file, PixelSize(maxEdge.coerceAtLeast(1), maxEdge.coerceAtLeast(1)))

    fun clear() = cache.clear()
}
