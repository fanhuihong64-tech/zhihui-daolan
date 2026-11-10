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
    ) = MarkerGeoInput(id, x, y, level, selected, closed, priority, title, labelPrinted)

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
        // 名称已印在底图上：常态不挂牌（iconL 退回不带牌图），选中仍挂牌
        p = props(MarkerGeoJson.pois(basemap, listOf(item(labelPrinted = true))))
        assertEquals(p["iconN"]!!.jsonPrimitive.content, p["iconL"]!!.jsonPrimitive.content)
        assertEquals("zj-poi-poi-1-sl", p["iconS"]!!.jsonPrimitive.content)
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
