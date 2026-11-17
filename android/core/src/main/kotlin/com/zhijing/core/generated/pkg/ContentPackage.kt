// 由 @zhijing/contract 的 package.* 生成（在 web/ 下运行 pnpm gen），勿手改。
@file:Suppress("unused")

package com.zhijing.core.generated.pkg

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/** 无障碍默认 */
@Serializable
data class PackageAccessibility(
    val largeText: Boolean,
    val voice: Boolean,
    val highContrast: Boolean,
    val reachBand: Boolean,
)

/** 现场求助（v1.6） */
@Serializable
data class PackageAssist(
    /** 急救电话，固定 120 */
    val emergencyPhone: String,
    /** 景区救援电话（后台项目设置）；没配为 null，终端只显示 120 */
    val rescuePhone: String? = null,
)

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

/** 项目品牌（Logo、品牌色、欢迎语） */
@Serializable
data class PackageBrand(
    val logos: PackageBrandLogos,
    val brandColor: String? = null,
    val welcome: List<PackageText>,
)

@Serializable
data class PackageBrandLogos(
    val horizontalLight: PackageLogo? = null,
    val horizontalDark: PackageLogo? = null,
    val squareLight: PackageLogo? = null,
    val squareDark: PackageLogo? = null,
)

/** 首页分类按钮 */
@Serializable
data class PackageCategory(
    /** 分类键：项目点位类型 ID，老包为六个平台默认键 */
    val key: String,
    val iconKey: String,
    val names: List<PackageText>,
    val poiIconKeys: List<String>,
    val poiTypeIds: List<String>? = null,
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

/** 差分包下载地址 */
@Serializable
data class PackageDeltaOffer(
    val url: String,
    val size: Long,
    /** SHA-256（小写十六进制） */
    val sha256: String,
    /** 差分基线：终端当前槽的内容哈希等于它才能用这个差分包 */
    val baseContentHash: String,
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
    val slotId: String? = null,
    val orientation: PackageDeviceOrientation? = null,
    val routes: List<PackageDeviceRoute>? = null,
    val routeOrigin: PackageDeviceRouteOrigin? = null,
    val notices: List<PackageNotice>? = null,
    val terminal: PackageTerminalConfig? = null,
)

/** 设备层引用（v1.1） */
@Serializable
data class PackageDeviceLayer(
    val slotId: String,
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val file: String,
    val deviceIds: List<String>,
    val deviceType: String? = null,
)

@Serializable
enum class PackageDeviceOrientation {
    @SerialName("portrait")
    PORTRAIT,
    @SerialName("landscape")
    LANDSCAPE,
    @SerialName("auto")
    AUTO,
}

/** 设备到一个点位的预计算路线（v1.4） */
@Serializable
data class PackageDeviceRoute(
    val poiId: String,
    val reachable: Boolean,
    val path: List<Double>,
    val meters: Double? = null,
    val minutes: Long? = null,
    val hasStairs: Boolean,
)

@Serializable
data class PackageDeviceRouteOrigin(
    val x: Double,
    val y: Double,
    val anchorNodeId: String? = null,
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

/** 包下载地址 */
@Serializable
data class PackageDownload(
    /** 限时签名下载地址（GET，支持 Range） */
    val url: String,
    /** 文件字节数 */
    val size: Long,
    /** 整个 zip 文件的 SHA-256，下载完先比对 */
    val sha256: String,
)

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

/** 空间 AI 向导 */
@Serializable
data class PackageGuide(
    val enabled: Boolean,
    val persona: String,
    val tone: PackageGuideTone,
    val offline: PackageGuideOffline,
)

@Serializable
enum class PackageGuideOffline {
    @SerialName("local")
    LOCAL,
    @SerialName("hide")
    HIDE,
}

@Serializable
enum class PackageGuideTone {
    @SerialName("warm")
    WARM,
    @SerialName("formal")
    FORMAL,
    @SerialName("lively")
    LIVELY,
}

/** 语种设置（v1.1） */
@Serializable
data class PackageLanguage(
    /** 语种（BCP 47，如 zh-Hans、en、ja、ko） */
    val lang: String,
    val displayName: String,
    val fallbackLang: String? = null,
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

/** 项目 Logo 一种 */
@Serializable
data class PackageLogo(
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val file: String,
    val width: Long,
    val height: Long,
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val topbarFile: String,
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val screensaverFile: String,
)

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
    val formatRevision: Long? = null,
    val languageSettings: List<PackageLanguage>? = null,
    val mediaTier: PackageMediaTier? = null,
    val deviceLayers: List<PackageDeviceLayer>? = null,
    val brand: PackageBrand? = null,
    val assist: PackageAssist? = null,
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
    val format: String? = null,
    val size: Long? = null,
    val width: Long? = null,
    val height: Long? = null,
    val role: PackageMediaRefRole? = null,
    val thumbFile: String? = null,
    val posterFile: String? = null,
    val id: String? = null,
)

@Serializable
enum class PackageMediaRefRole {
    @SerialName("cover")
    COVER,
    @SerialName("gallery")
    GALLERY,
    @SerialName("video")
    VIDEO,
}

/** 媒体档位 */
@Serializable
enum class PackageMediaTier {
    @SerialName("compact")
    COMPACT,
    @SerialName("standard")
    STANDARD,
    @SerialName("full")
    FULL,
}

/** 首页模块 */
@Serializable
enum class PackageModuleKey {
    @SerialName("search")
    SEARCH,
    @SerialName("categories")
    CATEGORIES,
    @SerialName("nearby")
    NEARBY,
    @SerialName("routes")
    ROUTES,
    @SerialName("time")
    TIME,
    @SerialName("weather")
    WEATHER,
    @SerialName("notices")
    NOTICES,
}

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

/** 公告（v1.5） */
@Serializable
data class PackageNotice(
    val id: String,
    val titles: List<PackageText>,
    val bodies: List<PackageText>,
    val level: PackageNoticeLevel,
    val startsAt: String,
    val endsAt: String? = null,
)

@Serializable
enum class PackageNoticeLevel {
    @SerialName("normal")
    NORMAL,
    @SerialName("important")
    IMPORTANT,
}

/** notices.json（公告，v1.5） */
@Serializable
data class PackageNotices(
    val notices: List<PackageNotice>,
)

/** 常用短语（v1.3） */
@Serializable
data class PackagePhrase(
    val id: String,
    val categoryKey: String,
    val intent: String,
    val texts: List<PackageText>,
    val audio: List<PackageMediaRef>,
)

/** 短语分类（v1.3，数组顺序即显示顺序） */
@Serializable
data class PackagePhraseCategory(
    val key: String,
    val names: List<PackageText>,
)

/** phrases.json（常用短语库，v1.3） */
@Serializable
data class PackagePhrasebook(
    val categories: List<PackagePhraseCategory>,
    val phrases: List<PackagePhrase>,
)

/** 点位播放顺序中的一项（v1.4） */
@Serializable
data class PackagePlaybackItem(
    val kind: PackagePlaybackItemKind,
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val file: String,
    val durationMs: Long? = null,
    val videoEnd: PackagePlaybackItemVideoEnd? = null,
    val muted: Boolean? = null,
    val captions: List<PackageText>? = null,
)

@Serializable
enum class PackagePlaybackItemKind {
    @SerialName("image")
    IMAGE,
    @SerialName("video")
    VIDEO,
}

@Serializable
enum class PackagePlaybackItemVideoEnd {
    @SerialName("next")
    NEXT,
    @SerialName("loop")
    LOOP,
}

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
    val tags: List<String>? = null,
    val closed: Boolean? = null,
    val closedReason: List<PackageText>? = null,
    val blocks: List<PackagePoiBlocksItem>? = null,
    val images: List<PackageMediaRef>,
    val audio: List<PackageMediaRef>,
    val videos: List<PackageMediaRef>? = null,
    val playback: PackagePoiPlayback? = null,
    val typeId: String? = null,
)

@Serializable
data class PackagePoiBlocksItem(
    val kind: PackagePoiBlocksItemKind,
    val mediaId: String? = null,
    val mediaIds: List<String>? = null,
)

@Serializable
enum class PackagePoiBlocksItemKind {
    @SerialName("text")
    TEXT,
    @SerialName("media")
    MEDIA,
    @SerialName("audio")
    AUDIO,
    @SerialName("gallery")
    GALLERY,
}

/** 项目自定义点位图标（v1.4） */
@Serializable
data class PackagePoiIcon(
    val iconKey: String,
    /** 包内相对路径（不能以 / 开头、不能含 ..） */
    val file: String,
    /** SHA-256（小写十六进制） */
    val sha256: String,
    val format: String,
    val size: Long,
    val rasterFile: String? = null,
    val rasterSha256: String? = null,
)

/** 点位图片视频播放编排（v1.4） */
@Serializable
data class PackagePoiPlayback(
    val advance: PackagePoiPlaybackAdvance,
    val imageMs: Long,
    val narration: PackagePoiPlaybackNarration,
    val items: List<PackagePlaybackItem>,
)

@Serializable
enum class PackagePoiPlaybackAdvance {
    @SerialName("auto")
    AUTO,
    @SerialName("manual")
    MANUAL,
}

@Serializable
enum class PackagePoiPlaybackNarration {
    @SerialName("pause_narration")
    PAUSE_NARRATION,
    @SerialName("mute_video")
    MUTE_VIDEO,
}

/** 点位在一种语言下的文本 */
@Serializable
data class PackagePoiText(
    /** 语种（BCP 47，如 zh-Hans、en、ja、ko） */
    val lang: String,
    val title: String,
    val summary: String? = null,
    val body: String? = null,
    val script: String? = null,
)

/** 点位类型（v1.8） */
@Serializable
data class PackagePoiType(
    val id: String,
    val iconKey: String? = null,
    val names: List<PackageText>,
)

/** pois.json */
@Serializable
data class PackagePois(
    val pois: List<PackagePoi>,
    val icons: List<PackagePoiIcon>? = null,
    val types: List<PackagePoiType>? = null,
)

/** 开关机计划（项目时区） */
@Serializable
data class PackagePower(
    val on: String,
    val off: String,
    val offWeekdays: List<Long>,
)

/** 路网路段 */
@Serializable
data class PackageRouteEdge(
    val id: String,
    val from: String,
    val to: String,
    val path: List<Double>,
    val lengthMeters: Double? = null,
    val accessible: Boolean,
    val kind: PackageRouteEdgeKind? = null,
    val oneway: Boolean? = null,
    val openHours: PackageRouteHours? = null,
)

/** 路段类型：步道 / 车行道 / 台阶 / 坡道 */
@Serializable
enum class PackageRouteEdgeKind {
    @SerialName("walkway")
    WALKWAY,
    @SerialName("road")
    ROAD,
    @SerialName("stairs")
    STAIRS,
    @SerialName("ramp")
    RAMP,
}

/** 通行时段（项目时区 HH:MM，可跨午夜） */
@Serializable
data class PackageRouteHours(
    val from: String,
    val to: String,
)

/** 一个空间的路网设置（v1.2） */
@Serializable
data class PackageRouteNetwork(
    val spaceId: String,
    val walkSpeed: Double,
    val accessibleSpeed: Double,
    val stairsPenalty: Double,
    val unit: PackageRouteNetworkUnit,
)

@Serializable
enum class PackageRouteNetworkUnit {
    @SerialName("m")
    M,
    @SerialName("px")
    PX,
}

/** 路网节点 */
@Serializable
data class PackageRouteNode(
    val id: String,
    val spaceId: String,
    val x: Double,
    val y: Double,
    val lng: Double? = null,
    val lat: Double? = null,
    val poiId: String? = null,
    val slotId: String? = null,
)

/** routes.json（路网，v1.2 起填写） */
@Serializable
data class PackageRoutes(
    val nodes: List<PackageRouteNode>,
    val edges: List<PackageRouteEdge>,
    val networks: List<PackageRouteNetwork>? = null,
)

/** 声音 */
@Serializable
data class PackageSound(
    val keySound: Boolean,
    val otherPercent: Long,
    val periods: List<PackageVolumePeriod>,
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

/** 待机播放（无人时轮播图片 / 视频 / 点位亮点，触摸回首页） */
@Serializable
data class PackageStandby(
    val idleSeconds: Long,
    val caption: String? = null,
    val items: List<PackageStandbyItem>,
    val periods: List<PackageStandbyPeriodsItem>,
)

/** 待机播放的一项 */
@Serializable
data class PackageStandbyItem(
    val kind: PackageStandbyItemKind,
    val mediaId: String? = null,
    val poiId: String? = null,
    val file: String? = null,
    val posterFile: String? = null,
    val durationMs: Long? = null,
    val transition: PackageStandbyItemTransition,
)

@Serializable
enum class PackageStandbyItemKind {
    @SerialName("image")
    IMAGE,
    @SerialName("video")
    VIDEO,
    @SerialName("poi")
    POI,
}

@Serializable
enum class PackageStandbyItemTransition {
    @SerialName("fade")
    FADE,
    @SerialName("none")
    NONE,
}

@Serializable
data class PackageStandbyPeriodsItem(
    val from: String,
    val to: String,
    val weekdays: List<Long>,
    val items: List<PackageStandbyItem>,
)

/** 切换时机 */
@Serializable
enum class PackageSwitchWhen {
    @SerialName("immediate")
    IMMEDIATE,
    @SerialName("idle")
    IDLE,
}

/** 同步阶段 */
@Serializable
enum class PackageSyncStage {
    @SerialName("downloading")
    DOWNLOADING,
    @SerialName("verifying")
    VERIFYING,
    @SerialName("waiting_idle")
    WAITING_IDLE,
    @SerialName("switching")
    SWITCHING,
}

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
    val themeSchedule: PackageThemeSchedule? = null,
    val fontScale: PackageTerminalConfigFontScale? = null,
    val moduleOrder: List<PackageModuleKey>? = null,
    val attractHighlights: Boolean? = null,
    val attractCarouselMs: Long? = null,
    val uiLanguages: List<String>? = null,
    /** 语种（BCP 47，如 zh-Hans、en、ja、ko） */
    val uiDefaultLanguage: String? = null,
    val accessibility: PackageAccessibility? = null,
    val sound: PackageSound? = null,
    val power: PackagePower? = null,
    val guide: PackageGuide? = null,
    val standby: PackageStandby? = null,
    val attractCaption: String? = null,
    val idleRecenterSeconds: Long? = null,
)

@Serializable
enum class PackageTerminalConfigFontScale {
    @SerialName("standard")
    STANDARD,
    @SerialName("large")
    LARGE,
    @SerialName("xlarge")
    XLARGE,
}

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

/** 按时段切换主题（项目时区） */
@Serializable
data class PackageThemeSchedule(
    val lightFrom: String,
    val darkFrom: String,
)

/** 时段音量 */
@Serializable
data class PackageVolumePeriod(
    val from: String,
    val to: String,
    val percent: Long,
)

/** 更新提示 */
@Serializable
data class UpdateContentNotice(
    val kind: UpdateContentNoticeKind,
    /** 给人看的内容版本号（如 ZJ1.1） */
    val versionLabel: String,
    /** 这台设备预计要下载的字节数（差分匹配时用差分大小，否则整包） */
    val estimatedBytes: Long,
    /** 提示条标题，默认「有新内容正在更新」 */
    val title: String,
    /** true 时终端不打扰游客，只在维护页显示（设备层小差分默认 quiet） */
    val quiet: Boolean,
)

/** 更新提示种类 */
@Serializable
enum class UpdateContentNoticeKind {
    @SerialName("content")
    CONTENT,
    @SerialName("customize")
    CUSTOMIZE,
    @SerialName("standby")
    STANDBY,
    @SerialName("settings")
    SETTINGS,
    @SerialName("device_layer")
    DEVICE_LAYER,
}

/** 更新内容 */
@Serializable
data class UpdateContentParams(
    val releaseId: String,
    val rolloutId: String,
    val releaseSeq: Long,
    /** 目标版本内容哈希；终端当前已是它则直接回执成功 */
    val contentHash: String,
    val full: PackageDownload,
    /** 相对仍在用的旧版本的差分包，按基线挑一个；都不匹配时下载完整包 */
    val deltas: List<PackageDeltaOffer>,
    val switchWhen: PackageSwitchWhen,
    /** 下载限速（字节/秒）；null 不限 */
    val maxBytesPerSecond: Long? = null,
    /** 内容包 v1.1 设备层：这台设备当前绑定的设备位（终端据此选用 devices/<slotId>.json）；null = 未绑定 */
    val slotId: String? = null,
    /** B3-5 可选：新 App 收到指令即显示「有新内容正在更新」；旧 App 忽略此字段，行为不变。缺失按 content、非 quiet 处理 */
    val notice: UpdateContentNotice? = null,
)

/** 更新进度 */
@Serializable
data class UpdateContentProgress(
    val stage: PackageSyncStage,
    val via: UpdateContentProgressVia,
    val bytes: Long,
    val total: Long,
)

@Serializable
enum class UpdateContentProgressVia {
    @SerialName("delta")
    DELTA,
    @SerialName("full")
    FULL,
}

/** 更新结果 */
@Serializable
data class UpdateContentResult(
    /** SHA-256（小写十六进制） */
    val contentHash: String,
    val releaseSeq: Long,
    /** none：本来就是这个版本 */
    val via: UpdateContentResultVia,
)

/** none：本来就是这个版本 */
@Serializable
enum class UpdateContentResultVia {
    @SerialName("delta")
    DELTA,
    @SerialName("full")
    FULL,
    @SerialName("none")
    NONE,
}
