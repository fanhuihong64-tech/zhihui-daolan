package com.zhijing.core.media

/** 像素尺寸（纯算术，不依赖 Android）。 */
data class PixelSize(val width: Int, val height: Int) {
    val longEdge: Int get() = maxOf(width, height)
    val isUsable: Boolean get() = width > 0 && height > 0

    companion object {
        val ZERO = PixelSize(0, 0)
    }
}

/** 一次解码的计划：先按 [sampleSize] 采样，解出来仍比目标大时再等比缩到 [width] × [height]。 */
data class DecodePlan(val sampleSize: Int, val width: Int, val height: Int)

/** 原图上的一块（单位是源图像素），居中裁切用 */
data class SourceRect(val left: Int, val top: Int, val width: Int, val height: Int) {
    val right: Int get() = left + width
    val bottom: Int get() = top + height
}

/** 裁切填满的解码计划：只解 [rect] 这一块，采样 [sampleSize]，最后缩到 [width] × [height]。 */
data class CropPlan(val rect: SourceRect, val sampleSize: Int, val width: Int, val height: Int)

/**
 * 大图解码的采样与缩放（纯算术）：先按目标像素选 2 的幂 inSampleSize，解出来仍比目标大时再等比缩到目标；
 * 单边还有一道硬上限 [MAX_EDGE]，超大原图不可能原尺寸进内存。
 *
 * 采样规则的取舍：`sample` 停在「再翻一倍就比目标小」的那一档，所以解出来的图最多比目标大一倍——
 * 宁可多占一倍内存也不要把图放到模糊，随后的 [DecodePlan.width] / [DecodePlan.height] 再把多出来的部分缩掉。
 */
object ImageSampling {
    /** 解码后单边像素硬上限：4K 屏也够用，再大只是白占内存 */
    const val MAX_EDGE = 4096

    /** inSampleSize 上限（2^64 已远超真实图片，只防死循环） */
    const val MAX_SAMPLE = 64

    /** 2 的幂采样倍数：解出来的图不大于目标的一半时还不缩，保证不放糊 */
    fun sampleSize(sourceW: Int, sourceH: Int, targetW: Int, targetH: Int): Int {
        if (sourceW <= 0 || sourceH <= 0) return 1
        val tw = targetW.coerceAtLeast(1)
        val th = targetH.coerceAtLeast(1)
        var sample = 1
        while (sample < MAX_SAMPLE && sourceW / (sample * 2) >= tw && sourceH / (sample * 2) >= th) sample *= 2
        // 单边硬上限：长条图（如 1×20000）按目标算不出倍数时，靠这一轮继续降档
        while (sample < MAX_SAMPLE && maxOf(sourceW, sourceH) / sample > MAX_EDGE) sample *= 2
        return sample
    }

    /** 采样后的像素尺寸（BitmapFactory 的取整口径：向上取整，至少 1） */
    fun sampledSize(sourceW: Int, sourceH: Int, sampleSize: Int): PixelSize {
        val s = sampleSize.coerceAtLeast(1)
        return PixelSize(
            ((sourceW.coerceAtLeast(1) + s - 1) / s),
            ((sourceH.coerceAtLeast(1) + s - 1) / s),
        )
    }

    /** 把 [width] × [height] 等比缩进 [maxW] × [maxH]：只缩不放，至少 1 像素 */
    fun scaledSize(width: Int, height: Int, maxW: Int, maxH: Int): PixelSize {
        if (width <= 0 || height <= 0) return PixelSize(width.coerceAtLeast(0), height.coerceAtLeast(0))
        val cw = maxW.coerceAtLeast(1)
        val ch = maxH.coerceAtLeast(1)
        if (width <= cw && height <= ch) return PixelSize(width, height)
        val scale = minOf(cw.toDouble() / width, ch.toDouble() / height)
        return PixelSize(
            kotlin.math.round(width * scale).toInt().coerceIn(1, cw),
            kotlin.math.round(height * scale).toInt().coerceIn(1, ch),
        )
    }

    /** 完整计划：采样倍数 + 最终像素尺寸；最终尺寸与采样结果相同表示不必再做一次缩放 */
    fun plan(sourceW: Int, sourceH: Int, targetW: Int, targetH: Int): DecodePlan {
        val sample = sampleSize(sourceW, sourceH, targetW, targetH)
        val sampled = sampledSize(sourceW, sourceH, sample)
        val final = scaledSize(sampled.width, sampled.height, targetW, targetH)
        return DecodePlan(sample, final.width, final.height)
    }

    /**
     * 裁切填满（ContentScale.Crop）时只解看得见的那一块：按容器比例在原图上取居中的源区域，
     * 这一块按 [sampleSize] 采样后缩到容器像素（[CropPlan.width] × [CropPlan.height]）。
     *
     * 为什么不是「先解整张再压到屏幕长边」：Crop 时长边方向被裁掉的部分根本不上屏，拿它去压短边
     * 会把看得见的那块压糊（20000×1000 全景、竖屏里的 4:3 照片都是这么糊的）。
     *
     * 尺寸口径：容器先收到 [maxEdge]（一般传屏幕长边）以内；采样后仍比容器大时缩到容器；
     * 源区域本身比容器还小时**不放大**，按源区域原样返回（小图放大只会更糊）。
     */
    fun cropPlan(sourceW: Int, sourceH: Int, containerW: Int, containerH: Int, maxEdge: Int = MAX_EDGE): CropPlan {
        val cap = maxEdge.coerceIn(1, MAX_EDGE)
        val cw = containerW.coerceIn(1, cap)
        val ch = containerH.coerceIn(1, cap)
        if (sourceW <= 0 || sourceH <= 0) {
            return CropPlan(SourceRect(0, 0, 1, 1), 1, 1, 1)
        }
        val containerAspect = cw.toDouble() / ch
        val sourceAspect = sourceW.toDouble() / sourceH
        val rectW: Int
        val rectH: Int
        if (sourceAspect > containerAspect) {
            // 原图更宽：高度全要，宽度按容器比例居中取
            rectH = sourceH
            rectW = kotlin.math.round(sourceH * containerAspect).toInt().coerceIn(1, sourceW)
        } else {
            // 原图更高（或一样）：宽度全要，高度按容器比例居中取
            rectW = sourceW
            rectH = kotlin.math.round(sourceW / containerAspect).toInt().coerceIn(1, sourceH)
        }
        val rect = SourceRect(
            left = ((sourceW - rectW) / 2).coerceAtLeast(0),
            top = ((sourceH - rectH) / 2).coerceAtLeast(0),
            width = rectW,
            height = rectH,
        )
        val sample = sampleSize(rectW, rectH, cw, ch)
        val sampled = sampledSize(rectW, rectH, sample)
        // 采样后已经不小于容器：直接缩到容器（同比例，不放大）；比容器小：保持原样，绝不放大
        val final = if (sampled.width >= cw && sampled.height >= ch) {
            PixelSize(cw, ch)
        } else {
            scaledSize(sampled.width, sampled.height, cw, ch)
        }
        return CropPlan(rect, sample, final.width, final.height)
    }

    /**
     * 显示目标：容器像素，但单边不超过屏幕长边、也不超过 [MAX_EDGE]。
     * 容器给的是 0（未测量）或极大值时用屏幕尺寸兜底，绝不按原图尺寸解。
     */
    fun targetFromContainer(containerW: Int, containerH: Int, screenLongEdge: Int): PixelSize {
        val cap = screenLongEdge.coerceIn(1, MAX_EDGE)
        val w = if (containerW in 1..Int.MAX_VALUE) minOf(containerW, cap) else cap
        val h = if (containerH in 1..Int.MAX_VALUE) minOf(containerH, cap) else cap
        return PixelSize(w.coerceAtLeast(1), h.coerceAtLeast(1))
    }
}
