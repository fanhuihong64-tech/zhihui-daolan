import { useQuery } from '@tanstack/react-query'
import type { Media, StandbyItem, StandbyPlaylist } from '@zhijing/contract'
import { Button, cx, focusRing, IconButton, Input, icon, Select } from '@zhijing/ui'
import {
  ChevronLeft,
  ChevronRight,
  Film,
  ImageIcon,
  MapPin,
  Maximize2,
  Plus,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, toViewerItem } from '../../media/media-viewer.tsx'
import { MediaPicker, mediaThumb } from './media-picker.tsx'
import { Segmented } from './segmented.tsx'

export interface StandbyPoi {
  id: string
  name: string
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
/** 视频「播完为止」时，时间轴上按它的时长算宽度；读不到时长按 15 秒 */
const VIDEO_FALLBACK_S = 15

const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0')

/** 一个时段的说法：18:00–08:00 · 周六、日 */
export function periodText(p: StandbyPlaylist['periods'][number]) {
  const days = p.weekdays.length
    ? ` · 周${[...p.weekdays]
        .sort((a, b) => a - b)
        .map((d) => WEEKDAYS[d - 1])
        .join('、')}`
    : ''
  return `${p.from}–${p.to}${days}`
}

const secondsText = (s: number) =>
  s >= 60 ? `${Math.floor(s / 60)} 分${s % 60 ? ` ${s % 60} 秒` : ''}` : `${s} 秒`

/** 项目素材库里的图片与视频（标题、缩略图、时长），按 ID 查 */
export function useMediaIndex(projectId: string | undefined) {
  const q = useQuery({
    queryKey: ['media', projectId ?? '', 'standby-index'],
    enabled: !!projectId,
    queryFn: () => api.media.list({ projectId: projectId as string, limit: 100 }),
  })
  return useMemo(() => new Map((q.data?.items ?? []).map((m) => [m.id, m])), [q.data])
}

function ItemCard({
  item,
  media,
  poi,
  selected,
  seconds,
  total,
  onSelect,
  onView,
}: {
  item: StandbyItem
  media: Media | undefined
  poi: StandbyPoi | undefined
  selected: boolean
  seconds: number
  total: number
  onSelect: () => void
  onView?: () => void
}) {
  const thumb = media ? mediaThumb(media) : null
  const title = item.kind === 'poi' ? (poi?.name ?? '点位已删除') : (media?.title ?? '素材已删除')
  return (
    <li
      className="relative min-w-24"
      style={{ flex: `${Math.max(seconds, 1) / Math.max(total, 1)} 1 0` }}
    >
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${title}，${item.seconds === null ? '播完为止' : `${item.seconds} 秒`}`}
        onClick={onSelect}
        className={cx(
          focusRing,
          'flex w-full flex-col gap-1 rounded-control border p-1 text-left transition-colors',
          selected
            ? 'border-surface-inverse bg-surface-raised'
            : 'border-line-hairline hover:bg-surface-hover',
        )}
      >
        <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-tag bg-surface-page text-text-muted">
          {thumb ? (
            <MediaThumb
              src={thumb}
              ratio="16/9"
              alt={title}
              label="缩略图"
              className="w-full rounded-none border-0"
              imgClassName="p-1"
            />
          ) : item.kind === 'poi' ? (
            <MapPin {...icon} aria-hidden />
          ) : (
            <Film {...icon} aria-hidden />
          )}
        </span>
        <span className="truncate px-1 text-small text-text-primary">{title}</span>
        <span className="flex items-center gap-1 px-1 text-caption text-text-muted">
          {item.kind === 'video' ? (
            <Film size={12} strokeWidth={1.5} aria-hidden />
          ) : item.kind === 'poi' ? (
            <MapPin size={12} strokeWidth={1.5} aria-hidden />
          ) : (
            <ImageIcon size={12} strokeWidth={1.5} aria-hidden />
          )}
          <span className="font-mono tabular-nums">
            {item.seconds === null ? '播完' : `${item.seconds}s`}
          </span>
          {item.transition === 'fade' && <span>· 淡入</span>}
        </span>
      </button>
      {thumb && onView && (
        <IconButton
          size="sm"
          label={`查看大图：${title}`}
          className="absolute top-1 right-1 bg-surface-card/90"
          onClick={(e) => {
            e.stopPropagation()
            onView()
          }}
        >
          <Maximize2 size={14} strokeWidth={1.5} aria-hidden />
        </IconButton>
      )}
    </li>
  )
}

/** 一份播放列表的时间轴：块宽按停留时长，点块编辑；从素材库加图片视频，或加点位亮点 */
export function Timeline({
  items,
  onChange,
  projectId,
  pois,
  mediaIndex,
  readOnly,
  testId,
}: {
  items: StandbyItem[]
  onChange: (items: StandbyItem[]) => void
  projectId: string
  pois: readonly StandbyPoi[]
  mediaIndex: Map<string, Media>
  readOnly: boolean
  testId: string
}) {
  const [sel, setSel] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [viewIdx, setViewIdx] = useState<number | null>(null)
  const viewable = items.flatMap((i) => {
    const m = mediaIndex.get(i.mediaId ?? '')
    return m && m.kind !== 'audio' ? [m] : []
  })
  const openViewer = (i: StandbyItem) => {
    const m = mediaIndex.get(i.mediaId ?? '')
    if (!m) return
    const at2 = viewable.findIndex((x) => x.id === m.id)
    setViewIdx(Math.max(at2, 0))
  }
  const lengthOf = (i: StandbyItem) =>
    i.seconds ??
    Math.max(
      1,
      Math.round((mediaIndex.get(i.mediaId ?? '')?.durationMs ?? VIDEO_FALLBACK_S * 1000) / 1000),
    )
  const total = items.reduce((n, i) => n + lengthOf(i), 0)
  const at = items.findIndex((i) => i.id === sel)
  const cur = at >= 0 ? (items[at] as StandbyItem) : null
  const put = (next: StandbyItem) => onChange(items.map((i) => (i.id === next.id ? next : i)))
  const [secDraft, setSecDraft] = useState<string | null>(null)
  const commitSeconds = () => {
    if (secDraft === null || !cur) return
    const n = Number.parseInt(secDraft, 10)
    if (Number.isFinite(n)) put({ ...cur, seconds: Math.min(600, Math.max(3, n)) })
    setSecDraft(null)
  }
  const move = (d: -1 | 1) => {
    const j = at + d
    if (at < 0 || j < 0 || j >= items.length) return
    const next = [...items]
    next[at] = items[j] as StandbyItem
    next[j] = items[at] as StandbyItem
    onChange(next)
  }
  const addMedia = (list: Media[]) => {
    const added = list.map<StandbyItem>((m) => ({
      id: newId(),
      kind: m.kind === 'video' ? 'video' : 'image',
      mediaId: m.id,
      poiId: null,
      seconds: m.kind === 'video' ? null : 8,
      transition: 'fade',
    }))
    onChange([...items, ...added])
    setSel(added[0]?.id ?? null)
  }
  const addPoi = (poiId: string) => {
    const item: StandbyItem = {
      id: newId(),
      kind: 'poi',
      mediaId: null,
      poiId,
      seconds: 8,
      transition: 'fade',
    }
    onChange([...items, item])
    setSel(item.id)
  }
  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      {items.length ? (
        <>
          <ol className="flex gap-2 overflow-x-auto pb-1" aria-label="播放顺序（宽度按停留时长）">
            {items.map((i) => (
              <ItemCard
                key={i.id}
                item={i}
                media={mediaIndex.get(i.mediaId ?? '')}
                poi={pois.find((p) => p.id === i.poiId)}
                selected={i.id === sel}
                seconds={lengthOf(i)}
                total={total}
                onSelect={() => {
                  setSecDraft(null)
                  setSel(i.id === sel ? null : i.id)
                }}
                onView={() => openViewer(i)}
              />
            ))}
          </ol>
          <p className="text-small text-text-muted">
            共 <span className="font-mono tabular-nums">{items.length}</span> 项，一轮约{' '}
            {secondsText(total)}，播完从头循环；游客触摸任意处立刻回到首页
          </p>
          <MediaViewer
            open={viewIdx !== null}
            items={viewable.map(toViewerItem)}
            index={viewIdx ?? 0}
            onIndexChange={setViewIdx}
            onClose={() => setViewIdx(null)}
            label="待机素材"
          />
        </>
      ) : (
        <p className="rounded-control border border-dashed border-line-strong px-4 py-6 text-center text-small text-text-muted">
          还没有内容：从素材库加图片或视频，或者加几个点位亮点
        </p>
      )}
      {cur && !readOnly && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-control bg-surface-raised p-2"
          data-testid="standby-item-editor"
        >
          <span className="w-24 shrink-0">
            <Input
              key={cur.id}
              aria-label="停留秒数"
              inputMode="numeric"
              disabled={cur.seconds === null}
              value={secDraft ?? (cur.seconds === null ? '' : String(cur.seconds))}
              placeholder="播完"
              // 边打边记草稿，离开或回车时再按 3–600 秒收拢（不然打「12」会先被收成 3）
              onChange={(e) => setSecDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
              onBlur={() => commitSeconds()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitSeconds()
              }}
              trailing={<span className="text-small text-text-muted">秒</span>}
            />
          </span>
          {cur.kind === 'video' && (
            <Button
              size="sm"
              variant={cur.seconds === null ? 'secondary' : 'ghost'}
              aria-pressed={cur.seconds === null}
              onClick={() =>
                put({
                  ...cur,
                  seconds: cur.seconds === null ? Math.min(600, Math.max(3, lengthOf(cur))) : null,
                })
              }
            >
              播完为止
            </Button>
          )}
          <Segmented
            aria-label="过渡"
            value={cur.transition}
            onChange={(t) => put({ ...cur, transition: t })}
            options={[
              { value: 'fade', label: '淡入' },
              { value: 'none', label: '直接切换' },
            ]}
          />
          <span className="ml-auto flex items-center gap-1">
            <IconButton label="往前挪" size="sm" disabled={at === 0} onClick={() => move(-1)}>
              <ChevronLeft {...icon} aria-hidden />
            </IconButton>
            <IconButton
              label="往后挪"
              size="sm"
              disabled={at === items.length - 1}
              onClick={() => move(1)}
            >
              <ChevronRight {...icon} aria-hidden />
            </IconButton>
            <IconButton
              label="移除这一项"
              size="sm"
              onClick={() => {
                onChange(items.filter((i) => i.id !== cur.id))
                setSel(null)
              }}
            >
              <Trash2 {...icon} aria-hidden />
            </IconButton>
          </span>
        </div>
      )}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            leading={<Plus {...icon} aria-hidden />}
            onClick={() => setPicking(true)}
          >
            从素材库添加
          </Button>
          {pois.length > 0 && (
            <span className="min-w-0 flex-1 tablet:w-(--zj-layout-menu) tablet:flex-none">
              <Select
                aria-label="添加点位亮点"
                size="sm"
                placeholder="添加点位亮点"
                value=""
                onValueChange={(v) => v && addPoi(v)}
                options={pois.map((p) => ({ value: p.id, label: p.name }))}
              />
            </span>
          )}
        </div>
      )}
      <MediaPicker
        projectId={projectId}
        open={picking}
        onOpenChange={setPicking}
        kinds={['image', 'video']}
        multiple
        title="从素材库选待机播放的图片和视频"
        onPick={addMedia}
      />
    </div>
  )
}

/**
 * 待机播放编辑器：默认播放列表 + 按时段的播放列表（时段内用它，可限星期；按顺序第一个命中的生效）。
 */
export function StandbyEditor({
  value,
  onChange,
  projectId,
  pois,
  readOnly,
}: {
  value: StandbyPlaylist
  onChange: (v: StandbyPlaylist) => void
  projectId: string
  pois: readonly StandbyPoi[]
  readOnly: boolean
}) {
  const mediaIndex = useMediaIndex(projectId)
  const [tab, setTab] = useState<string>('default')
  const period = value.periods.find((p) => p.id === tab)
  const setPeriod = (next: StandbyPlaylist['periods'][number]) =>
    onChange({ ...value, periods: value.periods.map((p) => (p.id === next.id ? next : p)) })
  return (
    <div className="flex flex-col gap-3" data-testid="standby-editor">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          aria-label="哪一份播放列表"
          testId="standby-tabs"
          value={period ? tab : 'default'}
          onChange={setTab}
          options={[
            { value: 'default', label: '平时' },
            ...value.periods.map((p) => ({ value: p.id, label: periodText(p) })),
          ]}
        />
        {!readOnly && value.periods.length < 8 && (
          <Button
            size="sm"
            variant="ghost"
            leading={<Plus {...icon} aria-hidden />}
            onClick={() => {
              const p = { id: newId(), from: '18:00', to: '22:00', weekdays: [], items: [] }
              onChange({ ...value, periods: [...value.periods, p] })
              setTab(p.id)
            }}
          >
            按时段换一份
          </Button>
        )}
      </div>
      {period ? (
        <>
          <div className="flex flex-wrap items-center gap-2" data-testid="standby-period">
            <span className="text-small text-text-secondary">时段</span>
            <span className="w-24">
              <Input
                type="time"
                aria-label="开始"
                className="font-mono tabular-nums"
                disabled={readOnly}
                value={period.from}
                onChange={(e) => e.target.value && setPeriod({ ...period, from: e.target.value })}
              />
            </span>
            <span className="text-text-muted">至</span>
            <span className="w-24">
              <Input
                type="time"
                aria-label="结束"
                className="font-mono tabular-nums"
                disabled={readOnly}
                value={period.to}
                onChange={(e) => e.target.value && setPeriod({ ...period, to: e.target.value })}
              />
            </span>
            <fieldset aria-label="只在这些星期" className="flex flex-wrap gap-1">
              {WEEKDAYS.map((w, i) => {
                const day = i + 1
                const on = period.weekdays.includes(day)
                return (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={on}
                    aria-label={`周${w}`}
                    disabled={readOnly}
                    onClick={() =>
                      setPeriod({
                        ...period,
                        weekdays: on
                          ? period.weekdays.filter((d) => d !== day)
                          : [...period.weekdays, day].sort((a, b) => a - b),
                      })
                    }
                    className={cx(
                      focusRing,
                      'size-8 rounded-control border text-small transition-colors',
                      readOnly
                        ? 'zj-obj-flat-disabled'
                        : on
                          ? 'border-surface-inverse bg-surface-inverse text-text-inverse'
                          : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                    )}
                  >
                    {w}
                  </button>
                )
              })}
            </fieldset>
            {!readOnly && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                leading={<Trash2 {...icon} aria-hidden />}
                onClick={() => {
                  onChange({ ...value, periods: value.periods.filter((p) => p.id !== period.id) })
                  setTab('default')
                }}
              >
                删除这个时段
              </Button>
            )}
          </div>
          <p className="text-small text-text-muted">
            不选星期就是每天；结束早于开始表示跨过午夜（如 20:00 至 08:00）
          </p>
          <Timeline
            items={period.items}
            onChange={(items) => setPeriod({ ...period, items })}
            projectId={projectId}
            pois={pois}
            mediaIndex={mediaIndex}
            readOnly={readOnly}
            testId="standby-timeline-period"
          />
        </>
      ) : (
        <Timeline
          items={value.items}
          onChange={(items) => onChange({ ...value, items })}
          projectId={projectId}
          pois={pois}
          mediaIndex={mediaIndex}
          readOnly={readOnly}
          testId="standby-timeline"
        />
      )}
    </div>
  )
}

/**
 * 在上层列表基础上增减：上层的每一项可以勾掉「这台不播」，再在末尾追加这台自己的几项。
 */
export function StandbyAdjust({
  inherited,
  remove,
  add,
  onChange,
  projectId,
  pois,
  readOnly,
}: {
  inherited: StandbyPlaylist
  remove: string[]
  add: StandbyItem[]
  onChange: (next: { remove: string[]; add: StandbyItem[] }) => void
  projectId: string
  pois: readonly StandbyPoi[]
  readOnly: boolean
}) {
  const mediaIndex = useMediaIndex(projectId)
  const all = [
    ...inherited.items,
    ...inherited.periods.flatMap((p) =>
      p.items.filter((i) => !inherited.items.some((x) => x.id === i.id)),
    ),
  ]
  return (
    <div className="flex flex-col gap-3" data-testid="standby-adjust">
      <div className="flex flex-col gap-2">
        <p className="text-small text-text-secondary">上层的内容（点一下切换这台播不播）</p>
        {all.length ? (
          <ul className="flex flex-wrap gap-2">
            {all.map((i) => {
              const off = remove.includes(i.id)
              const title =
                i.kind === 'poi'
                  ? (pois.find((p) => p.id === i.poiId)?.name ?? '点位')
                  : (mediaIndex.get(i.mediaId ?? '')?.title ?? '素材')
              return (
                <li key={i.id}>
                  <button
                    type="button"
                    aria-pressed={!off}
                    disabled={readOnly}
                    onClick={() =>
                      onChange({
                        add,
                        remove: off ? remove.filter((x) => x !== i.id) : [...remove, i.id],
                      })
                    }
                    className={cx(
                      focusRing,
                      'flex h-(--zj-control-sm) items-center gap-1 rounded-control border px-2 text-small transition-colors',
                      readOnly && 'zj-obj-flat-disabled',
                      off
                        ? 'border-line-hairline text-text-secondary line-through'
                        : 'border-line-strong text-text-primary hover:bg-surface-hover',
                    )}
                  >
                    {title}
                    <span className="text-caption text-text-muted">{off ? '这台不播' : '播'}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-small text-text-muted">上层没有放内容</p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-small text-text-secondary">这台另外追加（排在平时列表末尾）</p>
        <Timeline
          items={add}
          onChange={(items) => onChange({ remove, add: items })}
          projectId={projectId}
          pois={pois}
          mediaIndex={mediaIndex}
          readOnly={readOnly}
          testId="standby-timeline-add"
        />
      </div>
    </div>
  )
}
