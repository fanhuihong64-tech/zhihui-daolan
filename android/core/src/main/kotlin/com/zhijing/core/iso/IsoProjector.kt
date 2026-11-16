package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * 斜俯视相机：中心 + 缩放 + 俯视角度。
 *
 * 投影（底图像素 → 屏幕像素）：
 * ```
 * sx = (x − cx) · scale
 * sy = (y − cy) · cos(pitch) · scale − z · sin(pitch) · scale
 * ```
 * 墙面在 z 方向拉高；pitch 0° 是正俯视（退回平面），55° 是常见 2.5D 斜俯视。
 * 相机不含偏航：平移缩放只影响屏幕仿射，所以换相机不需要重算墙体和排序。
 */
data class IsoCamera(
    val centerX: Double = 0.0,
    val centerY: Double = 0.0,
    val scale: Double = 1.0,
    val pitchDegrees: Double = 55.0,
)

object IsoProjector {
    /** 俯视角上限留 5° 余量，90° 时 sin/cos 退化会得到零面积面。 */
    private const val MAX_PITCH = 85.0

    fun frame(prepared: IsoPrepared, camera: IsoCamera): IsoFrame {
        val cosPitch = cos(pitch(camera))
        val sinPitch = sin(pitch(camera))
        val scale = camera.scale.coerceAtLeast(1e-9)

        fun project(v: IsoVertex): ViewPoint = ViewPoint(
            (v.x - camera.centerX) * scale,
            (v.y - camera.centerY) * cosPitch * scale - v.z * sinPitch * scale,
        )

        val commands = prepared.solids.map { solid ->
            IsoDrawCommand(
                layer = solid.layer,
                surface = solid.surface,
                shade = solid.shade,
                facing = solid.facing,
                points = solid.vertices.map(::project),
                holes = solid.holes.map { ring -> ring.map(::project) },
                depth = solid.depth,
                sourceId = solid.sourceId,
            )
        }
        return IsoFrame(commands, prepared.stats)
    }

    private fun pitch(camera: IsoCamera): Double =
        camera.pitchDegrees.coerceIn(0.0, MAX_PITCH) * PI / 180.0
}
