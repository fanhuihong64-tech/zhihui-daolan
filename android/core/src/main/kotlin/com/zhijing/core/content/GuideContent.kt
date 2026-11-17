package com.zhijing.core.content

import com.zhijing.core.customize.Brands
import com.zhijing.core.customize.TerminalCustomization
import com.zhijing.core.customize.TerminalCustomizations
import com.zhijing.core.generated.pkg.PackageBasemap
import com.zhijing.core.generated.pkg.PackageCategory
import com.zhijing.core.generated.pkg.PackageDeviceOrientation
import com.zhijing.core.generated.pkg.PackageDeviceRoute
import com.zhijing.core.generated.pkg.PackageGeoref
import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackageNotice
import com.zhijing.core.generated.pkg.PackagePhrase
import com.zhijing.core.generated.pkg.PackagePhrasebook
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackageSpace
import com.zhijing.core.generated.pkg.PackageText
import java.io.File
import java.util.Locale
import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.sinh
import kotlin.math.tan

/**
 * 底图坐标（M2 实施计划 §3.1），照抄 web/packages/core/src/basemap.ts：
 * 底图第 0 级放在墨卡托第 zoomOffset 级，左上角钉在 (0°, 0°)，向东向南展开；像素 ↔ 伪经纬度精确互逆。
 */
object BasemapProjection {
    const val TILE_SIZE = 512

    private fun worldSize(b: PackageBasemap) = TILE_SIZE * 2.0.pow((b.zoomOffset + b.maxLevel).toDouble())

    fun pixelToPseudo(b: PackageBasemap, x: Double, y: Double): Pair<Double, Double> = pixelToPseudo(worldSize(b), x, y)

    fun pixelToPseudo(worldSize: Double, x: Double, y: Double): Pair<Double, Double> {
        val wx = worldSize / 2 + x
        val wy = worldSize / 2 + y
        val lng = wx / worldSize * 360 - 180
        val lat = atan(sinh(PI * (1 - 2 * wy / worldSize))) * 180 / PI
        return lng to lat
    }

    fun pseudoToPixel(b: PackageBasemap, lng: Double, lat: Double): Pair<Double, Double> {
        val size = worldSize(b)
        val wx = (lng + 180) / 360 * size
        val rad = lat * PI / 180
        val wy = (1 - ln(tan(rad) + 1 / cos(rad)) / PI) / 2 * size
        return (wx - size / 2) to (wy - size / 2)
    }

    /** 底图第 level 级的瓦片 (tx, ty) → 墨卡托 z/x/y */
    fun tileZxy(b: PackageBasemap, level: Int, tx: Int, ty: Int): Triple<Int, Int, Int> {
        val z = b.zoomOffset.toInt() + level
        val half = 1 shl (z - 1)
        return Triple(z, half + tx, half + ty)
    }

    /** MapLibre 缩放级 ↔ 每底图像素对应的 dp 数（MapLibre 的世界宽 = 512·2^z dp） */
    fun scaleForZoom(b: PackageBasemap, zoom: Double): Double = 2.0.pow(zoom - (b.zoomOffset + b.maxLevel))
}

/** 取到的文本与它实际的语种（回退时与请求语种不同） */
data class Localized(val text: String, val lang: String) {
    fun isFallbackFor(requested: String) = lang != requested
}

/** 搜索命中：点位 + 匹配到的标题区间（高亮用，可为空） */
data class SearchHit(val poi: PackagePoi, val title: Localized, val highlight: IntRange?, val score: Int)

/** 讲解音频：本地文件 + 实际语种（回退时 [fallback] 为真，界面标注「本条暂无韩文讲解」） */
data class GuideAudio(val file: File, val ref: PackageMediaRef, val lang: String, val fallback: Boolean) {
    val durationMs: Long? get() = ref.durationMs
}

/** 点位图片：主图与列表小图（没有小图时用主图） */
data class GuideImage(val file: File, val thumb: File, val ref: PackageMediaRef)

/** 离「您在这里」的远近（底图像素；有配准时附带米） */
/**
 * 附近的一个点位：[pixels] / [meters] 是排序用的距离（有预计算路线时为步行路线长度，否则为底图直线）；
 * [byRoute] 为真表示按路线算的，[minutes] 为步行分钟（只有按路线且有尺度时才有）。
 */
data class Nearby(
    val poi: PackagePoi,
    val pixels: Double,
    val meters: Double?,
    val byRoute: Boolean = false,
    val minutes: Long? = null,
)

/**
 * 终端读内容的入口：一个已校验的内容版本 + 语种回退、分类、搜索、附近。
 *
 * 一个内容版本可以带多个空间（楼层 / 馆区）。实例代表「其中一个空间」：[spaceId] 不传时取本设备位所在空间
 * （「您在这里」或设备位挂的路网节点所在的那一个），都没有时取第一个；[inSpace] 换到另一个空间，
 * 包级的东西（语种、定制、公告、常用语、图标）不变。地图、附近、路网、导航都只认当前空间；
 * 列表与搜索另外能看到别的空间的点位（[elsewhere]、[poi]），点了由界面切过去。
 */
class GuideContent(val pkg: LoadedPackage, spaceId: String? = null) {
    val manifest = pkg.manifest

    /** 全部空间（spaces.json 顺序，切换条按这个顺序排） */
    val spaces: List<PackageSpace> = pkg.spaces.spaces

    /** 本设备位所在空间：设备层标了「您在这里」的空间，否则设备位挂的路网节点所在的空间，否则第一个 */
    val defaultSpaceId: String = defaultSpaceId(pkg)

    /** 当前空间 */
    val space: PackageSpace = spaces.firstOrNull { it.id == spaceId }
        ?: spaces.firstOrNull { it.id == defaultSpaceId }
        ?: spaces.first()

    /** 多于一个空间才出切换控件（单空间时界面与以前完全一样） */
    val multiSpace: Boolean get() = spaces.size > 1

    /** 换到另一个空间（同一个包）；空间不存在时回到默认空间 */
    fun inSpace(id: String): GuideContent = if (id == space.id) this else GuideContent(pkg, id)

    /** 文档里写的空间名（按语种回退链）；没写时用 id，界面切换条只放前两个字 */
    fun spaceName(space: PackageSpace, lang: String): String =
        pick(space.names, lang)?.text?.takeIf { it.isNotBlank() } ?: space.id

    /** 包里全部空间的点位（跨空间列表 / 搜索 / 按 id 找点位） */
    val allPois: List<PackagePoi> = pkg.pois.pois

    /** 按 id 找点位（可以不是当前空间；界面据此切空间再选中） */
    fun poi(id: String): PackagePoi? = allPois.firstOrNull { it.id == id }

    /** 其他空间里当前分类的点位（列表排在当前空间之后；地图上不画） */
    fun elsewhere(categoryKey: String? = null): List<PackagePoi> =
        allPois.filter { it.spaceId != space.id && inCategory(it, categoryKey) }

    val basemap: PackageBasemap = space.basemap
    val basemapFile: File = pkg.file(basemap.file)
    val georef: PackageGeoref? = space.georef
    val pois: List<PackagePoi> = pkg.pois.pois.filter { it.spaceId == space.id }
    /** 终端定制（设备层有 terminal 就整体用它，否则用清单的；缺字段已回落平台默认） */
    val custom: TerminalCustomization = TerminalCustomizations.of(manifest, pkg.device)
    val categories: List<PackageCategory> = custom.categories

    /**
     * 项目自定义点位图标：图标位 → 终端位图（PNG）。没上传、没转成位图或文件不在的图标位不在表里，界面用内置图标；
     * 旧包没有 icons 字段时为空表。
     */
    val customIcons: Map<String, File> by lazy {
        runCatching { PoiIcons.rasterFiles(pkg.pois.icons, manifest.files, pkg::file) }.getOrDefault(emptyMap())
    }

    /** 某个图标位的自定义图标文件；没有时为 null（用内置图标） */
    fun customIcon(iconKey: String): File? = customIcons[iconKey]

    /** 终端界面可选语言（定制的可选语言，只含项目已启用的；没定制时 = 项目语种） */
    val languages: List<String> = custom.languages

    /** 内容的默认语种（回退链的终点）；界面开机 / 闲置回首页时的语言见 [uiDefaultLanguage] */
    val defaultLanguage: String = manifest.defaultLanguage

    /** 界面默认语言（定制的默认语言；没定制时 = 项目默认语种） */
    val uiDefaultLanguage: String = custom.defaultLanguage

    /** 「您在这里」（只认本空间；设备层没标空间时算在默认空间；未设定返回 null，不显示朱砂标记） */
    val here: Pair<Double, Double>? = pkg.device?.let { d ->
        val x = d.hereX
        val y = d.hereY
        val sameSpace = d.hereSpaceId?.let { it == space.id } ?: (space.id == defaultSpaceId)
        if (x != null && y != null && sameSpace) x to y else null
    }

    /** 路网（v1.2 routes.json，本空间）；v1.0 / v1.1 包为空 */
    private val routeData = RouteGraph.fromPackage(pkg.routes, space.id)
    val routes: RouteGraph = routeData.first
    val routeNetwork = routeData.second
    val hasRoutes: Boolean get() = !routes.isEmpty

    /** 路网有尺度（每条路段都有米数）：才显示米数与步行时间；否则只给路线与相对长短（不编数据） */
    val routeMetric: Boolean = RoutePlanner.isMetric(routes)

    /**
     * 导航起点：设备层的设备位挂在路网上就用它；否则取离「您在这里」最近的路网节点（不超过底图长边 2.5%、至少 60 像素，
     * 与后台智能挂接的阈值一致）；都没有返回 null（界面说明「这台屏还没接到路网上」）。
     */
    fun routeStart(): RouteEndpoint? {
        pkg.device?.slotId?.let { slot -> if (routes.nodes.any { it.slotId == slot }) return RouteEndpoint.Slot(slot) }
        val (hx, hy) = here ?: return null
        val limit = maxOf(60.0, maxOf(basemap.width, basemap.height) * 0.025)
        return RoutePlanner.nearestNode(routes, hx, hy, limit)?.let { RouteEndpoint.Node(it.id) }
    }

    /** v1.4 设备层预计算的「这台设备到每个点位」的路线；旧包为空 */
    val precomputed: Map<String, PackageDeviceRoute> = PrecomputedRoutes.index(pkg.device?.routes)

    /** 这台设备到点位的预计算路线（到得了才返回） */
    fun precomputedRoute(poi: PackagePoi): PackageDeviceRoute? = precomputed[poi.id]?.takeIf { it.reachable }

    /**
     * 点位是否能导航（「到这去」按钮可用）：挂在路网上，或发布时已算出从这台设备过去的路线
     * （没挂接的点位按垂足吸附到最近的路）。
     */
    fun onNetwork(poi: PackagePoi): Boolean =
        (routes.nodes.any { it.poiId == poi.id } && routes.edges.isNotEmpty()) || precomputedRoute(poi) != null

    /**
     * 单个目的地、普通路线：直接用发布时预计算的路线（与后台「路线检查」看到的一致）。
     * 无障碍、按「最短」不避台阶、给了当地时间且路网有通行时段的，返回 null 交给本地 A*。
     */
    fun precomputedPlan(poi: PackagePoi, at: String? = null): RoutePlan.Reachable? {
        val route = precomputedRoute(poi) ?: return null
        if (at != null && routes.edges.any { it.openFrom != null }) return null
        val start = routeStart() ?: RouteEndpoint.Node("here")
        return PrecomputedRoutes.toPlan(route, start, routeNetwork?.walkSpeed ?: RoutePlanner.DEFAULT_WALK_SPEED)
    }

    /**
     * 规划：从「您在这里」到一个或多个点位。[at] 为项目时区的当地时间 HH:mm（排除不在通行时段的路段）。
     * 没有起点时返回起点不在路网上的原因。
     */
    fun plan(stops: List<PackagePoi>, accessible: Boolean, optimizeOrder: Boolean = false, at: String? = null): RoutePlan {
        if (!accessible && stops.size == 1) precomputedPlan(stops[0], at)?.let { return it }
        val start = routeStart() ?: return RoutePlan.Unreachable(RoutePlan.Reason.START_NOT_ON_NETWORK, null, accessible)
        return RoutePlanner.plan(
            routes,
            start,
            stops.map { RouteEndpoint.Poi(it.id) },
            RouteOptions.of(routeNetwork, accessible, at),
            optimizeOrder,
        )
    }

    /** 回退链（v1.1 带逐语种回退）：请求语种 → 它的回退语种 → 清单回退链 → 默认语种；都没有时调用方取任何有的 */
    fun chain(lang: String): List<String> =
        ContentSelect.languageChain(defaultLanguage, manifest.fallbackLanguages, manifest.languageSettings, lang)

    /** 语种选择器上的自称（项目语言设置的 displayName；v1.0 包为 null，由界面兜底） */
    fun displayName(lang: String): String? = manifest.languageSettings?.firstOrNull { it.lang == lang }?.displayName

    /**
     * v1.5 公告：有设备层时用设备层里按本设备位预过滤好的 notices（字段缺省 = 没有作用到本机的公告，不回退全量）；
     * 没有设备层时回退包根 notices.json（全量）。旧包两者都没有时为空。解析不了只当没有公告，不影响导览。
     */
    val notices: List<PackageNotice> by lazy {
        val device = pkg.device
        if (device != null) {
            device.notices ?: emptyList()
        } else if (manifest.files.none { it.path == ContentFormat.NOTICES }) {
            emptyList()
        } else {
            runCatching { ContentFormat.parseNotices(pkg.file(ContentFormat.NOTICES).readBytes()).notices }
                .getOrDefault(emptyList())
        }
    }

    /** 内容包生成时间（时钟偏移守卫用）；清单里解析不出时为 null */
    val generatedAtMs: Long? by lazy { NoticeSelect.parseEpochMs(manifest.generatedAt) }

    /** 当前生效的公告选取（规则见 [NoticeSelect]）；时钟明显不对时 clockSkew 为真，调用方记一笔日志 */
    fun noticeSelection(nowMs: Long): NoticeSelect.Selection = NoticeSelect.select(notices, nowMs, generatedAtMs)

    /** 公告标题 / 正文按语种回退链取文字 */
    fun noticeTitle(notice: PackageNotice, lang: String): Localized? = pick(notice.titles, lang)
    fun noticeBody(notice: PackageNotice, lang: String): Localized? = pick(notice.bodies, lang)

    /**
     * v1.3 常用短语库（实时翻译的无模型降级）：包里没有 phrases.json（v1.2 及以前、或项目没有启用的短语）时为 null。
     * 文件已随整包验过哈希；万一解析不了也只是不显示短语，不影响导览。
     */
    val phrasebook: PackagePhrasebook? by lazy {
        if (manifest.files.none { it.path == ContentFormat.PHRASES }) {
            null
        } else {
            runCatching { ContentFormat.parsePhrasebook(pkg.file(ContentFormat.PHRASES).readBytes()) }.getOrNull()
        }
    }

    /** 短语文字：游客端传游客语种，给工作人员看传默认语种 */    fun phraseText(phrase: PackagePhrase, lang: String): PhraseSelect.PickedText? = PhraseSelect.pickText(chain(lang), phrase.texts, lang)

    /** 短语音频（跟着显示的文字语种走，不跨语种；同语种首选格式的文件不在时试另一种）；本地一个都没有时为 null */
    fun phraseAudio(phrase: PackagePhrase, lang: String): GuideAudio? {
        val shown = PhraseSelect.pickText(chain(lang), phrase.texts, lang) ?: return null
        val ref = NarrationSelect.ranked(phrase.audio.filter { it.lang == shown.lang }).firstOrNull(::isLocal) ?: return null
        return GuideAudio(pkg.file(ref.file), ref, shown.lang, shown.fallback)
    }

    /** 终端「对话」：按分类分组的短语，[direction] 决定列表用游客语种还是默认语种（见 [PhraseBoard]）；没有短语库时为空 */
    fun phraseSections(direction: PhraseBoard.Direction, visitorLang: String): List<PhraseBoard.Section> {
        val book = phrasebook ?: return emptyList()
        val lang = PhraseBoard.listLang(direction, visitorLang, defaultLanguage)
        return PhraseBoard.sections(book, chain(lang), lang)
    }

    /** 终端「对话」：点一条后显示与朗读的内容（音频只取本地在的文件） */
    fun phraseSpeak(phrase: PackagePhrase, direction: PhraseBoard.Direction, visitorLang: String): PhraseBoard.Spoken? {
        val speak = PhraseBoard.speakLang(direction, visitorLang, defaultLanguage)
        val list = PhraseBoard.listLang(direction, visitorLang, defaultLanguage)
        return PhraseBoard.speak(phrase, chain(speak), speak, chain(list), list, ::isLocal)
    }

    /** 包里引用的媒体文件在本地（离线可放）；被回收或损坏的当作没有 */
    fun isLocal(ref: PackageMediaRef): Boolean = pkg.file(ref.file).isFile

    /** 媒体在本地的文件 */
    fun localFile(ref: PackageMediaRef): File = pkg.file(ref.file)

    /** 屏幕方向（设备层）；没有设定或 auto 时为 null，跟随系统 */
    val orientation: PackageDeviceOrientation? = pkg.device?.orientation?.takeIf { it != PackageDeviceOrientation.AUTO }

    /** 设备位上填的屏幕对角线英寸与下沿离地高度（字号系数、低位操作带用；没填为 null） */
    val diagonalInches: Double? = pkg.device?.diagonalInches
    val bottomHeightMm: Long? = pkg.device?.bottomHeightMm

    /**
     * 地图身份：空间 + 底图文件哈希。新内容包只改了定制、点位或文字时它不变，导览宿主据此保留会话与相机、
     * 地图视图不重建（热更新）；换了底图才整体重来。
     */
    val mapKey: String = "${space.id}|${basemap.sha256}"

    /**
     * 屏保亮点轮播的点位：有图片的点位，远看级（far）在前，最多 [HIGHLIGHT_MAX] 个。
     * 后台还没有「亮点」字段，只用有图的点位，不编内容；一个都没有时屏保不轮播。
     */
    fun highlights(): List<PackagePoi> =
        pois.filter { it.images.isNotEmpty() }.sortedBy { it.displayLevel.ordinal }.take(HIGHLIGHT_MAX)

    /** 屏幕朝向（度，顺时针，0 = 底图上方）；只用于说明文字，地图不旋转 */
    val headingDeg: Double? = pkg.device?.headingDeg

    fun pick(texts: List<PackageText>, lang: String): Localized? {
        for (l in chain(lang)) texts.firstOrNull { it.lang == l && it.text.isNotBlank() }?.let { return Localized(it.text, it.lang) }
        return texts.firstOrNull { it.text.isNotBlank() }?.let { Localized(it.text, it.lang) }
    }

    fun title(poi: PackagePoi, lang: String): Localized {
        for (l in chain(lang)) poi.texts.firstOrNull { it.lang == l && it.title.isNotBlank() }?.let { return Localized(it.title, it.lang) }
        return poi.texts.firstOrNull { it.title.isNotBlank() }?.let { Localized(it.title, it.lang) } ?: Localized(poi.code ?: "", lang)
    }

    fun summary(poi: PackagePoi, lang: String): Localized? {
        for (l in chain(lang)) poi.texts.firstOrNull { it.lang == l && !it.summary.isNullOrBlank() }?.let { return Localized(it.summary!!, it.lang) }
        return null
    }

    fun body(poi: PackagePoi, lang: String): Localized? {
        for (l in chain(lang)) poi.texts.firstOrNull { it.lang == l && !it.body.isNullOrBlank() }?.let { return Localized(it.body!!, it.lang) }
        return null
    }

    /** 讲解稿（朗读文本，v1.1）；没有时为 null（音频按正文生成，界面不单独显示讲解稿） */
    fun script(poi: PackagePoi, lang: String): Localized? {
        for (l in chain(lang)) poi.texts.firstOrNull { it.lang == l && !it.script.isNullOrBlank() }?.let { return Localized(it.script!!, it.lang) }
        return null
    }

    /**
     * 讲解音频（[NarrationSelect]）：沿回退链到默认语种，终端取 opus、缺时 mp3；文件不在本地（被回收或损坏）的跳过，
     * 接着试同语种另一种格式、再试链上下一个语种。都没有为 null，详情页不出播放条。
     */
    fun audio(poi: PackagePoi, lang: String): GuideAudio? {
        val picked = NarrationSelect.pick(chain(lang), poi.audio, lang, ::isLocal) ?: return null
        return GuideAudio(pkg.file(picked.ref.file), picked.ref, picked.lang, picked.fallback)
    }

    /** 有没有任何语种的讲解音频（详情页决定是否留出播放条） */
    fun hasAudio(poi: PackagePoi): Boolean = poi.audio.isNotEmpty()

    /** 点位图片：封面在前；本地缺文件的跳过 */
    fun images(poi: PackagePoi): List<GuideImage> = poi.images.mapNotNull { ref ->
        val file = pkg.file(ref.file)
        if (!file.isFile) return@mapNotNull null
        val thumb = ref.thumbFile?.let(pkg::file)?.takeIf { it.isFile } ?: file
        GuideImage(file, thumb, ref)
    }

    fun projectName(lang: String): String = pick(manifest.projectNames, lang)?.text ?: ""

    /** 品牌欢迎语（清单 brand.welcome，按 [chain] 语言回退链取）；品牌没设或没写返回 null，界面留空不占位 */
    fun welcome(lang: String): String? = Brands.welcome(manifest.brand, chain(lang))

    /**
     * 品牌 Logo 的本地文件：深色主题取深底版、浅色取浅底版（缺了退另一种，规则见 [Brands.logoFor]）；
     * [topbar] 取顶栏尺寸版，否则取屏保大版。品牌没设或文件不在包里返回 null。
     */
    fun brandLogoFile(dark: Boolean, topbar: Boolean): File? {
        val logo = Brands.logoFor(manifest.brand, dark) ?: return null
        return pkg.file(if (topbar) logo.topbarFile else logo.screensaverFile).takeIf { it.isFile }
    }

    /**
     * 点位属于哪个首页分类：新包按点位类型 ID 精确匹配（poiTypeIds），
     * 老包没有 poiTypeIds 时仍按图标归组（旧行为）。
     */
    fun categoryOf(poi: PackagePoi): PackageCategory? {
        val typeId = poi.typeId
        if (typeId != null) {
            categories.firstOrNull { it.poiTypeIds?.contains(typeId) == true }?.let { return it }
        }
        return categories.firstOrNull { poi.iconKey in it.poiIconKeys }
    }

    /**
     * 类型名（v1.8 内容包 pois.json 的 types）：按当前语种的回退链取这个点位类型自己的名字，
     * 链上都没有时取中文；点位没挂类型、老包没有 types 或类型名全空时回落到分类名（旧行为）。
     */
    fun kindName(poi: PackagePoi, lang: String): String? {
        val type = poi.typeId?.let { id -> pkg.pois.types?.firstOrNull { it.id == id } }
        if (type != null) {
            for (l in chain(lang)) type.names.firstOrNull { it.lang == l && it.text.isNotBlank() }?.let { return it.text }
            type.names.firstOrNull {
                (it.lang == "zh-Hans" || it.lang == "zh-Hant" || it.lang == "zh") && it.text.isNotBlank()
            }?.let { return it.text }
        }
        return categoryOf(poi)?.let { pick(it.names, lang)?.text }
    }

    fun inCategory(poi: PackagePoi, key: String?): Boolean = key == null || categoryOf(poi)?.key == key

    /** 分类里的点位数（按整个包算：别的空间有这类点位时分类仍然可点） */
    fun countIn(key: String): Int = allPois.count { categoryOf(it)?.key == key }

    /** 每像素米数：只有配准过的底图才有，没有就不显示距离（不编数据） */
    fun metersBetween(x1: Double, y1: Double, x2: Double, y2: Double): Double? = georef?.let { hypot(x2 - x1, y2 - y1) * it.metersPerPixel }

    /**
     * 附近：有预计算路线（v1.4）时按步行路线长度排序（终端体验设计 §4.3），走得到的在前；
     * 没有时按离「您在这里」的底图直线距离。没设定「您在这里」时按底图中心。
     */
    fun nearby(categoryKey: String? = null): List<Nearby> {
        val (hx, hy) = here ?: (basemap.width / 2.0 to basemap.height / 2.0)
        return pois.filter { inCategory(it, categoryKey) }
            .map { poi ->
                val r = precomputedRoute(poi)
                if (r != null) {
                    Nearby(poi, PrecomputedRoutes.lengthPx(r), r.meters, byRoute = true, minutes = r.minutes)
                } else {
                    Nearby(poi, hypot(poi.x - hx, poi.y - hy), metersBetween(hx, hy, poi.x, poi.y))
                }
            }
            .sortedWith(compareBy<Nearby> { !it.byRoute && precomputed.isNotEmpty() }.thenBy { it.pixels })
    }

    /** 附近列表是否按步行路线排的（界面说明文字用） */
    val nearbyByRoute: Boolean get() = precomputed.values.any { it.reachable }

    /** 地图上相对「您在这里」的方位（底图方向，不是真北：手绘图不一定朝北），8 向 */
    fun mapDirection(poi: PackagePoi): Int? {
        val (hx, hy) = here ?: return null
        val dx = poi.x - hx
        val dy = poi.y - hy
        if (hypot(dx, dy) < 1) return null
        // 0 = 上，顺时针每 45° 一档
        val angle = (atan2(dx, -dy) * 180 / PI + 360) % 360
        return (((angle + 22.5) / 45).toInt()) % 8
    }

    /**
     * 本地搜索：名称（任一语种）、别名、打包时生成的全拼与首字母（searchKeys）。
     * 例：「LSLY」→ 烈士陵园；「ga」→ GATE A。结果按：标题前缀 > 标题包含 > 检索键前缀 > 检索键包含；
     * 同分时当前空间的点位在前（别的空间的点位也能搜到，点了界面切过去）。
     */
    fun search(query: String, lang: String, categoryKey: String? = null): List<SearchHit> {
        val q = normalize(query)
        if (q.isEmpty()) return emptyList()
        return allPois.filter { inCategory(it, categoryKey) }.mapNotNull { poi ->
            val title = title(poi, lang)
            val names = poi.texts.map { it.title } + poi.aliases
            val normTitle = normalize(title.text)
            val score = when {
                normTitle.startsWith(q) -> 0
                normTitle.contains(q) -> 1
                names.any { normalize(it).contains(q) } -> 2
                poi.searchKeys.any { it.startsWith(q) } -> 3
                poi.searchKeys.any { it.contains(q) } -> 4
                else -> return@mapNotNull null
            }
            SearchHit(poi, title, highlightRange(title.text, q, poi.searchKeys), score)
        }.sortedWith(
            compareBy<SearchHit> { it.score }
                .thenBy { it.poi.spaceId != space.id }
                .thenBy { it.title.text.length },
        )
    }

    companion object {
        const val HIGHLIGHT_MAX = 12

        /** 默认空间：设备层标了「您在这里」的空间 → 设备位挂的路网节点所在的空间 → 第一个空间 */
        fun defaultSpaceId(pkg: LoadedPackage): String {
            val spaces = pkg.spaces.spaces
            val here = pkg.device?.hereSpaceId
            if (here != null && spaces.any { it.id == here }) return here
            val slot = pkg.device?.slotId
            if (slot != null) {
                val node = pkg.routes.nodes.firstOrNull { it.slotId == slot }
                if (node != null && spaces.any { it.id == node.spaceId }) return node.spaceId
            }
            return spaces.first().id
        }

        fun normalize(s: String): String = s.lowercase(Locale.ROOT).filter { it.isLetterOrDigit() }

        /** 原标题里与查询对应的字符区间：直接包含时取那一段；中文按首字母命中时取对应的字 */
        fun highlightRange(title: String, q: String, keys: List<String>): IntRange? {
            val lower = title.lowercase(Locale.ROOT)
            // 去掉空格后匹配，再映射回原串下标
            val indexMap = lower.indices.filter { lower[it].isLetterOrDigit() }
            val compact = indexMap.map { lower[it] }.joinToString("")
            val at = compact.indexOf(q)
            if (at >= 0) return indexMap[at]..indexMap[at + q.length - 1]
            val cjk = title.filter { !it.isWhitespace() }
            val initials = keys.firstOrNull { it.length == cjk.length && it.contains(q) } ?: return null
            val start = initials.indexOf(q)
            val chars = title.indices.filter { !title[it].isWhitespace() }
            return chars[start]..chars[start + q.length - 1]
        }
    }
}
