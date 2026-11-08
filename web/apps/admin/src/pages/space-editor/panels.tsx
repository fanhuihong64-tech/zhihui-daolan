import type { DeviceSlot, Poi, PoiIconKey, Space } from '@zhijing/contract'
import { POI_ICON_KEYS } from '@zhijing/contract'
import {
  Button,
  cx,
  Field,
  focusRing,
  Input,
  icon,
  Notice,
  RadioGroup,
  Switch,
  Tooltip,
  useToast,
} from '@zhijing/ui'
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2, Upload } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { toUserMessage } from '../states.tsx'
import type { Pixel } from './editor-map.tsx'
import { IconGlyph } from './icon-glyph.tsx'
import { POI_ICON_LABELS } from './markers.ts'
import { type EditorActions, type PoiPatch, uploadBasemap, useBasemaps } from './use-editor.ts'

type PoiConflicts = Awaited<ReturnType<typeof api.poi.check>>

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

function Conflicts({ conflicts }: { conflicts: PoiConflicts | null }) {
  if (!conflicts) return null
  const { duplicates, tooClose } = conflicts
  if (!duplicates.length && !tooClose.length) return null
  return (
    <Notice tone="warning">
      {duplicates.length > 0 && (
        <span className="block">
          可能重复：{duplicates.map((d) => `「${d.name}」`).join('、')}
          {duplicates.some((d) => d.reason === 'alias') ? '（别名相同）' : '（名称相同）'}
        </span>
      )}
      {tooClose.length > 0 && (
        <span className="block">
          离「{tooClose[0]?.name}」只有{' '}
          <span className="font-mono tabular-nums">{tooClose[0]?.distancePx}</span>{' '}
          像素，远处会互相压住；可以把其中一个设为「放大一级后显示」
        </span>
      )}
    </Notice>
  )
}

/** 名称、位置变化后查一次重复与过近（规则版，0.3 秒防抖） */
function useConflicts(
  spaceId: string,
  name: string,
  pixel: Pixel,
  level: Poi['displayLevel'],
  excludeId?: string,
) {
  const [result, setResult] = useState<PoiConflicts | null>(null)
  useEffect(() => {
    if (!name.trim()) {
      setResult(null)
      return
    }
    const t = setTimeout(() => {
      api.poi
        .check({ spaceId, name, pixel, displayLevel: level, ...(excludeId ? { excludeId } : {}) })
        .then(setResult)
        .catch(() => setResult(null))
    }, 300)
    return () => clearTimeout(t)
  }, [spaceId, name, pixel.x, pixel.y, level, excludeId])
  return result
}

/**
 * 编号预览（只在新建时给个样子）：取名称里的拉丁字母与数字首字，中文的拼音首字母由服务端生成。
 * 这里不带拼音库，免得后台包变大；没有拉丁字母时显示通用示例。
 */
function codePreview(name: string) {
  return /\p{Script=Han}/u.test(name)
    ? ''
    : name
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .map((w) => (/^\d+$/.test(w) ? w : w[0]))
        .join('')
        .toUpperCase()
}

/** 新建或编辑一个点位。新建时 poi 为空、pixel 为落点位置 */
export function PoiForm({
  spaceId,
  poi,
  pixel,
  initialName,
  actions,
  compact,
  onDone,
}: {
  spaceId: string
  poi: Poi | null
  pixel: Pixel
  initialName?: string
  actions: EditorActions
  /** 手机：只改名称、图标、可见档与显示 */
  compact?: boolean
  onDone: (created?: Poi) => void
}) {
  const toast = useToast()
  const [zh, setZh] = useState(poi?.name.zh ?? initialName ?? '')
  const [en, setEn] = useState(poi?.name.en ?? '')
  const [code, setCode] = useState(poi?.code ?? '')
  const [aliases, setAliases] = useState((poi?.aliases ?? []).join('、'))
  const [iconKey, setIconKey] = useState<PoiIconKey | null>(poi?.iconKey ?? null)
  const [level, setLevel] = useState<Poi['displayLevel']>(poi?.displayLevel ?? 'far')
  const [visible, setVisible] = useState((poi?.status ?? 'active') === 'active')
  const [label, setLabel] = useState(poi?.labelVisible ?? true)
  const [error, setError] = useState<string | null>(null)
  const conflicts = useConflicts(spaceId, zh, poi?.pixel ?? pixel, level, poi?.id)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])

  const save = async () => {
    if (!zh.trim()) {
      setError('名称必填')
      return
    }
    const patch: PoiPatch = {
      name: { zh: zh.trim(), ...(en.trim() ? { en: en.trim() } : {}) },
      iconKey,
      displayLevel: level,
      status: visible ? 'active' : 'hidden',
      labelVisible: label,
      ...(compact
        ? {}
        : {
            // 新建时编号留空 = 让系统按名称拼音首字母生成；改的时候清空 = 不要编号
            ...(code.trim() ? { code: code.trim() } : poi ? { code: null } : {}),
            aliases: aliases
              .split(/[、,，/／\n]+/)
              .map((a) => a.trim())
              .filter(Boolean),
          }),
    }
    try {
      if (poi) {
        await actions.update(poi, patch)
        toast.toast({ title: `已保存「${zh.trim()}」`, tone: 'success' })
        onDone()
      } else {
        const created = await actions.create({ ...patch, name: patch.name as Poi['name'], pixel })
        toast.toast({ title: `已新建「${zh.trim()}」`, tone: 'success' })
        onDone(created)
      }
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      aria-label={poi ? '点位属性' : '新点位'}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <Field label="名称" error={error ?? undefined}>
        <Input
          ref={first}
          value={zh}
          onChange={(e) => setZh(e.target.value)}
          placeholder="底图上印着的名称"
        />
      </Field>
      {!compact && (
        <Field label="英文名" optional>
          <Input value={en} onChange={(e) => setEn(e.target.value)} />
        </Field>
      )}
      <Conflicts conflicts={conflicts} />
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">图标</span>
        <IconPicker value={iconKey} onChange={setIconKey} />
      </div>
      {!compact && (
        <Field
          label="编号"
          optional
          hint={poi ? '同一空间内唯一；终端里输编号也能搜到' : '留空就按名称拼音首字母自动生成'}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={
              poi
                ? ''
                : codePreview(zh)
                  ? `将生成 ${codePreview(zh)}`
                  : '保存时按名称自动生成，如 韶山广场 → SSGC'
            }
            className="font-mono"
          />
        </Field>
      )}
      {!compact && (
        <details
          className="group rounded-control border border-line-hairline"
          open={aliases !== ''}
        >
          <summary className="flex h-(--zj-control-lg) cursor-pointer list-none items-center justify-between px-3 text-small text-text-secondary">
            搜索别名（选填）
            <ChevronDown
              {...icon}
              aria-hidden
              className="transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="flex flex-col gap-2 px-3 pb-3">
            <p className="text-caption text-text-muted">
              游客在终端搜这些词也能找到这个点，例如：毛主席故居 /
              故居。名称、编号和拼音已自动加上，不用再填。
            </p>
            <Input
              aria-label="搜索别名"
              value={aliases}
              placeholder="俗称、旧称、简称，用顿号或斜杠隔开"
              onChange={(e) => setAliases(e.target.value)}
            />
            {poi && poi.searchTerms.length > 0 && (
              <p
                className="flex flex-wrap items-center gap-1 text-caption text-text-muted"
                data-testid="auto-terms"
              >
                已自动加上：
                {poi.searchTerms.map((t) => (
                  <span
                    key={t}
                    className="rounded-round bg-surface-hover px-2 py-0.5 text-text-secondary"
                  >
                    {t}
                  </span>
                ))}
              </p>
            )}
          </div>
        </details>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">可见层级</span>
        <RadioGroup
          aria-label="可见层级"
          value={level}
          onValueChange={(v) => setLevel(v as Poi['displayLevel'])}
          options={LEVEL_OPTIONS.map((o) => ({ ...o }))}
        />
      </div>
      <Switch
        label="终端显示"
        description="关掉后终端不显示，后台仍可编辑"
        checked={visible}
        onCheckedChange={setVisible}
      />
      <Switch
        label="显示地图标签"
        description="底图上已经印着这个地名时关掉，免得重复"
        checked={label}
        onCheckedChange={setLabel}
      />
      {poi && !compact && (
        <dl className="grid grid-cols-3 gap-y-2 text-small">
          <dt className="text-text-muted">底图位置</dt>
          <dd className="col-span-2 font-mono tabular-nums text-text-primary">
            {Math.round(poi.pixel.x)}, {Math.round(poi.pixel.y)}
          </dd>
          <dt className="text-text-muted">经纬度</dt>
          <dd className="col-span-2 text-text-primary">
            {poi.geo ? (
              <span className="font-mono tabular-nums">
                {poi.geo.lng.toFixed(6)}, {poi.geo.lat.toFixed(6)}
              </span>
            ) : (
              <span className="text-text-muted">空间未配准</span>
            )}
          </dd>
        </dl>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={actions.busy}>
          {poi ? '保存' : '放下点位'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone()}>
          {poi ? '关闭' : '取消'}
        </Button>
      </div>
    </form>
  )
}

/** 框选后的批量操作 */
export function MultiPanel({
  ids,
  actions,
  onClear,
}: {
  ids: string[]
  actions: EditorActions
  onClear: () => void
}) {
  const toast = useToast()
  const run = async (fn: () => Promise<void>, title: string) => {
    try {
      await fn()
      toast.toast({ title, tone: 'success', onUndo: () => void actions.undo() })
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-text-primary">
        已选 <span className="font-mono tabular-nums">{ids.length}</span> 个点位
      </p>
      <p className="text-small text-text-muted">
        拖动其中任意一个整体移动；方向键微调 1 像素，按住 Shift 每次 10 像素。
      </p>
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">统一图标</span>
        <IconPicker
          value={null}
          onChange={(key) =>
            void run(() => actions.batch(ids, { iconKey: key }), `已改 ${ids.length} 个点位的图标`)
          }
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {LEVEL_OPTIONS.map((o) => (
          <Button
            key={o.value}
            size="sm"
            onClick={() =>
              void run(() => actions.batch(ids, { displayLevel: o.value }), `已设为「${o.label}」`)
            }
          >
            {o.label}
          </Button>
        ))}
      </div>
      <div className="flex gap-2">
        <Button
          variant="danger"
          size="sm"
          leading={<Trash2 {...icon} aria-hidden />}
          onClick={() =>
            void run(() => actions.remove(ids), `已删除 ${ids.length} 个点位`).then(onClear)
          }
        >
          删除
        </Button>
        <Button variant="ghost" size="sm" onClick={onClear}>
          取消选择
        </Button>
      </div>
    </div>
  )
}

export function SlotPanel({ slot }: { slot: DeviceSlot }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-text-primary">{slot.name}</p>
      <p className="text-small text-text-muted">
        拖动地图上的方块设定这台终端的「您在这里」。终端下次同步内容时按新位置显示。
      </p>
      <dl className="grid grid-cols-3 gap-y-2 text-small">
        <dt className="text-text-muted">底图位置</dt>
        <dd className="col-span-2 font-mono tabular-nums text-text-primary">
          {slot.position
            ? `${Math.round(slot.position.pixel.x)}, ${Math.round(slot.position.pixel.y)}`
            : '未设定'}
        </dd>
      </dl>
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

/** 空间树：层级缩进，上下移动（同级排序）、新建子空间、删除空空间。拖拽排序走 space.move */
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
  const children = (parentId: string | null) =>
    spaces.filter((s) => s.parentId === parentId).sort((a, b) => a.sort - b.sort)
  const act = (p: Promise<unknown>) =>
    p.then(onChanged).catch((e) => toast.toast({ title: toUserMessage(e), tone: 'danger' }))
  const KIND = { area: '区域', building: '楼栋', floor: '楼层' } as const

  const rows: ReactNode[] = []
  const walk = (parentId: string | null, depth: number) => {
    const list = children(parentId)
    list.forEach((s, i) => {
      rows.push(
        <li
          key={s.id}
          draggable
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
          <button
            type="button"
            onClick={() => onPick(s.id)}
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
                  name: { zh: s.kind === 'area' ? '新楼栋' : `${children(s.id).length + 1} 层` },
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
        拖动一行放到另一行上即排到它的位置；有点位或下级的空间不能删除。
      </p>
    </div>
  )
}

function IconAction({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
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
