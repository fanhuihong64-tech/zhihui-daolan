package com.zhijing.terminal.standby

import android.app.ActivityManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.zhijing.terminal.lab.ambient.AmbientBackground
import com.zhijing.terminal.lab.ambient.AmbientClock
import com.zhijing.terminal.lab.ambient.AmbientPalette
import com.zhijing.terminal.lab.ambient.AmbientParams
import com.zhijing.terminal.lab.ambient.AmbientQuality
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import java.time.ZoneId

/** 终端性能档：只分「弱 / 正常」两档，弱档关掉背景点缀与待机平移（静态一帧）。 */
enum class TerminalPerfTier { LOW, NORMAL }

data class TerminalPerfProfile(
    val tier: TerminalPerfTier,
    val totalRamMb: Int,
    val lowRamDevice: Boolean,
    val cores: Int,
)

/**
 * 开机一次的简易档位判断，不跑分：只看系统如实给的 Build / ActivityManager 信息。
 * 低内存机、内存 < 2 GB、或核数 ≤ 2 的盒子都算弱档——这类机器上没有真机帧率数据，
 * 保守地关掉会持续占 GPU 的背景点缀与待机平移。
 */
object TerminalPerf {
    const val LOW_RAM_MB = 2_048
    const val LOW_CORES = 2

    fun classify(totalRamMb: Int, lowRamDevice: Boolean, cores: Int): TerminalPerfTier =
        if (lowRamDevice || totalRamMb < LOW_RAM_MB || cores <= LOW_CORES) TerminalPerfTier.LOW else TerminalPerfTier.NORMAL

    fun profile(context: Context): TerminalPerfProfile {
        val manager = context.getSystemService(ActivityManager::class.java)
        val memory = ActivityManager.MemoryInfo()
        runCatching { manager?.getMemoryInfo(memory) }
        val lowRam = runCatching { manager?.isLowRamDevice == true }.getOrDefault(false)
        val cores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)
        val totalRamMb = (memory.totalMem / (1024L * 1024L)).toInt()
        return TerminalPerfProfile(
            tier = classify(totalRamMb, lowRam, cores),
            totalRamMb = totalRamMb,
            lowRamDevice = lowRam,
            cores = cores,
        )
    }
}

/** 测试与预览可以指定档位；正式宿主在 GuideHost 里按设备算一次。 */
val LocalTerminalPerf = staticCompositionLocalOf<TerminalPerfTier?> { null }

/** 现有校时状态：true = 服务器时间已校准，false = 还没校准（按「时间不准」处理），null = 测试 / 预览不判断。 */
val LocalClockCalibrated = staticCompositionLocalOf<Boolean?> { null }

@Composable
fun rememberTerminalPerfTier(): TerminalPerfTier {
    val context = LocalContext.current
    return remember(context) { TerminalPerf.profile(context).tier }
}

/**
 * 首页背景的取值规则（纯函数，单测直接算对比度）：
 * - 时间用设备时间；每 [AmbientClock.updateIntervalMs] 读一次，没有逐帧动画。
 * - 现有「时间明显不对」的判据（内容包生成时间晚于本机时间，见 GuideContent.noticeSelection）为真时，
 *   退回中性午间色：12 点 + 冬季灰（远山最中性的一档），不显示错误的晨昏。
 * - 内容区压在主题纸色 [HomeAmbientPolicy.VEIL_ALPHA] 的提亮纸面上，文字对比度按这层合成色算。
 */
object HomeAmbientPolicy {
    const val VEIL_ALPHA = 0.96f
    const val NOON_HOUR = 12f
    const val FALLBACK_SEASON = 0.75f

    fun paramsAt(nowMs: Long, clockSkew: Boolean, zone: ZoneId = ZoneId.systemDefault()): AmbientParams =
        if (clockSkew) {
            AmbientParams(NOON_HOUR, FALLBACK_SEASON)
        } else {
            AmbientClock(clock = { nowMs }, zone = zone).now
        }

    /**
     * 时间可信度：校时未完成（[calibrated] == false）或本机时间早于内容包生成时间（[packageSaysSkewed]）
     * 都算「时间不准」；null 表示测试 / 预览，不因校时状态误判。
     */
    fun clockSkew(calibrated: Boolean?, packageSaysSkewed: Boolean): Boolean =
        calibrated == false || packageSaysSkewed

    fun quality(tier: TerminalPerfTier): AmbientQuality =
        if (tier == TerminalPerfTier.LOW) AmbientQuality.LOW else AmbientQuality.HIGH

    /**
     * 内容区的提亮纸面：浅色主题用背景自己那块「提亮的纸」（时辰 / 季节一变，纸色跟着变，
     * 夜里是灯下的一张纸）；深色主题以暖黑页底为主（94%），留一点天光，保证浅色文字不被压掉。
     */
    fun panelColor(colors: com.zhijing.core.design.TerminalColors, moment: com.zhijing.terminal.lab.ambient.AmbientMoment) =
        if (AmbientPalette.luminance(colors.surfacePage) < 0.5f) {
            // 深色主题：主要仍是暖黑夜底，但留一点天光，正午更暖、夜里更深
            AmbientPalette.blend(moment.paper, colors.surfacePage, 0.94f)
        } else {
            moment.sheet
        }

    /** 提亮纸面：把背景色按 [alpha] 混到纸色上（渲染与对比度单测同一公式）。 */
    fun veiled(
        base: androidx.compose.ui.graphics.Color,
        panel: androidx.compose.ui.graphics.Color,
        alpha: Float = VEIL_ALPHA,
    ) = AmbientPalette.blend(base, panel, alpha)
}

/**
 * 正式首页根部的一层底色：晨昏 + 四季的纸面，上面压一层 96% 的提亮纸面让内容坐稳。
 * [minuteMs] 是「分钟」量级的时间戳——同一分钟里参数不变，背景位图不重建；没有漂流层、没有动画循环。
 */
@Composable
fun AmbientHomeBackdrop(
    minuteMs: Long,
    clockSkew: Boolean,
    tier: TerminalPerfTier,
    modifier: Modifier = Modifier,
) {
    val params = remember(minuteMs, clockSkew) { HomeAmbientPolicy.paramsAt(minuteMs, clockSkew) }
    AmbientHomeBackdrop(params, tier, modifier)
}

/** 固定参数的版本：截图 / 对比度测试用，生产走上面的分钟版本。 */
@Composable
fun AmbientHomeBackdrop(
    params: AmbientParams,
    tier: TerminalPerfTier,
    modifier: Modifier = Modifier,
) {
    val colors = LocalTerminalColors.current
    val moment = remember(params) { com.zhijing.terminal.lab.ambient.AmbientMoment.at(params) }
    val panel = HomeAmbientPolicy.panelColor(colors, moment)
    Box(modifier) {
        AmbientBackground(
            timeOfDay = params.timeOfDay,
            season = params.season,
            quality = HomeAmbientPolicy.quality(tier),
            reduceMotion = true,
            drift = false,
            modifier = Modifier.matchParentSize(),
        )
        Box(
            Modifier
                .matchParentSize()
                .background(panel.copy(alpha = HomeAmbientPolicy.VEIL_ALPHA)),
        )
    }
}
