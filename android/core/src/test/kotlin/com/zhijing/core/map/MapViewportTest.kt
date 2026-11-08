package com.zhijing.core.map

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 与 TS 对拍：map-viewport-v1.json（与 web/packages/core/test/vectors/map-viewport-v1.json 同一份字节）。
 * 再单独验证中心、四角、底图比屏幕小、超宽底图、横竖屏、安全边距冲突这几类情形的性质。
 */
class MapViewportTest {
    private val vec: JsonObject = Json.parseToJsonElement(
        MapViewportTest::class.java.classLoader!!.getResourceAsStream("map-viewport-v1.json")!!.readBytes().toString(Charsets.UTF_8),
    ).jsonObject

    private fun d(e: JsonElement?) = e!!.jsonPrimitive.double
    private fun point(e: JsonElement?): ViewPoint? =
        if (e == null || e is JsonNull) null else e.jsonObject.let { ViewPoint(d(it["x"]), d(it["y"])) }
    private fun points(e: JsonElement?) = e!!.jsonArray.map { point(it)!! }
    private fun insets(e: JsonElement?) = e!!.jsonObject.let { ViewInsets(d(it["top"]), d(it["right"]), d(it["bottom"]), d(it["left"])) }

    private fun input(o: JsonObject) = ViewportInput(
        basemapWidth = d(o["basemapWidth"]),
        basemapHeight = d(o["basemapHeight"]),
        viewWidth = d(o["viewWidth"]),
        viewHeight = d(o["viewHeight"]),
        here = point(o["here"]),
        nearby = points(o["nearby"]),
        metersPerPixel = o["metersPerPixel"]?.jsonPrimitive?.doubleOrNull,
        viewShortSideMm = o["viewShortSideMm"]?.jsonPrimitive?.doubleOrNull,
        fit = points(o["fit"]),
        anchorX = d(o["anchorX"]),
        anchorY = d(o["anchorY"]),
        insets = insets(o["insets"]),
    )

    private fun case(name: String) = input(vec["viewports"]!!.jsonObject[name]!!.jsonObject["input"]!!.jsonObject)

    private fun near(a: Double, b: Double) = assertEquals(b, a, 1e-6)

    @Test
    fun matchesTypeScriptVectors() {
        val cases = vec["viewports"]!!.jsonObject
        assertTrue(cases.size >= 15)
        for ((name, c) in cases) {
            val r = MapViewport.defaultViewport(input(c.jsonObject["input"]!!.jsonObject))
            val o = c.jsonObject["output"]!!.jsonObject
            val msg = "case $name"
            assertEquals(msg, d(o["cx"]), r.cx, 1e-6)
            assertEquals(msg, d(o["cy"]), r.cy, 1e-6)
            assertEquals(msg, d(o["scale"]), r.scale, 1e-9)
            assertEquals(msg, d(o["minScale"]), r.minScale, 1e-9)
            assertEquals(msg, d(o["maxScale"]), r.maxScale, 1e-9)
            val b = insets(o["bleed"])
            assertEquals(msg, b.top, r.bleed.top, 1e-6)
            assertEquals(msg, b.right, r.bleed.right, 1e-6)
            assertEquals(msg, b.bottom, r.bleed.bottom, 1e-6)
            assertEquals(msg, b.left, r.bleed.left, 1e-6)
            assertEquals(msg, o["conflict"]!!.jsonPrimitive.boolean, r.conflict)
            assertEquals(msg, o["reason"]!!.jsonPrimitive.content, r.reason.wire)
            val h = point(o["hereOnScreen"])
            if (h == null) {
                assertNull(msg, r.hereOnScreen)
            } else {
                assertEquals(msg, h.x, r.hereOnScreen!!.x, 1e-6)
                assertEquals(msg, h.y, r.hereOnScreen!!.y, 1e-6)
            }
        }
    }

    @Test
    fun helpersMatchVectors() {
        for ((name, e) in vec["edges"]!!.jsonObject) {
            val o = e.jsonObject
            val w = o["width"]!!.jsonPrimitive.int
            val h = o["height"]!!.jsonPrimitive.int
            val rgba = o["rgba"]!!.jsonArray.map { it.jsonPrimitive.int }
            val argb = IntArray(w * h) { i ->
                (rgba[i * 4 + 3] shl 24) or (rgba[i * 4] shl 16) or (rgba[i * 4 + 1] shl 8) or rgba[i * 4 + 2]
            }
            val want = o["output"]!!.let { if (it is JsonNull) null else it.jsonPrimitive.content }
            assertEquals("edge $name", want, MapViewport.edgeColor(argb, w, h))
        }
        val s = vec["settle"]!!.jsonObject
        val si = s["input"]!!.jsonObject
        val so = s["output"]!!.jsonObject
        val p = MapViewport.settleCenter(d(si["bw"]), d(si["bh"]), d(si["vw"]), d(si["vh"]), d(si["scale"]), d(si["cx"]), d(si["cy"]))
        near(p.x, d(so["cx"]))
        near(p.y, d(so["cy"]))
        val bnd = vec["bounds"]!!.jsonObject
        val bi = bnd["input"]!!.jsonObject
        val bo = bnd["output"]!!.jsonObject
        val t = MapViewport.cameraTargetBounds(d(bi["bw"]), d(bi["bh"]), d(bi["vw"]), d(bi["vh"]), d(bi["scale"]))
        near(t.minX, d(bo["minX"]))
        near(t.minY, d(bo["minY"]))
        near(t.maxX, d(bo["maxX"]))
        near(t.maxY, d(bo["maxY"]))
        for (r in vec["recenter"]!!.jsonArray) {
            val raw = r.jsonObject["raw"]!!.let { if (it is JsonNull) null else it.jsonPrimitive.double }
            assertEquals("recenter $raw", r.jsonObject["seconds"]!!.jsonPrimitive.int, MapViewport.recenterSecondsOf(raw))
        }
    }

    @Test
    fun centerPortraitAndLandscape() {
        val p = MapViewport.defaultViewport(case("centerPortrait"))
        near(p.hereOnScreen!!.x, 540.0)
        near(p.hereOnScreen!!.y, 960.0)
        assertEquals(ViewInsets.NONE, p.bleed)
        val l = MapViewport.defaultViewport(case("centerLandscape"))
        near(l.hereOnScreen!!.x, 960.0)
        near(l.hereOnScreen!!.y, 540.0)
        near(l.minScale, 0.5)
    }

    @Test
    fun fourCornersKeepYouAreHereInsideSafeMargin() {
        for (name in listOf("cornerTopLeft", "cornerTopRight", "cornerBottomLeft", "cornerBottomRight")) {
            val c = case(name)
            val r = MapViewport.defaultViewport(c)
            val m = minOf(c.viewWidth, c.viewHeight) * 0.12
            val h = r.hereOnScreen!!
            assertTrue(name, r.conflict)
            assertTrue(name, h.x >= m - 1e-6 && h.x <= c.viewWidth - m + 1e-6)
            assertTrue(name, h.y >= m - 1e-6 && h.y <= c.viewHeight - m + 1e-6)
            val bleed = r.bleed.top + r.bleed.right + r.bleed.bottom + r.bleed.left
            assertTrue(name, bleed > 0 && bleed <= 2 * m)
        }
    }

    @Test
    fun nearEdgePushesCameraInwardWithoutBleed() {
        val r = MapViewport.defaultViewport(case("nearEdgeNoConflict"))
        assertFalse(r.conflict)
        assertEquals(ViewInsets.NONE, r.bleed)
        assertTrue(r.hereOnScreen!!.x < 960.0)
    }

    @Test
    fun smallBasemapIsCenteredWithEvenLetterbox() {
        val r = MapViewport.defaultViewport(case("smallBasemapPortrait"))
        near(r.scale, 2.0)
        near(r.cx, 400.0)
        near(r.cy, 300.0)
        near(r.bleed.top, 360.0)
        near(r.bleed.bottom, 360.0)
    }

    @Test
    fun ultraWideFillsShortDirection() {
        val r = MapViewport.defaultViewport(case("ultraWidePortrait"))
        near(r.minScale, 2.0)
        near(r.bleed.top + r.bleed.bottom, 120.0)
        assertTrue(r.hereOnScreen!!.x <= 1080 - 1080 * 0.12 + 1e-6)
    }

    @Test
    fun insetsConflictPrefersVisibility() {
        val r = MapViewport.defaultViewport(case("insetsConflict"))
        assertTrue(r.conflict)
        near(r.hereOnScreen!!.x, 1920 - 260 - 1080 * 0.12)
        assertTrue(r.bleed.right > 0)
    }

    @Test
    fun animationHelpers() {
        near(MapViewport.easeInOutCubic(0.0), 0.0)
        near(MapViewport.easeInOutCubic(1.0), 1.0)
        near(MapViewport.easeInOutCubic(0.5), 0.5)
        val mid = MapViewport.interpolate(CameraView(0.0, 0.0, 1.0), CameraView(10.0, 20.0, 4.0), 0.5)
        near(mid.scale, 2.0)
        assertTrue(MapViewport.near(CameraView(100.5, 100.0, 1.0), CameraView(100.0, 100.0, 1.005)))
    }
}
