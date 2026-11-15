package com.zhijing.terminal.ui.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * 物件语法数值层（纸面 / 卡片 / 按钮 / 抓手件 / 凹槽 + 流程记号）。
 * 与后台 web/apps/admin/src/objects/tokens.css 同值；待 tokens 单一源接入后改为生成。
 *
 * 颜色不在这里重复：面、字、朱砂、赭金、危险色都从 [com.zhijing.core.design.TerminalColors] 取，
 * 日间 / 夜间 / 高对比 / 项目品牌色才能一起生效。本文件只有物件层的形状、影、厚度与动效。
 */
object ZjObject {
    /** 圆角（设计单位，调用方乘 LocalTerminalMetrics.scaled） */
    val tag = 6.dp
    val control = 10.dp
    val card = 16.dp
    val panel = 20.dp
    val grip = 12.dp
    val pill = 999.dp

    /** 细线一律 1dp（主文字 8%），图标描边 1.75dp（24 网格、圆头） */
    val hairline = 1.dp
    val iconStroke = 1.75.dp

    /** 凹槽虚线：1.5dp、6 实 7 空、圆头 */
    val slotStroke = 1.5.dp
    val slotDash = 6.dp
    val slotGap = 7.dp

    /** 按钮厚度：底部暗边 2dp；按下暗边消失、下沉 2dp、缩 0.98 */
    val buttonEdge = 2.dp
    val buttonPress = 2.dp
    const val pressScale = 0.98f
    const val holdMs = 1000

    /** 卡片：0 1px 2px /5%；浮起：0 8px 24px /6%；抓手件比卡片深一级 */
    val shadowCard = 2.dp
    val shadowFloat = 8.dp
    val shadowGrip = 3.dp
    val shadowGripLift = 12.dp
    const val shadowAlpha = 0.08f

    /** 抓手件：按住抬起 -0.8°、1.02 倍；凹槽靠近 1.01 倍 */
    const val gripTiltDeg = -0.8f
    const val gripScale = 1.02f
    const val slotNearScale = 1.01f

    /** 触控区下限（终端 ≥64dp；Web 的 44 不适用） */
    val touchMin = 64.dp

    /** 握纹：三条圆头短线，握把宽 32、行高随内容 */
    val gripHandle = 32.dp
    val gripGlyphWidth = 20.dp
    val gripGlyphHeight = 26.dp

    /** 流程记号：三态同外径 16dp；做完实心整圆、正在带环内点 10、未到空心 */
    val stepSize = 16.dp
    val stepCurrentDot = 10.dp

    /** 唯一曲线 cubic-bezier(0.22, 1, 0.36, 1)，无弹跳 */
    val ease = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    const val durationPressMs = 150
    const val durationMenuMs = 200
    const val durationEnterMs = 400

    /** 「您在这里」的 2s 呼吸（全系统唯一允许的循环动效） */
    const val hereBreathMs = 2000

    /** 晨光渐变：朱砂 → 赭金，135°（左上到右下）。只给主按钮、重点卡描边、Logo */
    fun sweep(start: Color, end: Color): Brush =
        Brush.linearGradient(listOf(start, end), start = Offset.Zero, end = Offset.Infinite)

    /** 按路径坐标铺的渐变（Logo 用）：起点 / 终点跟着图形自己的坐标系，不随画布缩放跑偏 */
    fun sweepBetween(start: Offset, end: Offset, from: Color, to: Color): Brush =
        Brush.linearGradient(listOf(from, to), start = start, end = end)
}
