package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageNotice
import com.zhijing.core.generated.pkg.PackageNoticeLevel
import java.time.Instant
import java.time.OffsetDateTime

/**
 * 公告的终端选取规则（内容包格式 v1.5，docs/内容包格式.md §5.8），逐条照抄 web/packages/core/src/notices.ts，
 * 用测试向量 notices-v15.json 对拍（android/core/src/test/resources 与 web/packages/core/test/vectors 同一份字节）。
 *
 * 规则：
 * - 生效中 = startsAt ≤ 当前时刻 < endsAt（生效时刻含、失效时刻不含）；endsAt 为 null = 一直有效。断网照样按本机时间算。
 * - 排序：重要在前；同级别按生效时间新的在前；再按 id 升序（保证两端结果完全一致）。
 * - 首页最多展示 3 条；屏保只展示最新 1 条重要公告（没有重要公告就不显示）。
 * - 终端系统时间明显不对（早于内容包生成时间）时，不让公告整体消失：按生成时间判断生效中并照常显示，
 *   同时把 clockSkew 告诉调用方记一笔日志。
 */
object NoticeSelect {
    /** 首页公告模块最多展示条数 */
    const val HOME_LIMIT = 3

    data class Selection(
        /** 生效中的公告，已按展示顺序排好 */
        val active: List<PackageNotice>,
        /** 本机时间早于内容包生成时间（时钟明显不对，已按生成时间判断） */
        val clockSkew: Boolean,
    )

    /** 带时区偏移的 ISO 8601（也接受 Z 结尾）→ 毫秒；解析不了返回 null */
    fun parseEpochMs(value: String?): Long? {
        if (value.isNullOrBlank()) return null
        return runCatching { Instant.parse(value).toEpochMilli() }
            .getOrElse { runCatching { OffsetDateTime.parse(value).toInstant().toEpochMilli() }.getOrNull() }
    }

    fun select(notices: List<PackageNotice>, nowMs: Long, generatedAtMs: Long?): Selection {
        val clockSkew = generatedAtMs != null && nowMs < generatedAtMs
        val effectiveNow = if (clockSkew) generatedAtMs!! else nowMs
        val active = notices.filter { n ->
            val starts = parseEpochMs(n.startsAt) ?: return@filter false
            val ends = if (n.endsAt == null) {
                Long.MAX_VALUE
            } else {
                parseEpochMs(n.endsAt) ?: return@filter false
            }
            starts <= effectiveNow && effectiveNow < ends
        }.sortedWith { a, b ->
            if (a.level != b.level) {
                if (a.level == PackageNoticeLevel.IMPORTANT) -1 else 1
            } else {
                val byStart = (parseEpochMs(b.startsAt) ?: 0L).compareTo(parseEpochMs(a.startsAt) ?: 0L)
                if (byStart != 0) byStart else a.id.compareTo(b.id)
            }
        }
        return Selection(active, clockSkew)
    }

    /** 首页展示：生效中排序后的前 3 条 */
    fun home(selection: Selection): List<PackageNotice> = selection.active.take(HOME_LIMIT)

    /** 屏保展示：最新 1 条重要公告（排序后第一条重要的）；没有重要公告返回 null */
    fun standby(selection: Selection): PackageNotice? =
        selection.active.firstOrNull { it.level == PackageNoticeLevel.IMPORTANT }
}
