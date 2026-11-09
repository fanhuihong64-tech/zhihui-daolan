package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.DeviceBoard
import java.util.Locale

/**
 * 板卡兼容表：按 SoC 识别常见安卓广告机 / 一体机主板，记录硬解与摄像头注意事项，随设备能力上报给后台排查用。
 *
 * 硬解数据取自厂商公开规格书（出处见各条 [Entry.source]）；整机能否用到还取决于主板厂的 BSP 与 Android 版本，
 * 凡是没在真机上验证过的说法都写「待真机确认」，不当结论用。
 *
 * 识别顺序：Build.SOC_MODEL（Android 12+）→ ro.board.platform → Build.HARDWARE → Build.BOARD → ro.product.board / 型号。
 * 各家 BSP 写法不一（rk3568、rk30board、sun50iw9p1、t507、sm1、g12b……），所以每条带几个别名，全部小写比对。
 */
object BoardCatalog {
    data class Entry(
        val key: String,
        val name: String,
        val vendor: String,
        /** 小写匹配词：整词等于或以它开头（如 rk3568 也匹配 rk3568_r） */
        val aliases: List<String>,
        val notes: List<String>,
        val source: String,
    )

    private const val UVC_GENERIC =
        "外接 USB 摄像头：系统是否走 Camera2 外接摄像头（EXTERNAL）取决于 BSP 是否带外接摄像头 HAL，不认时走 UVC 兼容（待真机确认）"
    private const val MIC_GENERIC =
        "板载音频编解码器常在没接咪头时也枚举出内置麦克风，语音档以 USB 声卡 / USB 摄像头自带麦克风为准（待真机确认）"

    val entries: List<Entry> = listOf(
        Entry(
            key = "rk3588",
            name = "瑞芯微 RK3588",
            vendor = "rockchip",
            aliases = listOf("rk3588", "rk3588s"),
            notes = listOf(
                "硬解：H.265 / VP9 8K@60，H.264 8K@30，AV1 4K@60；编码 H.264 / H.265 8K@30（规格书）",
                "摄像头：多路 MIPI CSI + 双 ISP；USB 3.0 可接 UVC",
                UVC_GENERIC,
            ),
            source = "Rockchip RK3588 Datasheet V1.4",
        ),
        Entry(
            key = "rk3568",
            name = "瑞芯微 RK3568",
            vendor = "rockchip",
            aliases = listOf("rk3568"),
            notes = listOf(
                "硬解：H.265 / H.264 / VP9 4096×2304@60；编码 H.264 / H.265 1080p@60（规格书）",
                "摄像头：MIPI CSI + DVP，带 ISP；USB 3.0 可接 UVC",
                UVC_GENERIC,
                MIC_GENERIC,
            ),
            source = "Rockchip RK3568 Datasheet V2.3",
        ),
        Entry(
            key = "rk3566",
            name = "瑞芯微 RK3566",
            vendor = "rockchip",
            aliases = listOf("rk3566"),
            notes = listOf(
                "硬解：H.265 / H.264 4096×2304@60；编码 H.264 / H.265 1080p@60（规格书，与 RK3568 同一视频单元）",
                "摄像头：MIPI CSI + DVP，带 ISP；USB 接口比 RK3568 少，接 UVC 前确认主板 USB 口数（待真机确认）",
                UVC_GENERIC,
                MIC_GENERIC,
            ),
            source = "Rockchip RK3566 Datasheet V1.5",
        ),
        Entry(
            key = "rk3399",
            name = "瑞芯微 RK3399",
            vendor = "rockchip",
            aliases = listOf("rk3399"),
            notes = listOf(
                "硬解：H.265 / VP9 4K@60，H.264 4K@30（规格书）",
                "摄像头：双 MIPI CSI + 双 ISP；USB 3.0（Type-C）可接 UVC",
                "老平台：主板厂 BSP 多停在较早的 Android 版本，WebRTC 硬编能力待真机确认",
                UVC_GENERIC,
            ),
            source = "Rockchip RK3399 Datasheet V2.1",
        ),
        Entry(
            key = "allwinner-h6",
            name = "全志 H6",
            vendor = "allwinner",
            aliases = listOf("h6", "sun50iw6", "sun50iw6p1"),
            notes = listOf(
                "硬解：H.265 4K@60，H.264 4K@30，VP9 4K@60（规格简介）",
                "摄像头：电视盒子定位，板载摄像头接口与 BSP 支持待真机确认；按 USB / UVC 处理",
                UVC_GENERIC,
            ),
            source = "Allwinner H6 Brief V1.0",
        ),
        Entry(
            key = "allwinner-h616",
            name = "全志 H616",
            vendor = "allwinner",
            aliases = listOf("h616", "h618", "sun50iw9", "sun50iw9p1"),
            notes = listOf(
                "硬解：H.265 4K@60（或 6K@30），VP9 4K@60，H.264 4K@30（规格书）",
                "摄像头：电视盒子定位，只有 USB 2.0，摄像头按 USB / UVC 处理；视频通话分辨率受 USB 2.0 带宽限制（待真机确认）",
                UVC_GENERIC,
            ),
            source = "Allwinner H616 Datasheet V1.0",
        ),
        Entry(
            key = "allwinner-t507",
            name = "全志 T507",
            vendor = "allwinner",
            aliases = listOf("t507", "t517"),
            notes = listOf(
                "硬解：H.265 / H.264 / VP9 / AVS2 4K@30（全志官网规格；与 H616 同核，部分资料写 4K@60，待真机确认）",
                "摄像头：4 lane MIPI CSI + 并口 CSI，工业 / 车载定位，USB 仅 2.0",
                UVC_GENERIC,
            ),
            source = "allwinnertech.com T507 产品页",
        ),
        Entry(
            key = "allwinner-a133",
            name = "全志 A133",
            vendor = "allwinner",
            aliases = listOf("a133", "sun50iw10", "sun50iw10p1"),
            notes = listOf(
                "硬解：H.265 / H.264 4K@30，VP9 仅 720p@30（规格书）——讲解视频避免 VP9",
                "摄像头：两路 MIPI CSI（4 lane + 2 lane），13M ISP；平板定位",
                UVC_GENERIC,
            ),
            source = "Allwinner A133 Datasheet V1.1",
        ),
        Entry(
            key = "amlogic-s905x3",
            name = "晶晨 S905X3",
            vendor = "amlogic",
            aliases = listOf("s905x3", "sm1"),
            // sm1 是 S905X3 / S905D3 / S905Y3 共用的平台名，D3 带 CSI，读到 sm1 时按 S905X3 记（待真机确认）
            notes = listOf(
                "硬解：H.265 / VP9 / AVS2 4K@60，H.264 4K@30（规格书）",
                "摄像头：电视盒子定位，公开规格未列 MIPI CSI，摄像头按 USB / UVC 处理（待真机确认）",
                UVC_GENERIC,
            ),
            source = "Amlogic S905X3 Public Datasheet",
        ),
        Entry(
            key = "amlogic-s905x4",
            name = "晶晨 S905X4",
            vendor = "amlogic",
            aliases = listOf("s905x4", "sc2"),
            notes = listOf(
                "硬解：AV1 / H.265 / VP9 4K@60 及以上，H.264 4K@30（公开规格；AV1 硬解依赖固件微码版本，待真机确认）",
                "摄像头：电视盒子定位，公开规格未列 MIPI CSI，摄像头按 USB / UVC 处理（待真机确认）",
                UVC_GENERIC,
            ),
            source = "CNX Software S905X3 vs S905X4 对比（2020-12）",
        ),
        Entry(
            key = "amlogic-a311d",
            name = "晶晨 A311D",
            vendor = "amlogic",
            aliases = listOf("a311d"),
            notes = listOf(
                "硬解：4K H.265 / VP9 / H.264；编码 H.265 / H.264 1080p@60（公开规格）",
                "摄像头：4 lane MIPI CSI + DVP，8MP ISP（A311D = S922X + MIPI CSI + NPU）",
                UVC_GENERIC,
            ),
            source = "Amlogic A311D 简介（ScenSmart）",
        ),
        Entry(
            key = "amlogic-s922x",
            name = "晶晨 S922X",
            vendor = "amlogic",
            aliases = listOf("s922x"),
            notes = listOf(
                "硬解：4K@60 H.265 / VP9，H.264 4K@30（公开规格，待真机确认）",
                "摄像头：没有 A311D 的 MIPI CSI，摄像头按 USB / UVC 处理",
                UVC_GENERIC,
            ),
            source = "linux-meson.com 硬件支持说明",
        ),
        Entry(
            key = "amlogic-g12b",
            name = "晶晨 G12B（S922X / A311D）",
            vendor = "amlogic",
            aliases = listOf("g12b"),
            notes = listOf(
                "只读到平台名 g12b：S922X 与 A311D 同平台，具体型号读不到；只有 A311D 带 MIPI CSI（待真机确认）",
                "硬解：4K@60 H.265 / VP9，H.264 4K@30（公开规格）",
                UVC_GENERIC,
            ),
            source = "linux-meson.com 硬件支持说明",
        ),
    )

    /** 按属性识别；没命中时只带 soc（读到什么报什么），key / name 为 null */
    fun identify(p: BoardProps): DeviceBoard {
        val candidates = listOfNotNull(p.socModel, p.platform, p.hardware, p.board, p.product, p.model)
            .map { it.trim().lowercase(Locale.ROOT) }
            .filter { it.isNotEmpty() && it != "unknown" }
        val hit = match(candidates)
        val soc = (p.socModel ?: p.platform)?.trim()?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() && it != "unknown" }
            ?: hit?.key?.substringAfter('-')
        return if (hit == null) {
            DeviceBoard(soc = soc, key = null, name = null, notes = emptyList())
        } else {
            DeviceBoard(soc = soc, key = hit.key, name = hit.name, notes = hit.notes)
        }
    }

    fun byKey(key: String): Entry? = entries.firstOrNull { it.key == key }

    /**
     * 每个候选值按「等于 / 以别名开头（别名至少 4 个字符，免得 h6 吃掉 h616 以外的杂词）/ 按 _ - 空格切开后某段等于别名」比对。
     * 长别名优先（rk3588s 先于 rk3588、a311d 先于 g12b、s905x3 先于 s905x），免得短词抢先。
     */
    private fun match(values: List<String>): Entry? {
        val pairs = entries.flatMap { e -> e.aliases.map { it to e } }.sortedByDescending { it.first.length }
        for (v in values) {
            val parts = v.split('_', '-', ' ', '/', ',').filter { it.isNotEmpty() }
            for ((alias, e) in pairs) {
                val prefix = alias.length >= 4 && v.startsWith(alias)
                if (v == alias || prefix || parts.any { it == alias }) return e
            }
        }
        return null
    }
}
