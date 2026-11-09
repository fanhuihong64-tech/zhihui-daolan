/**
 * 公告的终端选取规则（内容包格式 v1.5，docs/内容包格式.md §5.8）。
 *
 * 纯函数，安卓终端（android/core …/content/NoticeSelect.kt，逐条照抄）与网页预览共用同一套规则，
 * 用测试向量 test/vectors/notices-v15.json 对拍（两端同一份字节）。
 *
 * 规则：
 * - 生效中 = startsAt ≤ 当前时刻 < endsAt（生效时刻含、失效时刻不含）；终端断网照样按本机时间算。
 * - 排序：重要在前；同级别按生效时间新的在前；再按 id 升序（保证两端结果完全一致）。
 * - 首页最多展示 3 条；屏保只展示最新 1 条重要公告（没有重要公告就不显示）。
 * - 终端系统时间明显不对（早于内容包生成时间）时，不让公告整体消失：按生成时间判断生效中并照常显示，
 *   同时把 clockSkew 告诉调用方记一笔日志。
 */

export interface NoticeLike {
  id: string
  level: 'normal' | 'important'
  /** 带时区偏移的 ISO 8601 */
  startsAt: string
  /** 带时区偏移的 ISO 8601；null = 一直有效 */
  endsAt: string | null
}

export interface NoticeSelection<T extends NoticeLike = NoticeLike> {
  /** 生效中的公告，已按展示顺序排好 */
  active: T[]
  /** 本机时间早于内容包生成时间（时钟明显不对，已按生成时间判断） */
  clockSkew: boolean
}

/** 首页公告模块最多展示条数 */
export const HOME_NOTICE_LIMIT = 3

export function selectNotices<T extends NoticeLike>(
  notices: readonly T[],
  nowMs: number,
  generatedAtMs?: number | null,
): NoticeSelection<T> {
  const clockSkew = generatedAtMs != null && nowMs < generatedAtMs
  const effectiveNow = clockSkew ? (generatedAtMs as number) : nowMs
  const active = notices.filter((n) => {
    const starts = Date.parse(n.startsAt)
    const ends = n.endsAt == null ? Number.POSITIVE_INFINITY : Date.parse(n.endsAt)
    return starts <= effectiveNow && effectiveNow < ends
  })
  active.sort((a, b) => {
    if (a.level !== b.level) return a.level === 'important' ? -1 : 1
    const byStart = Date.parse(b.startsAt) - Date.parse(a.startsAt)
    if (byStart !== 0) return byStart
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return { active, clockSkew }
}

/** 首页展示：生效中排序后的前 3 条 */
export function homeNotices<T extends NoticeLike>(selection: NoticeSelection<T>): T[] {
  return selection.active.slice(0, HOME_NOTICE_LIMIT)
}

/** 屏保展示：最新 1 条重要公告（排序后第一条重要的）；没有重要公告返回 null */
export function standbyNotice<T extends NoticeLike>(selection: NoticeSelection<T>): T | null {
  return selection.active.find((n) => n.level === 'important') ?? null
}
