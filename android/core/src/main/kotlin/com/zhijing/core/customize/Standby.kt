package com.zhijing.core.customize

import com.zhijing.core.generated.pkg.PackageBrand
import com.zhijing.core.generated.pkg.PackageLogo
import com.zhijing.core.generated.pkg.PackageMediaRefRole
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackageStandbyItem
import com.zhijing.core.generated.pkg.PackageStandbyItemKind
import com.zhijing.core.generated.pkg.PackageStandbyItemTransition
import com.zhijing.core.generated.pkg.PackageTerminalConfig
import com.zhijing.core.generated.pkg.PackageText
import java.time.Instant
import java.time.ZoneId

/**
 * 待机播放的一页（终端体验设计 §12.4）。文件都是包内相对路径，由调用方换成本地文件。
 * [durationMs]：图片与点位亮点停留多久；视频播完换下一个，这里是上限（null = 放完为止）。
 */
sealed interface StandbySlide {
    val durationMs: Long?
    val fade: Boolean

    data class Image(val file: String, override val durationMs: Long, override val fade: Boolean) : StandbySlide

    data class Video(val file: String, val posterFile: String?, override val durationMs: Long?, override val fade: Boolean) : StandbySlide

    /** 点位亮点：封面图 + 点位名字（名字按游客语言由界面取） */
    data class Poi(val poiId: String, val coverFile: String, override val durationMs: Long, override val fade: Boolean) : StandbySlide
}

/** 按时段换的一组：[from, to)，from > to 跨午夜；[weekdays] 空 = 每天（1 = 周一 … 7 = 周日） */
data class StandbyPeriod(val from: String, val to: String, val weekdays: Set<Int>, val slides: List<StandbySlide>)

/**
 * 待机播放计划：无操作 [idleSeconds] 秒（从最后一次触摸算）进入；[caption] 为底部说明文字（null = 界面显示项目名）。
 */
data class StandbyPlan(
    val idleSeconds: Int,
    val caption: String?,
    val slides: List<StandbySlide>,
    val periods: List<StandbyPeriod>,
    val timeZone: String,
) {
    /**
     * 此刻该放哪一组：按项目时区本地时刻，第一个命中（时段 + 星期）的时段生效；跨午夜时段在午夜后那段按前一天的星期算。
     * 都不命中、或命中的那组没有能放的，就放默认那组（可能为空，调用方退回地图漂移屏保）。
     */
    fun slidesAt(epochMs: Long): List<StandbySlide> {
        val zone = runCatching { ZoneId.of(timeZone) }.getOrDefault(ZoneId.of("UTC"))
        val t = Instant.ofEpochMilli(epochMs).atZone(zone)
        val minute = t.hour * 60 + t.minute
        val today = t.dayOfWeek.value
        val yesterday = if (today == 1) 7 else today - 1
        for (p in periods) {
            val f = Standbys.minutes(p.from)
            val to = Standbys.minutes(p.to)
            if (f == to) continue
            val day = when {
                f < to -> if (minute in f until to) today else null
                minute >= f -> today
                minute < to -> yesterday
                else -> null
            } ?: continue
            if (p.weekdays.isNotEmpty() && day !in p.weekdays) continue
            if (p.slides.isNotEmpty()) return p.slides
        }
        return slides
    }
}

object Standbys {
    const val DEFAULT_IDLE_SECONDS = 90
    const val DEFAULT_SLIDE_MS = 8_000L
    private const val MIN_SLIDE_MS = 3_000L
    private const val MAX_SLIDE_MS = 600_000L
    private val HHMM = Regex("^([01][0-9]|2[0-3]):[0-5][0-9]$")

    internal fun minutes(hhmm: String) = hhmm.substring(0, 2).toInt() * 60 + hhmm.substring(3, 5).toInt()

    /** 设备层有 terminal 就整体用它（与 [TerminalCustomizations.pick] 一致） */
    fun of(
        manifest: com.zhijing.core.generated.pkg.PackageManifest,
        device: com.zhijing.core.generated.pkg.PackageDevice?,
        pois: List<PackagePoi>,
        exists: (String) -> Boolean,
    ): StandbyPlan? = from(TerminalCustomizations.pick(manifest, device), pois, manifest.timeZone, exists)

    /**
     * 规整待机播放：缺文件（[exists] 为 false）或点位不在包里 / 没有封面的项跳过；停留秒数不在 3–600 秒时回落 8 秒；
     * 说明文字先取待机的，再取屏保的；默认组与各时段都一项放不了时返回 null（退回地图漂移屏保）。
     */
    fun from(t: PackageTerminalConfig, pois: List<PackagePoi>, timeZone: String, exists: (String) -> Boolean): StandbyPlan? {
        val s = t.standby ?: return null
        val byId = pois.associateBy { it.id }
        fun slides(items: List<PackageStandbyItem>) = items.mapNotNull { slide(it, byId, exists) }
        val periods = s.periods
            .filter { HHMM.matches(it.from) && HHMM.matches(it.to) && it.from != it.to }
            .map { p -> StandbyPeriod(p.from, p.to, p.weekdays.filter { it in 1L..7L }.map { it.toInt() }.toSet(), slides(p.items)) }
            .filter { it.slides.isNotEmpty() }
        val defaults = slides(s.items)
        if (defaults.isEmpty() && periods.isEmpty()) return null
        val idle = if (s.idleSeconds in 10L..3600L) s.idleSeconds.toInt() else DEFAULT_IDLE_SECONDS
        val caption = s.caption?.takeIf { it.isNotBlank() } ?: t.attractCaption?.takeIf { it.isNotBlank() }
        return StandbyPlan(idle, caption, defaults, periods, timeZone)
    }

    private fun stay(ms: Long?): Long = if (ms != null && ms in MIN_SLIDE_MS..MAX_SLIDE_MS) ms else DEFAULT_SLIDE_MS

    private fun slide(i: PackageStandbyItem, pois: Map<String, PackagePoi>, exists: (String) -> Boolean): StandbySlide? {
        val fade = i.transition == PackageStandbyItemTransition.FADE
        return when (i.kind) {
            PackageStandbyItemKind.IMAGE -> i.file?.takeIf(exists)?.let { StandbySlide.Image(it, stay(i.durationMs), fade) }
            PackageStandbyItemKind.VIDEO -> i.file?.takeIf(exists)?.let {
                val cap = i.durationMs?.takeIf { d -> d in MIN_SLIDE_MS..MAX_SLIDE_MS }
                StandbySlide.Video(it, i.posterFile?.takeIf(exists), cap, fade)
            }
            PackageStandbyItemKind.POI -> {
                val poi = i.poiId?.let(pois::get) ?: return null
                val cover = (poi.images.filter { it.role == PackageMediaRefRole.COVER } + poi.images)
                    .map { it.file }
                    .firstOrNull(exists) ?: return null
                StandbySlide.Poi(poi.id, cover, stay(i.durationMs), fade)
            }
        }
    }
}

/** 项目品牌（清单 brand）的取用规则 */
object Brands {
    /**
     * 挑一种 Logo：深色主题用深底版、浅色用浅底版，缺了退另一种底色；[square] 选方版，同形都缺时退另一形。
     * 品牌没设或一种都没有返回 null。
     */
    fun logoFor(brand: PackageBrand?, dark: Boolean, square: Boolean = false): PackageLogo? {
        val l = brand?.logos ?: return null
        val horizontal = if (dark) listOf(l.horizontalDark, l.horizontalLight) else listOf(l.horizontalLight, l.horizontalDark)
        val sq = if (dark) listOf(l.squareDark, l.squareLight) else listOf(l.squareLight, l.squareDark)
        return (if (square) sq + horizontal else horizontal + sq).firstNotNullOfOrNull { it }
    }

    /** 欢迎语：按语言回退链 [chain]（请求语种在前）取第一段非空；都没有时取任意一段非空；没设返回 null */
    fun welcome(brand: PackageBrand?, chain: List<String>): String? {
        val texts: List<PackageText> = brand?.welcome?.filter { it.text.isNotBlank() } ?: return null
        for (lang in chain) texts.firstOrNull { it.lang == lang }?.let { return it.text }
        return texts.firstOrNull()?.text
    }
}
