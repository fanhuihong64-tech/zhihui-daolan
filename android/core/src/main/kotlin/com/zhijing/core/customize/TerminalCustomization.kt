package com.zhijing.core.customize

import com.zhijing.core.generated.pkg.PackageAttractMode
import com.zhijing.core.generated.pkg.PackageCategory
import com.zhijing.core.generated.pkg.PackageDevice
import com.zhijing.core.generated.pkg.PackageGuideOffline
import com.zhijing.core.generated.pkg.PackageGuideTone
import com.zhijing.core.generated.pkg.PackageLayoutTemplate
import com.zhijing.core.generated.pkg.PackageManifest
import com.zhijing.core.generated.pkg.PackageModuleKey
import com.zhijing.core.generated.pkg.PackageModules
import com.zhijing.core.generated.pkg.PackageTerminalConfig
import com.zhijing.core.generated.pkg.PackageTerminalConfigFontScale
import com.zhijing.core.generated.pkg.PackageThemeMode
import com.zhijing.core.generated.protocol.PowerScheduleRule
import com.zhijing.core.generated.protocol.SetPowerScheduleParams
import com.zhijing.core.map.MapViewport
import com.zhijing.core.power.PowerPlan
import com.zhijing.core.power.PowerRule
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt

/** 主题：固定深色 / 固定浅色 / 按时段切换 */
enum class ThemeMode { DARK, LIGHT, TIMED }

/** 此刻实际用的配色 */
enum class ThemeTone { DARK, LIGHT }

/** 字体档：在物理尺寸字号系数之上再乘（标准 ×1、大 ×1.25、特大 ×1.5） */
enum class FontTier(val multiplier: Float) { STANDARD(1f), LARGE(1.25f), XLARGE(1.5f) }

data class VolumePeriod(val from: String, val to: String, val percent: Int)

data class VolumePlan(val otherPercent: Int, val periods: List<VolumePeriod>)

/** 开关机计划（项目时区）：不在 [offWeekdays] 的日子从 on 开到 off（off ≤ on 时关在次日） */
data class PowerSchedule(val on: String, val off: String, val offWeekdays: List<Int>)

data class AttractSettings(val mode: PackageAttractMode, val driftMs: Int, val highlights: Boolean, val carouselMs: Int)

data class A11yDefaults(val largeText: Boolean, val voice: Boolean, val highContrast: Boolean, val reachBand: Boolean)

data class GuideSettings(val enabled: Boolean, val persona: String, val tone: PackageGuideTone, val offline: PackageGuideOffline)

/**
 * 终端定制的运行配置：清单 / 设备层 terminal 块按 web/packages/pack/src/terminal.ts 的规则规整后的结果。
 * 每一项都有值（缺字段、值不合法时已回落平台默认），界面直接用，不再判空。
 */
data class TerminalCustomization(
    val themeMode: ThemeMode,
    /** 按时段切换时：每天从这个时刻起用浅色 / 深色（项目时区 HH:mm）；固定主题为 null */
    val lightFrom: String?,
    val darkFrom: String?,
    /** 合格的品牌色（大写 #RRGGBB，白字对比度 ≥ 4.5:1）；null = 用朱砂。「您在这里」不受它影响 */
    val brandColor: String?,
    val fontTier: FontTier,
    val layoutPortrait: PackageLayoutTemplate,
    val layoutLandscape: PackageLayoutTemplate,
    /** 开着的首页模块，按显示顺序 */
    val modules: List<PackageModuleKey>,
    /** 首页分类（发布时已按定制的顺序、开关与名称改好） */
    val categories: List<PackageCategory>,
    val attract: AttractSettings,
    val idleHomeSeconds: Int,
    val idleAttractSeconds: Int,
    /** 终端界面可选语言（只含项目已启用的）与默认语言 */
    val languages: List<String>,
    val defaultLanguage: String,
    val a11y: A11yDefaults,
    val keySound: Boolean,
    /** null = 内容包没给声音设置，终端不动系统音量 */
    val volume: VolumePlan?,
    /** null = 常开 */
    val power: PowerSchedule?,
    val guide: GuideSettings,
    /** 项目时区（时段类配置都按它算） */
    val timeZone: String,
    /**
     * 地图无操作多少秒后自动回中（0 = 关闭；缺省 15，合法 5…600）。来自契约 terminal.idleRecenterSeconds
     * （单台覆盖优先，见 [TerminalCustomizations.of]）；规整规则见 [MapViewport.recenterSecondsOf]（与 TS 同一套）。
     */
    val idleRecenterSeconds: Int = MapViewport.DEFAULT_RECENTER_SECONDS,
) {
    fun has(module: PackageModuleKey) = module in modules

    /** 游客临时开了大字：字体档至少「大」 */
    fun fontMultiplier(largeText: Boolean): Float =
        if (largeText) max(fontTier.multiplier, FontTier.LARGE.multiplier) else fontTier.multiplier

    fun layoutFor(portrait: Boolean): PackageLayoutTemplate = if (portrait) layoutPortrait else layoutLandscape

    /** 此刻该用深色还是浅色（按项目时区本地时刻，不依赖网络） */
    fun themeAt(epochMs: Long): ThemeTone {
        if (themeMode != ThemeMode.TIMED || lightFrom == null || darkFrom == null) {
            return if (themeMode == ThemeMode.LIGHT) ThemeTone.LIGHT else ThemeTone.DARK
        }
        return if (TerminalCustomizations.inWindow(minuteOf(epochMs), lightFrom, darkFrom)) ThemeTone.LIGHT else ThemeTone.DARK
    }

    /** 此刻的音量百分比：第一个命中的时段，都不命中用时段外音量；null = 不管音量 */
    fun volumeAt(epochMs: Long): Int? {
        val plan = volume ?: return null
        val m = minuteOf(epochMs)
        return plan.periods.firstOrNull { TerminalCustomizations.inWindow(m, it.from, it.to) }?.percent ?: plan.otherPercent
    }

    /** 开关机计划换成 [PowerPlan]（与指令下发的计划同一套执行：闹钟、关屏遮罩） */
    fun powerPlan(): PowerPlan? {
        val p = power ?: return null
        val zone = zone() ?: return null
        val days = (1..7).filter { it !in p.offWeekdays }.toSet()
        if (days.isEmpty()) return null
        return PowerPlan(zone, listOf(PowerRule(days, LocalTime.parse(p.on), LocalTime.parse(p.off))))
    }

    /** 开关机计划换成指令同形的参数（存本地、与指令下发的计划按 [com.zhijing.core.power.PowerPlans.effective] 取舍） */
    fun powerParams(): SetPowerScheduleParams? {
        val p = power ?: return null
        val days = (1..7).filter { it !in p.offWeekdays }.map { it.toLong() }
        if (days.isEmpty() || zone() == null) return null
        return SetPowerScheduleParams(timeZone, listOf(PowerScheduleRule(days, p.on, p.off)))
    }

    private fun zone(): ZoneId? = runCatching { ZoneId.of(timeZone) }.getOrNull()

    private fun minuteOf(epochMs: Long): Int {
        val t = Instant.ofEpochMilli(epochMs).atZone(zone() ?: ZoneId.of("UTC"))
        return t.hour * 60 + t.minute
    }
}

/**
 * 读定制：设备层（devices/<设备位>.json）带了 terminal 就整体用它，否则用清单的——合并在发布时已经做完，终端不逐项合并
 * （web/packages/pack/src/select.ts 的 pickTerminal）。再按 terminal.ts 的规则规整、回落。
 * 两边用测试向量 terminal-runtime-v1.json / terminal-custom-v1.json 对拍（TerminalCustomizationTest）。
 */
object TerminalCustomizations {
    private val HHMM = Regex("^([01][0-9]|2[0-3]):[0-5][0-9]$")
    private val HEX = Regex("^#[0-9A-Fa-f]{6}$")
    const val BRAND_MIN_CONTRAST = 4.5

    const val DEFAULT_LIGHT_FROM = "07:00"
    const val DEFAULT_DARK_FROM = "18:30"
    const val DEFAULT_DRIFT_MS = 50_000
    const val DEFAULT_CAROUSEL_MS = 8_000
    const val DEFAULT_HOME_SECONDS = 60
    const val DEFAULT_ATTRACT_SECONDS = 180
    const val DEFAULT_PERSONA = "导览员"

    /** 首页模块的内置顺序（moduleOrder 缺省或漏项时按它） */
    val MODULE_ORDER = listOf(
        PackageModuleKey.SEARCH,
        PackageModuleKey.CATEGORIES,
        PackageModuleKey.NEARBY,
        PackageModuleKey.ROUTES,
        PackageModuleKey.TIME,
        PackageModuleKey.WEATHER,
        PackageModuleKey.NOTICES,
    )

    fun pick(manifest: PackageManifest, device: PackageDevice?): PackageTerminalConfig = device?.terminal ?: manifest.terminal

    fun of(manifest: PackageManifest, device: PackageDevice?): TerminalCustomization {
        val t = pick(manifest, device)
        return from(t, manifest.languages, manifest.defaultLanguage, manifest.timeZone, t.idleRecenterSeconds)
    }

    fun validTime(v: String?): Boolean = v != null && HHMM.matches(v)

    private fun minutes(hhmm: String) = hhmm.substring(0, 2).toInt() * 60 + hhmm.substring(3, 5).toInt()

    /** [from, to)：from > to 表示跨夜；from == to 不算任何时刻 */
    fun inWindow(minute: Int, from: String, to: String): Boolean {
        val f = minutes(from)
        val t = minutes(to)
        if (f == t) return false
        return if (f < t) minute in f until t else minute >= f || minute < t
    }

    /** WCAG 2.x 对比度，保留两位小数（与 @zhijing/core contrastRatio 一致） */
    fun contrastRatio(a: String, b: String): Double {
        val la = luminance(a)
        val lb = luminance(b)
        val hi = max(la, lb)
        val lo = minOf(la, lb)
        return ((hi + 0.05) / (lo + 0.05) * 100).roundToInt() / 100.0
    }

    private fun luminance(hex: String): Double {
        val n = hex.substring(1).toInt(16)
        fun lin(c: Int): Double {
            val s = c / 255.0
            return if (s <= 0.03928) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * lin((n shr 16) and 0xff) + 0.7152 * lin((n shr 8) and 0xff) + 0.0722 * lin(n and 0xff)
    }

    /** 合格品牌色（大写）或 null（不是 #RRGGBB、或白字对比度不到 4.5:1 时回落朱砂） */
    fun brandColorOf(value: String?): String? {
        if (value == null || !HEX.matches(value)) return null
        return if (contrastRatio(value, "#FFFFFF") >= BRAND_MIN_CONTRAST) value.uppercase() else null
    }

    fun moduleOrder(t: PackageTerminalConfig): List<PackageModuleKey> {
        val order = mutableListOf<PackageModuleKey>()
        for (k in t.moduleOrder.orEmpty()) if (k !in order) order += k
        for (k in MODULE_ORDER) if (k !in order) order += k
        return order.filter { enabled(t.modules, it) }
    }

    private fun enabled(m: PackageModules, k: PackageModuleKey): Boolean = when (k) {
        PackageModuleKey.SEARCH -> m.search
        PackageModuleKey.CATEGORIES -> m.categories
        PackageModuleKey.NEARBY -> m.nearby
        PackageModuleKey.ROUTES -> m.routes
        PackageModuleKey.TIME -> m.time
        PackageModuleKey.WEATHER -> m.weather
        PackageModuleKey.NOTICES -> m.notices
    }

    private fun intIn(v: Long?, min: Int, max: Int, fallback: Int): Int =
        if (v != null && v >= min && v <= max) v.toInt() else fallback

    /** [recenterSeconds]：定制里的「地图无操作自动回中秒数」原值，缺省读 [PackageTerminalConfig.idleRecenterSeconds]（null → 15） */
    fun from(
        t: PackageTerminalConfig,
        projectLanguages: List<String>,
        projectDefault: String,
        timeZone: String,
        recenterSeconds: Number? = t.idleRecenterSeconds,
    ): TerminalCustomization {
        val s = t.themeSchedule
        val timed = s != null && validTime(s.lightFrom) && validTime(s.darkFrom) && s.lightFrom != s.darkFrom
        val pool0 = projectLanguages.ifEmpty { listOf(projectDefault) }
        val ui = t.uiLanguages.orEmpty().filter { it in pool0 }.distinct()
        val pool = ui.ifEmpty { pool0 }
        val def = t.uiDefaultLanguage?.takeIf { it in pool } ?: projectDefault.takeIf { it in pool } ?: pool.first()
        val sound = t.sound
        val p = t.power
        val offDays = p?.offWeekdays.orEmpty().filter { it in 1L..7L }.map { it.toInt() }.distinct().sorted()
        val power = if (p != null && validTime(p.on) && validTime(p.off) && p.on != p.off && offDays.size < 7) {
            PowerSchedule(p.on, p.off, offDays)
        } else {
            null
        }
        val a = t.accessibility
        val g = t.guide
        return TerminalCustomization(
            themeMode = when {
                timed -> ThemeMode.TIMED
                t.theme == PackageThemeMode.LIGHT -> ThemeMode.LIGHT
                else -> ThemeMode.DARK
            },
            lightFrom = if (timed) s.lightFrom else null,
            darkFrom = if (timed) s.darkFrom else null,
            brandColor = brandColorOf(t.brandColor),
            fontTier = when (t.fontScale) {
                PackageTerminalConfigFontScale.LARGE -> FontTier.LARGE
                PackageTerminalConfigFontScale.XLARGE -> FontTier.XLARGE
                else -> FontTier.STANDARD
            },
            layoutPortrait = t.layoutPortrait,
            layoutLandscape = t.layoutLandscape,
            modules = moduleOrder(t),
            categories = t.categories,
            attract = AttractSettings(
                mode = t.attractMode,
                driftMs = intIn(t.attractDriftMs, 10_000, 120_000, DEFAULT_DRIFT_MS),
                highlights = t.attractHighlights ?: false,
                carouselMs = intIn(t.attractCarouselMs, 3_000, 60_000, DEFAULT_CAROUSEL_MS),
            ),
            idleHomeSeconds = intIn(t.idleHomeSeconds, 15, 3600, DEFAULT_HOME_SECONDS),
            idleAttractSeconds = intIn(t.idleAttractSeconds, 15, 3600, DEFAULT_ATTRACT_SECONDS),
            languages = pool,
            defaultLanguage = def,
            a11y = A11yDefaults(
                largeText = a?.largeText ?: false,
                voice = a?.voice ?: false,
                highContrast = a?.highContrast ?: false,
                reachBand = a?.reachBand ?: true,
            ),
            keySound = sound?.keySound ?: true,
            volume = sound?.let { snd ->
                VolumePlan(
                    otherPercent = intIn(snd.otherPercent, 0, 100, 60),
                    periods = snd.periods
                        .filter { validTime(it.from) && validTime(it.to) && it.percent in 0L..100L }
                        .map { VolumePeriod(it.from, it.to, it.percent.toInt()) },
                )
            },
            power = power,
            guide = GuideSettings(
                enabled = g?.enabled ?: false,
                persona = g?.persona?.takeIf { it.isNotBlank() } ?: DEFAULT_PERSONA,
                tone = g?.tone ?: PackageGuideTone.WARM,
                offline = g?.offline ?: PackageGuideOffline.LOCAL,
            ),
            timeZone = timeZone,
            idleRecenterSeconds = MapViewport.recenterSecondsOf(recenterSeconds),
        )
    }
}
