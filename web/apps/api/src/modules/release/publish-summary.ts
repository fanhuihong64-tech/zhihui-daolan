/**
 * 待发布清单的人话摘要（B4-3 第一步）：审计记录按模块归类 → 每组一句人话。
 *
 * 只处理与内容包有关的动作；设置类（音量、亮度、开关机、设备位置/朝向）返回 null，
 * 不进待发布清单，由「发布记录」以「设置生效」小条目呈现（B4-3 后续步骤）。
 */

import type { PublishModule, PublishPendingItem } from '@zhijing/contract'
import { isStandbyField } from './publish-marks.js'

export interface PublishAuditEvent {
  action: string
  targetType: string | null
  targetId: string | null
  targetLabel: string | null
  at: Date
  actor: string | null
  after: Record<string, unknown> | null
}

/** 审计动作 → 模块。返回 null 表示不进待发布清单（设置类、登录、发布本身等）。 */
export function moduleOfAudit(event: {
  action: string
  targetType: string | null
  after: Record<string, unknown> | null
}): PublishModule | null {
  const { action, targetType, after } = event
  if (action.startsWith('release.notice.')) return 'notice'
  if (action.startsWith('phrasebook.')) return 'phrase'
  if (action === 'release.customize.saved') {
    // 品牌与终端外观共用这个动作，靠 after 的字段区分
    if (
      after &&
      ('brandColor' in after || 'welcome' in after || 'variant' in after || 'logos' in after)
    )
      return 'brand'
    const draft = after?.draft as Record<string, unknown> | undefined
    const keys = draft ? Object.keys(draft) : []
    const standbyOnly = keys.length > 0 && keys.every(isStandbyField)
    return standbyOnly ? 'standby' : 'appearance'
  }
  if (action.startsWith('route.') || action.startsWith('space.')) return 'space'
  if (
    action.startsWith('content.') ||
    action.startsWith('voice.') ||
    action.startsWith('poi.') ||
    action.startsWith('media.poi_')
  )
    return 'content'
  if (targetType === 'poi' || targetType === 'poi_text' || targetType === 'poi_type')
    return 'content'
  if (targetType === 'space') return 'space'
  if (targetType === 'phrase' || targetType === 'phrase_category') return 'phrase'
  return null
}

/** 把审计记录按模块分组（保持时间从旧到新） */
export function groupAuditByModule(
  events: readonly PublishAuditEvent[],
): Map<PublishModule, PublishAuditEvent[]> {
  const out = new Map<PublishModule, PublishAuditEvent[]>()
  for (const event of events) {
    const module = moduleOfAudit(event)
    if (!module) continue
    const list = out.get(module) ?? []
    list.push(event)
    out.set(module, list)
  }
  return out
}

/** 点位标签里去掉「 · 语种」后缀，汇总时按点位去重 */
function poiLabelOf(event: PublishAuditEvent): string | null {
  if (event.targetType !== 'poi') return null
  const label = event.targetLabel?.trim()
  if (!label) return null
  return label.split(' · ')[0] ?? label
}

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const value of values) {
    const k = key(value)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(value)
  }
  return out
}

function nameList(names: readonly string[], max = 3): string {
  if (names.length <= max) return names.join('、')
  return `${names.slice(0, max).join('、')} 等 ${names.length} 个`
}

export interface ModuleSummary {
  /** 人话一句话；没有改动时为空串 */
  summary: string
  /** 改动条数（用于合计与排序） */
  items: PublishPendingItem[]
  changedAt: string | null
  changedBy: string | null
}

/**
 * 一组审计记录 → 人话摘要。取最近一次改动的人与时间；摘要是「改了 2 个点位：毛泽东同志故居、滴水洞」这种。
 */
export function summarizeModule(
  module: PublishModule,
  events: readonly PublishAuditEvent[],
): ModuleSummary {
  const items: PublishPendingItem[] = events.map((event) => ({
    label: event.targetLabel?.trim() || event.action,
    action: event.action,
    at: event.at.toISOString(),
    actor: event.actor,
  }))
  const last = events.at(-1)
  const summary = events.length === 0 ? '' : summarize(module, events)
  return {
    summary,
    items,
    changedAt: last ? last.at.toISOString() : null,
    changedBy: last ? last.actor : null,
  }
}

function summarize(module: PublishModule, events: readonly PublishAuditEvent[]): string {
  switch (module) {
    case 'content': {
      const poiNames = uniqueBy(
        events.map(poiLabelOf).filter((label): label is string => label !== null),
        (label) => label,
      )
      if (poiNames.length > 0) return `改了 ${poiNames.length} 个点位：${nameList(poiNames)}`
      const audio = events.filter((e) => e.action.startsWith('voice.')).length
      if (audio > 0) return `换了 ${audio} 条讲解`
      return `改了 ${events.length} 条内容`
    }
    case 'space': {
      const names = uniqueBy(
        events.map((e) => e.targetLabel?.trim()).filter((label): label is string => Boolean(label)),
        (label) => label,
      )
      if (names.length > 0) return `改了 ${names.length} 处空间与路网：${nameList(names)}`
      return `改了 ${events.length} 处空间与路网`
    }
    case 'appearance':
      return `改了 ${events.length} 处终端外观`
    case 'standby':
      return `改了 ${events.length} 处待机与屏保`
    case 'brand':
      return events.length > 1 ? `改了 ${events.length} 处品牌设置` : '改了项目品牌'
    case 'notice': {
      const titles = uniqueBy(
        events.map((e) => e.targetLabel?.trim()).filter((label): label is string => Boolean(label)),
        (label) => label,
      )
      if (titles.length > 0) return `改了 ${titles.length} 条公告：${nameList(titles)}`
      return `改了 ${events.length} 条公告`
    }
    case 'phrase':
      return `改了 ${events.length} 条常用语`
  }
}

/** 清单里每组最多展示的条目数（摘要本身按全部记录统计） */
export const PENDING_ITEMS_LIMIT = 20
