import { useQueryClient } from '@tanstack/react-query'
import type { Poi, PoiIconKey } from '@zhijing/contract'
import { countByCategory, inferIconKey, POI_CATEGORY_GROUPS } from '@zhijing/core'
import { Button, cx, Dialog, focusRing, icon, Tooltip, useToast } from '@zhijing/ui'
import { Hash, Shapes, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { toUserMessage } from '../states.tsx'
import { IconGlyph } from './icon-glyph.tsx'
import { IconManager } from './icon-manager.tsx'

/**
 * 分类筛选：终端首页的 6 个分类按钮，每个显示挂了几个点（按点位实际图标归类，没选图标按名称猜，
 * 和终端同一规则）。点一下只看这一类（列表与地图），再点取消；0 个的置灰并说明怎么归进来。
 */
export function CategoryFilter({
  pois,
  value,
  onChange,
}: {
  pois: readonly Poi[]
  value: string | null
  onChange: (key: string | null) => void
}) {
  const counts = countByCategory(pois.map((p) => ({ iconKey: p.iconKey, name: p.name.zh })))
  const chip = (on: boolean, disabled: boolean) =>
    cx(
      focusRing,
      'inline-flex h-(--zj-control-sm) items-center gap-1.5 rounded-round border px-2.5 text-small transition-colors',
      on
        ? 'border-accent-secondary text-accent-secondary'
        : 'border-line-hairline text-text-secondary hover:bg-surface-hover hover:text-text-primary',
      disabled && 'pointer-events-none opacity-40',
    )
  return (
    <fieldset
      className="m-0 flex flex-wrap gap-1.5 border-0 p-0"
      aria-label="按分类看"
      data-testid="category-filter"
    >
      <button
        type="button"
        aria-pressed={value === null}
        className={chip(value === null, false)}
        onClick={() => onChange(null)}
      >
        全部 <span className="font-mono tabular-nums">{pois.length}</span>
      </button>
      {POI_CATEGORY_GROUPS.map((g) => {
        const n = counts[g.key] ?? 0
        const button = (
          <button
            key={g.key}
            type="button"
            data-category={g.key}
            data-count={n}
            aria-pressed={value === g.key}
            aria-disabled={n === 0 || undefined}
            className={chip(value === g.key, n === 0)}
            onClick={() => n > 0 && onChange(value === g.key ? null : g.key)}
          >
            <IconGlyph name={g.iconKey as PoiIconKey} className="size-4" />
            {g.label} <span className="font-mono tabular-nums">{n}</span>
          </button>
        )
        return n === 0 ? (
          <Tooltip key={g.key} content="还没有点位归到这一类：给点位选这一类的图标就会归进来">
            <span className="inline-flex">{button}</span>
          </Tooltip>
        ) : (
          button
        )
      })}
    </fieldset>
  )
}

/** 点位列表上方的批量工具：图标管理、按名称配图标、按名称重新生成编号 */
export function PoiTools({
  projectId,
  spaceId,
  pois,
  onChanged,
}: {
  projectId: string
  spaceId: string
  pois: readonly Poi[]
  onChanged: () => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [iconsOpen, setIconsOpen] = useState(false)
  const [codes, setCodes] = useState<{
    items: { id: string; name: string; before: string | null; after: string }[]
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const guessable = pois
    .filter((p) => !p.iconKey)
    .map((p) => ({ id: p.id, iconKey: inferIconKey(p.name.zh) as PoiIconKey | null }))
    .filter((p): p is { id: string; iconKey: PoiIconKey } => p.iconKey !== null)

  const autoIcons = async () => {
    setBusy(true)
    try {
      for (let i = 0; i < guessable.length; i += 500)
        await api.poi.batchUpdate({ items: guessable.slice(i, i + 500) })
      toast({ tone: 'success', title: `已按名称给 ${guessable.length} 个点位配图标` })
      await qc.invalidateQueries({ queryKey: keys.pois(projectId) })
      onChanged()
    } catch (e) {
      toast({ tone: 'danger', title: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  const previewCodes = async () => {
    setBusy(true)
    try {
      setCodes(await api.poi.regenerateCodes({ spaceId, dryRun: true }))
    } catch (e) {
      toast({ tone: 'danger', title: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  const applyCodes = async (onlyEmpty: boolean) => {
    setBusy(true)
    try {
      const r = await api.poi.regenerateCodes({ spaceId, onlyEmpty })
      toast({ tone: 'success', title: `已改 ${r.items.length} 个编号` })
      setCodes(null)
      await qc.invalidateQueries({ queryKey: keys.pois(projectId) })
      onChanged()
    } catch (e) {
      toast({ tone: 'danger', title: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }
  const emptyCount = codes?.items.filter((i) => i.before === null).length ?? 0

  return (
    <div className="flex flex-wrap gap-1" role="toolbar" aria-label="点位批量工具">
      <Button
        size="sm"
        variant="ghost"
        leading={<Shapes {...icon} aria-hidden />}
        onClick={() => setIconsOpen(true)}
      >
        图标
      </Button>
      {guessable.length > 0 && (
        <Tooltip content="没选图标的点位，按名称里的词配上（停车场 → 停车、卫生间 → 厕所）">
          <Button
            size="sm"
            variant="ghost"
            leading={<Sparkles {...icon} aria-hidden />}
            loading={busy}
            onClick={() => void autoIcons()}
          >
            按名称配图标 <span className="font-mono tabular-nums">{guessable.length}</span>
          </Button>
        </Tooltip>
      )}
      {pois.length > 0 && (
        <Tooltip content="按名称拼音首字母重排编号，如 韶山广场 → SSGC；先看一眼再改">
          <Button
            size="sm"
            variant="ghost"
            leading={<Hash {...icon} aria-hidden />}
            loading={busy && !codes}
            onClick={() => void previewCodes()}
          >
            重新生成编号
          </Button>
        </Tooltip>
      )}
      <IconManager projectId={projectId} open={iconsOpen} onOpenChange={setIconsOpen} />
      <Dialog
        open={codes !== null}
        onOpenChange={(open) => !open && setCodes(null)}
        title="按名称重新生成编号"
        description={
          codes?.items.length
            ? `会改 ${codes.items.length} 个点位的编号；编号用在终端搜索和打印的点位牌上`
            : '所有点位的编号已经和名称对上了'
        }
        width="wide"
        footer={
          codes?.items.length ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setCodes(null)}>
                取消
              </Button>
              {emptyCount > 0 && emptyCount < codes.items.length && (
                <Button loading={busy} onClick={() => void applyCodes(true)}>
                  只补空的 {emptyCount} 个
                </Button>
              )}
              <Button variant="primary" loading={busy} onClick={() => void applyCodes(false)}>
                全部改
              </Button>
            </div>
          ) : (
            <Button onClick={() => setCodes(null)}>好</Button>
          )
        }
      >
        {codes && codes.items.length > 0 && (
          <ul
            className="flex max-h-(--zj-layout-popover) flex-col divide-y divide-line-hairline overflow-auto"
            data-testid="code-preview"
          >
            {codes.items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2 text-small">
                <span className="min-w-0 flex-1 truncate text-text-primary">{i.name}</span>
                <span className="font-mono text-text-muted">{i.before ?? '无'}</span>
                <span aria-hidden className="text-text-muted">
                  →
                </span>
                <span className="font-mono text-text-primary">{i.after}</span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  )
}
