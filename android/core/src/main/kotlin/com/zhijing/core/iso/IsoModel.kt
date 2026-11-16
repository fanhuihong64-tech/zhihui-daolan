package com.zhijing.core.iso

import com.zhijing.core.map.ViewPoint

/**
 * 2.5D 底图预研的输入输出模型（t3a，纯 Kotlin，无 Android 依赖）。
 *
 * 现有内容包（[com.zhijing.core.generated.pkg.PackageSpace]）只有底图栅格与配准，没有墙 / 房间多边形；
 * 所以这里的输入由调用方给出底图像素坐标下的闭合环，坐标与 [ViewPoint] / 路网 / 点位同一套（原点左上、y 向下）。
 * 预研不接入正式入口：正式 App 不会构造 [IsoScene]，也就不改变任何显示。
 */

/** 一个闭合环（底图像素）：首尾不重复；至少 3 个点；允许带洞的房间把洞作为独立环传入。 */
data class IsoRing(val points: List<ViewPoint>)

/** 空间用途：房间与通道的几何处理相同，分开只为后续给通道单独调墙高 / 明暗。 */
enum class IsoSpaceKind { ROOM, PASSAGE }

/** 一个空间：外轮廓 + 若干洞（庭院 / 天井），洞的边默认也算墙。 */
data class IsoSpace(
    val id: String,
    val outline: IsoRing,
    val holes: List<IsoRing> = emptyList(),
    val kind: IsoSpaceKind = IsoSpaceKind.ROOM,
)

/** 不在任何空间轮廓上的墙（隔断、围墙）；方向只用于定朝向档位。 */
data class IsoWall(val a: ViewPoint, val b: ViewPoint)

/** 一次预研的全部几何输入。空场景是合法输入（返回空帧）。 */
data class IsoScene(
    val spaces: List<IsoSpace> = emptyList(),
    val walls: List<IsoWall> = emptyList(),
)

/** 渲染档位：按弱盒子能力逐级关掉东西，几何口径见 [IsoMesher]。 */
enum class IsoQuality {
    /** 地面 + 墙立面 + 墙顶 + 假投影 */
    HIGH,

    /** 地面 + 墙立面 + 墙顶 */
    MEDIUM,

    /** 只画地面（退回平面 2D） */
    LOW,
}

/** 造型参数：墙高、墙厚、档位与是否切开近侧墙。改这些才需要重新预计算，平移缩放不用。 */
data class IsoStyle(
    val wallHeight: Double = 40.0,
    val wallThickness: Double = 6.0,
    val quality: IsoQuality = IsoQuality.MEDIUM,
    /**
     * 切掉朝向镜头一侧的墙（房间南墙、庭院南墙）。不切时近墙会挡住身后一大块地面；
     * 预研默认保留全部墙以便校验朝向，正式出图建议打开。
     */
    val cutaway: Boolean = false,
)

/** 墙的外法向所属方位（底图像素坐标，+y 朝屏幕下方 = 南）。 */
enum class IsoFacing { NORTH, EAST, SOUTH, WEST }

/**
 * 明暗档位 token：只给档位，不给颜色。渲染器把它映射到墨白主题的几档面阶；
 * 约定南向最亮、东 / 西向居中、北向最暗（光从南侧来），只用于让相邻墙面分得开。
 */
enum class IsoShade { FLOOR, SHADOW, TOP, FACE_LIT, FACE_MID, FACE_SHADE }

/** 一条绘制指令画的是什么。 */
enum class IsoSurface { FLOOR, WALL_FACE, WALL_TOP, WALL_SHADOW }

/** 画家算法的两大层：地面永远先画，墙永远后画。 */
enum class IsoLayer { GROUND, WALL }

/** 世界坐标顶点：x / y 是底图像素，z 是离地高度（底图像素）。 */
data class IsoVertex(val x: Double, val y: Double, val z: Double = 0.0)

/** 屏幕坐标下的一条绘制指令；[holes] 用 even-odd 填充（庭院的洞）。 */
data class IsoDrawCommand(
    val layer: IsoLayer,
    val surface: IsoSurface,
    val shade: IsoShade,
    val facing: IsoFacing?,
    val points: List<ViewPoint>,
    val holes: List<List<ViewPoint>> = emptyList(),
    /** 画家排序键：地面接触点离视点由远到近（越小越远、越先画）。 */
    val depth: Double,
    val sourceId: String?,
)

/** 记录了顶点数的场景统计，微基准与报告直接引用。 */
data class IsoStats(
    val spaces: Int,
    val walls: Int,
    val floorCommands: Int,
    val wallCommands: Int,
    val commands: Int,
    val vertices: Int,
)

/** 一帧画完所需的全部指令（已按远→近排好）。 */
data class IsoFrame(val commands: List<IsoDrawCommand>, val stats: IsoStats) {
    /**
     * 平移 / 缩放只做屏幕坐标仿射变换：不重新投影世界坐标，也不重新排序。
     * 返回的新帧与用新相机重新 [IsoProjector.frame] 的结果在浮点误差内一致。
     */
    fun transformed(scale: Double, dx: Double, dy: Double): IsoFrame {
        if (commands.isEmpty()) return this
        fun p(v: ViewPoint) = ViewPoint(v.x * scale + dx, v.y * scale + dy)
        return copy(
            commands = commands.map { c ->
                c.copy(
                    points = c.points.map(::p),
                    holes = c.holes.map { ring -> ring.map(::p) },
                )
            },
        )
    }
}

/**
 * 预计算后的场景：世界坐标的多边形 + 固定绘制顺序。
 * 只在换内容 / 换墙高 / 换档位时重算；换相机（平移、缩放、俯视角）只走 [IsoProjector.frame]。
 */
class IsoPrepared internal constructor(
    internal val solids: List<IsoSolid>,
    val stats: IsoStats,
)

/** 内部世界坐标实体；[sub] 决定同一深度内先立面后墙顶。 */
internal data class IsoSolid(
    val layer: IsoLayer,
    val surface: IsoSurface,
    val shade: IsoShade,
    val facing: IsoFacing?,
    val depth: Double,
    val sub: Int,
    val tie: String,
    val vertices: List<IsoVertex>,
    val holes: List<List<IsoVertex>> = emptyList(),
    val sourceId: String?,
)
