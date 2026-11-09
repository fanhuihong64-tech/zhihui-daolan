package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistReason

/**
 * 求助页上的「最近服务点」：从内容包的服务类点位里挑一个给游客导航过去（复用导览的路线能力）。
 * 没有服务类点位时返回 null，求助页就不显示路线。
 *
 * - 服务类：首页分类 key = service 的点位，或图标属于服务类（游客中心、咨询、售票、医务）——分类可能被项目改过，图标兜底。
 * - 身体不适优先医务点，其他原因优先游客中心 / 咨询点；同一优先级里先挑在步行路网上的（路线算得出来），再按离「您在这里」的距离。
 */
object AssistDestination {
    data class Candidate(
        val poiId: String,
        val iconKey: String,
        val categoryKey: String?,
        /** 离「您在这里」的底图直线距离（像素） */
        val distance: Double,
        val onNetwork: Boolean,
    )

    const val SERVICE_CATEGORY = "service"
    const val ICON_MEDICAL = "ic_poi_medical"
    const val ICON_VISITOR_CENTER = "ic_poi_visitor_center"
    const val ICON_INFO = "ic_poi_info"
    const val ICON_TICKET = "ic_poi_ticket"
    val SERVICE_ICONS = setOf(ICON_VISITOR_CENTER, ICON_INFO, ICON_TICKET, ICON_MEDICAL)

    fun isService(c: Candidate) = c.categoryKey == SERVICE_CATEGORY || c.iconKey in SERVICE_ICONS

    fun pick(candidates: List<Candidate>, reason: AssistReason): Candidate? {
        val services = candidates.filter(::isService)
        if (services.isEmpty()) return null
        val preferred = if (reason == AssistReason.UNWELL) listOf(ICON_MEDICAL, ICON_VISITOR_CENTER, ICON_INFO) else listOf(ICON_VISITOR_CENTER, ICON_INFO, ICON_MEDICAL)
        fun rank(c: Candidate): Int = preferred.indexOf(c.iconKey).let { if (it < 0) preferred.size else it }
        return services.minWith(compareBy<Candidate>({ rank(it) }, { if (it.onNetwork) 0 else 1 }, { it.distance }))
    }
}
