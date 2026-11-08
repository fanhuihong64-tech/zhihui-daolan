package com.zhijing.core.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 内容包 v1.4 设备层预计算路线：可空兼容、折线解析、转成本地规划同形结果（米数按像素分摊）。 */
class PrecomputedRoutesTest {
    private fun device(routes: String?) = ContentFormat.parseDevice(
        """
        {"deviceId":null,"slotName":"测试文本：入口机","hereSpaceId":"s1","hereX":20,"hereY":10,
         "headingDeg":null,"diagonalInches":null,"bottomHeightMm":null,"slotId":"slot-1"
         ${if (routes != null) ""","routes":$routes""" else ""}}
        """.trimIndent().toByteArray(),
    )

    @Test
    fun `旧包没有 routes 字段：照常解析，索引为空`() {
        val d = device(null)
        assertNull(d.routes)
        assertTrue(PrecomputedRoutes.index(d.routes).isEmpty())
    }

    @Test
    fun `读预计算路线并转成一段规划：米数按每小段像素长度分摊`() {
        // 与 web 端 route-topology.test.ts 同一个例子：(20,10) → (20,0) → (100,0) → (100,80) → (110,80)，180 像素 = 90 米
        val d = device(
            """[{"poiId":"p1","reachable":true,"path":[20,10,20,0,100,0,100,80,110,80],"meters":90,"minutes":2,"hasStairs":false},
               {"poiId":"far","reachable":false,"path":[],"meters":null,"minutes":null,"hasStairs":false}]""",
        )
        val idx = PrecomputedRoutes.index(d.routes)
        val r = idx.getValue("p1")
        assertEquals(5, PrecomputedRoutes.points(r).size)
        assertEquals(180.0, PrecomputedRoutes.lengthPx(r), 1e-9)
        val plan = PrecomputedRoutes.toPlan(r, RouteEndpoint.Slot("slot-1"), 1.1)
        assertNotNull(plan)
        plan!!
        assertEquals(90.0, plan.meters!!, 1e-9)
        assertEquals(90.0 / 1.1, plan.seconds!!, 1e-9)
        val lengths = plan.legs.single().path.lengths
        assertEquals(listOf(5.0, 40.0, 40.0, 5.0), lengths.map { Math.round(it * 1000) / 1000.0 })
        assertNull(PrecomputedRoutes.toPlan(idx.getValue("far"), RouteEndpoint.Slot("slot-1"), 1.1))
    }

    @Test
    fun `没有尺度的网：只给像素，不报米数与时间`() {
        val d = device("""[{"poiId":"p1","reachable":true,"path":[0,0,0,100],"meters":null,"minutes":null,"hasStairs":true}]""")
        val plan = PrecomputedRoutes.toPlan(d.routes!!.single(), RouteEndpoint.Node("here"), 1.1)!!
        assertNull(plan.meters)
        assertNull(plan.seconds)
        assertEquals(100.0, plan.lengthPx, 1e-9)
        assertTrue(plan.hasStairs)
    }
}
