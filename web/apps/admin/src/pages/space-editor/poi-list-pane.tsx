/**
 * 右栏·没选点位：搜索、分类筛选（标签一排）、点位列表；栏头三个小件——
 * 「分类」「图标」两个各管各的入口，「导入点位表」。没有说明文字。
 */
import type { Poi, PoiIconKey, PoiType } from '@zhijing/contract'
import { FileSpreadsheet, Search, Shapes, Tags } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Choice, Field } from '../../objects/components.tsx'
import { formatNumber } from '../format.ts'
import { IconGlyph } from './icon-glyph.tsx'
import { matchPoi, poisInType, typeIdsOf } from './poi-categories.ts'

export type ListFilter = string | 'all' | 'none'

export function PoiListPane({
  pois,
  types,
  filter,
  onFilter,
  onPick,
  onCategories,
  onIcons,
  onImport,
  start,
}: {
  pois: readonly Poi[]
  types: readonly PoiType[]
  filter: ListFilter
  onFilter: (f: ListFilter) => void
  onPick: (poi: Poi) => void
  onCategories: () => void
  onIcons: () => void
  onImport?: (() => void) | undefined
  /** 还没有点位时的起步区（替代列表） */
  start?: ReactNode
}) {
  const [query, setQuery] = useState('')
  const typeName = useMemo(() => new Map(types.map((t) => [t.id, t.name.zh])), [types])
  /** 点位没单独选图标时，列表里用它第一个分类的图标（地图上也是这么显示的） */
  const typeIcon = useMemo(
    () => new Map(types.flatMap((t) => (t.iconKey ? [[t.id, t.iconKey] as const] : []))),
    [types],
  )
  const uncategorized = pois.filter((p) => typeIdsOf(p).length === 0).length
  const shown = useMemo(
    () =>
      pois
        .filter((p) =>
          filter === 'all'
            ? true
            : filter === 'none'
              ? typeIdsOf(p).length === 0
              : typeIdsOf(p).includes(filter),
        )
        .filter((p) => matchPoi(p, query))
        .sort((a, b) => a.name.zh.localeCompare(b.name.zh, 'zh-Hans-CN')),
    [pois, filter, query],
  )

  const head = (
    <div className="zj-sp-title">
      <h2>
        点位 <span className="zj-sp-count">{formatNumber(pois.length)}</span>
      </h2>
      <button
        type="button"
        className="zj-sp-tool"
        data-testid="zj-open-categories"
        onClick={onCategories}
      >
        <Tags aria-hidden />
        分类
      </button>
      <button type="button" className="zj-sp-tool" data-testid="zj-open-icons" onClick={onIcons}>
        <Shapes aria-hidden />
        图标
      </button>
      {onImport && (
        <button
          type="button"
          className="zj-sp-tool"
          aria-label="导入点位表"
          title="导入点位表"
          data-testid="zj-open-import"
          onClick={onImport}
        >
          <FileSpreadsheet aria-hidden />
        </button>
      )}
    </div>
  )

  if (start)
    return (
      <>
        <div className="zj-sp-side__head">{head}</div>
        <div className="zj-sp-side__scroll">{start}</div>
      </>
    )

  return (
    <>
      <div className="zj-sp-side__head">
        {head}
        <Field
          label="搜点位"
          icon={<Search className="size-4" aria-hidden />}
          placeholder="搜点位"
          value={query}
          data-testid="zj-poi-search"
          onChange={(e) => setQuery(e.target.value)}
        />
        {/* biome-ignore lint/a11y/useSemanticElements: 一排分段按钮，fieldset 的默认边框与 legend 会打乱排版 */}
        <div role="group" className="zj-sp-chips" aria-label="按分类看" data-testid="zj-poi-filter">
          <Choice selected={filter === 'all'} onSelect={() => onFilter('all')}>
            全部
          </Choice>
          {/* 没有点位的分类不占筛选位（分类管理里照样看得到）；正选着的那个留着，免得筛选落空 */}
          {types.map((t) => {
            const n = poisInType(pois, t.id).length
            if (n === 0 && filter !== t.id) return null
            return (
              <Choice key={t.id} selected={filter === t.id} onSelect={() => onFilter(t.id)}>
                {t.name.zh}
                <span className="zj-sp-count">{n}</span>
              </Choice>
            )
          })}
          {uncategorized > 0 && (
            <Choice selected={filter === 'none'} onSelect={() => onFilter('none')}>
              未分类
              <span className="zj-sp-count">{uncategorized}</span>
            </Choice>
          )}
        </div>
      </div>
      <div className="zj-sp-side__scroll">
        <ul className="zj-sp-list" data-testid="zj-poi-list">
          {shown.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="zj-sp-row"
                data-testid="zj-poi-row"
                onClick={() => onPick(p)}
              >
                {(p.iconKey ?? typeIcon.get(typeIdsOf(p)[0] ?? '')) ? (
                  <IconGlyph
                    name={(p.iconKey ?? typeIcon.get(typeIdsOf(p)[0] ?? '')) as PoiIconKey}
                    className="zj-sp-glyph"
                  />
                ) : (
                  <span className="zj-sp-glyph" />
                )}
                <span className="zj-sp-row__name">{p.name.zh}</span>
                <span className="zj-sp-row__meta">
                  {typeIdsOf(p)
                    .map((id) => typeName.get(id))
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
