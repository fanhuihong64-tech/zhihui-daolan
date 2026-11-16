package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * 把预计算场景投到屏幕上。
 *
 * 默认斜二测（[IsoProjection.OBLIQUE]）：
 * ```
 * sx = (x − cx) · scale + z · cos(az) · k · scale
 * sy = (y − cy) · scale − z · sin(az) · k · scale
 * ```
 * 地面（z = 0）与原底图像素一一对应，只差平移缩放，所以底图上印的字保持正、不变形；
 * 墙高沿 [IsoCamera.azimuthDegrees]（默认 135°，左上）偏移。东西向和南北向墙都有可见立面。
 *
 * 对照模式 [IsoProjection.PITCH]：
 * ```
 * sx = (x − cx) · scale
 * sy = (y − cy) · cos(pitch) · scale − z · sin(pitch) · scale
 * ```
 * 南北向墙的长立面与视线平行，投影面积为 0；保留它只为对照。
 *
 * 切近墙：外轮廓的墙，外法向与高度方向相反（点积 < 0）时切；庭院洞的墙，外法向（指向洞里）
 * 与高度方向相同（点积 > 0）时切。每条边单独判定，凹形轮廓也成立。
 */
object IsoProjector {
    private const val MAX_PITCH = 85.0
    private const val EPS = 1e-9

    fun frame(prepared: IsoPrepared, camera: IsoCamera): IsoFrame {
        val plan = Plan(camera)
        val style = prepared.style
        val height = style.wallHeight.coerceAtLeast(0.0)
        val thickness = style.wallThickness.coerceAtLeast(0.0)

        val floors = prepared.floors.map { floor ->
            IsoDrawCommand(
                layer = IsoLayer.GROUND,
                surface = IsoSurface.FLOOR,
                shade = IsoShade.FLOOR,
                facing = null,
                points = floor.vertices.map { plan.ground(it.x, it.y) },
                holes = floor.holes.map { ring -> ring.map { plan.ground(it.x, it.y) } },
                depth = floor.depth,
                sourceId = floor.sourceId,
            )
        }

        val drawWalls = style.quality != IsoQuality.LOW && height > 0
        val kept = if (drawWalls) {
            prepared.walls.filter { !style.cutaway || !it.cuttable || !isNear(it, plan) }
        } else {
            emptyList()
        }

        val shadows = if (style.quality == IsoQuality.HIGH && kept.isNotEmpty()) {
            kept.map { wall -> shadowCommand(wall, plan, height, camera.shadowFactor) }
        } else {
            emptyList()
        }

        val walls = ArrayList<IsoDrawCommand>(kept.size * 2)
        for (wall in kept) {
            walls += faceCommand(wall, plan, height)
            walls += topCommand(wall, plan, height, thickness)
        }

        val commands = floors + shadows + walls
        val vertices = commands.sumOf { it.points.size + it.holes.sumOf { ring -> ring.size } }
        val stats = IsoStats(
            spaces = prepared.stats.spaces,
            walls = prepared.stats.walls,
            floorCommands = prepared.stats.floorCommands,
            wallCommands = walls.size,
            commands = commands.size,
            vertices = vertices,
        )
        return IsoFrame(commands, stats)
    }

    /** 一条墙的可见立面：底边与墙脚共边，顶边整体偏移高度向量。 */
    private fun faceCommand(wall: IsoWallSolid, plan: Plan, height: Double): IsoDrawCommand {
        val a = plan.ground(wall.a.x, wall.a.y)
        val b = plan.ground(wall.b.x, wall.b.y)
        val h = plan.heightOffset(height)
        return IsoDrawCommand(
            layer = IsoLayer.WALL,
            surface = IsoSurface.WALL_FACE,
            shade = IsoGeometry.shadeOf(wall.facing),
            facing = wall.facing,
            points = listOf(a, b, ViewPoint(b.x + h.x, b.y + h.y), ViewPoint(a.x + h.x, a.y + h.y)),
            depth = wall.depth,
            sourceId = wall.sourceId,
        )
    }

    /** 墙顶：有厚度的墙脚四边形整体偏移高度向量。 */
    private fun topCommand(wall: IsoWallSolid, plan: Plan, height: Double, thickness: Double): IsoDrawCommand {
        val half = thickness / 2.0
        val n = wall.normal
        val h = plan.heightOffset(height)
        val corners = listOf(
            plan.ground(wall.a.x + n.x * half, wall.a.y + n.y * half),
            plan.ground(wall.b.x + n.x * half, wall.b.y + n.y * half),
            plan.ground(wall.b.x - n.x * half, wall.b.y - n.y * half),
            plan.ground(wall.a.x - n.x * half, wall.a.y - n.y * half),
        )
        return IsoDrawCommand(
            layer = IsoLayer.WALL,
            surface = IsoSurface.WALL_TOP,
            shade = IsoShade.TOP,
            facing = wall.facing,
            points = corners.map { ViewPoint(it.x + h.x, it.y + h.y) },
            depth = wall.depth,
            sourceId = wall.sourceId,
        )
    }

    /** 假投影：以墙脚 a→b 为一条边，沿光方向（高度偏移的反方向）扫出四边形，与墙脚共边。 */
    private fun shadowCommand(
        wall: IsoWallSolid,
        plan: Plan,
        height: Double,
        shadowFactor: Double,
    ): IsoDrawCommand {
        val a = plan.ground(wall.a.x, wall.a.y)
        val b = plan.ground(wall.b.x, wall.b.y)
        val s = plan.shadowOffset(height, shadowFactor)
        return IsoDrawCommand(
            layer = IsoLayer.GROUND,
            surface = IsoSurface.WALL_SHADOW,
            shade = IsoShade.SHADOW,
            facing = wall.facing,
            points = listOf(a, b, ViewPoint(b.x + s.x, b.y + s.y), ViewPoint(a.x + s.x, a.y + s.y)),
            depth = wall.depth,
            sourceId = wall.sourceId,
        )
    }

    private fun isNear(wall: IsoWallSolid, plan: Plan): Boolean {
        val dot = wall.normal.x * plan.heightDir.x + wall.normal.y * plan.heightDir.y
        return if (wall.isHole) dot > EPS else dot < -EPS
    }

    /** 一次取景的投影参数：地面映射、高度偏移、假投影偏移与切墙方向。 */
    private class Plan(camera: IsoCamera) {
        private val centerX = camera.centerX
        private val centerY = camera.centerY
        private val scale = camera.scale.coerceAtLeast(1e-9)
        private val pitch = camera.pitchDegrees.coerceIn(0.0, MAX_PITCH) * PI / 180.0
        private val cosPitch = cos(pitch)
        private val sinPitch = sin(pitch)
        private val azimuth = camera.azimuthDegrees * PI / 180.0
        private val cosAz = cos(azimuth)
        private val sinAz = sin(azimuth)
        private val heightFactor = camera.heightFactor.coerceAtLeast(0.0)
        private val oblique = camera.projection == IsoProjection.OBLIQUE

        /** 世界坐标里的高度方向（单位向量，屏幕 y 向下）。切近墙用它和墙的外法向点积。 */
        val heightDir: ViewPoint =
            if (oblique) ViewPoint(cosAz, -sinAz) else ViewPoint(0.0, -1.0)

        fun ground(x: Double, y: Double): ViewPoint =
            if (oblique) {
                ViewPoint((x - centerX) * scale, (y - centerY) * scale)
            } else {
                ViewPoint((x - centerX) * scale, (y - centerY) * cosPitch * scale)
            }

        fun heightOffset(height: Double): ViewPoint =
            if (oblique) {
                ViewPoint(heightDir.x * height * heightFactor * scale, heightDir.y * height * heightFactor * scale)
            } else {
                ViewPoint(0.0, -height * sinPitch * scale)
            }

        fun shadowOffset(height: Double, factor: Double): ViewPoint {
            val len = height * factor.coerceAtLeast(0.0) * scale
            return ViewPoint(-heightDir.x * len, -heightDir.y * len)
        }
    }
}
