import { useQueries } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { Poi } from '@zhijing/contract'
import type { Pt } from '@zhijing/core'
import { chainOf, selectInBox } from '@zhijing/core'
import {
  Button,
  cx,
  EmptyState,
  focusRing,
  Input,
  icon,
  Kbd,
  Notice,
  Sheet,
  Skeleton,
  Switch,
  Tabs,
  Tooltip,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import { MapPinned, MapPinPlus, MousePointer2, Move, Route, Search } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api/client.ts'
import {
  useDeviceSlots,
  useDevices,
  usePoiIcons,
  usePois,
  usePoiTypes,
  useSpaces,
} from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { useRegisterSelection } from '../shell/selection.ts'
import { formatNumber } from './format.ts'
import { EditorMap, type EditorMapApi } from './space-editor/editor-map.tsx'
import { IconOverridesContext } from './space-editor/icon-glyph.tsx'
import { iconOverridesOf } from './space-editor/icon-manager.tsx'
import { PoiSheetImport } from './space-editor/import-panel.tsx'
import { type BasemapSource, basemapSourceOf, type Pixel } from './space-editor/map-shared.ts'
import { MovePanel } from './space-editor/move-panel.tsx'
import { NarrationPanel } from './space-editor/narration-panel.tsx'
import { type Locate, NetworkPanel } from './space-editor/network-panel.tsx'
import {
  latestUndoableOperation,
  operationTitle,
  undoShortcut,
  undoTarget,
} from './space-editor/operations.ts'
import {
  OperationsDrawer,
  OperationsOpenButton,
  RecomputeNote,
  useRecomputeRun,
  useSpaceOperations,
  useUndoOperations,
} from './space-editor/operations-panel.tsx'
import {
  BasemapPanel,
  MultiPanel,
  NewRootSpace,
  PoiBlocksBar,
  PoiDisplayPanel,
  PoiForm,
  PoiNavPanel,
  SlotPanel,
  SpaceTree,
} from './space-editor/panels.tsx'
import { PoiMediaPanel } from './space-editor/poi-media-panel.tsx'
import { type LiveDraft, PoiLivePreview } from './space-editor/poi-preview.tsx'
import { CategoryFilter, PoiTools } from './space-editor/poi-tools.tsx'
import type { RouteCheckView } from './space-editor/route-check.tsx'
import { alignMoves, rotateMoves, translateMoves } from './space-editor/slot-move.ts'
import { StickyPreviewShell } from './space-editor/sticky-preview.tsx'
import { TypesManager } from './space-editor/types-manager.tsx'
import { UndoRedoButtons } from './space-editor/undo-bar.tsx'
import { type SlotMove, useEditorActions } from './space-editor/use-editor.ts'
import { useNetwork } from './space-editor/use-network.ts'
import { LoadError, RowsSkeleton, toUserMessage } from './states.tsx'
import { TodoBar } from './todo-bar.tsx'
import { parseTodo, poiMatchesTodo, TODO_FILTER_LABEL } from './todo-filter.ts'

/**
 * 空间编辑器（M2 I2）：MapLibre GL JS 读该空间生效版本的瓦片（与终端同一份 PMTiles、同一套样式规范）。
 * 1440：地图 + 右侧面板（点位 / 空间 / 底图）；820：地图在上、面板在下，属性在抽屉里；375：只读浏览 + 简化编辑。
 * 地址参数：?space= 指定空间，?poi= 选中点位，?slot= 选中设备位（设备页「去标注」跳过来标位置），
 * ?create=1&name= 进入落点模式（⌘K「新建点位叫 X」），
 * ?move=<点位>&near=<参照点位>（⌘K「把 X 移到 Y 附近」），?panel=narration&lang=ja 打开点位的「内容」并编辑该语种
 * （内容表单元格跳过来）。
 */
function params() {
  return new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
}

function ToolButton({
  label,
  keys,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string
  keys: string[]
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip
      content={
        <span className="flex items-center gap-2">
          {label} <Kbd keys={keys} tone="inverse" />
        </span>
      }
    >
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className={cx(
          focusRing,
          'inline-flex size-(--zj-control-md) items-center justify-center rounded-control transition-colors',
          disabled
            ? 'zj-obj-flat-disabled'
            : pressed
              ? 'bg-(--zj-map-marker-selected-fill) text-(--zj-map-poi-ring)'
              : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary',
        )}
      >
        {children}
      </button>
    </Tooltip>
  )
}

function PoiList({
  pois,
  selected,
  onPick,
}: {
  pois: readonly Poi[]
  selected: ReadonlySet<string>
  onPick: (poi: Poi) => void
}) {
  if (!pois.length)
    return <p className="px-2 py-4 text-small text-text-muted">没有符合条件的点位</p>
  return (
    <ul className="flex flex-col" aria-label="点位列表">
      {pois.map((p) => {
        const on = selected.has(p.id)
        return (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onPick(p)}
              aria-current={on ? 'true' : undefined}
              className={cx(
                focusRing,
                'flex w-full items-center gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-hover',
              )}
            >
              <span
                aria-hidden
                className={cx(
                  'size-2 shrink-0 rounded-round',
                  on ? 'bg-(--zj-map-marker-selected-fill)' : 'bg-(--zj-map-marker-default-fill)',
                  p.status === 'hidden' && 'opacity-40',
                )}
              />
              <span
                className={cx(
                  'min-w-0 flex-1 truncate text-body',
                  on ? 'text-accent-secondary' : 'text-text-primary',
                )}
              >
                {p.name.zh}
              </span>
              {p.typeUnconfirmed && (
                <span className="shrink-0 rounded-round bg-(--zj-status-warning-subtle) px-2 py-1 text-caption text-status-warning">
                  待确认
                </span>
              )}
              {p.code && (
                <span className="shrink-0 font-mono text-caption text-text-muted">{p.code}</span>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function SpacePage() {
  const bp = useBreakpoint()
  const desktop = bp === 'desktop'
  const mobile = bp === 'mobile'
  const tablet = bp === 'tablet'
  const toast = useToast()
  const current = useCurrentProject()
  const projectId = current.project?.id
  const spaces = useSpaces(projectId)
  const [spaceId, setSpaceId] = useState<string | null>(() => params().get('space'))
  const space =
    spaces.data?.find((s) => s.id === spaceId) ??
    spaces.data?.find((s) => s.basemap) ??
    spaces.data?.[0]
  const pois = usePois(projectId)
  const poiIcons = usePoiIcons(projectId)
  const iconOverrides = useMemo(() => iconOverridesOf(poiIcons.data), [poiIcons.data])
  const slots = useDeviceSlots(projectId)
  const actions = useEditorActions(projectId, space?.id, space?.floor ?? 0)
  const operations = useSpaceOperations(space?.id)
  const recompute = useRecomputeRun(space?.id)
  const [operationsOpen, setOperationsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(params().get('poi') ? [params().get('poi') as string] : []),
  )
  const [slotId, setSlotId] = useState<string | null>(() => params().get('slot'))
  const [mode, setMode] = useState<'select' | 'place' | 'draw' | 'move'>(() =>
    params().get('create') === '1' ? 'place' : 'select',
  )
  /** 移动设备模式里多选的设备位（框选 / Shift 点选） */
  const [slotSel, setSlotSel] = useState<Set<string>>(new Set())
  const [rotateHeading, setRotateHeading] = useState(true)
  const mapApi = useRef<EditorMapApi | null>(null)
  const [draft, setDraft] = useState<Pixel | null>(null)
  const [draftName] = useState(() => params().get('name') ?? '')
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [snap, setSnap] = useState(true)
  const [collision, setCollision] = useState(false)
  const [showRoutes, setShowRoutes] = useState(true)
  const [tab, setTab] = useState('pois')
  const [typesOpen, setTypesOpen] = useState(false)
  // R03：过滤状态从路由 search 读——同页点待办条改 URL，列表立刻跟着变（不能只在首次挂载读）
  const routeSearch = useSearch({ strict: false }) as { todo?: string }
  const navigate = useNavigate()
  const todo = parseTodo(routeSearch.todo)
  const clearTodo = () =>
    void navigate({
      to: '/space',
      search: ((prev: Record<string, unknown>) => ({ ...prev, todo: undefined })) as never,
    })
  const poiTypes = usePoiTypes(projectId)
  const devices = useDevices(projectId)
  const offlineCount = devices.data
    ? devices.data.filter((d) => d.status !== 'online' && d.lifecycle === 'active').length
    : undefined
  // R01 实时预览草稿：各页签顶上来的未保存输入，按值合并（同值不触发重渲染）
  const [live, setLive] = useState<LiveDraft>({})
  const mergeLive = useCallback((patch: Partial<LiveDraft>) => {
    setLive((prev) => {
      const next = { ...prev }
      let changed = false
      for (const [k, v] of Object.entries(patch)) {
        if ((next as Record<string, unknown>)[k] !== v) {
          ;(next as Record<string, unknown>)[k] = v
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [])
  const session = useSession()
  const canNarration = can(session, 'content.translation.read')
  const canMoveSlots = can(session, 'device.slot.manage')
  const [poiTab, setPoiTab] = useState(() => {
    const p = params().get('panel')
    // 旧深链 narration/media 并入「内容」
    return p === 'narration' || p === 'media'
      ? 'content'
      : p === 'nav' || p === 'display'
        ? p
        : 'props'
  })
  const [focusLang] = useState(() => ({ poi: params().get('poi'), lang: params().get('lang') }))
  const [tier, setTier] = useState<'far' | 'mid' | 'near'>('far')
  const [showLabels, setShowLabels] = useState(true)
  const [edgeSel, setEdgeSel] = useState<Set<string>>(new Set())
  const [nodeSel, setNodeSel] = useState<Set<string>>(new Set())
  const [checkView, setCheckView] = useState<RouteCheckView | null>(null)
  const [highlight, setHighlight] = useState<(Locate & { nonce: number }) | null>(null)
  const [planView, setPlanView] = useState<{ lines: [number, number][][]; stops: Pt[] } | null>(
    null,
  )

  const spacePois = useMemo(
    () => (pois.data ?? []).filter((p) => p.spaceId === space?.id),
    [pois.data, space?.id],
  )
  const spaceSlots = useMemo(
    () => (slots.data ?? []).filter((s) => s.spaceId === space?.id || !s.spaceId),
    [slots.data, space?.id],
  )
  const placedSlots = spaceSlots.filter((s) => s.spaceId === space?.id && s.position)

  /** 撤回冲突：把错误里的 targetIds 在地图上选中，抽屉里对应的行也描朱砂 */
  const highlightConflict = useCallback(
    (ids: string[]) => {
      const poiIds = ids.filter((id) => spacePois.some((p) => p.id === id))
      const slotIds = ids.filter((id) => spaceSlots.some((s) => s.id === id))
      if (!poiIds.length && !slotIds.length) return
      setDraft(null)
      if (poiIds.length && !slotIds.length) {
        setSlotId(null)
        setSlotSel(new Set())
        setSelected(new Set(poiIds))
      } else if (slotIds.length && !poiIds.length) {
        setSelected(new Set())
        setSlotId(slotIds[0] ?? null)
        setSlotSel(new Set(slotIds))
      } else {
        setSelected(new Set(poiIds))
        setSlotSel(new Set(slotIds))
      }
    },
    [spacePois, spaceSlots],
  )

  const undoOperations = useUndoOperations({ spaceId: space?.id, onConflict: highlightConflict })
  const undoableOperation = latestUndoableOperation(
    operations.data?.items ?? [],
    operations.data?.latestUndoableId,
  )
  // 分类筛选（R26）：按项目类型筛（value = 类型 ID），不再按旧的图标大类
  const inCategory = useCallback((p: Poi) => !category || p.typeId === category, [category])
  const shownPois = useMemo(() => spacePois.filter(inCategory), [spacePois, inCategory])
  // 缺照片过滤需要逐个点位查媒体（与 progress 的 poisMissingPhoto 同一数据源 poi_media）；
  // 只在 todo=photo 时才发这些查询，结果走 react-query 缓存（内容顺序条用同一键）
  const photoQueries = useQueries({
    queries:
      todo === 'photo'
        ? spacePois.map((p) => ({
            queryKey: ['poi', 'media', p.id] as const,
            queryFn: () => api.media.ofPoi({ poiId: p.id }),
          }))
        : [],
  })
  const photoMap = useMemo(() => {
    const map = new Map<string, boolean>()
    if (todo !== 'photo') return map
    spacePois.forEach((p, i) => {
      const items = photoQueries[i]?.data?.items
      if (items)
        map.set(
          p.id,
          items.some((m) => m.kind === 'image'),
        )
    })
    return map
  }, [todo, spacePois, photoQueries])
  const listed = useMemo(() => {
    const q = query.trim().toLowerCase()
    return shownPois.filter(
      (p) =>
        poiMatchesTodo(p, todo, photoMap.get(p.id)) &&
        (!q ||
          p.name.zh.includes(q) ||
          (p.code ?? '').toLowerCase().includes(q) ||
          p.aliases.some((a) => a.toLowerCase().includes(q)) ||
          p.searchTerms.some((t) => t.toLowerCase().includes(q))),
    )
  }, [shownPois, query, todo, photoMap])
  const net = useNetwork(space, spacePois, spaceSlots)
  const roadsActive = mode === 'draw' || tab === 'roads'
  // 路网有未保存的修改时离开页面先提醒
  useEffect(() => {
    if (!net.dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [net.dirty])
  const one = selected.size === 1 ? (spacePois.find((p) => selected.has(p.id)) ?? null) : null
  // 换点位时清掉上一个点位的预览草稿
  useEffect(() => {
    setLive({})
  }, [one?.id])
  const slot = spaceSlots.find((s) => s.id === slotId) ?? null
  useRegisterSelection(one ? { type: 'poi', id: one.id, name: one.name.zh } : undefined)

  const basemap: BasemapSource | null = useMemo(() => basemapSourceOf(space), [space])

  const fail = useCallback(
    (e: unknown) => toast.toast({ title: toUserMessage(e), tone: 'danger' }),
    [toast],
  )

  // 设备位改位（拖动 / 批量平移 / 面板点选共用）：一次提交、一条撤销；保存成功明确提示已下发
  const moveSlotsWithToast = useCallback(
    (moves: SlotMove[], label?: string) => {
      if (!moves.length) return
      if (moves.length === 1) setSlotId(moves[0]?.id ?? null)
      void actions
        .moveSlots(moves, {
          ...(label ? { label } : {}),
          ...(space?.id ? { spaceId: space.id } : {}),
          ...(space?.floor !== undefined ? { floor: space.floor } : {}),
        })
        .then(() =>
          toast.toast({
            title:
              moves.length === 1
                ? '已保存并下发终端'
                : `${label ?? `移动 ${moves.length} 台`}，已下发终端`,
            description: '终端下次同步时按新位置显示「您在这里」；导览路线按新位置在下次发布后更新',
            tone: 'success',
            onUndo: () => void actions.undo(),
          }),
        )
        .catch((error: unknown) => {
          const conflict = error as { code?: string; slotNames?: string[] }
          if (conflict.code === 'VERSION_CONFLICT' && conflict.slotNames?.length)
            toast.toast({
              title: `「${conflict.slotNames[0]}」刚被别人改过`,
              description: '已重新读取最新位置，请再拖一次',
              tone: 'danger',
            })
          else fail(error)
        })
    },
    [actions, toast, fail, space?.id, space?.floor],
  )

  // 单台改位（面板「保存位置」走这条）
  const moveSlotWithToast = useCallback(
    (id: string, from: Pixel | null, to: Pixel) => moveSlotsWithToast([{ id, from, to }]),
    [moveSlotsWithToast],
  )

  /** 移动设备模式：把选中的设备位按屏幕像素步长挪一下（方向键与箭头按钮共用） */
  const nudgeSlots = useCallback(
    (dx: number, dy: number) => {
      const ids = [...slotSel]
      const picked = spaceSlots
        .filter((s) => ids.includes(s.id) && s.position)
        .map((s) => ({ id: s.id, pixel: s.position?.pixel as Pixel }))
      moveSlotsWithToast(
        translateMoves(picked, dx, dy),
        ids.length === 1 ? '微调设备位' : `微调 ${ids.length} 台设备位`,
      )
    },
    [slotSel, spaceSlots, moveSlotsWithToast],
  )

  const toggleSlot = (id: string, additive: boolean) => {
    setSelected(new Set())
    setSlotId(id)
    setSlotSel((prev) => {
      if (!additive) return new Set([id])
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const placeSlotAtCenter = (id: string) => {
    const p = mapApi.current?.center()
    if (!p) return
    const slot = spaceSlots.find((s) => s.id === id)
    moveSlotsWithToast([{ id, from: slot?.position?.pixel ?? null, to: p }], '设备位放到地图中心')
  }

  const setSlotPixel = (id: string, pixel: Pixel) => {
    const slot = spaceSlots.find((s) => s.id === id)
    if (!slot?.position) return
    moveSlotsWithToast([{ id, from: slot.position.pixel, to: pixel }], '改设备位坐标')
  }

  /** 选中设备位整体旋转：以选中中心为轴，可选同时转朝向 */
  const rotateSlots = (degrees: number) => {
    const picked = spaceSlots
      .filter((s) => slotSel.has(s.id) && s.position)
      .map((s) => ({
        id: s.id,
        pixel: s.position?.pixel as Pixel,
        heading: s.heading,
      }))
    if (!picked.length) return
    moveSlotsWithToast(
      rotateMoves(picked, degrees, rotateHeading),
      picked.length === 1 ? '旋转设备位朝向' : `旋转 ${picked.length} 台设备位 ${degrees}°`,
    )
  }

  /** 多台对齐：左对齐（x 取最小）或水平等距（首尾不动，中间按 x 均分） */
  const alignSlots = (kind: 'left' | 'gap') => {
    const picked = spaceSlots
      .filter((s) => slotSel.has(s.id) && s.position)
      .map((s) => ({ id: s.id, pixel: s.position?.pixel as Pixel }))
    moveSlotsWithToast(
      alignMoves(picked, kind),
      kind === 'left' ? '设备位左对齐' : '设备位水平等距',
    )
  }

  const nudge = (dx: number, dy: number) => {
    const moves = spacePois
      .filter((p) => selected.has(p.id))
      .map((p) => ({ id: p.id, from: p.pixel, to: { x: p.pixel.x + dx, y: p.pixel.y + dy } }))
    void actions.move(moves).catch(fail)
  }

  // 画路与路网面板里撤销重做的是路网（本地快照），其余是点位（服务端命令）
  const undo = () => {
    if (roadsActive) {
      const label = net.undo()
      if (label) toast.toast({ title: `已撤销：${label}` })
      return
    }
    void actions
      .undo()
      .then((label) => label && toast.toast({ title: `已撤销：${label}` }))
      .catch(fail)
  }
  const redo = () => {
    if (roadsActive) {
      const label = net.redo()
      if (label) toast.toast({ title: `已重做：${label}` })
      return
    }
    void actions
      .redo()
      .then((label) => label && toast.toast({ title: `已重做：${label}` }))
      .catch(fail)
  }

  // 一套撤销：有本地未保存改动先撤本地（画路时撤路网），本地空了撤服务端最近一次；
  // 重做只做本地（后端没有重做接口），所以撤了服务端那一步后重做是禁用平块。
  const canRedo = roadsActive ? net.canRedo : actions.canRedo
  const performUndo = () => {
    const target = undoTarget({
      roadsActive,
      canLocalUndo: roadsActive ? net.canUndo : actions.canUndo && !actions.busy,
      canServerUndo: Boolean(undoableOperation),
    })
    if (target === 'server' && undoableOperation) {
      void undoOperations.undo({ id: undoableOperation.id })
      return
    }
    if (target === 'road' || target === 'local') undo()
  }
  const performRedo = () => {
    if (canRedo) redo()
  }
  const startDraw = () => {
    setMode((m) => {
      if (m === 'draw') {
        net.endDraw()
        return 'select'
      }
      return 'draw'
    })
    setTab('roads')
    setSelected(new Set())
  }

  /** 保存路网（面板按钮与 Ctrl+S 共用）：先结束正在画的线、自动成网，再只发改动 */
  const saveNetwork = () => {
    if (net.saving) return
    void net
      .save()
      .then((r) => {
        if (!r) return
        const fixed = r.report.crossings + r.report.tJunctions
        const merged = r.report.mergedNodes + r.report.removedEdges + r.report.mergedCollinear
        toast.toast({
          title: r.changed ? '路网已保存' : '没有要保存的改动',
          ...(fixed || merged
            ? {
                description: [
                  fixed ? `自动连好了 ${fixed} 个路口` : '',
                  merged ? `整理了 ${merged} 处重复或多余的点` : '',
                ]
                  .filter(Boolean)
                  .join('，'),
              }
            : {}),
          tone: 'success',
        })
      })
      .catch(fail)
  }

  // ── 键盘快捷键（输入框里不触发）──
  useEffect(() => {
    if (mobile) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [role="dialog"], [contenteditable="true"]')) return
      const shortcut = undoShortcut(e)
      if (shortcut === 'undo') {
        e.preventDefault()
        performUndo()
        return
      }
      if (shortcut === 'redo') {
        e.preventDefault()
        performRedo()
        return
      }
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(new Set(spacePois.map((p) => p.id)))
      } else if (!mod && (e.key === 'n' || e.key === 'N')) {
        setMode((m) => (m === 'place' ? 'select' : 'place'))
      } else if (!mod && (e.key === 'r' || e.key === 'R')) {
        startDraw()
      } else if (e.key === 'Enter' && mode === 'draw') {
        net.endDraw()
      } else if (!mod && (e.key === 'v' || e.key === 'V')) {
        if (mode === 'draw') net.endDraw()
        setMode('select')
        setSlotSel(new Set())
      } else if (!mod && (e.key === 'm' || e.key === 'M')) {
        if (!canMoveSlots) {
          toast.toast({ title: '没有设备位编辑权限，找项目管理员开通', tone: 'danger' })
          return
        }
        if (mode === 'draw') net.endDraw()
        setMode((m) => (m === 'move' ? 'select' : 'move'))
        setSlotSel(new Set())
        setSelected(new Set())
        setDraft(null)
      } else if (e.key === 'Escape') {
        if (mode === 'draw' && net.drawFrom) {
          net.endDraw()
          return
        }
        setMode('select')
        setSlotSel(new Set())
        setEdgeSel(new Set())
        setNodeSel(new Set())
        setHighlight(null)
        setDraft(null)
        setSelected(new Set())
        setSlotId(null)
      } else if (mod && e.key.toLowerCase() === 's' && roadsActive) {
        e.preventDefault()
        saveNetwork()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && nodeSel.size && !edgeSel.size) {
        e.preventDefault()
        net.removeSelected(new Set(), nodeSel)
        toast.toast({
          title: nodeSel.size === 1 ? '已删除这个点' : `已删除 ${nodeSel.size} 个点`,
          onUndo: undo,
        })
        setNodeSel(new Set())
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && edgeSel.size) {
        e.preventDefault()
        net.removeSelected(edgeSel, nodeSel)
        setNodeSel(new Set())
        toast.toast({
          title: edgeSel.size === 1 ? '已删除路段' : `已删除 ${edgeSel.size} 段路`,
          onUndo: undo,
        })
        setEdgeSel(new Set())
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
        e.preventDefault()
        const ids = [...selected]
        void actions
          .remove(ids)
          .then(() => {
            setSelected(new Set())
            toast.toast({
              title: ids.length === 1 ? '已删除点位' : `已删除 ${ids.length} 个点位`,
              onUndo: undo,
            })
          })
          .catch(fail)
      } else if (e.key.startsWith('Arrow') && mode === 'move' && slotSel.size) {
        e.preventDefault()
        const k = mapApi.current?.imagePerScreen() ?? 1
        const step = Math.max(1, Math.round(k * (e.shiftKey ? 10 : 1)))
        const d = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        }[e.key]
        if (d) nudgeSlots(d[0] as number, d[1] as number)
      } else if (e.key.startsWith('Arrow') && selected.size) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const d = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        }[e.key]
        if (d) nudge(d[0] as number, d[1] as number)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const pick = (p: Poi) => {
    setSelected(new Set([p.id]))
    setSlotId(null)
    setDraft(null)
    setFocus({ id: p.id, nonce: Date.now() })
  }

  const error = current.error ?? spaces.error ?? pois.error ?? net.error
  const loading = current.isPending || spaces.isPending || pois.isPending

  let panel: ReactNode = null
  if (space && mode === 'move') {
    panel = (
      <MovePanel
        slots={spaceSlots}
        selected={slotSel}
        step={Math.max(1, Math.round(mapApi.current?.imagePerScreen() ?? 1))}
        rotateHeading={rotateHeading}
        onRotateHeading={setRotateHeading}
        onToggle={toggleSlot}
        onClear={() => setSlotSel(new Set())}
        onPlaceAtCenter={placeSlotAtCenter}
        onSetPixel={setSlotPixel}
        onNudge={nudgeSlots}
        onRotate={rotateSlots}
        onAlign={alignSlots}
      />
    )
  } else if (space && draft) {
    panel = (
      <PoiForm
        key={`draft-${draft.x}-${draft.y}`}
        spaceId={space.id}
        projectId={projectId}
        poi={null}
        pixel={draft}
        initialName={draftName}
        actions={actions}
        onDone={(created) => {
          setDraft(null)
          setMode('select')
          if (created) setSelected(new Set([created.id]))
        }}
      />
    )
  } else if (space && one) {
    const form = (
      <PoiForm
        key={`${one.id}-${one.version}`}
        spaceId={space.id}
        projectId={projectId}
        poi={one}
        pixel={one.pixel}
        actions={actions}
        compact={mobile}
        onDone={() => setSelected(new Set())}
        onNameDraft={(name) => mergeLive({ name })}
      />
    )
    const preview = <PoiLivePreview poi={one} live={live} />
    panel =
      canNarration && projectId ? (
        <Tabs
          aria-label="点位面板"
          value={poiTab}
          onValueChange={setPoiTab}
          items={[
            { value: 'props', label: '基本', content: form },
            {
              value: 'content',
              label: '内容',
              content: (
                <div className="flex flex-col gap-6">
                  <PoiBlocksBar
                    key={`blocks-${one.id}-${one.version}`}
                    poi={one}
                    actions={actions}
                    onBlocksDraft={(blocks) => mergeLive({ blocks })}
                  />
                  <NarrationPanel
                    projectId={projectId}
                    poiId={one.id}
                    focusLang={focusLang.poi === one.id ? (focusLang.lang ?? undefined) : undefined}
                    onDefaultTextDraft={(draft) => mergeLive({ summary: draft.summary })}
                  />
                  <PoiMediaPanel projectId={projectId} poiId={one.id} />
                </div>
              ),
            },
            {
              value: 'nav',
              label: '导航',
              content: <PoiNavPanel poi={one} />,
            },
            {
              value: 'display',
              label: '显示',
              content: (
                <PoiDisplayPanel
                  key={`display-${one.id}-${one.version}`}
                  poi={one}
                  actions={actions}
                  onStatusDraft={(draft) =>
                    mergeLive({ status: draft.status, closedReason: draft.closedReason })
                  }
                />
              ),
            },
            // R01：390 上预览做成页签；宽屏用面板旁的常驻预览列（见 body 布局）
            ...(mobile ? [{ value: 'preview', label: '预览', content: preview } as const] : []),
          ]}
        />
      ) : (
        form
      )
  } else if (selected.size > 1) {
    panel = (
      <MultiPanel ids={[...selected]} actions={actions} onClear={() => setSelected(new Set())} />
    )
  } else if (slot) {
    panel = <SlotPanel slot={slot} space={space} onMoveSlot={moveSlotWithToast} />
  }

  // 1024：设备位与「移动设备」面板做成不遮地图的侧栏（与 1440 同口径，地图保持可操作）
  const sidePanel = tablet && panel !== null && (slot !== null || mode === 'move') ? panel : null

  // R01：宽屏常驻预览列（1440/1024）；390 走点位面板的「预览」页签
  // B13：宽屏实例限高（视口约 40%）+ 可折叠，编辑列内吸顶常驻
  const previewAside = space && one ? <PoiLivePreview poi={one} live={live} bounded /> : null
  // 桌面预览放在编辑面板列顶部常驻：单独成列会把地图挤到瓦片最小缩放以下，
  // 底图左右两侧落不中点（e2e 实测）；面板列内常驻既不挤地图，也不会随选中变化跳动。
  // B13：sticky 吸顶——编辑列滚动时预览始终可见；-mx-6/-mt-6 让吸顶后的底色
  // 铺满内边距带，滚动内容从其下穿过不露白
  // C01：外壳同时把吸顶块高度写成 aside 的 scroll-padding-top，聚焦与
  // scrollIntoView 的控件停在预览下方，不被吸顶块盖住
  const desktopPreviewBlock = space ? (
    <StickyPreviewShell className="sticky -top-6 z-(--zj-z-raised) -mx-6 -mt-6 shrink-0 bg-surface-card px-6 pt-6 pb-3">
      {previewAside ?? (
        <div className="flex flex-col gap-2" data-testid="poi-live-preview-empty">
          <span className="text-small text-text-secondary">大屏预览（未保存也会刷新）</span>
          <p className="text-small text-text-muted">
            选中一个点位，这里会实时显示它在大屏上的样子。
          </p>
        </div>
      )}
    </StickyPreviewShell>
  ) : null

  const list = (
    <div className="flex flex-col gap-3">
      <TodoBar projectId={projectId} offlineCount={offlineCount} />
      {todo && (
        <div className="flex items-center justify-between gap-2 text-small">
          <span className="text-text-secondary">{TODO_FILTER_LABEL[todo]}</span>
          <Button variant="ghost" size="sm" onClick={clearTodo}>
            看全部
          </Button>
        </div>
      )}
      <Input
        aria-label="搜索点位"
        placeholder="名称、编号、拼音或别名"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        leading={<Search {...icon} aria-hidden />}
      />
      <CategoryFilter
        pois={spacePois}
        types={poiTypes.data ?? []}
        value={category}
        onChange={setCategory}
      />
      {projectId && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setTypesOpen(true)}>
            管理点位类型
          </Button>
          <TypesManager projectId={projectId} open={typesOpen} onOpenChange={setTypesOpen} />
        </div>
      )}
      {projectId && space && !mobile && (
        <PoiTools
          projectId={projectId}
          spaceId={space.id}
          pois={spacePois}
          onChanged={() => void pois.refetch()}
        />
      )}
      <div className="-mx-2">
        <PoiList pois={listed} selected={selected} onPick={pick} />
      </div>
    </div>
  )

  const toolbar = !mobile && (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
      role="toolbar"
      aria-label="编辑工具"
    >
      <div className="flex items-center gap-1">
        <ToolButton
          label="选择与拖动"
          keys={['V']}
          pressed={mode === 'select'}
          onClick={() => {
            setMode('select')
            setSlotSel(new Set())
          }}
        >
          <MousePointer2 {...icon} aria-hidden />
        </ToolButton>
        <ToolButton
          label="落点：点一下底图放下点位"
          keys={['N']}
          pressed={mode === 'place'}
          onClick={() => setMode(mode === 'place' ? 'select' : 'place')}
        >
          <MapPinPlus {...icon} aria-hidden />
        </ToolButton>
        <ToolButton
          label="画路：连续点击画折线"
          keys={['R']}
          pressed={mode === 'draw'}
          onClick={startDraw}
        >
          <Route {...icon} aria-hidden />
        </ToolButton>
        <ToolButton
          label={
            canMoveSlots
              ? '移动设备：拖动方块，Shift 框选多台一起挪'
              : '没有设备位编辑权限，找项目管理员开通'
          }
          keys={['M']}
          pressed={mode === 'move'}
          disabled={!canMoveSlots}
          onClick={() => {
            setMode((m) => (m === 'move' ? 'select' : 'move'))
            setSlotSel(new Set())
            setSelected(new Set())
            setDraft(null)
            if (mode === 'draw') net.endDraw()
          }}
        >
          <Move {...icon} aria-hidden />
        </ToolButton>
      </div>
      <Switch label="吸附" checked={snap} onCheckedChange={setSnap} />
      <Switch label="碰撞避让预览" checked={collision} onCheckedChange={setCollision} />
      <Switch label="路网" checked={showRoutes} onCheckedChange={setShowRoutes} />
      <Switch label="名称" checked={showLabels} onCheckedChange={setShowLabels} />
      <span className="ml-auto text-small text-text-muted">
        {mode === 'place'
          ? '点一下底图放下点位，Esc 退出'
          : mode === 'draw'
            ? '连续点击画路，靠近路口或路会吸附 · 双击或回车结束'
            : mode === 'move'
              ? '拖动方块移动 · Shift 框选多台一起挪 · 方向键微调（Shift ×10）'
              : 'Shift 拖动框选 · 方向键微调 · Delete 删除'}
        {' · '}
        当前{' '}
        <span className="text-text-secondary">
          {tier === 'far' ? '远' : tier === 'mid' ? '中' : '近'}
        </span>{' '}
        档
      </span>
    </div>
  )

  let body: ReactNode
  if (error) {
    body = (
      <LoadError
        error={error}
        onRetry={() => void Promise.all([spaces.refetch(), pois.refetch()])}
      />
    )
  } else if (loading) {
    body = (
      <div aria-busy className="flex min-h-0 flex-1 gap-6">
        <Skeleton shape="block" className="min-h-(--zj-layout-sheet) flex-1" />
        {desktop && (
          <div className="w-(--zj-layout-sheet) shrink-0 rounded-card border border-line-hairline bg-surface-card">
            <RowsSkeleton rows={6} />
          </div>
        )}
      </div>
    )
  } else if (!current.project || !space) {
    const project = current.project
    body = (
      <EmptyState
        icon={<MapPinned {...icon} aria-hidden />}
        title="还没有空间"
        description={
          project
            ? '先建一个根空间（一片区域），再上传导览底图、落点位。'
            : '先在「项目」里建一个项目。'
        }
        action={
          project ? (
            <div className="w-full max-w-(--zj-layout-dialog) text-left">
              <NewRootSpace
                projectId={project.id}
                onCreated={(created) => {
                  void spaces.refetch()
                  setSpaceId(created.id)
                }}
              />
            </div>
          ) : undefined
        }
      />
    )
  } else if (!basemap) {
    body = (
      <div className="flex max-w-(--zj-layout-sheet) flex-col gap-6">
        <EmptyState
          icon={<MapPinned {...icon} aria-hidden />}
          title="这个空间还没有底图"
          description="上传一张导览图，切片完成后就能在上面落点位。"
        />
        <BasemapPanel space={space} onReady={() => void spaces.refetch()} />
      </div>
    )
  } else {
    const map = (
      <EditorMap
        basemap={basemap}
        pois={shownPois}
        iconOverrides={iconOverrides}
        network={net.graph}
        selectedEdgeIds={edgeSel}
        highlight={highlight}
        plan={planView}
        drawFrom={net.drawFrom}
        showLabels={showLabels}
        onDrawPoint={(t) => net.drawTo(t)}
        onDrawEnd={net.endDraw}
        onSelectEdges={(ids, additive) => {
          setEdgeSel((prev) => {
            if (!additive) return new Set(ids)
            const next = new Set(prev)
            for (const id of ids) next.has(id) ? next.delete(id) : next.add(id)
            return next
          })
          if (ids.length) {
            setSelected(new Set())
            setSlotId(null)
            setTab('roads')
          }
        }}
        onMoveNode={net.dragNode}
        roadsActive={roadsActive}
        selectedNodeIds={nodeSel}
        onSelectNodes={(ids, additive) => {
          setNodeSel((prev) => {
            if (!additive) return new Set(ids)
            const next = new Set(prev)
            for (const id of ids) next.has(id) ? next.delete(id) : next.add(id)
            return next
          })
          if (ids.length) {
            if (!additive) setEdgeSel(new Set())
            setSelected(new Set())
            setSlotId(null)
            setTab('roads')
          }
        }}
        onBoxRoads={(box, additive) => {
          const hit = selectInBox(net.graph, box)
          setEdgeSel((prev) => new Set([...(additive ? prev : []), ...hit.edgeIds]))
          setNodeSel((prev) => new Set([...(additive ? prev : []), ...hit.nodeIds]))
          if (hit.edgeIds.length || hit.nodeIds.length) setTab('roads')
        }}
        onSelectChain={(edgeId) => {
          setEdgeSel(new Set(chainOf(net.graph, edgeId)))
          setNodeSel(new Set())
          setTab('roads')
        }}
        marks={roadsActive ? net.marks : null}
        routeCheck={tab === 'roads' ? checkView : null}
        onPickCheckRoute={(poiId) => setCheckView((v) => (v ? { ...v, active: poiId } : v))}
        slots={placedSlots}
        selectedIds={selected}
        selectedSlotId={slotId}
        selectedSlotIds={slotSel}
        mode={mode}
        readOnly={mobile}
        touchEdit={!mobile}
        apiRef={mapApi}
        showRoutes={showRoutes}
        collisionPreview={collision}
        snap={snap}
        focus={focus}
        onZoomTier={setTier}
        onSelect={(ids, additive) => {
          setDraft(null)
          setSlotId(null)
          setSelected((prev) => {
            if (!additive) return new Set(ids)
            const next = new Set(prev)
            for (const id of ids) next.has(id) && ids.length === 1 ? next.delete(id) : next.add(id)
            return next
          })
        }}
        onSelectSlot={(id) => {
          setSlotId(id)
          if (id) {
            setSelected(new Set())
            setDraft(null)
            if (mode === 'move') setSlotSel(new Set([id]))
          }
        }}
        onSelectSlots={(ids, additive) => {
          setSelected(new Set())
          setSlotSel((prev) => {
            if (!additive) return new Set(ids)
            const next = new Set(prev)
            // 框选 / Shift 点选都是「加进来」：框到已选中的一台不会反而把它去掉
            for (const id of ids) next.add(id)
            return next
          })
          if (!ids.length) setSlotId(null)
        }}
        onPlace={(p) => {
          setSelected(new Set())
          setDraft(p)
          setTab('pois')
        }}
        onMovePois={(moves) => void actions.move(moves).catch(fail)}
        onMoveSlots={(moves) => moveSlotsWithToast(moves)}
        className={cx(
          'rounded-card border border-line-hairline',
          // 主题清空了 aspect-* 刻度（aspect-video 不生成，地图会塌成 0 高），窄屏用布局令牌给定高
          desktop
            ? 'min-h-0 flex-1'
            : mobile
              ? 'h-(--zj-layout-popover) w-full shrink-0'
              : 'h-(--zj-layout-dialog) w-full shrink-0',
        )}
      />
    )
    const tabs = (
      <Tabs
        aria-label="编辑面板"
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'pois',
            label: '点位',
            count: spacePois.length,
            content: desktop && panel ? panel : list,
          },
          {
            value: 'roads',
            label: '路网',
            count: net.graph.edges.length,
            content: (
              <NetworkPanel
                net={net}
                pois={spacePois}
                slots={spaceSlots.filter((s) => s.spaceId === space.id)}
                selectedEdgeIds={edgeSel}
                selectedNodeIds={nodeSel}
                onSelectEdges={(ids) => setEdgeSel(new Set(ids))}
                onSelectNodes={(ids) => setNodeSel(new Set(ids))}
                onSave={saveNetwork}
                onUndo={undo}
                checkView={checkView}
                onCheckView={setCheckView}
                onLocate={(l) => setHighlight({ ...l, nonce: Date.now() })}
                onPlan={setPlanView}
              />
            ),
          },
          {
            value: 'spaces',
            label: '空间',
            content: (
              <SpaceTree
                spaces={spaces.data ?? []}
                currentId={space.id}
                onPick={(id) => {
                  setSpaceId(id)
                  setSelected(new Set())
                }}
                onChanged={() => void spaces.refetch()}
              />
            ),
          },
          {
            value: 'basemap',
            label: '底图',
            content: <BasemapPanel space={space} onReady={() => void spaces.refetch()} />,
          },
        ]}
      />
    )
    // 手机：点位列表与空间树两个页签（切换空间、改名、新建根空间也能在手机上做；路网与底图仍在电脑或平板上）
    const mobileTabs = (
      <Tabs
        aria-label="浏览面板"
        value={tab === 'spaces' ? 'spaces' : 'pois'}
        onValueChange={setTab}
        items={[
          { value: 'pois', label: '点位', count: spacePois.length, content: list },
          {
            value: 'spaces',
            label: '空间',
            content: (
              <SpaceTree
                spaces={spaces.data ?? []}
                currentId={space.id}
                onPick={(id) => {
                  setSpaceId(id)
                  setSelected(new Set())
                }}
                onChanged={() => void spaces.refetch()}
              />
            ),
          },
        ]}
      />
    )
    body = desktop ? (
      <div className="flex min-h-0 flex-1 items-stretch gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {toolbar}
          {map}
        </div>
        <aside
          aria-label="编辑面板"
          // contain-layout（第四轮 C01）：本列是行 flex 的 stretch 子项、自身又是列 flex
          // 滚动容器，列内吸顶预览帧（高度由视口驱动的 aspect-ratio 框）的内容尺寸会经
          // flex 回路把可滚动溢出漏给外层 zj-main——打开点位后外层多出约 150px 滚动高度
          // （实测溢出量与预览帧高严格 1:1），编辑列里 scrollIntoView 会连整页一起拉走。
          // layout containment 把列内布局与外部隔开：溢出只留在本列内部滚动，
          // 外层与文档不再跟着滚；列本身的滚动、吸顶与 scroll-padding 不受影响。
          className="flex w-(--zj-layout-sheet) shrink-0 flex-col gap-6 overflow-auto rounded-card border border-line-hairline bg-surface-card p-6 contain-layout"
        >
          {desktopPreviewBlock}
          {tabs}
        </aside>
      </div>
    ) : (
      <>
        <div className="flex min-h-0 flex-1 items-stretch gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {toolbar}
            {map}
            {/* 导入点位表时手机上也能落位，这条「请在电脑上落点」就不摆出来 */}
            {mobile && !importOpen && (
              <Notice tone="info">
                手机上可以浏览和改点位的名称、图标、可见层级；落点、拖动与框选请在电脑或平板上进行。手机改设备位位置请到「设备」里用「调整位置」。
              </Notice>
            )}
            {!sidePanel && (mobile ? mobileTabs : tabs)}
          </div>
          {sidePanel && (
            <aside
              aria-label="设备位面板"
              className="flex w-(--zj-layout-sheet) shrink-0 flex-col gap-3 overflow-auto rounded-card border border-line-hairline bg-surface-card p-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-body text-text-primary">设备位</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSlotId(null)
                    setSlotSel(new Set())
                    if (mode === 'move') setMode('select')
                  }}
                >
                  关闭
                </Button>
              </div>
              {sidePanel}
            </aside>
          )}
        </div>
        {!sidePanel && (
          <Sheet
            open={panel !== null}
            onOpenChange={(open) => {
              if (!open) {
                setSelected(new Set())
                setDraft(null)
                setSlotId(null)
                setSlotSel(new Set())
                if (mode === 'move') setMode('select')
              }
            }}
            title={
              draft
                ? '新点位'
                : one
                  ? one.name.zh
                  : slot
                    ? '设备位'
                    : `已选 ${selected.size} 个点位`
            }
          >
            {!mobile && previewAside && (
              // C01：Sheet 滚动区是 px-6 py-4，吸顶块按同法补偿（-top-4/-mt-4 盖住
              // 上内边距带、-mx-6/px-6 满宽底色），顶边与容器对齐、不漏半行字；
              // 外壳同样给滚动区写 scroll-padding-top
              <StickyPreviewShell className="sticky -top-4 z-(--zj-z-raised) -mx-6 -mt-4 bg-surface-card px-6 pt-4 pb-3">
                {previewAside}
              </StickyPreviewShell>
            )}
            {panel}
          </Sheet>
        )}
      </>
    )
  }

  return (
    <IconOverridesContext.Provider value={iconOverrides}>
      <main
        className={cx(
          'mx-auto flex w-full max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8',
          desktop && 'h-full',
        )}
      >
        <div className="flex min-w-0 items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-headline text-text-primary">空间与点位</h1>
            <p className="truncate text-small text-text-muted">
              {current.project?.name ?? '—'}
              {space && (
                <>
                  {' '}
                  · {space.name.zh} · 点位{' '}
                  <span className="font-mono tabular-nums">{formatNumber(spacePois.length)}</span> ·
                  设备位 <span className="font-mono tabular-nums">{placedSlots.length}</span>
                </>
              )}
            </p>
            <RecomputeNote run={recompute.data} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {space && (
              <UndoRedoButtons
                canUndo={
                  roadsActive
                    ? net.canUndo
                    : (actions.canUndo && !actions.busy) || Boolean(undoableOperation)
                }
                undoLabel={
                  roadsActive
                    ? net.undoLabel
                    : actions.canUndo
                      ? actions.undoLabel
                      : undoableOperation
                        ? operationTitle(undoableOperation)
                        : undefined
                }
                undoBusy={actions.busy || undoOperations.busyId !== null}
                canRedo={roadsActive ? net.canRedo : actions.canRedo && !actions.busy}
                redoLabel={roadsActive ? net.redoLabel : actions.redoLabel}
                onUndo={performUndo}
                onRedo={performRedo}
              />
            )}
            {space && <OperationsOpenButton onPress={() => setOperationsOpen(true)} />}
            {space && (
              <PoiSheetImport
                projectId={current.project?.id ?? ''}
                space={space}
                pois={pois.data ?? []}
                types={poiTypes.data ?? []}
                mapApi={mapApi}
                onOpenChange={setImportOpen}
              />
            )}
            {!mobile && basemap && mode !== 'place' && !importOpen && (
              <Button
                variant="primary"
                leading={<MapPinPlus {...icon} aria-hidden />}
                onClick={() => setMode('place')}
              >
                落点
              </Button>
            )}
          </div>
        </div>
        {body}
        {space && (
          <OperationsDrawer
            spaceId={space.id}
            open={operationsOpen}
            onOpenChange={setOperationsOpen}
            onConflict={highlightConflict}
          />
        )}
      </main>
    </IconOverridesContext.Provider>
  )
}

export { SpacePage }
