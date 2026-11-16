package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 2.5D 预研几何：矩形、L 形、庭院、共墙、旋转 90°、退化输入。 */
class IsoMeshTest {
    private val style = IsoStyle(wallHeight = 40.0, wallThickness = 6.0, quality = IsoQuality.MEDIUM)

    private fun p(x: Double, y: Double) = ViewPoint(x, y)

    private fun rectangle() = IsoSpace(
        id = "room",
        outline = IsoRing(listOf(p(0.0, 0.0), p(100.0, 0.0), p(100.0, 100.0), p(0.0, 100.0))),
    )

    private fun frame(
        scene: IsoScene,
        style: IsoStyle = this.style,
        camera: IsoCamera = IsoCamera(),
    ): IsoFrame = IsoProjector.frame(IsoMesher.prepare(scene, style), camera)

    @Test
    fun rectangleHasFourWallsWithOrientationTiers() {
        val result = frame(IsoScene(spaces = listOf(rectangle())))
        assertEquals(1, result.commands.count { it.surface == IsoSurface.FLOOR })
        assertEquals(4, result.commands.count { it.surface == IsoSurface.WALL_TOP })

        val faces = result.commands.filter { it.surface == IsoSurface.WALL_FACE }
        assertEquals(4, faces.size)
        val byFacing = faces.groupBy { it.facing }
        assertEquals(setOf(IsoFacing.NORTH, IsoFacing.EAST, IsoFacing.SOUTH, IsoFacing.WEST), byFacing.keys)

        val north = byFacing.getValue(IsoFacing.NORTH).single()
        val east = byFacing.getValue(IsoFacing.EAST).single()
        val south = byFacing.getValue(IsoFacing.SOUTH).single()
        val west = byFacing.getValue(IsoFacing.WEST).single()
        assertEquals(IsoShade.FACE_SHADE, north.shade)
        assertEquals(IsoShade.FACE_MID, east.shade)
        assertEquals(IsoShade.FACE_LIT, south.shade)
        assertEquals(IsoShade.FACE_MID, west.shade)
        assertEquals(4, byFacing.values.sumOf { it.size })

        assertEquals(4, result.stats.walls)
        assertEquals(9, result.stats.commands)
        // 地面 4 点 + 四面墙各 4 个立面点与 4 个墙顶点
        assertEquals(4 + 4 * 4 + 4 * 4, result.stats.vertices)
    }

    @Test
    fun lShapeHasSixWalls() {
        val l = IsoSpace(
            id = "l",
            outline = IsoRing(
                listOf(
                    p(0.0, 0.0), p(120.0, 0.0), p(120.0, 60.0),
                    p(60.0, 60.0), p(60.0, 120.0), p(0.0, 120.0),
                ),
            ),
        )
        val result = frame(IsoScene(spaces = listOf(l)))
        assertEquals(6, result.stats.walls)
        assertEquals(6, result.commands.count { it.surface == IsoSurface.WALL_FACE })
        assertEquals(1, result.commands.count { it.surface == IsoSurface.FLOOR })
    }

    @Test
    fun courtyardKeepsHoleAndWallsAroundIt() {
        val courtyard = IsoSpace(
            id = "courtyard",
            outline = IsoRing(listOf(p(0.0, 0.0), p(200.0, 0.0), p(200.0, 200.0), p(0.0, 200.0))),
            holes = listOf(
                IsoRing(listOf(p(60.0, 60.0), p(140.0, 60.0), p(140.0, 140.0), p(60.0, 140.0))),
            ),
        )
        val result = frame(IsoScene(spaces = listOf(courtyard)))
        val floor = result.commands.single { it.surface == IsoSurface.FLOOR }
        assertEquals(1, floor.holes.size)
        assertEquals(4, floor.holes.first().size)
        assertTrue(IsoGeometry.signedArea(floor.holes.first()) < 0)
        assertEquals(8, result.stats.walls)
        assertEquals(8, result.commands.count { it.surface == IsoSurface.WALL_FACE })
    }

    @Test
    fun twoSpacesShareOneWall() {
        val left = IsoSpace(
            id = "left",
            outline = IsoRing(listOf(p(0.0, 0.0), p(100.0, 0.0), p(100.0, 100.0), p(0.0, 100.0))),
        )
        val right = IsoSpace(
            id = "right",
            outline = IsoRing(listOf(p(100.0, 0.0), p(200.0, 0.0), p(200.0, 100.0), p(100.0, 100.0))),
        )
        val result = frame(IsoScene(spaces = listOf(left, right)))
        assertEquals(2, result.commands.count { it.surface == IsoSurface.FLOOR })
        assertEquals(7, result.stats.walls)
        assertEquals(7, result.commands.count { it.surface == IsoSurface.WALL_FACE })
        // 共墙只画一次：所有墙面的底边中点按 0.001 像素量化后不重复
        val midpoints = result.commands.filter { it.surface == IsoSurface.WALL_FACE }.map {
            val a = it.points[0]
            val b = it.points[1]
            (Math.round((a.x + b.x) / 2 * 1000) to Math.round((a.y + b.y) / 2 * 1000))
        }
        assertEquals(midpoints.size, midpoints.distinct().size)
    }

    @Test
    fun rotatedSceneKeepsFarToNearOrder() {
        val scene = IsoScene(spaces = listOf(rectangle()))
        val original = frame(scene)
        val rotated = frame(rotate(scene, 90.0))
        assertEquals(original.commands.size, rotated.commands.size)
        assertTrue(isFarToNear(original))
        assertTrue(isFarToNear(rotated))
    }

    @Test
    fun emptyAndSelfIntersectingInputsReturnEmptyFrames() {
        val empty = frame(IsoScene())
        assertTrue(empty.commands.isEmpty())
        assertEquals(0, empty.stats.commands)
        assertEquals(0, empty.stats.vertices)

        val bowtie = IsoSpace(
            id = "bowtie",
            outline = IsoRing(listOf(p(0.0, 0.0), p(100.0, 100.0), p(100.0, 0.0), p(0.0, 100.0))),
        )
        assertTrue(frame(IsoScene(spaces = listOf(bowtie))).commands.isEmpty())

        val tooFew = IsoSpace("two", IsoRing(listOf(p(0.0, 0.0), p(10.0, 10.0))))
        assertTrue(frame(IsoScene(spaces = listOf(tooFew))).commands.isEmpty())

        val zeroWall = frame(IsoScene(walls = listOf(IsoWall(p(5.0, 5.0), p(5.0, 5.0)))))
        assertTrue(zeroWall.commands.isEmpty())
    }

    @Test
    fun invalidSpaceDoesNotHideValidNeighbour() {
        val bad = IsoSpace(
            id = "bad",
            outline = IsoRing(listOf(p(0.0, 0.0), p(100.0, 100.0), p(100.0, 0.0), p(0.0, 100.0))),
        )
        val result = frame(IsoScene(spaces = listOf(bad, rectangle())))
        assertEquals(1, result.commands.count { it.surface == IsoSurface.FLOOR })
        assertEquals(4, result.stats.walls)
    }

    @Test
    fun lowQualityFallsBackToFloorsOnlyButStillReportsWalls() {
        val low = frame(IsoScene(spaces = listOf(rectangle())), style.copy(quality = IsoQuality.LOW))
        assertEquals(1, low.commands.size)
        assertEquals(IsoSurface.FLOOR, low.commands.single().surface)
        assertEquals(4, low.stats.walls)
        assertEquals(0, low.stats.wallCommands)

        val flat = frame(IsoScene(spaces = listOf(rectangle())), style.copy(wallHeight = 0.0))
        assertEquals(1, flat.commands.size)
        assertEquals(4, flat.stats.walls)
    }

    @Test
    fun highQualityAddsShadowsOnGroundLayer() {
        val high = frame(IsoScene(spaces = listOf(rectangle())), style.copy(quality = IsoQuality.HIGH))
        assertEquals(4, high.commands.count { it.surface == IsoSurface.WALL_SHADOW })
        val shadows = high.commands.filter { it.surface == IsoSurface.WALL_SHADOW }
        assertTrue(shadows.all { it.layer == IsoLayer.GROUND })
        assertTrue(isFarToNear(high))
        assertEquals(4 + 4 * 3 * 4, high.stats.vertices)
    }

    @Test
    fun cutawayDropsTheWallBetweenCameraAndInterior() {
        val cut = frame(IsoScene(spaces = listOf(rectangle())), style.copy(cutaway = true))
        assertEquals(4, cut.stats.walls)
        // 高度偏移朝左上：外轮廓的南墙和东墙都会挡住室内，各切一面，剩北、西
        assertEquals(2, cut.commands.count { it.surface == IsoSurface.WALL_FACE })
        val kept = cut.commands.filter { it.surface == IsoSurface.WALL_FACE }.mapNotNull { it.facing }.toSet()
        assertEquals(setOf(IsoFacing.NORTH, IsoFacing.WEST), kept)

        val courtyard = IsoSpace(
            id = "courtyard",
            outline = IsoRing(listOf(p(0.0, 0.0), p(200.0, 0.0), p(200.0, 200.0), p(0.0, 200.0))),
            holes = listOf(
                IsoRing(listOf(p(60.0, 60.0), p(140.0, 60.0), p(140.0, 140.0), p(60.0, 140.0))),
            ),
        )
        val open = frame(IsoScene(spaces = listOf(courtyard)), style.copy(cutaway = true))
        assertEquals(8, open.stats.walls)
        // 外圈切南、东；庭院洞切北、西（外法向指向洞里、与高度方向同向），剩 4 面
        assertEquals(4, open.commands.count { it.surface == IsoSurface.WALL_FACE })
        assertEquals(1, open.commands.count { it.surface == IsoSurface.FLOOR })
    }

    @Test
    fun obliqueGroundKeepsBasemapPixels() {
        val result = frame(
            IsoScene(spaces = listOf(rectangle())),
            camera = IsoCamera(centerX = 10.0, centerY = 20.0, scale = 2.0),
        )
        val floor = result.commands.single { it.surface == IsoSurface.FLOOR }
        assertEquals(ViewPoint(-20.0, -40.0), floor.points[0])
        assertEquals(ViewPoint(180.0, -40.0), floor.points[1])
        assertEquals(ViewPoint(180.0, 160.0), floor.points[2])
        assertEquals(ViewPoint(-20.0, 160.0), floor.points[3])
    }

    @Test
    fun obliqueGivesEveryOrientationAVisibleFacade() {
        val result = frame(IsoScene(spaces = listOf(rectangle())))
        val faces = result.commands.filter { it.surface == IsoSurface.WALL_FACE }
        assertEquals(4, faces.size)
        for (face in faces) {
            val area = polygonArea(face.points)
            assertTrue("墙 $face 的立面面积为 $area", area > 100.0)
        }
        // 东西向墙（面朝南 / 北）与南北向墙（面朝东 / 西）都要有面积，不再有一类侧看为 0
        val horizontalWall = faces.first { it.facing == IsoFacing.SOUTH || it.facing == IsoFacing.NORTH }
        val verticalWall = faces.first { it.facing == IsoFacing.EAST || it.facing == IsoFacing.WEST }
        assertTrue(polygonArea(horizontalWall.points) > 100.0)
        assertTrue(polygonArea(verticalWall.points) > 100.0)
    }

    @Test
    fun pitchModeStillShowsTheComparisonLimit() {
        val camera = IsoCamera(projection = IsoProjection.PITCH, pitchDegrees = 55.0)
        val result = frame(IsoScene(spaces = listOf(rectangle())), camera = camera)
        val floor = result.commands.single { it.surface == IsoSurface.FLOOR }
        // 地面 y 被压缩：100 像素 → 100·cos55° ≈ 57.36
        assertEquals(100.0 * Math.cos(Math.toRadians(55.0)), floor.points[2].y, 1e-9)
        // 南北向墙（面朝东 / 西）的长立面与视线平行，面积退化为 0
        val verticalFaces = result.commands.filter {
            it.surface == IsoSurface.WALL_FACE && (it.facing == IsoFacing.EAST || it.facing == IsoFacing.WEST)
        }
        assertEquals(2, verticalFaces.size)
        assertTrue(verticalFaces.all { polygonArea(it.points) < 1e-6 })
    }

    @Test
    fun shadowSharesTheWallBaseEdge() {
        val result = frame(IsoScene(spaces = listOf(rectangle())), style.copy(quality = IsoQuality.HIGH))
        val faces = result.commands.filter { it.surface == IsoSurface.WALL_FACE }
        val shadows = result.commands.filter { it.surface == IsoSurface.WALL_SHADOW }
        assertEquals(4, shadows.size)
        for (shadow in shadows) {
            assertEquals(4, shadow.points.size)
            assertTrue(polygonArea(shadow.points) > 1.0)
            val shares = faces.any { face ->
                face.points[0] == shadow.points[0] && face.points[1] == shadow.points[1]
            }
            assertTrue("假投影必须与某条墙脚共边", shares)
        }
    }

    private fun polygonArea(points: List<ViewPoint>): Double {
        var sum = 0.0
        for (i in points.indices) {
            val a = points[i]
            val b = points[(i + 1) % points.size]
            sum += a.x * b.y - b.x * a.y
        }
        return Math.abs(sum) / 2.0
    }

    private fun isFarToNear(result: IsoFrame): Boolean {
        val floors = result.commands.filter { it.surface == IsoSurface.FLOOR }
        val shadows = result.commands.filter { it.surface == IsoSurface.WALL_SHADOW }
        val walls = result.commands.filter { it.layer == IsoLayer.WALL }
        assertEquals(floors.sortedBy { it.depth }, floors)
        assertEquals(shadows.sortedBy { it.depth }, shadows)
        if (shadows.isNotEmpty()) {
            // 地面先画、假投影随后、墙最后
            assertTrue(result.commands.indexOfLast { it.surface == IsoSurface.FLOOR } <
                result.commands.indexOfFirst { it.surface == IsoSurface.WALL_SHADOW })
        }
        assertEquals(walls.sortedBy { it.depth }, walls)
        // 同一面墙必须「先立面后墙顶」，且两者深度一致
        var i = 0
        while (i < walls.size) {
            if (walls[i].surface == IsoSurface.WALL_FACE) {
                assertTrue(i + 1 < walls.size)
                assertEquals(IsoSurface.WALL_TOP, walls[i + 1].surface)
                assertEquals(walls[i].depth, walls[i + 1].depth, 1e-9)
                i += 2
            } else {
                i++
            }
        }
        return true
    }

    /** 绕图形中心旋转 90°，检查绘制顺序性质不依赖原方位。 */
    private fun rotate(scene: IsoScene, degrees: Double): IsoScene {
        val rad = Math.toRadians(degrees)
        val cx = 50.0
        val cy = 50.0
        fun r(p: ViewPoint): ViewPoint {
            val dx = p.x - cx
            val dy = p.y - cy
            return ViewPoint(
                cx + dx * Math.cos(rad) - dy * Math.sin(rad),
                cy + dx * Math.sin(rad) + dy * Math.cos(rad),
            )
        }
        return IsoScene(
            spaces = scene.spaces.map { s ->
                s.copy(
                    outline = IsoRing(s.outline.points.map(::r)),
                    holes = s.holes.map { h -> IsoRing(h.points.map(::r)) },
                )
            },
            walls = scene.walls.map { w -> IsoWall(r(w.a), r(w.b)) },
        )
    }
}
