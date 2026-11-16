package com.zhijing.core.map

/**
 * 选中点位的取景：把它放在**可见区域**正中（扣掉详情面板 / 导航面板等控件挡住的四边），
 * 而不是整屏正中。可见区域由 [ViewInsets] 给出（屏幕像素）。
 *
 * 「您在这里」同时要看时（[keep]）：如果它在当前缩放下能一起放进可见区，就按两点的外框居中，
 * 两个都看得见；放不下时先保证选中点位在正中（不为了远处的定位点把画面缩成一张总览）。
 *
 * 点位贴底图边缘时允许相机越过底图边界（[CameraView] 不夹取），露出的部分由地图引擎用底图边缘色填，
 * 不会出现黑边。
 */
object ViewportFocus {
    /** 可见区（屏幕像素）：左 / 上 / 宽 / 高 */
    data class Visible(val left: Double, val top: Double, val width: Double, val height: Double)

    fun visible(viewWidth: Double, viewHeight: Double, insets: ViewInsets): Visible {
        val w = (viewWidth - insets.left - insets.right).coerceAtLeast(1.0)
        val h = (viewHeight - insets.top - insets.bottom).coerceAtLeast(1.0)
        return Visible(insets.left, insets.top, w, h)
    }

    /**
     * 目标相机：让 [x], [y] 落在 [visible] 的正中；[keep] 里的点若在当前缩放下也能一起放进可见区，
     * 则按包含目标点在内的外框居中。
     */
    fun cameraFor(
        viewWidth: Double,
        viewHeight: Double,
        scale: Double,
        x: Double,
        y: Double,
        insets: ViewInsets = ViewInsets.NONE,
        keep: List<ViewPoint> = emptyList(),
    ): CameraView {
        val v = visible(viewWidth, viewHeight, insets)
        val centerSx = v.left + v.width / 2
        val centerSy = v.top + v.height / 2
        var cx = x - (centerSx - viewWidth / 2) / scale
        var cy = y - (centerSy - viewHeight / 2) / scale
        if (keep.isEmpty()) return CameraView(cx, cy, scale)

        // 目标点居中后，这些点还在可见区里就不用动
        val margin = 8.0
        val leaves = keep.map { p ->
            val sx = (p.x - cx) * scale + viewWidth / 2
            val sy = (p.y - cy) * scale + viewHeight / 2
            sx < v.left + margin || sx > v.left + v.width - margin ||
                sy < v.top + margin || sy > v.top + v.height - margin
        }
        if (leaves.none { it }) return CameraView(cx, cy, scale)

        // 一起放得下才按外框居中；放不下就保持目标点居中，不缩成总览
        val pts = keep + ViewPoint(x, y)
        val minX = pts.minOf { it.x }
        val maxX = pts.maxOf { it.x }
        val minY = pts.minOf { it.y }
        val maxY = pts.maxOf { it.y }
        val spanX = (maxX - minX) * scale
        val spanY = (maxY - minY) * scale
        if (spanX <= v.width - margin * 2 && spanY <= v.height - margin * 2) {
            val boxCx = (minX + maxX) / 2
            val boxCy = (minY + maxY) / 2
            cx = boxCx - (centerSx - viewWidth / 2) / scale
            cy = boxCy - (centerSy - viewHeight / 2) / scale
        }
        return CameraView(cx, cy, scale)
    }

    /** 点（底图坐标）落在可见区里的屏幕坐标；用来断言「居中」与「两者都看得见」 */
    fun screenOf(
        view: CameraView,
        viewWidth: Double,
        viewHeight: Double,
        p: ViewPoint,
    ): ViewPoint = ViewPoint(
        (p.x - view.cx) * view.scale + viewWidth / 2,
        (p.y - view.cy) * view.scale + viewHeight / 2,
    )

    /** 是否在可见区内（含边距） */
    fun inside(viewWidth: Double, viewHeight: Double, insets: ViewInsets, screen: ViewPoint, margin: Double = 0.0): Boolean {
        val v = visible(viewWidth, viewHeight, insets)
        return screen.x >= v.left + margin && screen.x <= v.left + v.width - margin &&
            screen.y >= v.top + margin && screen.y <= v.top + v.height - margin
    }

    /** 可见区中心（屏幕像素），测试与截图摆拍共用 */
    fun center(viewWidth: Double, viewHeight: Double, insets: ViewInsets): ViewPoint {
        val v = visible(viewWidth, viewHeight, insets)
        return ViewPoint(v.left + v.width / 2, v.top + v.height / 2)
    }
}
