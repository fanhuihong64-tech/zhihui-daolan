package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageRoutes
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

private fun routeRes(name: String): ByteArray = RouteGraphTest::class.java.classLoader!!.getResourceAsStream(name)!!.readBytes()

/**
 * 路网寻路与 Node 对拍：route-v12.json（与 web/tools/package-build/test/vectors/route-v12.json 同一份字节），
 * 加上夹具 fixture-v12.zip（沿测试底图道路画的路网，无尺度）的端到端读取与规划。
 */
class RouteGraphTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val json = Json { ignoreUnknownKeys = true }
    private val vec: JsonObject = Json.parseToJsonElement(routeRes("route-v12.json").toString(Charsets.UTF_8)).jsonObject

    private fun graph(name: String): Pair<RouteGraph, com.zhijing.core.generated.pkg.PackageRouteNetwork?> {
        val routes = json.decodeFromJsonElement(PackageRoutes.serializer(), vec["graphs"]!!.jsonObject[name]!!)
        return RouteGraph.fromPackage(routes, "s1")
    }

    private fun endpoint(e: JsonObject): RouteEndpoint = when {
        "slotId" in e -> RouteEndpoint.Slot(e["slotId"]!!.jsonPrimitive.content)
        "poiId" in e -> RouteEndpoint.Poi(e["poiId"]!!.jsonPrimitive.content)
        else -> RouteEndpoint.Node(e["nodeId"]!!.jsonPrimitive.content)
    }

    private fun JsonElement.strings() = jsonArray.map { it.jsonPrimitive.content }

    @Test
    fun pathsMatchNode() {
        for (c in vec["paths"]!!.jsonArray.map { it.jsonObject }) {
            val (g, network) = graph(c["graph"]!!.jsonPrimitive.content)
            val o = c["options"]!!.jsonObject
            val options = RouteOptions(
                accessible = o["accessible"]?.jsonPrimitive?.boolean ?: false,
                stairsPenalty = o["stairsPenalty"]?.jsonPrimitive?.double ?: network?.stairsPenalty ?: 3.0,
                at = o["at"]?.jsonPrimitive?.content,
            )
            val p = RoutePlanner.findPath(RoutePlanner.prepare(g, options), c["from"]!!.jsonPrimitive.content, c["to"]!!.jsonPrimitive.content)
            val e = c["expect"]!!
            if (e is JsonNull) {
                assertNull(c.toString(), p)
                continue
            }
            val ex = e.jsonObject
            assertNotNull(c.toString(), p)
            assertEquals(c.toString(), ex["length"]!!.jsonPrimitive.double, p!!.length, 1e-6)
            ex["nodeIds"]?.let { assertEquals(c.toString(), it.strings(), p.nodeIds) }
            ex["edgeIds"]?.let { assertEquals(c.toString(), it.strings(), p.edgeIds) }
            ex["avoidEdge"]?.let { assertFalse(c.toString(), it.jsonPrimitive.content in p.edgeIds) }
            ex["hasStairs"]?.let { assertEquals(c.toString(), it.jsonPrimitive.boolean, p.hasStairs) }
        }
    }

    @Test
    fun openHoursAcrossMidnight() {
        for (c in vec["openAt"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(
                c.toString(),
                c["open"]!!.jsonPrimitive.boolean,
                RoutePlanner.isOpenAt(c["from"]!!.jsonPrimitive.content, c["to"]!!.jsonPrimitive.content, c["at"]!!.jsonPrimitive.content),
            )
        }
    }

    @Test
    fun plansMatchNode() {
        for (c in vec["plans"]!!.jsonArray.map { it.jsonObject }) {
            val (g, network) = graph(c["graph"]!!.jsonPrimitive.content)
            val o = c["options"]!!.jsonObject
            val plan = RoutePlanner.plan(
                g,
                endpoint(c["from"]!!.jsonObject),
                c["stops"]!!.jsonArray.map { endpoint(it.jsonObject) },
                RouteOptions.of(network, accessible = o["accessible"]?.jsonPrimitive?.boolean ?: false),
                optimizeOrder = o["optimizeOrder"]?.jsonPrimitive?.boolean ?: false,
            )
            val e = c["expect"]!!.jsonObject
            assertEquals(c.toString(), e["reachable"]!!.jsonPrimitive.boolean, plan is RoutePlan.Reachable)
            when (plan) {
                is RoutePlan.Unreachable -> {
                    assertEquals(c.toString(), e["reason"]!!.jsonPrimitive.content, plan.reason.key)
                    val stop = e["stop"]!!
                    assertEquals(c.toString(), if (stop is JsonNull) null else stop.jsonPrimitive.int, plan.stop)
                }
                is RoutePlan.Reachable -> {
                    assertEquals(c.toString(), e["order"]!!.jsonArray.map { it.jsonPrimitive.int }, plan.order)
                    assertEquals(c.toString(), e["lengthPx"]!!.jsonPrimitive.double, plan.lengthPx, 1e-6)
                    assertEquals(c.toString(), e["hasStairs"]!!.jsonPrimitive.booleanOrNull, plan.hasStairs)
                    val m = e["meters"]!!
                    if (m is JsonNull) assertNull(plan.meters) else assertEquals(c.toString(), m.jsonPrimitive.double, plan.meters!!, 1e-6)
                    val s = e["seconds"]!!
                    if (s is JsonNull) assertNull(plan.seconds) else assertEquals(c.toString(), s.jsonPrimitive.double, plan.seconds!!, 1e-6)
                }
            }
        }
    }

    @Test
    fun orderStopsMatchNode() {
        for (c in vec["orderStops"]!!.jsonArray.map { it.jsonObject }) {
            val xs = c["xs"]!!.jsonArray.map { it.jsonPrimitive.double }
            val cost = Array(xs.size) { i -> DoubleArray(xs.size) { j -> kotlin.math.abs(xs[i] - xs[j]) } }
            assertEquals(c["expect"]!!.jsonArray.map { it.jsonPrimitive.double }, RoutePlanner.orderStops(cost).map { xs[it] })
        }
    }

    @Test
    fun walkMinutesMatchNode() {
        for (pair in vec["walkMinutes"]!!.jsonArray.map { it.jsonArray }) {
            assertEquals(pair.toString(), pair[1].jsonPrimitive.int, RoutePlanner.walkMinutes(pair[0].jsonPrimitive.double))
        }
    }

    @Test
    fun stepsTurnLeftAndRightRelativeToTravel() {
        val (g, network) = graph("grid")
        // A → F 两条等长路（A-B-C-F 与 A-D-E-F），任取其一；都只转一次弯
        val plan = RoutePlanner.plan(g, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Poi("poi-f")), RouteOptions.of(network, false)) as RoutePlan.Reachable
        val steps = RouteSteps.of(plan, metric = true)
        assertEquals(listOf(StepKind.START, if (plan.legs[0].path.nodeIds[1] == "D") StepKind.LEFT else StepKind.RIGHT, StepKind.ARRIVE), steps.map { it.kind })
        assertEquals(300.0, steps.sumOf { it.meters ?: 0.0 }, 1e-6)
        // 像素网：只有相对长短
        val (px, pxNet) = graph("px")
        val p2 = RoutePlanner.plan(px, RouteEndpoint.Node("A"), listOf(RouteEndpoint.Node("E")), RouteOptions.of(pxNet, false)) as RoutePlan.Reachable
        val s2 = RouteSteps.of(p2, metric = false)
        assertEquals(listOf(StepKind.START, StepKind.LEFT, StepKind.ARRIVE), s2.map { it.kind })
        assertTrue(s2.all { it.meters == null })
        assertEquals(200.0, s2.sumOf { it.lengthPx }, 1e-6)
    }

    @Test
    fun fixtureV12RoutesFromHere() {
        val s = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val f = File(tmp.root, "v12.zip").apply { writeBytes(routeRes("fixture-v12.zip")) }
        assertTrue(s.importPackage(FilePackageSource(f)) is ImportResult.Activated)
        val c = GuideContent(s.active()!!)
        assertEquals(2L, c.manifest.formatRevision)
        assertTrue(c.hasRoutes)
        // 测试底图没有配准与比例尺：只有相对长短，不出米数与时间
        assertFalse(c.routeMetric)
        val hall = c.pois.first { it.texts.first().title == "HALL B" }
        val view = c.pois.first { it.texts.first().title == "VIEW C" }
        val gate = c.pois.first { it.texts.first().title == "GATE A" }
        val plan = c.plan(listOf(hall), accessible = false) as RoutePlan.Reachable
        assertNull(plan.meters)
        assertNull(plan.seconds)
        assertTrue(plan.lengthPx > 0)
        // 起点就是「您在这里」(600, 480)
        assertEquals(600.0 to 480.0, plan.legs.first().path.points.first())
        // 顺游：GATE A 在左、HALL B 与 VIEW C 在右，从中间出发先去近的一侧再折返不如……按路网代价求最优，三站全到
        val tour = c.plan(listOf(view, gate, hall), accessible = false, optimizeOrder = true) as RoutePlan.Reachable
        assertEquals(3, tour.legs.size)
        assertEquals(setOf(0, 1, 2), tour.order.toSet())
        // 全程步道与道路，没有台阶：无障碍模式同样可达
        assertTrue(c.plan(listOf(view), accessible = true) is RoutePlan.Reachable)
    }

    @Test
    fun packagesWithoutRoutesStillRead() {
        val s = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val f = File(tmp.root, "v11.zip").apply { writeBytes(routeRes("fixture-v11.zip")) }
        assertTrue(s.importPackage(FilePackageSource(f)) is ImportResult.Activated)
        val c = GuideContent(s.active()!!)
        assertFalse(c.hasRoutes)
        val hall = c.pois.first { it.texts.first().title == "HALL B" }
        assertTrue(c.plan(listOf(hall), accessible = false) is RoutePlan.Unreachable)
    }
}
