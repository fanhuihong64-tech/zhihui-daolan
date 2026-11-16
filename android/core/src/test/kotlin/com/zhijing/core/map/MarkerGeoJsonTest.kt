package com.zhijing.core.map

import com.zhijing.core.content.BasemapProjection
import com.zhijing.core.content.DisplayLevel
import com.zhijing.core.content.MarkerPlanner
import com.zhijing.core.content.ZoomTier
import com.zhijing.core.generated.pkg.PackageBasemap
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * GL 标记数据通路（MarkerGeoJson）的结构与口径：要素形状、投影、属性、图标命名规则、
 * JSON 转义、「您在这里」空集、聚合图片封顶、档位边界与 MarkerPlanner.tier 互逆。
 */
class MarkerGeoJsonTest {

    private val basemap = PackageBasemap(
        file = "basemap.pmtiles",
        sha256 = "0".repeat(64),
        width = 4000,
        height = 3000,
        maxLevel = 4,
        zoomOffset = 12,
        tileSize = 512,
        minZoom = 12.0,
        maxZoom = 18.0,
    )

    private fun item(
        id: String = "poi-1",
        x: Double = 100.0,
        y: Double = 200.0,
        level: DisplayLevel = DisplayLevel.MID,
        selected: Boolean = false,
        closed: Boolean = false,
        priority: Int = 0,
        title: String = "同心亭",
        labelPrinted: Boolean = false,
        group: String? = null,
    ) = MarkerGeoInput(
        id = id,
        x = x,
        y = y,
        level = level,
        selected = selected,
        closed = closed,
        priority = priority,
        title = title,
        labelPrinted = labelPrinted,
        group = group,
    )

    private fun features(json: String) =
        Json.parseToJsonElement(json).jsonObject["features"]!!.jsonArray

    private fun props(json: String, index: Int = 0) =
        features(json)[index].jsonObject["properties"]!!.jsonObject

    @Test
    fun emptyPoisProduceEmptyCollection() {
        val json = MarkerGeoJson.pois(basemap, emptyList())
        assertEquals("FeatureCollection", Json.parseToJsonElement(json).jsonObject["type"]!!.jsonPrimitive.content)
        assertTrue(features(json).isEmpty())
    }

    @Test
    fun poiFeatureShapeProjectionAndProperties() {
        val json = MarkerGeoJson.pois(basemap, listOf(item(x = 0.0, y = 0.0, level = DisplayLevel.NEAR, priority = 10)))
        val feature = features(json).single().jsonObject
        assertEquals("Feature", feature["type"]!!.jsonPrimitive.content)
        val geometry = feature["geometry"]!!.jsonObject
        assertEquals("Point", geometry["type"]!!.jsonPrimitive.content)
        val coords = geometry["coordinates"]!!.jsonArray
        // 底图原点 (0,0) 恰在伪墨卡托世界正中 → 经纬度 (0, 0)
        assertEquals(0.0, coords[0].jsonPrimitive.double, 1e-9)
        assertEquals(0.0, coords[1].jsonPrimitive.double, 1e-9)

        val p = props(json)
        assertEquals("poi-1", p["poiId"]!!.jsonPrimitive.content)
        assertEquals("同心亭", p["title"]!!.jsonPrimitive.content)
        assertEquals(2, p["level"]!!.jsonPrimitive.int)
        assertEquals(false, p["selected"]!!.jsonPrimitive.boolean)
        assertEquals(false, p["closed"]!!.jsonPrimitive.boolean)
        // symbol-sort-key 与 planner 优先级相反（GL 低值优先摆放）
        assertEquals(-10, p["sort"]!!.jsonPrimitive.int)
    }

    @Test
    fun poiCoordinatesMatchBasemapProjection() {
        val json = MarkerGeoJson.pois(basemap, listOf(item(x = 1234.5, y = 987.25)))
        val coords = features(json).single().jsonObject["geometry"]!!.jsonObject["coordinates"]!!.jsonArray
        val (lng, lat) = BasemapProjection.pixelToPseudo(basemap, 1234.5, 987.25)
        assertEquals(lng, coords[0].jsonPrimitive.double, 1e-9)
        assertEquals(lat, coords[1].jsonPrimitive.double, 1e-9)
    }

    @Test
    fun iconNamesFollowStateAndLabelRules() {
        // 常态带牌
        var p = props(MarkerGeoJson.pois(basemap, listOf(item())))
        assertEquals("zj-poi-poi-1-n", p["iconN"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-poi-1-nl", p["iconL"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-poi-1-sl", p["iconS"]!!.jsonPrimitive.content)
        // 名称已印在底图上：常态与选中都不再挂牌（名字只出现一次）
        p = props(MarkerGeoJson.pois(basemap, listOf(item(labelPrinted = true))))
        assertEquals(p["iconN"]!!.jsonPrimitive.content, p["iconL"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-poi-1-s", p["iconS"]!!.jsonPrimitive.content)
        // 无名：任何状态都不挂牌
        p = props(MarkerGeoJson.pois(basemap, listOf(item(title = ""))))
        assertEquals("zj-poi-poi-1-n", p["iconL"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-poi-1-s", p["iconS"]!!.jsonPrimitive.content)
        // 临时关闭：常态图换 c 变体
        p = props(MarkerGeoJson.pois(basemap, listOf(item(closed = true))))
        assertEquals("zj-poi-poi-1-c", p["iconN"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-poi-1-cl", p["iconL"]!!.jsonPrimitive.content)
    }

    @Test
    fun jsonEscapingRoundTrips() {
        val nasty = "引\"号\\反斜杠\n换行\t制表"
        val json = MarkerGeoJson.pois(basemap, listOf(item(id = "a\"b", title = nasty)))
        val p = props(json)
        assertEquals("a\"b", p["poiId"]!!.jsonPrimitive.content)
        assertEquals(nasty, p["title"]!!.jsonPrimitive.content)
        // R1：图片名里同样含 id，未转义时整份 GeoJSON 会被引号拼坏（解析在此已先过关），逐个回读
        assertEquals("zj-poi-a\"b-n", p["iconN"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-a\"b-nl", p["iconL"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-a\"b-sl", p["iconS"]!!.jsonPrimitive.content)
        // id 带反斜杠同样要回读一致
        val p2 = props(MarkerGeoJson.pois(basemap, listOf(item(id = "a\\b"))))
        assertEquals("a\\b", p2["poiId"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-a\\b-n", p2["iconN"]!!.jsonPrimitive.content)
    }

    @Test
    fun hereNullIsEmptyAndHerePresentIsSingleFeature() {
        assertTrue(features(MarkerGeoJson.here(basemap, null)).isEmpty())
        val json = MarkerGeoJson.here(basemap, 500.0 to 600.0)
        val feature = features(json).single().jsonObject
        val coords = feature["geometry"]!!.jsonObject["coordinates"]!!.jsonArray
        val (lng, lat) = BasemapProjection.pixelToPseudo(basemap, 500.0, 600.0)
        assertEquals(lng, coords[0].jsonPrimitive.double, 1e-9)
        assertEquals(lat, coords[1].jsonPrimitive.double, 1e-9)
        val p = feature["properties"]!!.jsonObject
        assertEquals(true, p["here"]!!.jsonPrimitive.boolean)
        assertEquals(MarkerImages.HERE, p["icon"]!!.jsonPrimitive.content)
    }

    @Test
    fun clusterImageNamesCapAtNinetyNine() {
        assertEquals("zj-cluster-2", MarkerImages.cluster(2))
        assertEquals("zj-cluster-99", MarkerImages.cluster(99))
        assertEquals(MarkerImages.CLUSTER_OVERFLOW, MarkerImages.cluster(100))
        assertEquals("zj-cluster-99+", MarkerImages.CLUSTER_OVERFLOW)
    }

    // ── R6：FAR 预聚合（旧 MarkerPlanner 口径：先按档过滤、只聚同 group）──
    // 用例统一 unitScale = 1.0（1 底图像素 = 1 设计单位）；标记框相撞口径：横向 <56、纵向 <68

    private fun clustersOf(json: String) = features(json).map { it.jsonObject }
        .filter { it["properties"]!!.jsonObject["cluster"]?.jsonPrimitive?.boolean == true }

    private fun propsById(json: String) = features(json).map { it.jsonObject["properties"]!!.jsonObject }
        .filter { it.containsKey("poiId") }
        .associateBy { it["poiId"]!!.jsonPrimitive.content }

    @Test
    fun farClusterSameGroupCountsMembersAndCenters() {
        val json = MarkerGeoJson.pois(
            basemap,
            listOf(
                item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic", priority = 10),
                item(id = "b", x = 1030.0, y = 1010.0, level = DisplayLevel.FAR, group = "scenic"),
                item(id = "c", x = 990.0, y = 990.0, level = DisplayLevel.FAR, group = "scenic"),
            ),
            clusterUnitScale = 1.0,
        )
        val clusters = clustersOf(json)
        assertEquals(1, clusters.size)
        val cp = clusters[0]["properties"]!!.jsonObject
        assertEquals(3, cp["point_count"]!!.jsonPrimitive.int)
        assertEquals("zj-cluster-3", cp["iconC"]!!.jsonPrimitive.content)
        // 泡位置 = 成员中心（(1000+1030+990)/3, (1000+1010+990)/3）
        val coords = clusters[0]["geometry"]!!.jsonObject["coordinates"]!!.jsonArray
        val (lng, lat) = BasemapProjection.pixelToPseudo(basemap, 3020.0 / 3, 1000.0)
        assertEquals(lng, coords[0].jsonPrimitive.double, 1e-9)
        assertEquals(lat, coords[1].jsonPrimitive.double, 1e-9)
        // 三个成员都打了 clustered 标记（远景下由泡代表，MID 起单点层恢复显示靠它过滤）
        val byId = propsById(json)
        for (id in listOf("a", "b", "c")) assertEquals(true, byId[id]!!["clustered"]!!.jsonPrimitive.boolean)
    }

    @Test
    fun farClusterExcludesOtherTiers() {
        // MID / NEAR 点位与 FAR 点位同 group、同位置：远景不可见，绝不许被泡计数
        val json = MarkerGeoJson.pois(
            basemap,
            listOf(
                item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic"),
                item(id = "b", x = 1010.0, y = 1005.0, level = DisplayLevel.FAR, group = "scenic"),
                item(id = "m", x = 1005.0, y = 1002.0, level = DisplayLevel.MID, group = "scenic"),
                item(id = "n", x = 1005.0, y = 1002.0, level = DisplayLevel.NEAR, group = "scenic"),
            ),
            clusterUnitScale = 1.0,
        )
        val clusters = clustersOf(json)
        assertEquals(1, clusters.size)
        assertEquals(2, clusters[0]["properties"]!!.jsonObject["point_count"]!!.jsonPrimitive.int)
        val byId = propsById(json)
        assertEquals(true, byId["a"]!!["clustered"]!!.jsonPrimitive.boolean)
        assertTrue("clustered" !in byId["m"]!!)
        assertTrue("clustered" !in byId["n"]!!)
    }

    @Test
    fun farClusterExcludesOtherGroupsAndNullGroup() {
        val cross = MarkerGeoJson.pois(
            basemap,
            listOf(
                item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic"),
                item(id = "b", x = 1010.0, y = 1005.0, level = DisplayLevel.FAR, group = "food"),
            ),
            clusterUnitScale = 1.0,
        )
        assertTrue(clustersOf(cross).isEmpty())
        // 无类别（group = null）永不聚合（旧口径 sameGroup 要求 group 非空）
        val noGroup = MarkerGeoJson.pois(
            basemap,
            listOf(
                item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR),
                item(id = "b", x = 1010.0, y = 1005.0, level = DisplayLevel.FAR),
            ),
            clusterUnitScale = 1.0,
        )
        assertTrue(clustersOf(noGroup).isEmpty())
    }

    @Test
    fun farClusterSkipsSelected() {
        val json = MarkerGeoJson.pois(
            basemap,
            listOf(
                item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic", selected = true),
                item(id = "b", x = 1010.0, y = 1005.0, level = DisplayLevel.FAR, group = "scenic"),
            ),
            clusterUnitScale = 1.0,
        )
        assertTrue(clustersOf(json).isEmpty())
    }

    @Test
    fun farClusterBoxEdgeBoundary() {
        fun pair(dx: Double, dy: Double) = MarkerGeoJson.pois(
            basemap,
            listOf(
                item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic"),
                item(id = "b", x = 1000.0 + dx, y = 1000.0 + dy, level = DisplayLevel.FAR, group = "scenic"),
            ),
            clusterUnitScale = 1.0,
        )
        // 横向：55 在框内（<56）聚合，57 在框外不聚合
        assertEquals(1, clustersOf(pair(55.0, 0.0)).size)
        assertTrue(clustersOf(pair(57.0, 0.0)).isEmpty())
        // 纵向：67 在框内（<68）聚合，69 在框外不聚合
        assertEquals(1, clustersOf(pair(0.0, 67.0)).size)
        assertTrue(clustersOf(pair(0.0, 69.0)).isEmpty())
    }

    @Test
    fun farClusterDependsOnUnitScale() {
        // 同一像素几何（横向相距 100px）：unitScale 1.0 时框不相撞；0.5 时设计距离减半（50）相撞成泡。
        // 预聚合取 FAR→MID 边界 scale 处的 unitScale，边界两侧行为由此分开
        val items = listOf(
            item(id = "a", x = 1000.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic"),
            item(id = "b", x = 1100.0, y = 1000.0, level = DisplayLevel.FAR, group = "scenic"),
        )
        assertTrue(clustersOf(MarkerGeoJson.pois(basemap, items, clusterUnitScale = 1.0)).isEmpty())
        assertEquals(1, clustersOf(MarkerGeoJson.pois(basemap, items, clusterUnitScale = 0.5)).size)
        // 不传 clusterUnitScale（选中源等场景）永不聚合
        assertTrue(clustersOf(MarkerGeoJson.pois(basemap, items)).isEmpty())
    }

    @Test
    fun tierBoundaryScalesInvertPlannerTier() {
        val (mid, near) = MarkerGeoJson.tierBoundaryScales(0.25, 2.0)
        assertTrue(0.25 < mid && mid < near && near < 2.0)
        // 边界两侧与 MarkerPlanner.tier 的档位一致（边界点本身归上一档，与 tier 的 < 比较对应）
        assertEquals(ZoomTier.FAR, MarkerPlanner.tier(mid * 0.99, 0.25, 2.0))
        assertEquals(ZoomTier.MID, MarkerPlanner.tier(mid * 1.01, 0.25, 2.0))
        assertEquals(ZoomTier.MID, MarkerPlanner.tier(near * 0.99, 0.25, 2.0))
        assertEquals(ZoomTier.NEAR, MarkerPlanner.tier(near * 1.01, 0.25, 2.0))
        // 退化区间与 planner 一致（max ≤ min 时恒 MID 档 ⟹ 两边界都等于 min）
        val (dMid, dNear) = MarkerGeoJson.tierBoundaryScales(1.0, 1.0)
        assertEquals(1.0, dMid, 0.0)
        assertEquals(1.0, dNear, 0.0)
    }
}
