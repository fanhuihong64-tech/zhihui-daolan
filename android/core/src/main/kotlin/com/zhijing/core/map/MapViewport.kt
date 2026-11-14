package com.zhijing.core.map

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * 地图默认视角与自动回中（终端体验设计 §5.3「地图默认视角与自动回中」）。
 *
 * 纯函数，逐行照抄 web/packages/core/src/map-viewport.ts（网页预览用同一算法），
 * 用测试向量 map-viewport-v1.json 对拍（MapViewportTest，两边差 ≤ 1e-6）。
 *
 * 坐标：底图像素（原点左上）；屏幕像素（视口左上为 0）。相机 = 中心 (cx, cy) + scale（每底图像素占几个屏幕像素）：
 * 屏幕 x = (底图 x − cx)·scale + 视口宽 / 2。
 */
data class ViewPoint(val x: Double, val y: Double)

/** 屏幕上被界面挡住的四边（屏幕像素） */
data class ViewInsets(val top: Double = 0.0, val right: Double = 0.0, val bottom: Double = 0.0, val left: Double = 0.0) {
    companion object {
        val NONE = ViewInsets()
    }
}

data class ViewportOptions(
    /** 最大清晰缩放：每底图像素最多占几个屏幕像素 */
    val maxScale: Double = 2.0,
    /** 「您在这里」周边想看清的半径（米），有比例尺时用 */
    val surroundMeters: Double = 150.0,
    /** 至少看得到最近几个点位 */
    val nearestCount: Int = 4,
    /** 安全边距 = 屏幕短边 × 它 */
    val safeMarginRatio: Double = 0.12,
    /** 手动拖动最多拖出底图边多远 = 视口 × 它（松手回弹） */
    val overscrollRatio: Double = 0.15,
)

data class ViewportInput(
    val basemapWidth: Double,
    val basemapHeight: Double,
    val viewWidth: Double,
    val viewHeight: Double,
    /** 「您在这里」；未设定为 null */
    val here: ViewPoint?,
    /** 离「您在这里」由近到远的点位（只取前 nearestCount 个） */
    val nearby: List<ViewPoint> = emptyList(),
    /** 米 / 底图像素；没配准为 null */
    val metersPerPixel: Double? = null,
    /** 屏幕短边物理长度（毫米）；不知道为 null */
    val viewShortSideMm: Double? = null,
    /** 要整段放进视野的点（看点位详情、走「到这去」）；为空走「您在这里」视角 */
    val fit: List<ViewPoint> = emptyList(),
    /** 「您在这里」放在屏幕的哪儿（视口比例） */
    val anchorX: Double = 0.5,
    val anchorY: Double = 0.5,
    val insets: ViewInsets = ViewInsets.NONE,
)

/**
 * 默认取景（进入空间 / 切层 / 闲置回首页 / 导航全程预览）的输入：
 * 把所有点位（或路线起终点）连同它们周围的印刷字缓冲区整段放进控件安全区。
 */
data class FitAllInput(
    val basemapWidth: Double,
    val basemapHeight: Double,
    val viewWidth: Double,
    val viewHeight: Double,
    /** 要整段放进安全区的点（底图像素） */
    val points: List<ViewPoint>,
    /** 被界面控件挡住的四边（屏幕像素） */
    val insets: ViewInsets = ViewInsets.NONE,
    /** 最大清晰缩放（每底图像素最多占几个屏幕像素） */
    val maxScale: Double = 2.0,
    /** 每个点的印刷字缓冲区（底图像素），见 [PRINT_LABEL_BUFFER_X] 等常量 */
    val bufferX: Double = PRINT_LABEL_BUFFER_X,
    val bufferAbove: Double = PRINT_LABEL_BUFFER_ABOVE,
    val bufferBelow: Double = PRINT_LABEL_BUFFER_BELOW,
)

/**
 * 印刷字缓冲区估算（底图像素）：底图上的点位名是烘在栅格里的，拿不到文字位置，按经验给每个点位留一圈：
 * 左右各 [PRINT_LABEL_BUFFER_X]（约 80dp）、上方 [PRINT_LABEL_BUFFER_ABOVE]（约一个字高）、
 * 下方 [PRINT_LABEL_BUFFER_BELOW]（两个字高，名字一般印在点位下方）。宁可多留一点，也不让默认画面裁字。
 */
const val PRINT_LABEL_BUFFER_X = 80.0
const val PRINT_LABEL_BUFFER_ABOVE = 60.0
const val PRINT_LABEL_BUFFER_BELOW = 120.0


enum class ViewportReason(val wire: String) { HERE("here"), FIT("fit"), OVERVIEW("overview") }

data class CameraView(val cx: Double, val cy: Double, val scale: Double)

data class ViewportResult(
    val cx: Double,
    val cy: Double,
    val scale: Double,
    val minScale: Double,
    val maxScale: Double,
    /** 露出底图外的宽度（屏幕像素），用底图边缘色填 */
    val bleed: ViewInsets,
    val hereOnScreen: ViewPoint?,
    /** 安全边距与不露边冲突：优先保证「您在这里」可见，露了一点边 */
    val conflict: Boolean,
    val reason: ViewportReason,
) {
    val camera get() = CameraView(cx, cy, scale)
}

data class AxisResult(val center: Double, val bleedStart: Double, val bleedEnd: Double, val conflict: Boolean)

data class ScaleRange(val min: Double, val max: Double)

data class TargetBounds(val minX: Double, val minY: Double, val maxX: Double, val maxY: Double)

object MapViewport {
    const val DEFAULT_RECENTER_SECONDS = 15
    const val RECENTER_ANIMATION_MS = 600
    private const val MIN_FIT_SPAN = 40.0
    private const val REFERENCE_SHORT_MM = 400.0
    private const val MIN_FIT_SCALE = 0.1

    private fun clamp(v: Double, lo: Double, hi: Double) = if (v < lo) lo else if (v > hi) hi else v

    fun coverScale(bw: Double, bh: Double, vw: Double, vh: Double) = max(vw / bw, vh / bh)

    /** 下限 = 铺满屏幕；铺满要放大超过 maxScale（会糊）时停在 maxScale 留白。上限 = max(maxScale, 下限) */
    fun scaleRange(bw: Double, bh: Double, vw: Double, vh: Double, maxScale: Double = 2.0): ScaleRange {
        val lo = min(coverScale(bw, bh, vw, vh), maxScale)
        return ScaleRange(lo, max(maxScale, lo))
    }

    /** 一个方向的中心夹取（规则见 TS 版 clampAxis：底图不比屏幕大时不露边范围缩成 L/2；「您在这里」进不了安全区时优先它可见） */
    fun clampAxis(
        length: Double,
        view: Double,
        scale: Double,
        desired: Double,
        here: Double?,
        margin: Double,
        insetStart: Double,
        insetEnd: Double,
    ): AxisResult {
        val span = length * scale
        val fits = span <= view + 1e-9
        val lo = if (fits) length / 2 else view / 2 / scale
        val hi = if (fits) length / 2 else length - view / 2 / scale
        var center = clamp(desired, lo, hi)
        var conflict = false
        if (here != null) {
            val a = insetStart + margin
            val b = view - insetEnd - margin
            if (a < b) {
                val safeLo = here - (b - view / 2) / scale
                val safeHi = here - (a - view / 2) / scale
                val iLo = max(lo, safeLo)
                val iHi = min(hi, safeHi)
                if (iLo <= iHi) {
                    center = clamp(desired, iLo, iHi)
                } else {
                    conflict = true
                    center = if (safeHi < lo) safeHi else safeLo
                }
            }
        }
        val bleedStart = max(0.0, view / 2 - center * scale)
        val bleedEnd = max(0.0, view / 2 - (length - center) * scale)
        return AxisResult(center, bleedStart, bleedEnd, conflict)
    }

    fun surroundRadiusMeters(shortSideMm: Double?, surroundMeters: Double): Double {
        if (shortSideMm == null || !(shortSideMm > 0)) return surroundMeters
        return surroundMeters * clamp(shortSideMm / REFERENCE_SHORT_MM, 0.6, 1.6)
    }

    private fun scaleToShow(
        here: ViewPoint,
        points: List<ViewPoint>,
        ax: Double,
        ay: Double,
        vw: Double,
        vh: Double,
        margin: Double,
        insets: ViewInsets,
    ): Double {
        var s = Double.POSITIVE_INFINITY
        val left = ax - insets.left - margin
        val right = vw - insets.right - margin - ax
        val top = ay - insets.top - margin
        val bottom = vh - insets.bottom - margin - ay
        for (p in points) {
            val dx = p.x - here.x
            val dy = p.y - here.y
            if (dx > 0 && right > 0) s = min(s, right / dx)
            if (dx < 0 && left > 0) s = min(s, left / -dx)
            if (dy > 0 && bottom > 0) s = min(s, bottom / dy)
            if (dy < 0 && top > 0) s = min(s, top / -dy)
        }
        return s
    }

    fun defaultViewport(input: ViewportInput, options: ViewportOptions = ViewportOptions()): ViewportResult {
        val bw = input.basemapWidth
        val bh = input.basemapHeight
        val vw = input.viewWidth
        val vh = input.viewHeight
        val insets = input.insets
        val range = scaleRange(bw, bh, vw, vh, options.maxScale)
        val margin = min(vw, vh) * options.safeMarginRatio
        val here = input.here
        var scale = range.min
        var desiredX = bw / 2
        var desiredY = bh / 2
        var reason = ViewportReason.OVERVIEW

        if (input.fit.isNotEmpty()) {
            reason = ViewportReason.FIT
            val pts = if (here != null) input.fit + here else input.fit
            val minX = pts.minOf { it.x }
            val minY = pts.minOf { it.y }
            val maxX = pts.maxOf { it.x }
            val maxY = pts.maxOf { it.y }
            val w = max(maxX - minX, MIN_FIT_SPAN)
            val h = max(maxY - minY, MIN_FIT_SPAN)
            val availW = max(1.0, vw - insets.left - insets.right - 2 * margin)
            val availH = max(1.0, vh - insets.top - insets.bottom - 2 * margin)
            scale = clamp(min(availW / w, availH / h), range.min, range.max)
            val sx = (insets.left + vw - insets.right) / 2
            val sy = (insets.top + vh - insets.bottom) / 2
            desiredX = (minX + maxX) / 2 - (sx - vw / 2) / scale
            desiredY = (minY + maxY) / 2 - (sy - vh / 2) / scale
        } else if (here != null) {
            reason = ViewportReason.HERE
            val ax = vw * input.anchorX
            val ay = vh * input.anchorY
            var s = Double.POSITIVE_INFINITY
            val mpp = input.metersPerPixel
            if (mpp != null && mpp > 0) {
                val radiusPx = surroundRadiusMeters(input.viewShortSideMm, options.surroundMeters) / mpp
                s = min(vw, vh) / (2 * radiusPx)
            }
            val near = input.nearby.take(options.nearestCount)
            if (near.isNotEmpty()) s = min(s, scaleToShow(here, near, ax, ay, vw, vh, margin, insets))
            scale = if (s.isFinite()) clamp(s, range.min, range.max) else range.min
            desiredX = here.x - (ax - vw / 2) / scale
            desiredY = here.y - (ay - vh / 2) / scale
        }

        val hx = if (reason == ViewportReason.HERE) here?.x else null
        val hy = if (reason == ViewportReason.HERE) here?.y else null
        val ax = clampAxis(bw, vw, scale, desiredX, hx, margin, insets.left, insets.right)
        val ay = clampAxis(bh, vh, scale, desiredY, hy, margin, insets.top, insets.bottom)
        return ViewportResult(
            cx = ax.center,
            cy = ay.center,
            scale = scale,
            minScale = range.min,
            maxScale = range.max,
            bleed = ViewInsets(top = ay.bleedStart, right = ax.bleedEnd, bottom = ay.bleedEnd, left = ax.bleedStart),
            hereOnScreen = here?.let { ViewPoint((it.x - ax.center) * scale + vw / 2, (it.y - ay.center) * scale + vh / 2) },
            conflict = ax.conflict || ay.conflict,
            reason = reason,
        )
    }

    /**
     * 默认取景：把所有点连同印刷字缓冲区整段放进控件安全区（进入空间 / 切层 / 闲置回首页 / 导航全程预览共用）。
     * 放不下就继续缩小——可以小于「铺满屏幕」的下限，宁可四周露出底图外的底色，也不裁掉印刷字、不压控件。
     */
    fun fitAll(input: FitAllInput): ViewportResult {
        val bw = input.basemapWidth
        val bh = input.basemapHeight
        val vw = input.viewWidth
        val vh = input.viewHeight
        val insets = input.insets
        val range = scaleRange(bw, bh, vw, vh, input.maxScale)
        val pts = input.points
        if (pts.isEmpty() || vw <= 0 || vh <= 0) {
            val ax = placeAxisForBox(bw, vw, range.min, bw / 2, bw / 2, insets.left, insets.right)
            val ay = placeAxisForBox(bh, vh, range.min, bh / 2, bh / 2, insets.top, insets.bottom)
            return ViewportResult(
                cx = ax.center, cy = ay.center, scale = range.min,
                minScale = range.min, maxScale = range.max,
                bleed = ViewInsets(top = ay.bleedStart, right = ax.bleedEnd, bottom = ay.bleedEnd, left = ax.bleedStart),
                hereOnScreen = null, conflict = false, reason = ViewportReason.FIT,
            )
        }
        val minX = pts.minOf { it.x } - input.bufferX
        val maxX = pts.maxOf { it.x } + input.bufferX
        val minY = pts.minOf { it.y } - input.bufferAbove
        val maxY = pts.maxOf { it.y } + input.bufferBelow
        val spanW = max(maxX - minX, 1.0)
        val spanH = max(maxY - minY, 1.0)
        val availW = max(1.0, vw - insets.left - insets.right)
        val availH = max(1.0, vh - insets.top - insets.bottom)
        val scale = min(availW / spanW, availH / spanH).coerceIn(MIN_FIT_SCALE, range.max)
        val ax = placeAxisForBox(bw, vw, scale, minX, maxX, insets.left, insets.right)
        val ay = placeAxisForBox(bh, vh, scale, minY, maxY, insets.top, insets.bottom)
        return ViewportResult(
            cx = ax.center, cy = ay.center, scale = scale,
            minScale = range.min, maxScale = range.max,
            bleed = ViewInsets(top = ay.bleedStart, right = ax.bleedEnd, bottom = ay.bleedEnd, left = ax.bleedStart),
            hereOnScreen = null, conflict = false, reason = ViewportReason.FIT,
        )
    }

    /**
     * 一轴的落位：先要求 [boxMin, boxMax] 这段（点位 + 印刷字缓冲区）落在安全区内，
     * 再在里面挑最接近「底图居中」的位置：地图比视口大时不露边；比视口小时优先居中而不是硬贴着盒子。
     */
    private fun placeAxisForBox(
        length: Double,
        view: Double,
        scale: Double,
        boxMin: Double,
        boxMax: Double,
        insetStart: Double,
        insetEnd: Double,
    ): AxisResult {
        val span = length * scale
        // 盒子右边不超过安全区右边 / 左边不超过安全区左边，反推相机中心的范围
        val boxLo = boxMax - (view - insetEnd - view / 2) / scale
        val boxHi = boxMin - (insetStart - view / 2) / scale
        val lo = if (span <= view + 1e-9) boxLo else max(boxLo, view / 2 / scale)
        val hi = if (span <= view + 1e-9) boxHi else min(boxHi, length - view / 2 / scale)
        val center = if (lo <= hi) clamp(length / 2, lo, hi) else (boxLo + boxHi) / 2
        return AxisResult(
            center,
            max(0.0, view / 2 - center * scale),
            max(0.0, view / 2 - (length - center) * scale),
            false,
        )
    }

    /** 松手回弹目标：中心夹回不露边范围（底图比屏幕小的方向居中） */
    fun settleCenter(bw: Double, bh: Double, vw: Double, vh: Double, scale: Double, cx: Double, cy: Double): ViewPoint =
        ViewPoint(
            clampAxis(bw, vw, scale, cx, null, 0.0, 0.0, 0.0).center,
            clampAxis(bh, vh, scale, cy, null, 0.0, 0.0, 0.0).center,
        )

    /** 拖动时相机中心允许的范围：不露边范围再放宽 overscroll·视口 */
    fun cameraTargetBounds(bw: Double, bh: Double, vw: Double, vh: Double, scale: Double, overscrollRatio: Double = 0.15): TargetBounds {
        fun axis(length: Double, view: Double): Pair<Double, Double> {
            val o = view * overscrollRatio / scale
            return if (length * scale <= view) (length / 2 - o) to (length / 2 + o) else (view / 2 / scale - o) to (length - view / 2 / scale + o)
        }
        val (minX, maxX) = axis(bw, vw)
        val (minY, maxY) = axis(bh, vh)
        return TargetBounds(minX, minY, maxX, maxY)
    }

    /** 中心差 < 2 屏幕像素、缩放差 < 1% 就算已经到位 */
    fun near(a: CameraView, b: CameraView): Boolean =
        abs(a.cx - b.cx) * b.scale < 2 && abs(a.cy - b.cy) * b.scale < 2 && abs(a.scale / b.scale - 1) < 0.01

    /** 回中等待秒数：缺省 15；0 = 关闭；合法 5…600，其余回落 15 */
    fun recenterSecondsOf(raw: Number?): Int {
        if (raw == null) return DEFAULT_RECENTER_SECONDS
        val d = raw.toDouble()
        if (d != floor(d) || d.isInfinite()) return DEFAULT_RECENTER_SECONDS
        val v = d.toLong()
        if (v == 0L) return 0
        return if (v in 5L..600L) v.toInt() else DEFAULT_RECENTER_SECONDS
    }

    fun easeInOutCubic(t: Double): Double {
        val u = clamp(t, 0.0, 1.0)
        return if (u < 0.5) 4 * u * u * u else 1 - (-2 * u + 2).pow(3) / 2
    }

    fun interpolate(from: CameraView, to: CameraView, t: Double): CameraView = CameraView(
        from.cx + (to.cx - from.cx) * t,
        from.cy + (to.cy - from.cy) * t,
        from.scale * (to.scale / from.scale).pow(t),
    )

    /**
     * 底图边缘主色：四周一圈像素（ARGB Int，Android Bitmap.getPixels 的格式），每通道量化到 32 级，
     * 出现最多的格取平均，大写 #RRGGBB；全透明 null。与 TS edgeColor（RGBA 字节）同一结果。
     */
    fun edgeColor(argb: IntArray, width: Int, height: Int, border: Int = 4): String? {
        val buckets = HashMap<Int, LongArray>()
        val b = max(1, min(border, min(width / 2, height / 2)))
        for (y in 0 until height) for (x in 0 until width) {
            if (!(x < b || y < b || x >= width - b || y >= height - b)) continue
            val p = argb[y * width + x]
            if (((p ushr 24) and 0xff) < 128) continue
            val r = (p shr 16) and 0xff
            val g = (p shr 8) and 0xff
            val bl = p and 0xff
            val key = ((r shr 3) shl 10) or ((g shr 3) shl 5) or (bl shr 3)
            val cur = buckets.getOrPut(key) { LongArray(4) }
            cur[0] += r.toLong()
            cur[1] += g.toLong()
            cur[2] += bl.toLong()
            cur[3] += 1
        }
        var best: LongArray? = null
        var bestKey = -1
        for ((key, v) in buckets) {
            val cur = best
            if (cur == null || v[3] > cur[3] || (v[3] == cur[3] && key < bestKey)) {
                best = v
                bestKey = key
            }
        }
        val win = best ?: return null
        fun hex(n: Long) = "%02X".format((n.toDouble() / win[3]).roundToInt())
        return "#" + hex(win[0]) + hex(win[1]) + hex(win[2])
    }
}
