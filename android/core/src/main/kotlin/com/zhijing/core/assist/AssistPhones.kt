package com.zhijing.core.assist

import com.zhijing.core.generated.pkg.PackageAssist
import com.zhijing.core.generated.protocol.AssistReason

/**
 * 屏上显示哪些电话（内容包 v1.5 manifest.assist），照抄 @zhijing/contract 的 assistPhonesFor，
 * 两边用 assist-v15.json 对拍（AssistPhonesTest）。
 *
 * - 身体不适：一定显示 120；配了景区救援电话也一起显示。
 * - 断网：显示景区救援电话；没配时显示 120。
 * - 联网的问路 / 走失 / 其他：不显示电话（管理员会回应）。
 * - 救援电话只有空格按没配；旧包没有 assist 时急救电话按 120。
 */
object AssistPhones {
    const val EMERGENCY = "120"

    fun phonesFor(assist: PackageAssist?, reason: AssistReason, online: Boolean): List<String> {
        val emergency = assist?.emergencyPhone?.takeIf { it.isNotEmpty() } ?: EMERGENCY
        val rescue = assist?.rescuePhone?.trim()?.takeIf { it.isNotEmpty() }
        val out = mutableListOf<String>()
        if (reason == AssistReason.UNWELL) out += emergency
        if (rescue != null && (reason == AssistReason.UNWELL || !online)) out += rescue
        if (!online && rescue == null && emergency !in out) out += emergency
        return out
    }
}
