import type { PoiText } from '@zhijing/contract'
import { autoSummary } from '@zhijing/contract'
import { deriveSummary } from '@zhijing/core'

/** 点位内容里管理员直接编辑的四个字段；介绍 = body，简介可自动摘，讲解稿可选 */
export type Fields = Pick<PoiText, 'title' | 'summary' | 'body' | 'script'>
export const EMPTY_FIELDS: Fields = { title: '', summary: '', body: '', script: '' }

export function fieldsOf(text: PoiText | null | undefined): Fields {
  return text
    ? { title: text.title, summary: text.summary, body: text.body, script: text.script }
    : EMPTY_FIELDS
}

export type SummaryMode = 'auto' | 'custom'

/**
 * 简介是不是管理员手写的：库里存着「自动摘出来的结果」也算自动。
 * 写库时服务端会用 deriveSummary 补空简介，所以这里两种自动结果都要认。
 */
export function summaryModeOf(text: PoiText | null | undefined, lang: string): SummaryMode {
  const stored = text?.summary?.trim() ?? ''
  if (!stored) return 'auto'
  const body = text?.body ?? ''
  return stored === autoSummary(body, lang) || stored === deriveSummary(body) ? 'auto' : 'custom'
}

/** 列表上显示的那一两句：自动模式现摘，手写模式用管理员写的 */
export function effectiveSummary(
  body: string,
  summary: string,
  mode: SummaryMode,
  lang: string,
): string {
  return mode === 'custom' ? summary.trim() : autoSummary(body, lang)
}

/** 保存时组装完整四字段：自动简介写空串（服务端会摘），讲解稿收起时清空 */
export function payloadOf(
  draft: Fields,
  opts: { summaryMode: SummaryMode; scriptOpen: boolean },
): Fields {
  return {
    title: draft.title,
    summary: opts.summaryMode === 'custom' ? draft.summary : '',
    body: draft.body,
    script: opts.scriptOpen ? draft.script : '',
  }
}

/** 次级文字按钮：触控高度与其它控件一致（44px），外观仍是弱按钮 */
export const SMALL_ACTION_CLASS =
  'inline-flex h-(--zj-control-lg) items-center rounded-control text-caption text-text-secondary hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50'

/**
 * 质检里与「不设字数上限、讲解稿可选、简介自动摘」冲突的提示不展示（服务端规则不动）。
 * summaryAuto：简介是自动摘的，管理员没写简介，简介相关的质检没法处理，不展示。
 */
export function visibleIssues<T extends { rule: string; field: string }>(
  issues: readonly T[],
  opts: { summaryAuto?: boolean } = {},
): T[] {
  return issues.filter(
    (i) =>
      i.rule !== 'missing_script' &&
      i.rule !== 'read_time' &&
      !(i.rule === 'too_long' && (i.field === 'body' || i.field === 'script')) &&
      !(opts.summaryAuto && i.field === 'summary'),
  )
}
