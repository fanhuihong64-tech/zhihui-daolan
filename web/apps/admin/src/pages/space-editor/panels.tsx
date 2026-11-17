import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { DeviceSlot, Poi, PoiIconKey, Space } from '@zhijing/contract'
import { POI_ICON_KEYS } from '@zhijing/contract'
import { mergePoiBlocks } from '@zhijing/core'
import {
  Badge,
  Button,
  cx,
  Field,
  focusRing,
  Input,
  icon,
  Select,
  Tooltip,
  useToast,
} from '@zhijing/ui'
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { HEADING_OPTIONS, PositionMap } from '../devices/position-map.tsx'
import { toUserMessage } from '../states.tsx'
import { moveBy, moveItem } from './drag-sort.ts'
import { IconGlyph } from './icon-glyph.tsx'
import type { Pixel } from './map-shared.ts'
import { POI_ICON_LABELS } from './markers.ts'
import { RENAME_REASON, renameSpaceInput, SPACE_NAME_MAX } from './space-tree-logic.ts'
import { type EditorActions, uploadBasemap, useBasemaps } from './use-editor.ts'

export const LEVEL_OPTIONS = [
  { value: 'far', label: '远处就显示', description: '主要景点、出入口' },
  { value: 'mid', label: '放大一级后显示', description: '次要点位，远处会挤在一起时用' },
  { value: 'near', label: '贴近才显示', description: '厕所、垃圾桶一类的设施' },
] as const

/** 21 枚图标的选择格：方向键可在格子间移动（原生单选组） */
export function IconPicker({
  value,
  onChange,
  disabled,
}: {
  value: PoiIconKey | null
  onChange: (key: PoiIconKey) => void
  disabled?: boolean
}) {
  const name = useId()
  return (
    <fieldset className="m-0 grid grid-cols-7 gap-1 border-0 p-0" disabled={disabled}>
      <legend className="sr-only">图标</legend>
      {POI_ICON_KEYS.map((key) => (
        <Tooltip key={key} content={POI_ICON_LABELS[key]}>
          <label
            className={cx(
              'flex aspect-square cursor-pointer items-center justify-center rounded-control border text-text-secondary transition-colors has-focus-visible:outline-2 has-focus-visible:outline-(--zj-focus-ring)',
              value === key
                ? 'border-accent-secondary bg-(--zj-map-marker-selected-fill) text-(--zj-map-poi-ring)'
                : 'border-line-hairline hover:bg-surface-hover hover:text-text-primary',
            )}
          >
            <input
              type="radio"
              name={name}
              value={key}
              checked={value === key}
              onChange={() => onChange(key)}
              className="sr-only"
              aria-label={POI_ICON_LABELS[key]}
            />
            <IconGlyph name={key} />
          </label>
        </Tooltip>
      ))}
    </fieldset>
  )
}

/**
 * 「内容」页签顶部的顺序条：文字、图集、每项图片/视频、讲解音频是一条可排的内容流。
 * R25 合并逻辑不在本文件里实现：用 @zhijing/core 的纯函数 mergePoiBlocks（可单测）——
 * 打开时把存过的顺序与当前媒体列表合并（已存相对次序保留、新挂媒体自动进顺序、
 * 已移除媒体的残项剔除、新图片进图集块）；本组件只负责显示合并结果与保存移动后的顺序，
 * 保存时会把合并后的干净顺序一并落库，残项不会再被带回去。
 */
export function PoiBlocksBar({
  poi,
  actions,
  onBlocksDraft,
}: {
  poi: Poi
  actions: EditorActions
  /** 实时预览（R01）：顺序变化即上报草稿 */
  onBlocksDraft?: (blocks: NonNullable<Poi['blocks']>) => void
}) {
  const media = useQuery({
    queryKey: ['poi', 'media', poi.id],
    queryFn: () => api.media.ofPoi({ poiId: poi.id }),
  })
  const items = media.data?.items ?? []
  const byId = new Map(items.map((m) => [m.id, m]))
  const blocks: NonNullable<Poi['blocks']> = mergePoiBlocks(
    poi.blocks,
    // poi_media 只挂图片/视频（音频走讲解音频块）；kind 类型上带 audio，这里按实际挂载收窄
    items.flatMap((m) =>
      m.kind === 'image' || m.kind === 'video' ? [{ id: m.id, kind: m.kind }] : [],
    ),
  )
  const labelOf = (b: NonNullable<Poi['blocks']>[number]): string => {
    if (b.kind === 'text') return '文字介绍'
    if (b.kind === 'audio') return '讲解音频'
    if (b.kind === 'gallery') {
      const titles = (b.mediaIds ?? [])
        .map((id) => byId.get(id)?.title)
        .filter((t): t is string => Boolean(t))
      return titles.length
        ? `图集 · ${titles.length} 张（${titles.join('、')}）`
        : `图集 · ${(b.mediaIds ?? []).length} 张`
    }
    const item = b.mediaId ? byId.get(b.mediaId) : undefined
    if (!item) return '图片/视频（已移除）'
    return item.kind === 'video' ? `视频 · ${item.title}` : `图片 · ${item.title}`
  }
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const save = async (next: NonNullable<Poi['blocks']>) => {
    onBlocksDraft?.(next)
    try {
      await actions.update(poi, { blocks: next })
    } catch {
      // 失败原因由 actions 统一提示
    }
  }
  // R22：拖动排序为主，上下箭头保留作键盘/无障碍替代
  const move = (index: number, dir: -1 | 1) => void save(moveBy(blocks, index, dir))
  const drop = (index: number) => {
    if (dragIndex !== null && dragIndex !== index) void save(moveItem(blocks, dragIndex, index))
    setDragIndex(null)
  }
  if (!media.data) return null
  return (
    <div className="flex flex-col gap-2">
      <span className="text-small text-text-secondary">
        内容顺序（拖动排序，大屏上从上到下这样播）
      </span>
      <ol className="flex flex-col gap-1">
        {blocks.map((b, i) => (
          <li
            key={`${b.kind}-${b.mediaId ?? b.mediaIds?.join(',') ?? ''}-${i}`}
            draggable
            onDragStart={() => setDragIndex(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => drop(i)}
            onDragEnd={() => setDragIndex(null)}
            className={cx(
              'flex items-center justify-between gap-2 rounded-control border border-line-hairline px-2 py-1',
              dragIndex === i && 'opacity-40',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <GripVertical
                {...icon}
                aria-hidden
                className="shrink-0 cursor-grab text-text-muted"
              />
              <span className="truncate text-small text-text-primary">{labelOf(b)}</span>
            </span>
            <span className="flex shrink-0 gap-1">
              <Button
                type="button"
                variant="ghost"
                aria-label={`上移 ${labelOf(b)}`}
                disabled={i === 0 || actions.busy}
                onClick={() => move(i, -1)}
              >
                <ArrowUp {...icon} aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label={`下移 ${labelOf(b)}`}
                disabled={i === blocks.length - 1 || actions.busy}
                onClick={() => move(i, 1)}
              >
                <ArrowDown {...icon} aria-hidden />
              </Button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

export function SlotPanel({
  slot,
  space,
  onMoveSlot,
}: {
  slot: DeviceSlot
  space?: Space | undefined
  /** 在面板底图上点选新位置（走编辑器的 moveSlot：place 接口 + 可撤销 + 「已保存并下发终端」提示） */
  onMoveSlot?: ((id: string, from: Pixel | null, to: Pixel) => void) | undefined
}) {
  const toast = useToast()
  const qc = useQueryClient()
  const [heading, setHeading] = useState(() =>
    slot.heading === null ? 'none' : String(slot.heading),
  )
  /** 地图上对准的草稿位置：拖动/缩放地图不会每动一下就下发，确认后再保存 */
  const [draft, setDraft] = useState<Pixel | null>(slot.position?.pixel ?? null)
  useEffect(() => {
    setHeading(slot.heading === null ? 'none' : String(slot.heading))
  }, [slot.id, slot.heading])
  useEffect(() => {
    setDraft(slot.position?.pixel ?? null)
  }, [slot.id, slot.position?.pixel.x, slot.position?.pixel.y])
  const draftDirty =
    draft !== null &&
    (slot.position === null ||
      draft.x !== Math.round(slot.position.pixel.x) ||
      draft.y !== Math.round(slot.position.pixel.y))

  const saveHeading = async (v: string) => {
    setHeading(v)
    try {
      const fresh =
        (qc.getQueryData<DeviceSlot[]>(keys.slots(slot.projectId)) ?? []).find(
          (s) => s.id === slot.id,
        ) ?? slot
      await api.deviceSlot.update(
        { id: slot.id, expectedVersion: fresh.version, heading: v === 'none' ? null : Number(v) },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      void qc.invalidateQueries({ queryKey: keys.slots(slot.projectId) })
      toast.toast({ title: '已保存并下发终端', tone: 'success' })
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-text-primary">{slot.name}</p>
      {!slot.position && (
        <p className="flex items-center gap-2 text-small">
          <Badge tone="danger">未标位置</Badge>
          <span className="text-text-muted">终端不知道自己在哪，「您在这里」不会显示</span>
        </p>
      )}
      <p className="text-small text-text-muted">
        {slot.position
          ? '在下面地图上缩放、拖动，让十字准星对准新位置，再点「保存位置」；终端下次同步内容时按新位置显示。'
          : '在下面地图上对准这台终端的位置，然后点「保存位置」。'}
      </p>
      <dl className="grid grid-cols-3 gap-y-2 text-small">
        <dt className="text-text-muted">底图位置</dt>
        <dd className="col-span-2 font-mono tabular-nums text-text-primary">
          {slot.position
            ? `${Math.round(slot.position.pixel.x)}, ${Math.round(slot.position.pixel.y)}`
            : '未设定'}
        </dd>
      </dl>
      {space?.basemap && (
        <div className="flex flex-col gap-3">
          <PositionMap space={space} value={draft} heading={slot.heading} onChange={setDraft} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption text-text-muted">
              {draftDirty ? '位置有改动，记得保存后大屏才会跟着变' : '位置与已保存的一致'}
            </p>
            <Button
              variant="primary"
              size="sm"
              disabled={!draftDirty || !onMoveSlot}
              onClick={() => {
                if (!draft) return
                onMoveSlot?.(slot.id, slot.position?.pixel ?? null, draft)
              }}
            >
              保存位置
            </Button>
          </div>
          <Field label="屏幕朝向" hint="屏幕正面朝哪个方向（正北为 0°）">
            <Select
              aria-label="屏幕朝向"
              value={heading}
              onValueChange={(v) => void saveHeading(v)}
              options={HEADING_OPTIONS}
            />
          </Field>
        </div>
      )}
    </div>
  )
}

const STAGE: Record<string, string> = {
  preparing: '读取原图、生成各级',
  tiling: '切 512 瓦片',
  packing: '打包 PMTiles',
  storing: '存入对象存储',
}

/** 底图：上传新版本（切片进度实时推送）与版本切换 */
export function BasemapPanel({ space, onReady }: { space: Space; onReady: () => void }) {
  const versions = useBasemaps(space.id)
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{
    stage: string | null
    progress: number
    status: string
    error: string | null
  } | null>(null)

  const upload = async (file: File) => {
    try {
      const v = await uploadBasemap(space.id, file, setProgress)
      if (v.status === 'ready') {
        toast.toast({ title: `第 ${v.seq} 版底图已生效`, tone: 'success' })
        onReady()
      } else toast.toast({ title: `切片失败：${v.error ?? '未知原因'}`, tone: 'danger' })
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
      setProgress(null)
    } finally {
      void versions.refetch()
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="basemap-panel">
      <div className="flex flex-col gap-1">
        <p className="text-body text-text-primary">
          {space.tiles ? (
            <>
              第 <span className="font-mono tabular-nums">{space.tiles.seq}</span> 版 ·{' '}
              <span className="font-mono tabular-nums">
                {space.basemap?.width}×{space.basemap?.height}
              </span>{' '}
              · <span className="font-mono tabular-nums">{space.tiles.maxLevel + 1}</span> 级瓦片
            </>
          ) : space.basemap ? (
            '原图（未切片）'
          ) : (
            '还没有底图'
          )}
        </p>
        <p className="text-small text-text-muted">
          JPEG、PNG、WebP、TIFF，最大 5 亿像素。上传后自动切成 512 瓦片金字塔并打包成
          PMTiles，终端与后台读同一个文件。
        </p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/tiff"
        className="sr-only"
        aria-label="选择底图文件"
        data-testid="basemap-file"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
          e.target.value = ''
        }}
      />
      <Button
        className="self-start"
        leading={<Upload {...icon} aria-hidden />}
        disabled={progress !== null && progress.status !== 'ready' && progress.status !== 'failed'}
        onClick={() => input.current?.click()}
      >
        上传新底图
      </Button>
      {progress && (
        <div
          className="flex flex-col gap-2"
          role="status"
          aria-live="polite"
          data-testid="tile-progress"
        >
          <div className="flex items-baseline justify-between text-small">
            <span className="text-text-secondary">
              {progress.status === 'ready'
                ? '切片完成'
                : progress.status === 'failed'
                  ? '切片失败'
                  : (STAGE[progress.stage ?? ''] ?? '排队中')}
            </span>
            <span className="font-mono tabular-nums text-text-primary">
              {Math.round(progress.progress * 100)}%
            </span>
          </div>
          <div className="h-1 overflow-hidden rounded-round bg-surface-hover">
            <div
              className={cx(
                'h-full rounded-round transition-transform duration-300',
                progress.status === 'failed' ? 'bg-status-danger' : 'bg-accent-secondary',
              )}
              style={{ width: '100%', transform: `translateX(${(progress.progress - 1) * 100}%)` }}
            />
          </div>
          {progress.error && <p className="text-small text-status-danger">{progress.error}</p>}
        </div>
      )}
      {(versions.data?.length ?? 0) > 0 && (
        <ul className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline">
          {versions.data?.map((v) => (
            <li key={v.id} className="flex items-center gap-3 py-2">
              <span className="font-mono tabular-nums text-small text-text-primary">v{v.seq}</span>
              <span className="flex-1 truncate text-small text-text-muted">
                {v.width}×{v.height} · {v.tileCount} 块
              </span>
              {v.active ? (
                <span className="text-small text-text-secondary">当前</span>
              ) : v.status === 'ready' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void api.basemap
                      .activate({ id: v.id })
                      .then(() => {
                        onReady()
                        void versions.refetch()
                      })
                      .catch((e) => toast.toast({ title: toUserMessage(e), tone: 'danger' }))
                  }
                >
                  切换到这版
                </Button>
              ) : (
                <span className="text-small text-text-muted">
                  {v.status === 'failed' ? '失败' : '处理中'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * 新建根空间（项目最上层的区域，下面再建楼栋、楼层）：先填名称再建，建好交给 [onCreated]（一般是选中它）。
 * 项目一个空间都没有时，这是空间页唯一的起点；有空间时放在空间树下面，用来再加一片区域。
 */
export function NewRootSpace({
  projectId,
  onCreated,
}: {
  projectId: string
  onCreated: (space: Space) => void
}) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const zh = name.trim()
  const submit = async () => {
    if (!zh || busy) return
    setBusy(true)
    try {
      const created = await api.space.create({
        projectId,
        parentId: null,
        kind: 'area',
        name: { zh },
      })
      setName('')
      toast.toast({ title: `已新建「${zh}」`, tone: 'success' })
      onCreated(created)
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      aria-label="新建根空间"
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Field label="新建根空间" className="min-w-0 flex-1">
        <Input
          placeholder="区域名称，如 北区、主馆"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Button
        type="submit"
        variant="secondary"
        loading={busy}
        disabled={!zh}
        leading={<Plus {...icon} aria-hidden />}
      >
        新建
      </Button>
    </form>
  )
}

/**
 * 空间树：层级缩进，就地改名（铅笔或双击名称，回车保存、Esc 取消，走 space.update）、上下移动（同级排序）、
 * 新建子空间、删除空空间。拖拽排序走 space.move
 */
export function SpaceTree({
  spaces,
  currentId,
  onPick,
  onChanged,
}: {
  spaces: readonly Space[]
  currentId: string | undefined
  onPick: (id: string) => void
  onChanged: () => void
}) {
  const toast = useToast()
  const [dragId, setDragId] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const children = (parentId: string | null) =>
    spaces.filter((s) => s.parentId === parentId).sort((a, b) => a.sort - b.sort)
  const act = (p: Promise<unknown>) =>
    p.then(onChanged).catch((e) => toast.toast({ title: toUserMessage(e), tone: 'danger' }))
  const KIND = { area: '区域', building: '楼栋', floor: '楼层' } as const
  const saveName = async (s: Space, draft: string) => {
    if (saving) return
    const r = renameSpaceInput(s, draft)
    if (!r.ok) {
      if (r.reason === 'unchanged') setEditing(null)
      else toast.toast({ title: RENAME_REASON[r.reason], tone: 'danger' })
      return
    }
    setSaving(true)
    try {
      await api.space.update(r.input)
      setEditing(null)
      toast.toast({ title: `已改名为「${r.input.name.zh}」`, tone: 'success' })
      onChanged()
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const rows: ReactNode[] = []
  const walk = (parentId: string | null, depth: number) => {
    const list = children(parentId)
    list.forEach((s, i) => {
      rows.push(
        <li
          key={s.id}
          draggable={editing?.id !== s.id}
          onDragStart={() => setDragId(s.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragId && dragId !== s.id)
              void act(api.space.move({ id: dragId, parentId: s.parentId, index: i }))
            setDragId(null)
          }}
          className="flex items-center gap-1"
          style={{ paddingLeft: depth * 16 }}
        >
          {editing?.id === s.id ? (
            <form
              aria-label={`给「${s.name.zh}」改名`}
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                void saveName(s, editing.draft)
              }}
            >
              <Input
                aria-label="空间名称"
                size="sm"
                focusStyle="border"
                className="min-w-0 flex-1"
                value={editing.draft}
                maxLength={SPACE_NAME_MAX}
                autoFocus
                onChange={(e) => setEditing({ id: s.id, draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setEditing(null)
                  }
                }}
              />
              <IconAction label="保存名称" disabled={saving} submit>
                <Check {...icon} aria-hidden />
              </IconAction>
              <IconAction label="取消改名" onClick={() => setEditing(null)}>
                <X {...icon} aria-hidden />
              </IconAction>
            </form>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onPick(s.id)}
                onDoubleClick={() => setEditing({ id: s.id, draft: s.name.zh })}
                aria-current={s.id === currentId ? 'true' : undefined}
                className={cx(
                  focusRing,
                  'flex min-w-0 flex-1 items-center gap-2 rounded-control px-2 py-2 text-left hover:bg-surface-hover',
                  s.id === currentId ? 'text-accent-secondary' : 'text-text-primary',
                )}
              >
                <span className="truncate text-body">{s.name.zh}</span>
                <span className="shrink-0 text-caption text-text-muted">{KIND[s.kind]}</span>
              </button>
              <IconAction label="改名" onClick={() => setEditing({ id: s.id, draft: s.name.zh })}>
                <Pencil {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="上移"
                disabled={i === 0}
                onClick={() =>
                  void act(api.space.move({ id: s.id, parentId: s.parentId, index: i - 1 }))
                }
              >
                <ArrowUp {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="下移"
                disabled={i === list.length - 1}
                onClick={() =>
                  void act(api.space.move({ id: s.id, parentId: s.parentId, index: i + 1 }))
                }
              >
                <ArrowDown {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="新建下级"
                onClick={() =>
                  void act(
                    api.space.create({
                      projectId: s.projectId,
                      parentId: s.id,
                      kind: s.kind === 'area' ? 'building' : 'floor',
                      name: {
                        zh: s.kind === 'area' ? '新楼栋' : `${children(s.id).length + 1} 层`,
                      },
                    }),
                  )
                }
              >
                <Plus {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="删除"
                disabled={s.poiCount > 0 || children(s.id).length > 0}
                onClick={() => void act(api.space.delete({ id: s.id, expectedVersion: s.version }))}
              >
                <Trash2 {...icon} aria-hidden />
              </IconAction>
            </>
          )}
        </li>,
      )
      walk(s.id, depth + 1)
    })
  }
  walk(null, 0)
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1" aria-label="空间树">
        {rows}
      </ul>
      <p className="text-caption text-text-muted">
        点铅笔或双击名称改名；拖动一行放到另一行上即排到它的位置；有点位或下级的空间不能删除。
      </p>
      {spaces[0] && (
        <div className="border-t border-line-hairline pt-3">
          <NewRootSpace
            projectId={spaces[0].projectId}
            onCreated={(created) => {
              onChanged()
              onPick(created.id)
            }}
          />
        </div>
      )}
    </div>
  )
}

function IconAction({
  label,
  disabled,
  onClick,
  submit,
  children,
}: {
  label: string
  disabled?: boolean
  onClick?: () => void
  /** 作为所在表单的提交按钮 */
  submit?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip content={label}>
      <button
        type={submit ? 'submit' : 'button'}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={cx(
          focusRing,
          'inline-flex size-(--zj-control-sm) shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-surface-hover hover:text-text-primary disabled:pointer-events-none disabled:opacity-40',
        )}
      >
        {children}
      </button>
    </Tooltip>
  )
}
