package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageDeviceLayer
import com.zhijing.core.generated.pkg.PackageLanguage
import com.zhijing.core.generated.pkg.PackageMediaRef

/**
 * 内容包 v1.1 的选取规则（docs/内容包格式.md §5.1），照抄 web/packages/pack/src/select.ts：
 * 语种回退链、讲解音频选择、设备层选用。两边用测试向量 package-v1.json 的 v11 段对拍（ContentSelectTest）。
 */
object ContentSelect {
    /** 回退链：请求语种 → 它自己的回退语种（逐级，防环）→ 清单 fallbackLanguages → 默认语种。去重保序 */
    fun languageChain(
        defaultLanguage: String,
        fallbackLanguages: List<String>,
        settings: List<PackageLanguage>?,
        lang: String,
    ): List<String> {
        val chain = mutableListOf<String>()
        val byLang = settings.orEmpty().associateBy { it.lang }
        var cursor: String? = lang
        while (cursor != null && cursor !in chain) {
            chain += cursor
            cursor = byLang[cursor]?.fallbackLang
        }
        for (l in fallbackLanguages) if (l !in chain) chain += l
        if (defaultLanguage !in chain) chain += defaultLanguage
        return chain
    }

    enum class AudioTarget { TERMINAL, H5 }

    /** 选到的讲解音频与它实际的语种（回退时界面标注「本条暂无韩文讲解」） */
    data class PickedAudio(val ref: PackageMediaRef, val lang: String, val fallback: Boolean)

    /** 终端首选 opus、H5 首选 mp3；同语种没有首选格式时用另一种；链上都没有返回 null（不放别的语种以外的音频） */
    fun pickAudio(chain: List<String>, audio: List<PackageMediaRef>, lang: String, target: AudioTarget = AudioTarget.TERMINAL): PickedAudio? {
        val order = if (target == AudioTarget.TERMINAL) listOf("opus", "mp3") else listOf("mp3", "opus")
        fun rank(r: PackageMediaRef): Int {
            val i = order.indexOf(r.format ?: r.file.substringAfterLast('.'))
            return if (i < 0) order.size else i
        }
        for (l in chain) {
            val hit = audio.filter { it.lang == l }.minByOrNull(::rank)
            if (hit != null) return PickedAudio(hit, l, l != lang)
        }
        return null
    }

    /** 设备层选用：下发指定的设备位 → 登记了本机 deviceId 的设备位 → 包根 device.json → 无。返回包内路径 */
    fun deviceLayerPath(layers: List<PackageDeviceLayer>?, paths: Set<String>, slotId: String?, deviceId: String?): String? {
        val all = layers.orEmpty()
        if (slotId != null) all.firstOrNull { it.slotId == slotId }?.let { return it.file }
        if (deviceId != null) all.firstOrNull { deviceId in it.deviceIds }?.let { return it.file }
        return if ("device.json" in paths) "device.json" else null
    }
}
