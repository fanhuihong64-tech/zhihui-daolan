import type { KnowledgeEntry, KnowledgeHit } from '@zhijing/contract'
import { Badge, type BadgeTone, cx } from '@zhijing/ui'

export const KIND_LABEL: Record<KnowledgeEntry['kind'], string> = {
  poi: '点位内容',
  faq: 'FAQ',
  document: '文档',
}

export const INTENT_LABEL: Record<string, string> = {
  facility: '找设施',
  goto: '去某地',
  hours: '开放时间',
  intro: '介绍',
  knowledge: '查资料',
  handoff: '转人工',
  unknown: '答不了',
}

export const VIA_LABEL: Record<string, string> = {
  name: '名称',
  alias: '别名',
  pinyin: '拼音',
  homophone: '同音字',
}

export const LANG_LABEL: Record<string, string> = {
  zh: '中文',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁体中文',
}

export const langLabel = (lang: string | null | undefined) =>
  lang ? (LANG_LABEL[lang] ?? lang) : '—'

/** 条目状态：停用、过期、待同步优先显示 */
export function EntryState({ entry }: { entry: KnowledgeEntry }) {
  let tone: BadgeTone = 'success'
  let label = '参与检索'
  if (entry.status === 'archived') {
    tone = 'neutral'
    label = '已停用'
  } else if (entry.expired) {
    tone = 'neutral'
    label = '已过期'
  } else if (entry.syncState === 'stale') {
    tone = 'warning'
    label = '待同步'
  }
  return <Badge tone={tone}>{label}</Badge>
}

/** 命中片段：命中字用主文字色加浅底，其余次文字色 */
export function Highlighted({
  segments,
  className,
}: {
  segments: KnowledgeHit['segments']
  className?: string
}) {
  return (
    <p className={cx('text-small text-text-secondary', className)}>
      {segments.map((s, i) =>
        s.hit ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: 片段顺序固定，只渲染不重排
          <mark key={i} className="rounded-tag bg-accent-subtle text-text-primary">
            {s.text}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: 同上
          <span key={i}>{s.text}</span>
        ),
      )}
    </p>
  )
}
