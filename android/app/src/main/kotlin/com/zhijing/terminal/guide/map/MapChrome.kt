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
}
