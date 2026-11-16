package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import kotlin.math.hypot

/**
 * 把 [IsoScene] 变成预计算场景：地面多边形 + 墙基线段，并一次性排好画家顺序。
 *
 * 规则（预研口径，文档 `docs/研究/底图引擎预研.md` 有同样一份）：
 * - 空间外轮廓先清理、校验自交；不合法（空环、自交、面积 0）的空间整块跳过，不抛异常。
 * - 外轮廓的每条边、洞的每条边都当墙；两个空间共用的边按 0.001 像素取整去重，只画一次。
 * - 这里不决定投影和切割：墙基只记录「远离实体一侧的法向」与「是不是庭院洞的边」，
 *   由 [IsoProjector] 按相机的高度方向逐边判定切不切、往哪个方向立起来。
 * - 地面永远先画，墙按离视点由远到近画。
 */
object IsoMesher {
    private const val MIN_LENGTH = 1e-6

    fun prepare(scene: IsoScene, style: IsoStyle = IsoStyle()): IsoPrepared {
        val floors = ArrayList<IsoFloorSolid>()
        val wallMap = LinkedHashMap<IsoGeometry.SegmentKey, IsoWallSolid>()
        var spaces = 0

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
            floors += floorSolid(space.id, oriented, holes)
            addRingWalls(oriented, space.id, isHole = false, wallMap)
            holes.forEach { addRingWalls(it, space.id, isHole = true, wallMap) }
        }

        scene.walls.forEach { wall ->
            addWall(wall.a, wall.b, "wall", isHole = false, cuttable = false, out = wallMap)
        }

        floors.sortWith(compareBy({ it.depth }, { it.sourceId }))
        val walls = wallMap.values.sortedWith(compareBy({ it.depth }, { tie(it) }))
        return IsoPrepared(
            floors = floors,
            walls = walls,
            style = style,
            stats = IsoPreparedStats(
                spaces = spaces,
                walls = walls.size,
                floorCommands = floors.size,
            ),
        )
    }

    /** 环的每条边都当墙；右法向（y 向下坐标系）就是远离实体的一侧。 */
    private fun addRingWalls(
        ring: List<ViewPoint>,
        sourceId: String,
        isHole: Boolean,
        out: MutableMap<IsoGeometry.SegmentKey, IsoWallSolid>,
    ) {
        for (i in ring.indices) {
            addWall(ring[i], ring[(i + 1) % ring.size], sourceId, isHole, cuttable = true, out = out)
        }
    }

    private fun addWall(
        a: ViewPoint,
        b: ViewPoint,
        sourceId: String,
        isHole: Boolean,
        cuttable: Boolean,
        out: MutableMap<IsoGeometry.SegmentKey, IsoWallSolid>,
    ) {
        if (hypot(b.x - a.x, b.y - a.y) <= MIN_LENGTH) return
        val normal = IsoGeometry.rightNormal(a, b) ?: return
        val key = IsoGeometry.segmentKey(a, b)
        if (out.containsKey(key)) return
        out[key] = IsoWallSolid(
            a = IsoVertex(a.x, a.y, 0.0),
            b = IsoVertex(b.x, b.y, 0.0),
            normal = normal,
            isHole = isHole,
            facing = IsoGeometry.facingOf(normal),
            depth = maxOf(a.y, b.y),
            sourceId = sourceId,
            cuttable = cuttable,
        )
    }

    private fun floorSolid(
        sourceId: String,
        outer: List<ViewPoint>,
        holes: List<List<ViewPoint>>,
    ): IsoFloorSolid = IsoFloorSolid(
        vertices = outer.map { IsoVertex(it.x, it.y, 0.0) },
        holes = holes.map { ring -> ring.map { IsoVertex(it.x, it.y, 0.0) } },
        depth = outer.maxOf { it.y },
        sourceId = sourceId,
    )

    private fun tie(wall: IsoWallSolid): String =
        "${wall.sourceId}|${wall.facing.name}|${wall.a.x},${wall.a.y}|${wall.b.x},${wall.b.y}"
}
