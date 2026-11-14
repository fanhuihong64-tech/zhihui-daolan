package com.zhijing.terminal.guide.map

/**
 * 地图上的界面浮层尺寸（设计单位）。右下按钮列、四周留白、取景要让出的空间都从这里取，
 * 按钮本身、标记避让、取景边距三处读同一组数，不会再出现「按钮换了位置、避让还停在旧值」。
 */
object MapChrome {
    /** 浮层离地图边缘的留白 */
    const val MARGIN = 24f

    /** 缩放 / 定位按钮的边长（也是触控区） */
    const val BUTTON = 96f

    /** 按钮之间的间隔 */
    const val GAP = 12f

    /** 按钮列总高：定位、放大、缩小三颗 + 两道间隔 */
    const val DOCK_HEIGHT = BUTTON * 3 + GAP * 2

    /** 取景要让出的宽度：边距 + 按钮 + 边距 */
    const val DOCK_INSET = MARGIN + BUTTON + MARGIN

    /** 取景四周额外留的边：底图上印刷的名称牌不贴着屏幕边被裁 */
    const val FIT_PAD = 40f

    // —— 空间 / 楼层切换条（多空间时才有）——
    // 形状即用法：一条竖排小条，每格一个空间短名；当前那个朱砂实心，其余描边。没有说明文字。

    /** 切换条外宽（= 左右内边距 6 + 按钮宽 56，按钮触控宽 ≥ 48） */
    const val SPACE_RAIL_WIDTH = 68f

    /** 一格的高度（≥ 48 的触控下限） */
    const val SPACE_RAIL_ITEM = 52f

    /** 格与格之间、条与边缘之间的间隔 */
    const val SPACE_RAIL_GAP = 8f

    /** 条的内边距 */
    const val SPACE_RAIL_PAD = 6f

    /** 超过这个数就滚动 */
    const val SPACE_RAIL_MAX = 5

    /** 横屏时整条往中心上方抬一点：5 格时条底刚好让开右下的按钮列 */
    const val SPACE_RAIL_LIFT = 12f

    /** 切换条总高：n 格 + 间隔 + 上下内边距（滚动时按 [SPACE_RAIL_MAX] 格算） */
    fun spaceRailHeight(items: Int): Float {
        val n = items.coerceAtLeast(1)
        return SPACE_RAIL_PAD * 2 + n * SPACE_RAIL_ITEM + (n - 1) * SPACE_RAIL_GAP
    }

    /** 切换条占的矩形（设计单位，[l, t, r, b]）：横屏贴地图右缘居中，竖屏贴地图左下 */
    fun spaceRailRect(viewW: Float, viewH: Float, portrait: Boolean, items: Int): FloatArray {
        val h = spaceRailHeight(items.coerceIn(1, SPACE_RAIL_MAX))
        return if (portrait) {
            val t = viewH - MARGIN - h
            floatArrayOf(MARGIN, t, MARGIN + SPACE_RAIL_WIDTH, t + h)
        } else {
            val t = (viewH - h) / 2 - SPACE_RAIL_LIFT
            floatArrayOf(viewW - MARGIN - SPACE_RAIL_WIDTH, t, viewW - MARGIN, t + h)
        }
    }
}
