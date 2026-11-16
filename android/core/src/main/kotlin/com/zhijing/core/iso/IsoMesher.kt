package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import kotlin.math.hypot

/**
 * 把 [IsoScene] 拉成 2.5D 世界坐标实体（地面、墙立面、墙顶、假投影），并一次性排好画家顺序。
 *
 * 规则（预研口径，文档 `docs/研究/底图引擎预研.md` 有同样一份）：
 * - 空间外轮廓先清理、校验自交；不合法（空环、自交、面积 0）的空间整块跳过，不抛异常。
 * - 外轮廓的每条边、洞的每条边都当墙；两个空间共用的边按 0.001 像素取整去重，只画一次。
 * - 明暗档位只看墙的外法向：南亮、东西居中、北暗；不写死颜色。
 * - 地面永远先画，墙按离视点由远到近画；同一面墙先立面后墙顶。
 * - [IsoQuality.LOW] 或墙高为 0 时只出地面（退回 2D），但统计里仍记下识别到的墙数。
 */
object IsoMesher {
    private const val MIN_LENGTH = 1e-6

    fun prepare(scene: IsoScene, style: IsoStyle = IsoStyle()): IsoPrepared {
        val height = style.wallHeight.coerceAtLeast(0.0)
        val thickness = style.wallThickness.coerceAtLeast(0.0)
        val solids = ArrayList<IsoSolid>()

        val wallMap = LinkedHashMap<IsoGeometry.SegmentKey, RawWall>()
        var spaces = 0
        var floorCommands = 0

        for (space in scene.spaces) {
            val outer = IsoGeometry.clean(space.outline.points)
            if (!IsoGeometry.isSimple(outer)) continue
            val oriented = IsoGeometry.orient(outer, positive = true)

            val holes = space.holes.mapNotNull { hole ->
                val cleaned = IsoGeometry.clean(hole.points)
                if (!IsoGeometry.isSimple(cleaned)) return@mapNotNull null
                val holeRing = IsoGeometry.orient(cleaned, positive = false)
                if (!IsoGeometry.contains(oriented, holeRing.first())) return@mapNotNull null
                holeRing
            }

            spaces++
            floorCommands++
            solids += floorSolid(space.id, oriented, holes)

            addRingWalls(oriented, space.id, isHole = false, wallMap)
            holes.forEach { addRingWalls(it, space.id, isHole = true, wallMap) }
        }

        scene.walls.forEach { wall ->
            addWall(wall.a, wall.b, "wall", near = false, wallMap)
        }

        val uniqueWalls = wallMap.values.toList()
        if (style.quality != IsoQuality.LOW && height > 0 && uniqueWalls.isNotEmpty()) {
            for (wall in uniqueWalls) {
                if (style.cutaway && wall.near) continue
                solids += wallSolids(wall, height, thickness, style.quality)
            }
        }

        solids.sortWith(
            compareBy<IsoSolid>(
                { it.layer.ordinal },
                { it.depth },
                { it.tie },
                { it.sub },
            ),
        )

        val stats = IsoStats(
            spaces = spaces,
            walls = uniqueWalls.size,
            floorCommands = floorCommands,
            wallCommands = solids.count { it.layer == IsoLayer.WALL },
            commands = solids.size,
            vertices = solids.sumOf { it.vertices.size + it.holes.sumOf { ring -> ring.size } },
        )
        return IsoPrepared(solids, stats)
    }

    /**
     * 环的每条边都当墙；右法向（y 向下坐标系）就是远离实体的一侧。
     * 切近墙时：房间（外轮廓）切朝南的边，庭院（洞）切朝北的边——两者都是站在南侧看时挡在眼前的那道墙。
     */
    private fun addRingWalls(
        ring: List<ViewPoint>,
        sourceId: String,
        isHole: Boolean,
        out: MutableMap<IsoGeometry.SegmentKey, RawWall>,
    ) {
        for (i in ring.indices) {
            val a = ring[i]
            val b = ring[(i + 1) % ring.size]
            val normal = IsoGeometry.rightNormal(a, b) ?: continue
            val facing = IsoGeometry.facingOf(normal)
            val near = if (isHole) facing == IsoFacing.NORTH else facing == IsoFacing.SOUTH
            addWall(a, b, sourceId, near, out)
        }
    }

    private fun addWall(
        a: ViewPoint,
        b: ViewPoint,
        sourceId: String,
        near: Boolean,
        out: MutableMap<IsoGeometry.SegmentKey, RawWall>,
    ) {
        if (hypot(b.x - a.x, b.y - a.y) <= MIN_LENGTH) return
        val normal = IsoGeometry.rightNormal(a, b) ?: return
        val facing = IsoGeometry.facingOf(normal)
        val key = IsoGeometry.segmentKey(a, b)
        if (!out.containsKey(key)) out[key] = RawWall(a, b, normal, facing, sourceId, near)
    }

    private fun floorSolid(
        sourceId: String,
        outer: List<ViewPoint>,
        holes: List<List<ViewPoint>>,
    ): IsoSolid = IsoSolid(
        layer = IsoLayer.GROUND,
        surface = IsoSurface.FLOOR,
        shade = IsoShade.FLOOR,
        facing = null,
        depth = outer.maxOf { it.y },
        sub = 0,
        tie = sourceId,
        vertices = outer.map { IsoVertex(it.x, it.y, 0.0) },
        holes = holes.map { ring -> ring.map { IsoVertex(it.x, it.y, 0.0) } },
        sourceId = sourceId,
    )

    private fun wallSolids(wall: RawWall, height: Double, thickness: Double, quality: IsoQuality): List<IsoSolid> {
        val n = wall.normal
        val half = thickness / 2.0
        // 立面画在朝向镜头的一侧：横墙取南侧（+y），竖墙取外法向一侧；
        // 明暗 token 仍按外法向，给渲染器一个稳定的深度层次。
        val faceNormal = if (n.y >= 0) n else ViewPoint(-n.x, -n.y)
        val faceA = ViewPoint(wall.a.x + faceNormal.x * half, wall.a.y + faceNormal.y * half)
        val faceB = ViewPoint(wall.b.x + faceNormal.x * half, wall.b.y + faceNormal.y * half)

        val topA = ViewPoint(wall.a.x + n.x * half, wall.a.y + n.y * half)
        val topB = ViewPoint(wall.b.x + n.x * half, wall.b.y + n.y * half)
        val topC = ViewPoint(wall.b.x - n.x * half, wall.b.y - n.y * half)
        val topD = ViewPoint(wall.a.x - n.x * half, wall.a.y - n.y * half)

        val depth = maxOf(wall.a.y, wall.b.y)
        val tie = "${wall.sourceId}|${wall.facing.name}|${wall.a.x},${wall.a.y}|${wall.b.x},${wall.b.y}"

        val face = IsoSolid(
            layer = IsoLayer.WALL,
            surface = IsoSurface.WALL_FACE,
            shade = IsoGeometry.shadeOf(wall.facing),
            facing = wall.facing,
            depth = depth,
            sub = 0,
            tie = tie,
            vertices = listOf(
                IsoVertex(faceA.x, faceA.y, 0.0),
                IsoVertex(faceB.x, faceB.y, 0.0),
                IsoVertex(faceB.x, faceB.y, height),
                IsoVertex(faceA.x, faceA.y, height),
            ),
            sourceId = wall.sourceId,
        )
        val top = IsoSolid(
            layer = IsoLayer.WALL,
            surface = IsoSurface.WALL_TOP,
            shade = IsoShade.TOP,
            facing = wall.facing,
            depth = depth,
            sub = 1,
            tie = tie,
            vertices = listOf(
                IsoVertex(topA.x, topA.y, height),
                IsoVertex(topB.x, topB.y, height),
                IsoVertex(topC.x, topC.y, height),
                IsoVertex(topD.x, topD.y, height),
            ),
            sourceId = wall.sourceId,
        )
        if (quality != IsoQuality.HIGH) return listOf(face, top)

        // 假投影：把墙脚沿东南方向挪一段，作为地面上的软影，不追求真实光照。
        val sx = height * 0.30
        val sy = height * 0.45
        val shadow = IsoSolid(
            layer = IsoLayer.GROUND,
            surface = IsoSurface.WALL_SHADOW,
            shade = IsoShade.SHADOW,
            facing = wall.facing,
            depth = depth + sy,
            sub = 1,
            tie = tie,
            vertices = listOf(topA, topB, topC, topD).map { IsoVertex(it.x + sx, it.y + sy, 0.0) },
            sourceId = wall.sourceId,
        )
        return listOf(face, top, shadow)
    }

    private data class RawWall(
        val a: ViewPoint,
        val b: ViewPoint,
        val normal: ViewPoint,
        val facing: IsoFacing,
        val sourceId: String,
        val near: Boolean,
    )
}
