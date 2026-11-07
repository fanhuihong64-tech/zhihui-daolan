// 由 @zhijing/contract 的 package.* 生成（在 web/ 下运行 pnpm gen），勿手改。
@file:Suppress("unused")

package com.zhijing.core.generated.pkg

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/** 屏保：底图慢漂移 / 静止 */
@Serializable
enum class PackageAttractMode {
    @SerialName("drift")
    DRIFT,
    @SerialName("still")
    STILL,
}

/** 底图引用与缩放范围 */
@Serializable
data class PackageBasemap(
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val file: String,
    /** SHA-256（小写十六进制） */
    val sha256: String,
    val width: Long,
    val height: Long,
    val maxLevel: Long,
    val zoomOffset: Long,
    val tileSize: Long,
    val minZoom: Double,
    val maxZoom: Double,
)

/** 首页分类按钮 */
@Serializable
data class PackageCategory(
    val key: String,
    val iconKey: String,
    val names: List<PackageText>,
    val poiIconKeys: List<String>,
)

/** delta.json（差分包） */
@Serializable
data class PackageDelta(
    val format: String,
    val formatVersion: Long,
    val projectId: String,
    /** SHA-256（小写十六进制） */
    val baseContentHash: String,
    /** SHA-256（小写十六进制） */
    val targetContentHash: String,
    val added: List<PackageFile>,
    val removed: List<String>,
)

/** device.json（设备专属） */
@Serializable
data class PackageDevice(
    val deviceId: String? = null,
    val slotName: String? = null,
    val hereSpaceId: String? = null,
    val hereX: Double? = null,
    val hereY: Double? = null,
    val headingDeg: Double? = null,
    val diagonalInches: Double? = null,
    val bottomHeightMm: Long? = null,
)

/** 最远可见档 */
@Serializable
enum class PackageDisplayLevel {
    @SerialName("far")
    FAR,
    @SerialName("mid")
    MID,
    @SerialName("near")
    NEAR,
}

/** 包内文件 */
@Serializable
data class PackageFile(
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val path: String,
    /** SHA-256（小写十六进制） */
    val sha256: String,
    val size: Long,
    val role: PackageFileRole,
)

/** 包内文件用途 */
@Serializable
enum class PackageFileRole {
    @SerialName("spaces")
    SPACES,
    @SerialName("pois")
    POIS,
    @SerialName("routes")
    ROUTES,
    @SerialName("device")
    DEVICE,
    @SerialName("basemap")
    BASEMAP,
    @SerialName("image")
    IMAGE,
    @SerialName("audio")
    AUDIO,
    @SerialName("video")
    VIDEO,
}

/** 配准 */
@Serializable
data class PackageGeoref(
    val a: Double,
    val b: Double,
    val c: Double,
    val d: Double,
    val e: Double,
    val f: Double,
    val originLng: Double,
    val originLat: Double,
    val metersPerPixel: Double,
)

/** 布局模板：地图为主 / 大按钮 / 列表为主 */
@Serializable
enum class PackageLayoutTemplate {
    @SerialName("map")
    MAP,
    @SerialName("large")
    LARGE,
    @SerialName("list")
    LIST,
}

/** 内容包清单 */
@Serializable
data class PackageManifest(
    val format: String,
    val formatVersion: Long,
    val projectId: String,
    val projectNames: List<PackageText>,
    val releaseSeq: Long,
    /** SHA-256（小写十六进制） */
    val contentHash: String,
    /** ISO 8601 UTC */
    val generatedAt: String,
    val keyId: String,
    val languages: List<String>,
    /** 语种（BCP 47，如 zh-Hans、en、ja、ko） */
    val defaultLanguage: String,
    val fallbackLanguages: List<String>,
    val timeZone: String,
    val terminal: PackageTerminalConfig,
    val files: List<PackageFile>,
)

/** 音频 / 图片 / 视频引用（哈希寻址） */
@Serializable
data class PackageMediaRef(
    val lang: String? = null,
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val file: String,
    /** SHA-256（小写十六进制） */
    val sha256: String,
    val durationMs: Long? = null,
)

/** 首页模块开关 */
@Serializable
data class PackageModules(
    val search: Boolean,
    val categories: Boolean,
    val nearby: Boolean,
    val routes: Boolean,
    val time: Boolean,
    val weather: Boolean,
    val notices: Boolean,
)

/** 点位 */
@Serializable
data class PackagePoi(
    val id: String,
    val spaceId: String,
    val code: String? = null,
    val iconKey: String,
    val x: Double,
    val y: Double,
    val displayLevel: PackageDisplayLevel,
    val labelPrinted: Boolean,
    val texts: List<PackagePoiText>,
    val aliases: List<String>,
    val searchKeys: List<String>,
    val openHours: List<PackageText>,
    val images: List<PackageMediaRef>,
    val audio: List<PackageMediaRef>,
)

/** 点位在一种语言下的文本 */
@Serializable
data class PackagePoiText(
    /** 语种（BCP 47，如 zh-Hans、en、ja、ko） */
    val lang: String,
    val title: String,
    val summary: String? = null,
    val body: String? = null,
)

/** pois.json */
@Serializable
data class PackagePois(
    val pois: List<PackagePoi>,
)

/** 路网边（v1 预留） */
@Serializable
data class PackageRouteEdge(
    val id: String,
    val from: String,
    val to: String,
    val path: List<Double>,
    val lengthMeters: Double? = null,
    val accessible: Boolean,
)

/** 路网节点（v1 预留） */
@Serializable
data class PackageRouteNode(
    val id: String,
    val spaceId: String,
    val x: Double,
    val y: Double,
)

/** routes.json（v1 预留，M2 I3 后填） */
@Serializable
data class PackageRoutes(
    val nodes: List<PackageRouteNode>,
    val edges: List<PackageRouteEdge>,
)

/** 空间 */
@Serializable
data class PackageSpace(
    val id: String,
    val names: List<PackageText>,
    val basemap: PackageBasemap,
    val georef: PackageGeoref? = null,
)

/** spaces.json */
@Serializable
data class PackageSpaces(
    val spaces: List<PackageSpace>,
)

/** 终端定制（主题、布局、模块、屏保、闲置） */
@Serializable
data class PackageTerminalConfig(
    val theme: PackageThemeMode,
    val brandColor: String? = null,
    val layoutPortrait: PackageLayoutTemplate,
    val layoutLandscape: PackageLayoutTemplate,
    val modules: PackageModules,
    val categories: List<PackageCategory>,
    val attractMode: PackageAttractMode,
    val attractDriftMs: Long,
    val idleHomeSeconds: Long,
    val idleAttractSeconds: Long,
)

/** 一段多语言短文本 */
@Serializable
data class PackageText(
    /** 语种（BCP 47，如 zh-Hans、en、ja、ko） */
    val lang: String,
    val text: String,
)

/** 主题 */
@Serializable
enum class PackageThemeMode {
    @SerialName("dark")
    DARK,
    @SerialName("light")
    LIGHT,
}
