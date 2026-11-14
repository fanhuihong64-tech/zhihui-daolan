package com.zhijing.core.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 名称牌摆放（T35）：永远整块在可视区内——右侧放不下就翻到左边，两边都贴边时往里挪；
 * 选中的点位无论如何都挂牌；浮在地图上的控件（按钮列、切换条等）参与避让，名牌不压上去。
 */
class MarkerLabelPlacementTest {
    private fun marker(
        id: String = "m",
        x: Float,
        y: Float,
        labelWidth: Float = 120f,
        selected: Boolean = false,
        priority: Int = if (selected) 100 else 0,
        printed: Boolean = false,
    ) = MarkerInput(
        id = id,
        x = x,
        y = y,
        priority = priority,
        group = null,
        level = DisplayLevel.NEAR,
        labelPrinted = printed,
        selected = selected,
        labelWidth = labelWidth,
    )

    private fun placed(inputs: List<MarkerInput>, w: Float = 1000f, h: Float = 800f, obstacles: List<FloatArray> = emptyList()) =
        MarkerPlanner.plan(inputs, ZoomTier.NEAR, w, h, obstacles)

    @Test
    fun labelSitsRightOfMarkerWhenRoom() {
        val p = placed(listOf(marker(x = 400f, y = 400f))).single()
        assertTrue(p.showLabel)
        // 底板右边（400 + 28）+ 间隔 12
        assertEquals(440f, p.labelX, 0.01f)
        // 名牌与底板同高居中：底板顶 400-56-12=332，名牌顶 332+(56-52)/2=334
        assertEquals(334f, p.labelY, 0.01f)
    }

    @Test
    fun labelFlipsToLeftNearRightEdge() {
        val p = placed(listOf(marker(x = 960f, y = 400f, labelWidth = 120f))).single()
        assertTrue(p.showLabel)
        // 右侧 960+28+12+120 超出 1000，翻到左侧：底板左 932 - 间隔 12 - 牌宽 120
        assertEquals(800f, p.labelX, 0.01f)
        assertTrue(p.labelX >= 0f)
    }

    @Test
    fun overWideLabelClampsToEdge() {
        // 牌宽比屏还宽：怎么摆都放不全，往里挪到边缘（左边贴 [LABEL_EDGE]），不出现负坐标
        val p = placed(listOf(marker(x = 500f, y = 400f, labelWidth = 1400f))).single()
        assertTrue(p.showLabel)
        assertEquals(MarkerPlanner.LABEL_EDGE, p.labelX, 0.01f)
    }

    @Test
    fun selectedLabelAlwaysShownAndInsideView() {
        val p = placed(listOf(marker(x = 985f, y = 780f, labelWidth = 300f, selected = true))).single()
        assertTrue(p.showLabel)
        assertTrue(p.labelX >= 0f)
        assertTrue(p.labelX + 300f <= 1000f)
        assertTrue(p.labelY >= 0f)
        assertTrue(p.labelY + MarkerPlanner.LABEL_HEIGHT <= 800f)
    }

    @Test
    fun labelAvoidsChromeControls() {
        // 右下按钮列形状的障碍：名牌本来会落到它上面，就翻到左边
        val chrome = listOf(floatArrayOf(600f, 300f, 760f, 620f))
        val p = placed(listOf(marker(x = 520f, y = 400f, labelWidth = 120f)), obstacles = chrome).single()
        assertTrue(p.showLabel)
        assertFalse(p.labelX < 760f && p.labelX + 120f > 600f && p.labelY < 620f && p.labelY + MarkerPlanner.LABEL_HEIGHT > 300f)
        assertEquals(360f, p.labelX, 0.01f)
    }

    @Test
    fun markerUnderChromeIsDroppedUnlessSelected() {
        val chrome = listOf(floatArrayOf(600f, 300f, 760f, 620f))
        assertTrue(placed(listOf(marker(x = 680f, y = 600f)), obstacles = chrome).isEmpty())
        assertTrue(placed(listOf(marker(x = 680f, y = 600f, selected = true)), obstacles = chrome).single().showLabel)
    }

    @Test
    fun printedNamesGetNoSecondPlate() {
        val p = placed(listOf(marker(x = 400f, y = 400f, printed = true))).single()
        assertFalse(p.showLabel)
    }
}
