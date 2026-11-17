import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PoiMediaItem, PoiMediaState, PoiPlayback, ProjectLanguage } from '@zhijing/contract'
import {
  Button,
  cx,
  focusRing,
  IconButton,
  Input,
  icon,
  Notice,
  Skeleton,
  Switch,
  useToast,
} from '@zhijing/ui'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Film,
  GripVertical,
  ImagePlus,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Trash2,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, toViewerItem } from '../../media/media-viewer.tsx'
import { useUpload } from '../../upload/UploadTray.tsx'
import { formatDuration, langName } from '../content/shared.tsx'
import { Segmented } from '../customize/segmented.tsx'
import { LoadError, toUserMessage } from '../states.tsx'
import { usePoiContent } from './narration-panel.tsx'

const key = (poiId: string) => ['poi-media', poiId] as const

/** 这一项在播放时占多久（毫秒）；视频片长未知为 null */
function lengthOf(item: PoiMediaItem, playback: PoiPlayback): number | null {
  return item.kind === 'image' ? (item.dwellMs ?? playback.imageMs) : item.durationMs
}

const seconds = (ms: number) => `${Math.round(ms / 100) / 10} 秒`

/**
 * 点位面板「图片与视频」：拖入上传、拖动排序、设封面、每项说明（按启用语种）、图片停留秒数、视频播完下一项或循环与静音；
 * 点位的翻页方式与讲解让路规则；时间轴预览（谁在前、各多少秒、总时长）与试播。发布后原样进内容包，终端离线按这个播。
 */
export function PoiMediaPanel({
  projectId,
  poiId,
  compact,
}: {
  projectId: string
  poiId: string
  /** 空间页右栏：不摆说明句，投放区收成一块凹槽 */
  compact?: boolean
}) {
  const session = useSession()
  const canEdit = can(session, 'media.asset.upload')
  const { toast } = useToast()
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: key(poiId),
    queryFn: () => api.media.ofPoi({ poiId }),
    // 视频转码中：每 1.5 秒看一次进度
    refetchInterval: (q) =>
      q.state.data?.items.some(
        (i) => i.transcode.status === 'pending' || i.transcode.status === 'running',
      )
        ? 1500
        : false,
  })
  const content = usePoiContent(poiId)
  const langs = useMemo(
    () => content.data?.languages.filter((l) => l.enabled) ?? [],
    [content.data?.languages],
  )
  const [selected, setSelected] = useState<string | null>(null)
  const [viewIdx, setViewIdx] = useState<number | null>(null)
  const set = (state: PoiMediaState) => qc.setQueryData(key(poiId), state)
  const onError = (title: string) => (e: unknown) =>
    toast({ tone: 'danger', title, description: toUserMessage(e) })

  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null)
  const { uploadFiles } = useUpload()
  // 统一走上传面板（B4-1）：并发带进度地传，传完按顺序挂成封面 / 图集 / 视频
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      let state = query.data
      setUploading({ done: 0, total: files.length })
      const media = await uploadFiles(files, { projectId })
      for (const [i, item] of media.entries()) {
        const hasCover = state?.items.some((x) => x.role === 'cover')
        state = await api.media.attach({
          poiId,
          mediaId: item.id,
          role: item.kind === 'video' ? 'video' : hasCover ? 'gallery' : 'cover',
        })
        set(state)
        setUploading({ done: i + 1, total: files.length })
      }
      return state
    },
    onSettled: () => setUploading(null),
    onError: onError('没传上去'),
  })
  const reorder = useMutation({
    mutationFn: (mediaIds: string[]) => api.media.reorderPoi({ poiId, mediaIds }),
    onMutate: (mediaIds) => {
      const prev = query.data
      if (prev) {
        const byId = new Map(prev.items.map((i) => [i.id, i]))
        set({ ...prev, items: mediaIds.map((id) => byId.get(id) as PoiMediaItem) })
      }
      return prev
    },
    onSuccess: set,
    onError: (e, _v, prev) => {
      if (prev) set(prev)
      onError('顺序没保存')(e)
    },
  })
  const patch = useMutation({
    mutationFn: (input: Omit<Parameters<typeof api.media.updatePoiItem>[0], 'poiId'>) =>
      api.media.updatePoiItem({ poiId, ...input }),
    onSuccess: set,
    onError: onError('没保存'),
  })
  const cover = useMutation({
    mutationFn: (mediaId: string) => api.media.attach({ poiId, mediaId, role: 'cover' }),
    onSuccess: set,
    onError: onError('没设成封面'),
  })
  const remove = useMutation({
    mutationFn: (mediaId: string) => api.media.detach({ poiId, mediaId }),
    onSuccess: set,
    onError: onError('没移除'),
  })
  const playbackMut = useMutation({
    mutationFn: (input: Partial<Omit<PoiPlayback, 'version'>>) =>
      api.media.setPlayback({ poiId, ...input }),
    onSuccess: set,
    onError: onError('播放设置没保存'),
  })

  if (query.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <Skeleton className="h-(--zj-layout-bottom-nav)" />
        <Skeleton className="h-(--zj-control-lg)" />
        <Skeleton className="h-(--zj-layout-bottom-nav)" />
      </div>
    )
  if (query.isError) return <LoadError error={query.error} onRetry={() => query.refetch()} />

  const { items, playback } = query.data
  const images = items.filter((i) => i.kind === 'image').length
  const videos = items.length - images
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return
    const ids = items.map((i) => i.id)
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id as string)
    reorder.mutate(ids)
  }

  return (
    <section aria-label="图片与视频" className="flex flex-col gap-6" data-testid="poi-media-panel">
      <p className={cx('text-small text-text-secondary', compact && 'hidden')}>
        终端打开这个点位时，按下面的顺序播放图片和视频
        {items.length > 0 && (
          <>
            {' '}
            · 图片 <span className="font-mono tabular-nums text-text-primary">{images}</span> 张 ·
            视频 <span className="font-mono tabular-nums text-text-primary">{videos}</span> 段
          </>
        )}
      </p>

      {canEdit && (
        <DropZone
          compact={compact}
          busy={upload.isPending}
          progress={uploading}
          onFiles={(files) => upload.mutate(files)}
        />
      )}

      {items.length > 0 && (
        <>
          <Timeline
            items={items}
            playback={playback}
            selected={selected}
            onSelect={(id) => {
              setSelected(id)
              document
                .getElementById(`poi-media-${id}`)
                ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
            }}
            onView={(id) => setViewIdx(items.findIndex((x) => x.id === id))}
          />
          <section aria-labelledby="poi-media-order" className="flex flex-col gap-2">
            <h3 id="poi-media-order" className="text-small font-medium text-text-primary">
              播放顺序
            </h3>
            {!compact && (
              <p className="text-caption text-text-muted">按住左侧把手拖动，或用上下箭头调整先后</p>
            )}
            <ol className="flex flex-col divide-y divide-line-hairline border-y border-line-hairline">
              {items.map((item, index) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  index={index}
                  count={items.length}
                  playback={playback}
                  langs={langs}
                  selected={selected === item.id}
                  disabled={!canEdit}
                  onSelect={() => setSelected(item.id)}
                  onMove={(to) => move(index, to)}
                  onDropFrom={(from) => move(from, index)}
                  onPatch={(input) => patch.mutate({ mediaId: item.id, ...input })}
                  onCover={() => cover.mutate(item.id)}
                  onRemove={() => remove.mutate(item.id)}
                  onView={() => setViewIdx(items.findIndex((x) => x.id === item.id))}
                />
              ))}
            </ol>
          </section>
          <PlaybackSettings
            playback={playback}
            disabled={!canEdit}
            onChange={(input) => playbackMut.mutate(input)}
          />
        </>
      )}
      {items.length === 0 && !canEdit && (
        <p className="text-small text-text-muted">这个点位还没有图片和视频</p>
      )}
      <MediaViewer
        open={viewIdx !== null}
        items={items.map(toViewerItem)}
        index={viewIdx ?? 0}
        onIndexChange={setViewIdx}
        onClose={() => setViewIdx(null)}
        label="点位图片"
      />
    </section>
  )
}

function DropZone({
  compact,
  busy,
  progress,
  onFiles,
}: {
  compact?: boolean | undefined
  busy: boolean
  progress: { done: number; total: number } | null
  onFiles: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const take = (list: FileList | null | undefined) => {
    const files = [...(list ?? [])].filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/') || !f.type,
    )
    if (files.length) onFiles(files)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 拖放区；键盘与读屏走里面的「选择文件」按钮
    <div
      data-testid="poi-media-drop"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        if (!busy) take(e.dataTransfer.files)
      }}
      className={cx(
        'flex flex-col items-start gap-3 rounded-card border border-dashed p-4 transition-colors',
        over ? 'border-text-primary bg-surface-hover' : 'border-line-strong',
      )}
    >
      <div className={cx('flex flex-col gap-1', compact && 'hidden')}>
        <span className="text-body text-text-primary">把图片或视频拖到这里，可以一次放多个</span>
        <span className="text-caption text-text-muted">
          支持常见图片和视频格式；不是 H.264 或超过 1080p 的视频会在后台自动转成终端能流畅播放的格式
        </span>
      </div>
      <Button
        size="sm"
        leading={<ImagePlus {...icon} aria-hidden />}
        loading={busy}
        onClick={() => input.current?.click()}
      >
        {compact ? '加图片或视频' : '选择文件'}
      </Button>
      {progress && (
        <span className="font-mono text-caption text-text-muted tabular-nums" aria-live="polite">
          正在上传 {progress.done} / {progress.total}
        </span>
      )}
      <input
        ref={input}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        data-testid="poi-media-file"
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}

/** 时间轴：每项一段，宽度按时长；循环视频标「循环」；试播时竖线走到当前项 */
function Timeline({
  items,
  playback,
  selected,
  onSelect,
  onView,
}: {
  items: PoiMediaItem[]
  playback: PoiPlayback
  selected: string | null
  onSelect: (id: string) => void
  onView: (id: string) => void
}) {
  const lengths = items.map((i) => lengthOf(i, playback))
  const known = lengths.every((l) => l != null)
  const total = lengths.reduce<number>((n, l) => n + (l ?? 0), 0)
  const hasLoop =
    playback.advance === 'auto' && items.some((i) => i.kind === 'video' && i.videoEnd === 'loop')
  const [cursor, setCursor] = useState<number | null>(null)
  const playing = cursor != null
  const current = cursor != null ? items[cursor] : undefined
  const manual = playback.advance === 'manual'

  // 试播：图片按停留秒数、视频按播完往下走；手动翻页时不自动走
  useEffect(() => {
    if (cursor == null || manual) return
    const item = items[cursor]
    if (item?.kind !== 'image') return
    const t = setTimeout(
      () => setCursor((c) => (c == null ? c : (c + 1) % items.length)),
      lengthOf(item, playback) ?? playback.imageMs,
    )
    return () => clearTimeout(t)
  }, [cursor, items, manual, playback])
  useEffect(() => {
    if (cursor != null && cursor >= items.length) setCursor(null)
  }, [cursor, items.length])

  return (
    <section aria-labelledby="poi-media-timeline" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="poi-media-timeline" className="text-small font-medium text-text-primary">
          播放预览
        </h3>
        <span className="text-small text-text-secondary" data-testid="poi-media-total">
          播一遍{' '}
          <span className="font-mono tabular-nums text-text-primary">
            {known ? formatDuration(total) : `约 ${formatDuration(total)} 以上`}
          </span>
        </span>
      </div>
      <ol className="flex h-12 gap-1" data-testid="poi-media-timeline">
        {items.map((item, i) => {
          const len = lengths[i]
          const active = current?.id === item.id || (!playing && selected === item.id)
          return (
            <li
              key={item.id}
              className="flex min-w-8 basis-0"
              style={{ flexGrow: Math.max(len ?? playback.imageMs, 1000) }}
            >
              <button
                type="button"
                aria-label={`第 ${i + 1} 项，${item.kind === 'image' ? '图片' : '视频'}，${len != null ? seconds(len) : '时长未知'}`}
                onClick={() => onSelect(item.id)}
                data-testid="poi-media-segment"
                className={cx(
                  focusRing,
                  'relative flex w-full flex-col justify-between overflow-hidden rounded-tag border px-2 py-1 text-left transition-colors',
                  active
                    ? 'border-accent-primary bg-accent-subtle'
                    : 'border-line-hairline bg-surface-raised hover:bg-surface-hover',
                )}
              >
                <span className="flex items-center gap-1 text-caption text-text-secondary">
                  <span className="font-mono tabular-nums">{i + 1}</span>
                  {item.kind === 'video' && <Film className="size-4" aria-hidden />}
                  {item.kind === 'video' &&
                    item.videoEnd === 'loop' &&
                    playback.advance === 'auto' && <Repeat className="size-4" aria-hidden />}
                </span>
                <span className="truncate font-mono text-caption text-text-muted tabular-nums">
                  {len != null ? seconds(len) : '—'}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      {hasLoop && (
        <p className="text-caption text-text-muted">
          设了「循环这一段」的视频会一直重复，后面的项要游客点下一页才会出现
        </p>
      )}
      <div className="flex flex-col gap-2">
        {current && (
          <div className="relative overflow-hidden rounded-card border border-line-hairline bg-surface-raised">
            <div className="aspect-video w-full">
              {current.kind === 'image' ? (
                <MediaThumb
                  media={current}
                  tier={960}
                  ratio="16/9"
                  alt={current.title}
                  label="图片"
                  className="size-full rounded-none border-0"
                  onClick={() => onView(current.id)}
                />
              ) : (
                <video
                  key={current.id}
                  src={assetUrl(current.assetId)}
                  poster={current.posterAssetId ? assetUrl(current.posterAssetId) : undefined}
                  autoPlay
                  playsInline
                  muted={current.muted}
                  loop={current.videoEnd === 'loop' && !manual}
                  onEnded={() => {
                    if (!manual) setCursor((c) => (c == null ? c : (c + 1) % items.length))
                  }}
                  className="size-full object-contain"
                />
              )}
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            leading={playing ? <Pause {...icon} aria-hidden /> : <Play {...icon} aria-hidden />}
            onClick={() => setCursor(playing ? null : 0)}
          >
            {playing ? '停止试播' : '试播一遍'}
          </Button>
          {playing && (
            <>
              <IconButton
                size="sm"
                label="上一项"
                onClick={() => setCursor((c) => ((c ?? 0) - 1 + items.length) % items.length)}
              >
                <ChevronLeft {...icon} aria-hidden />
              </IconButton>
              <IconButton
                size="sm"
                label="下一项"
                onClick={() => setCursor((c) => ((c ?? 0) + 1) % items.length)}
              >
                <ChevronRight {...icon} aria-hidden />
              </IconButton>
              <span className="font-mono text-caption text-text-muted tabular-nums">
                {(cursor ?? 0) + 1} / {items.length}
                {manual ? ' · 手动翻页' : ''}
              </span>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function PlaybackSettings({
  playback,
  disabled,
  onChange,
}: {
  playback: PoiPlayback
  disabled: boolean
  onChange: (input: Partial<Omit<PoiPlayback, 'version'>>) => void
}) {
  const id = useId()
  const [secs, setSecs] = useState(String(playback.imageMs / 1000))
  useEffect(() => setSecs(String(playback.imageMs / 1000)), [playback.imageMs])
  const commit = () => {
    const n = Math.round(Number(secs) * 1000)
    if (!Number.isFinite(n) || n < 1000 || n > 120_000) {
      setSecs(String(playback.imageMs / 1000))
      return
    }
    if (n !== playback.imageMs) onChange({ imageMs: n })
  }
  return (
    <section aria-labelledby="poi-media-settings" className="flex flex-col gap-4">
      <h3 id="poi-media-settings" className="text-small font-medium text-text-primary">
        播放方式
      </h3>
      <div className="flex flex-col gap-2">
        <span id={`${id}-advance`} className="text-small text-text-secondary">
          翻页方式
        </span>
        <Segmented
          aria-labelledby={`${id}-advance`}
          testId="poi-media-advance"
          disabled={disabled}
          value={playback.advance}
          onChange={(advance) => onChange({ advance })}
          options={[
            { value: 'auto', label: '自动轮播' },
            { value: 'manual', label: '游客手动翻页' },
          ]}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-secs`} className="text-small text-text-secondary">
          每张图片默认停留
        </label>
        <div className="flex items-center gap-2">
          <div className="w-24 shrink-0">
            <Input
              id={`${id}-secs`}
              data-testid="poi-media-default-secs"
              type="number"
              inputMode="decimal"
              min={1}
              max={120}
              step={1}
              disabled={disabled}
              value={secs}
              onChange={(e) => setSecs(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => e.key === 'Enter' && commit()}
            />
          </div>
          <span className="text-small text-text-secondary">秒，单张可以在播放顺序里另设</span>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span id={`${id}-narration`} className="text-small text-text-secondary">
          视频有声音、讲解也在播时
        </span>
        <Segmented
          aria-labelledby={`${id}-narration`}
          testId="poi-media-narration"
          disabled={disabled}
          value={playback.narration}
          onChange={(narration) => onChange({ narration })}
          options={[
            { value: 'pause_narration', label: '先暂停讲解' },
            { value: 'mute_video', label: '讲解优先，视频静音' },
          ]}
        />
      </div>
    </section>
  )
}

function ItemRow({
  item,
  index,
  count,
  playback,
  langs,
  selected,
  disabled,
  onSelect,
  onMove,
  onDropFrom,
  onPatch,
  onCover,
  onRemove,
  onView,
}: {
  item: PoiMediaItem
  index: number
  count: number
  playback: PoiPlayback
  langs: ProjectLanguage[]
  selected: boolean
  disabled: boolean
  onSelect: () => void
  onMove: (to: number) => void
  /** 别的行拖到这一行上：从 from 挪到这一行的位置 */
  onDropFrom: (from: number) => void
  onPatch: (input: {
    caption?: Record<string, string>
    dwellMs?: number | null
    videoEnd?: 'next' | 'loop'
    muted?: boolean
  }) => void
  onCover: () => void
  onRemove: () => void
  onView: () => void
}) {
  const id = useId()
  const [dragOver, setDragOver] = useState(false)
  const [secs, setSecs] = useState(item.dwellMs ? String(item.dwellMs / 1000) : '')
  useEffect(() => setSecs(item.dwellMs ? String(item.dwellMs / 1000) : ''), [item.dwellMs])
  const [captionOpen, setCaptionOpen] = useState(Object.keys(item.caption).length > 0)
  const thumb = item.thumbAssetId ?? item.posterAssetId
  const transcoding = item.transcode.status === 'pending' || item.transcode.status === 'running'
  const commitSecs = () => {
    const t = secs.trim()
    if (!t) {
      if (item.dwellMs != null) onPatch({ dwellMs: null })
      return
    }
    const n = Math.round(Number(t) * 1000)
    if (!Number.isFinite(n) || n < 1000 || n > 120_000) {
      setSecs(item.dwellMs ? String(item.dwellMs / 1000) : '')
      return
    }
    if (n !== item.dwellMs) onPatch({ dwellMs: n })
  }
  return (
    <li
      id={`poi-media-${item.id}`}
      data-testid="poi-media-item"
      data-kind={item.kind}
      aria-labelledby={`${id}-title`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('text/x-zj-media-index')) return
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        const from = Number(e.dataTransfer.getData('text/x-zj-media-index'))
        setDragOver(false)
        if (!Number.isInteger(from) || from === index) return
        e.preventDefault()
        onDropFrom(from)
      }}
      className={cx(
        'flex flex-col gap-3 py-3 transition-colors',
        dragOver && 'bg-surface-hover',
        selected && 'bg-surface-hover',
      )}
    >
      <div className="flex items-center gap-3">
        <span
          draggable={!disabled}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/x-zj-media-index', String(index))
            e.dataTransfer.effectAllowed = 'move'
          }}
          className={cx(
            'flex h-12 w-6 shrink-0 items-center justify-center text-text-muted',
            !disabled && 'cursor-grab active:cursor-grabbing',
          )}
          role="img"
          aria-label="拖动排序"
        >
          <GripVertical {...icon} aria-hidden />
        </span>
        <span className="relative size-12 shrink-0">
          <button
            type="button"
            onClick={onSelect}
            className={cx(
              focusRing,
              'relative size-12 overflow-hidden rounded-tag border border-line-hairline bg-surface-raised',
            )}
            aria-label={`在时间轴上选中第 ${index + 1} 项`}
          >
            {thumb ? (
              <MediaThumb
                src={assetUrl(thumb)}
                ratio="1/1"
                alt=""
                label="缩略图"
                transparent={item.kind === 'image'}
                className="size-full rounded-none border-0"
                imgClassName="p-1"
              />
            ) : (
              <Film {...icon} aria-hidden className="m-auto text-text-muted" />
            )}
          </button>
          {item.kind === 'image' && (
            <IconButton
              size="sm"
              label={`查看大图：${item.title}`}
              className="absolute -right-1 -bottom-1 size-6 bg-surface-card/90"
              onClick={onView}
            >
              <Maximize2 size={12} strokeWidth={1.5} aria-hidden />
            </IconButton>
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span id={`${id}-title`} className="flex items-center gap-2 text-small text-text-primary">
            <span className="font-mono tabular-nums text-text-muted">{index + 1}</span>
            <span className="truncate">{item.title}</span>
          </span>
          <span className="text-caption text-text-muted">
            {item.kind === 'image' ? '图片' : '视频'}
            {item.role === 'cover' && ' · 封面'}
            {item.kind === 'video' &&
              item.durationMs != null &&
              ` · ${formatDuration(item.durationMs)}`}
            {item.kind === 'image' && ` · ${seconds(lengthOf(item, playback) ?? playback.imageMs)}`}
          </span>
        </div>
        <div className="flex shrink-0 items-center">
          <IconButton
            size="sm"
            label="往前挪"
            disabled={disabled || index === 0}
            onClick={() => onMove(index - 1)}
          >
            <ArrowUp {...icon} aria-hidden />
          </IconButton>
          <IconButton
            size="sm"
            label="往后挪"
            disabled={disabled || index === count - 1}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown {...icon} aria-hidden />
          </IconButton>
          <IconButton size="sm" label="从这个点位移除" disabled={disabled} onClick={onRemove}>
            <Trash2 {...icon} aria-hidden />
          </IconButton>
        </div>
      </div>

      {transcoding && (
        <div className="flex flex-col gap-1 pl-8" aria-live="polite">
          <div className="h-1 overflow-hidden rounded-round bg-surface-raised">
            <div
              className="h-full origin-left bg-text-primary transition-transform"
              style={{ transform: `scaleX(${item.transcode.progress / 100})` }}
            />
          </div>
          <span className="font-mono text-caption text-text-muted tabular-nums">
            正在转成终端能流畅播放的格式 {item.transcode.progress}%
          </span>
        </div>
      )}
      {item.transcode.status === 'failed' && (
        <div className="pl-8">
          <Notice tone="warning">
            {item.transcode.error ?? '转码失败'}；终端会试着直接播原文件，建议换成
            MP4（H.264）重新上传
          </Notice>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-8">
        {item.kind === 'image' ? (
          <>
            <div className="flex items-center gap-2 text-small text-text-secondary">
              停留
              <div className="w-24 shrink-0">
                <Input
                  aria-label={`第 ${index + 1} 张停留秒数`}
                  data-testid="poi-media-item-secs"
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={120}
                  step={1}
                  placeholder={String(playback.imageMs / 1000)}
                  disabled={disabled}
                  value={secs}
                  onChange={(e) => setSecs(e.target.value)}
                  onBlur={commitSecs}
                  onKeyDown={(e) => e.key === 'Enter' && commitSecs()}
                />
              </div>
              秒
            </div>
            {item.role !== 'cover' && (
              <Button size="sm" variant="ghost" disabled={disabled} onClick={onCover}>
                设为封面
              </Button>
            )}
          </>
        ) : (
          <>
            <Segmented
              aria-label={`第 ${index + 1} 段视频播完后`}
              disabled={disabled}
              value={item.videoEnd}
              onChange={(videoEnd) => onPatch({ videoEnd })}
              options={[
                { value: 'next', label: '播完下一项' },
                { value: 'loop', label: '循环这一段' },
              ]}
            />
            <Switch
              label="静音"
              disabled={disabled}
              checked={item.muted}
              onCheckedChange={(muted) => onPatch({ muted })}
            />
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={captionOpen}
          onClick={() => setCaptionOpen((v) => !v)}
        >
          {captionOpen ? '收起说明' : Object.keys(item.caption).length ? '说明' : '加说明'}
        </Button>
      </div>

      {captionOpen && (
        <div className="flex flex-col gap-2 pl-8">
          {langs.map((l) => (
            <CaptionInput
              key={l.lang}
              lang={l}
              value={item.caption[l.lang] ?? ''}
              disabled={disabled}
              onCommit={(text) => onPatch({ caption: { [l.lang]: text } })}
            />
          ))}
          <span className="text-caption text-text-muted">显示在图片或视频下方，可以留空</span>
        </div>
      )}
    </li>
  )
}

function CaptionInput({
  lang,
  value,
  disabled,
  onCommit,
}: {
  lang: ProjectLanguage
  value: string
  disabled: boolean
  onCommit: (text: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft.trim())
  }
  return (
    <Input
      aria-label={`${langName(lang.lang)}说明`}
      placeholder={`${langName(lang.lang)}说明`}
      maxLength={200}
      disabled={disabled}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  )
}
