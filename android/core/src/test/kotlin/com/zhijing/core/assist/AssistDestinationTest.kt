package com.zhijing.core.assist

import com.zhijing.core.assist.AssistDestination.Candidate
import com.zhijing.core.generated.protocol.AssistReason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AssistDestinationTest {
    private val medicalFar = Candidate("medical", AssistDestination.ICON_MEDICAL, "service", 900.0, true)
    private val centerNear = Candidate("center", AssistDestination.ICON_VISITOR_CENTER, "service", 200.0, true)
    private val centerOffNet = Candidate("center-off", AssistDestination.ICON_VISITOR_CENTER, "service", 50.0, false)
    private val ticket = Candidate("ticket", AssistDestination.ICON_TICKET, "service", 10.0, true)
    private val toilet = Candidate("toilet", "ic_poi_toilet", "toilet", 5.0, true)

    @Test
    fun unwellPrefersMedical() {
        assertEquals("medical", AssistDestination.pick(listOf(centerNear, medicalFar, toilet), AssistReason.UNWELL)!!.poiId)
    }

    @Test
    fun otherReasonsPreferVisitorCenterOnTheRouteNetwork() {
        assertEquals("center", AssistDestination.pick(listOf(centerOffNet, centerNear, medicalFar), AssistReason.LOST)!!.poiId)
        assertEquals("center-off", AssistDestination.pick(listOf(centerOffNet, medicalFar), AssistReason.DIRECTIONS)!!.poiId)
    }

    @Test
    fun anyServicePointWhenNoPreferredIcon() {
        assertEquals("ticket", AssistDestination.pick(listOf(ticket, toilet), AssistReason.OTHER)!!.poiId)
        // 分类被改成别的 key 时按图标兜底
        assertEquals("medical", AssistDestination.pick(listOf(medicalFar.copy(categoryKey = "custom")), AssistReason.OTHER)!!.poiId)
    }

    @Test
    fun noServicePointMeansNoRoute() {
        assertNull(AssistDestination.pick(listOf(toilet), AssistReason.UNWELL))
        assertNull(AssistDestination.pick(emptyList(), AssistReason.LOST))
    }
}
