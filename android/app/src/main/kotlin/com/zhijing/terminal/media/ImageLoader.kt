package com.zhijing.terminal.media

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.Rect
import com.zhijing.core.media.ByteBudgetCache
import com.zhijing.core.media.CropPlan
import com.zhijing.core.media.ImageSampling
import com.zhijing.core.media.MediaLimits
import com.zhijing.core.media.PixelSize
import com.zhijing.core.media.SourceRect
import timber.log.Timber
import java.io.File
import java.util.Locale

/** 图片的基本信息：只读文件头拿到，不解像素。[mimeType] 用来判断能不能降成 RGB_565。 */
data class ImageInfo(val width: Int, val height: Int, val mimeType: String?) {
    val isUsable: Boolean get() = width > 0 && height > 0

    /**
     * 确定没有透明通道才能用 RGB_565 降档：JPEG 一定不透明；PNG / WebP 可能带透明，
     * 降成 565 会让透明处变黑底，这类只翻倍采样、仍用 ARGB_8888。
     */
    val opaque: Boolean
        get() = when (mimeType?.lowercase(Locale.ROOT)) {
            "image/jpeg", "image/jpg" -> true
            else -> false
        }
}

/** 解整张图的一步（可注入：单测用假解码器走 OOM / 降档路径） */
fun interface BitmapSampler {
    fun decode(file: File, sampleSize: Int, rgb565: Boolean): Bitmap?
}

/** 只解源图上一块的一步（BitmapRegionDecoder；可注入假实现验证兜底） */
fun interface RegionSampler {
    fun decodeRegion(file: File, rect: SourceRect, sampleSize: Int, rgb565: Boolean): Bitmap?
}

/**
 * 大图解码器。
 *
 * - 装进容器（Fit，Logo/地图图标）：先读尺寸，按目标算 2 的幂 inSampleSize，解完整张再等比缩。
 * - 裁切填满（Crop，详情/屏保）：[ImageSampling.cropPlan] 先算原图上居中的源区域，用 [BitmapRegionDecoder]
 *   **只解看得见的那一块**；区域解码不支持时兜底成「整图按同倍数采样后裁出居中块再缩」。
 *   两种路径解出来的位图都是容器像素比例，Image 用 Crop 显示时不再放大。
 * - 内存吃紧（OutOfMemory）时重试一次：采样翻倍；JPEG 这类确定不透明的才换 RGB_565，
 *   带透明的 PNG / WebP 仍用 ARGB_8888（否则透明处会变黑底）。
 * - 坏文件、不支持格式都返回 null，不抛。
 *
 * 不在主线程跑：调用方负责放 Dispatchers.IO（[ImageStore] 的调用点都在 IO 上）。
 */
class ImageDecoder(
    private val readInfo: (File) -> ImageInfo? = ::imageInfo,
    private val sampler: BitmapSampler = BitmapFactorySampler,
    private val regionSampler: RegionSampler = BitmapRegionSampler,
) {
    /**
     * [cover] 为 true 时只解容器比例的那一块；[edgeLimit] 是长边上限，调用方传屏幕长边。
     */
    fun load(
        file: File,
        target: PixelSize,
        cover: Boolean = false,
        edgeLimit: Int = ImageSampling.MAX_EDGE,
    ): Bitmap? {
        if (!file.isFile) return null
        val info = runCatching { readInfo(file) }.getOrNull()
        if (info == null || !info.isUsable) {
            Timber.w("image unreadable: %s", file.name)
            return null
        }
        return if (cover) loadCropped(file, info, target, edgeLimit) else loadFitted(file, info, target)
    }

    // ── 裁切填满：只解看得见的一块 ──
    private fun loadCropped(file: File, info: ImageInfo, target: PixelSize, edgeLimit: Int): Bitmap? {
        val plan = ImageSampling.cropPlan(info.width, info.height, target.width, target.height, edgeLimit)
        return when (val first = attemptCrop(file, plan, plan.sampleSize, rgb565 = false)) {
            is Attempt.Ok -> first.bitmap
            Attempt.Failed -> {
                Timber.w("image crop decode failed: %s (%dx%d)", file.name, info.width, info.height)
                null
            }
            Attempt.OutOfMemory -> {
                val retrySample = (plan.sampleSize * 2).coerceAtMost(ImageSampling.MAX_SAMPLE)
                when (val retry = attemptCrop(file, plan, retrySample, rgb565 = info.opaque)) {
                    is Attempt.Ok -> retry.bitmap
                    else -> {
                        Timber.w("image out of memory: %s (%dx%d)", file.name, info.width, info.height)
                        null
                    }
                }
            }
        }
    }

    private fun attemptCrop(file: File, plan: CropPlan, sample: Int, rgb565: Boolean): Attempt {
        // 首选：区域解码，只把看得见的那块读进内存
        when (val region = attemptRegion(file, plan.rect, sample, rgb565)) {
            is Attempt.Ok -> return Attempt.Ok(scaleDown(region.bitmap, plan.width, plan.height))
            Attempt.OutOfMemory -> return Attempt.OutOfMemory
            Attempt.Failed -> Unit
        }
        // 兜底：整图按同一倍数采样后裁出居中块，再缩到容器
        return when (val whole = attemptWholeCrop(file, plan, sample, rgb565)) {
            is Attempt.Ok -> Attempt.Ok(scaleDown(whole.bitmap, plan.width, plan.height))
            else -> whole
        }
    }

    private fun attemptRegion(file: File, rect: SourceRect, sample: Int, rgb565: Boolean): Attempt = try {
        val bitmap = regionSampler.decodeRegion(file, rect, sample, rgb565)
        if (bitmap != null && bitmap.width > 0 && bitmap.height > 0) Attempt.Ok(bitmap) else Attempt.Failed
    } catch (e: OutOfMemoryError) {
        Attempt.OutOfMemory
    } catch (e: Exception) {
        Attempt.Failed
    }

    private fun attemptWholeCrop(file: File, plan: CropPlan, sample: Int, rgb565: Boolean): Attempt = try {
        val full = sampler.decode(file, sample, rgb565)
        if (full == null || full.width <= 0 || full.height <= 0) {
            Attempt.Failed
        } else {
            val x = (plan.rect.left / sample).coerceIn(0, (full.width - 1).coerceAtLeast(0))
            val y = (plan.rect.top / sample).coerceIn(0, (full.height - 1).coerceAtLeast(0))
            val w = (plan.rect.width / sample).coerceIn(1, full.width - x)
            val h = (plan.rect.height / sample).coerceIn(1, full.height - y)
            if (x == 0 && y == 0 && w == full.width && h == full.height) {
                Attempt.Ok(full)
            } else {
                val cropped = Bitmap.createBitmap(full, x, y, w, h)
                if (cropped !== full) full.recycle()
                Attempt.Ok(cropped)
            }
        }
    } catch (e: OutOfMemoryError) {
        Attempt.OutOfMemory
    } catch (e: Exception) {
        Attempt.Failed
    }

    // ── 装进容器（Fit）：整张解，按目标采样 ──
    private fun loadFitted(file: File, info: ImageInfo, target: PixelSize): Bitmap? {
        val plan = ImageSampling.plan(info.width, info.height, target.width, target.height)
        return when (val first = attemptWhole(file, plan.sampleSize, rgb565 = false)) {
            is Attempt.Ok -> scaleDown(first.bitmap, plan.width, plan.height)
            Attempt.Failed -> {
                Timber.w("image decode failed: %s (%dx%d)", file.name, info.width, info.height)
                null
            }
            Attempt.OutOfMemory -> {
                val retrySample = (plan.sampleSize * 2).coerceAtMost(ImageSampling.MAX_SAMPLE)
                when (val retry = attemptWhole(file, retrySample, rgb565 = info.opaque)) {
                    is Attempt.Ok -> scaleDown(retry.bitmap, plan.width, plan.height)
                    else -> {
                        Timber.w("image out of memory: %s (%dx%d)", file.name, info.width, info.height)
                        null
                    }
                }
            }
        }
    }

    private fun attemptWhole(file: File, sample: Int, rgb565: Boolean): Attempt = try {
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
            // 缩不了就用解出来的那块（已经小过原图），宁可清晰度差一点也不 OOM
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

/** BitmapFactory 的默认取像素实现（整图采样 + 可选 RGB_565） */
val BitmapFactorySampler = BitmapSampler { file, sampleSize, rgb565 ->
    val options = BitmapFactory.Options().apply {
        inSampleSize = sampleSize.coerceAtLeast(1)
        inPreferredConfig = if (rgb565) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
    }
    BitmapFactory.decodeFile(file.path, options)
}

/**
 * BitmapRegionDecoder 的默认实现：只解 [rect] 这一块，采样同整图。
 * 文件格式不支持区域解码时返回 null / 抛异常，由 [ImageDecoder] 走整图兜底。
 */
@Suppress("DEPRECATION")
val BitmapRegionSampler = RegionSampler { file, rect, sampleSize, rgb565 ->
    val decoder = BitmapRegionDecoder.newInstance(file.path, false)
    try {
        val options = BitmapFactory.Options().apply {
            inSampleSize = sampleSize.coerceAtLeast(1)
            inPreferredConfig = if (rgb565) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
        }
        decoder?.decodeRegion(Rect(rect.left, rect.top, rect.right, rect.bottom), options)
    } finally {
        decoder?.recycle()
    }
}

/** 只读文件头：尺寸与 MIME 类型，不解像素 */
private fun imageInfo(file: File): ImageInfo? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, options)
    return if (options.outWidth > 0 && options.outHeight > 0) {
        ImageInfo(options.outWidth, options.outHeight, options.outMimeType)
    } else {
        null
    }
}

/**
 * 全 App 的图片入口：按「文件 + 目标尺寸 + 裁切方式」缓存解码结果，缓存按字节上限（堆的 1/8）淘汰。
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
