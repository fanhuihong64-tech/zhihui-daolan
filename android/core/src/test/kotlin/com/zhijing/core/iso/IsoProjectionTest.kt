package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

/** 相机投影：俯视角行为、墙高方向，以及「平移缩放只做屏幕仿射」的可行性。 */
class IsoProjectionTest {
    private val scene = IsoScene(
        spaces = listOf(
            IsoSpace(
                id = "room",
                outline = IsoRing(
                    listOf(
                        ViewPoint(0.0, 0.0), ViewPoint(100.0, 0.0),
                        ViewPoint(100.0, 80.0), ViewPoint(0.0, 80.0),
                    ),
                ),
            ),
        ),
    )
    private val style = IsoStyle(wallHeight = 40.0, wallThickness = 6.0, quality = IsoQuality.MEDIUM)
    private val prepared = IsoMesher.prepare(scene, style)

    @Test
    fun topDownKeepsGroundUncompressed() {
        val top = IsoProjector.frame(prepared, IsoCamera(centerX = 10.0, centerY = 20.0, scale = 2.0, pitchDegrees = 0.0))
        val floor = top.commands.single { it.surface == IsoSurface.FLOOR }
        assertEquals(ViewPoint(-20.0, -40.0), floor.points[0])
        assertEquals(ViewPoint(180.0, -40.0), floor.points[1])
        // 正俯视时墙高不改变屏幕位置（立面面积退化为 0，预研不剔除，交给渲染器按面积跳过）
        val face = top.commands.first { it.surface == IsoSurface.WALL_FACE }
        assertEquals(face.points[0].y, face.points[3].y, 1e-9)
    }

    @Test
    fun wallHeightMovesTopUpOnScreen() {
        val pitch = 55.0
        val camera = IsoCamera(scale = 1.0, pitchDegrees = pitch)
        val result = IsoProjector.frame(prepared, camera)
        val face = result.commands.first { it.surface == IsoSurface.WALL_FACE }
        val ground = face.points[0]
        val top = face.points[3]
        val expected = -style.wallHeight * sin(Math.toRadians(pitch))
        assertEquals(expected, top.y - ground.y, 1e-9)
        assertEquals(ground.x, top.x, 1e-9)
    }

    @Test
    fun panAndZoomAreScreenAffine() {
        val a = IsoCamera(centerX = 30.0, centerY = 40.0, scale = 1.5, pitchDegrees = 55.0)
        val b = IsoCamera(centerX = 55.0, centerY = 12.0, scale = 2.75, pitchDegrees = 55.0)
        val frameA = IsoProjector.frame(prepared, a)
        val frameB = IsoProjector.frame(prepared, b)

        val k = b.scale / a.scale
        val dx = (a.centerX - b.centerX) * b.scale
        val dy = (a.centerY - b.centerY) * cos(Math.toRadians(a.pitchDegrees)) * b.scale
        val transformed = frameA.transformed(k, dx, dy)

        assertEquals(frameB.commands.size, transformed.commands.size)
        for (i in frameB.commands.indices) {
            val expected = transformed.commands[i]
            val actual = frameB.commands[i]
            assertEquals(expected.surface, actual.surface)
            assertEquals(expected.shade, actual.shade)
            assertEquals(expected.depth, actual.depth, 1e-9)
            assertEquals(expected.points.size, actual.points.size)
            for (j in actual.points.indices) {
                assertEquals(expected.points[j].x, actual.points[j].x, 1e-9)
                assertEquals(expected.points[j].y, actual.points[j].y, 1e-9)
            }
            assertEquals(expected.holes.size, actual.holes.size)
            for (h in actual.holes.indices) {
                for (j in actual.holes[h].indices) {
                    assertEquals(expected.holes[h][j].x, actual.holes[h][j].x, 1e-9)
                    assertEquals(expected.holes[h][j].y, actual.holes[h][j].y, 1e-9)
                }
            }
        }
    }

    @Test
    fun pitchIsClampedAndScaleNeverZero() {
        val result = IsoProjector.frame(
            prepared,
            IsoCamera(centerX = 0.0, centerY = 0.0, scale = 0.0, pitchDegrees = 120.0),
        )
        assertTrue(result.commands.isNotEmpty())
        for (c in result.commands) {
            assertTrue(c.points.all { it.x.isFinite() && it.y.isFinite() })
        }
    }

    @Test
    fun transformedFrameKeepsHoles() {
        val courtyard = IsoScene(
            spaces = listOf(
                IsoSpace(
                    id = "yard",
                    outline = IsoRing(
                        listOf(
                            ViewPoint(0.0, 0.0), ViewPoint(200.0, 0.0),
                            ViewPoint(200.0, 200.0), ViewPoint(0.0, 200.0),
                        ),
                    ),
                    holes = listOf(
                        IsoRing(
                            listOf(
                                ViewPoint(60.0, 60.0), ViewPoint(140.0, 60.0),
                                ViewPoint(140.0, 140.0), ViewPoint(60.0, 140.0),
                            ),
                        ),
                    ),
                ),
            ),
        )
        val frame = IsoProjector.frame(IsoMesher.prepare(courtyard, style), IsoCamera())
        val moved = frame.transformed(2.0, 10.0, -4.0)
        val floor = moved.commands.single { it.surface == IsoSurface.FLOOR }
        assertEquals(1, floor.holes.size)
        assertEquals(4, floor.holes.first().size)
    }
}
