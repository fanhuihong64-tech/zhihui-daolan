import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { Poi, Space } from '@zhijing/contract'
import type { Pt } from '@zhijing/core'
import { chainOf, selectInBox } from '@zhijing/core'
import {
  Button,
  cx,
  EmptyState,
  icon,
  Input,
  Kbd,
  Notice,
  Select,
  Sheet,
  Skeleton,
  Switch,
  Tooltip,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import {
  ChevronDown,
  ChevronRight,
  Download,
  History,
  MapPinned,
  MonitorPlay,
  MousePointer2,
  Palette,
  Route as RouteIcon,
  Upload,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api/client.ts'
import {
  keys,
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
import { type Locate, NetworkPanel } from './space-editor/network-panel.tsx'
import { latestUndoableOperation, undoTarget } from './space-editor/operations.ts'
import {
  OperationsDrawer,
  RecomputeNote,
  useRecomputeRun,
  useSpaceOperations,
  useUndoOperations,
} from './space-editor/operations-panel.tsx'
import { BasemapPanel, NewRootSpace, SlotPanel, SpaceTree } from './space-editor/panels.tsx'
import { PoiEditorPane, PoiListPane } from './space-editor/poi-side-panel.tsx'
import { PoiPreviewDialog } from './space-editor/poi-terminal-preview.tsx'
import type { RouteCheckView } from './space-editor/route-check.tsx'
import { alignMoves, rotateMoves, translateMoves } from './space-editor/slot-move.ts'
import { UndoRedoButtons } from './space-editor/undo-bar.tsx'
import { type SlotMove, useEditorActions } from './space-editor/use-editor.ts'
import { useNetwork } from './space-editor/use-network.ts'
import { LoadError, RowsSkeleton, toUserMessage } from './states.tsx'

/**
 * 空间与点位（三期重做，14:17 的硬布局）：
 * 左边地图铺满导航栏右侧到右栏之间的全部空间，上沿一条细工具条（点位 | 路线 | 底图，
 * 撤销、重做、大屏预览、显示菜单）；右边一个固定宽度的侧栏——没选点位时是搜索 + 分类标签 + 列表，
 * 选中点位时整栏变成这个点位的编辑。没有第三块区域，不写说明段落与快捷键提示。
 *
 * 落点：点位页签下，没选中任何东西时点地图空白处直接放下一个新点位（名称框聚焦，侧栏打开）；
 * 已选中的时候点空白先取消选中（防误触）。撤销/操作记录照旧，落点后 5 秒内可一键撤掉。
 */
function params() {
  return new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
}

const toolIcon = { size: 16, strokeWidth: 1.75 } as const

function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
  testId,
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  testId?: string
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        data-testid={testId}
        className={cx(
          'inline-flex size-9 items-center justify-center rounded-control transition-colors',
          disabled
            ? 'opacity-40'
            : pressed
              ? 'bg-surface-hover text-text-primary'
              : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary',
        )}
      >
        {children}
      </button>
    </Tooltip>
  )
}

type Tab = 'pois' | 'roads' | 'basemap'

function SpacePage() {
  const bp = useBreakpoint()
  const desktop = bp === 'desktop'
  const mobile = bp === 'mobile'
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
  const session = useSession()
  const canNarration = can(session, 'content.translation.read')
  const canMoveSlots = can(session, 'device.slot.manage')
  const [importOpen, setImportOpen] = useState(false)

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(params().get('poi') ? [params().get('poi') as string] : []),
  )
  const [slotId, setSlotId] = useState<string | null>(() => params().get('slot'))
  const [mode, setMode] = useState<'select' | 'place' | 'draw' | 'move'>(() =>
    params().get('create') === '1' ? 'select' : 'select',
  )
  const [slotSel, setSlotSel] = useState<Set<string>>(new Set())
  const [rotateHeading, setRotateHeading] = useState(true)
  const mapApi = useRef<EditorMapApi | null>(null)
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [category, setCategory] = useState<string | null>(null)
  const [missingOnly, setMissingOnly] = useState(false)
  const [snap, setSnap] = useState(true)
  const [collision, setCollision] = useState(false)
  const [showRoutes, setShowRoutes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [tab, setTab] = useState<Tab>('pois')
  const [justPlaced, setJustPlaced] = useState<Poi | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [live, setLive] = useState<{ name?: string; body?: string; status?: Poi['status'] }>({})
  const routeSearch = useSearch({ strict: false }) as { todo?: string }
  const navigate = useNavigate()
  const poiTypes = usePoiTypes(projectId)
  const devices = useDevices(projectId)
  const matrix = useQuery({
    queryKey: ['content', 'matrix', projectId, 'space'],
    queryFn: () => api.poiText.matrix({ projectId: projectId as string }),
    enabled: Boolean(projectId) && canNarration,
  })
  const offlineCount = devices.data
    ? devices.data.filter((d) => d.status !== 'online' && d.lifecycle === 'active').length
    : undefined
  void offlineCount

  const [tier, setTier] = useState<'far' | 'mid' | 'near'>('far')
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

  const highlightConflict = useCallback(
    (ids: string[]) => {
      const poiIds = ids.filter((id) => spacePois.some((p) => p.id === id))
      const slotIds = ids.filter((id) => spaceSlots.some((s) => s.id === id))
      if (!poiIds.length && !slotIds.length) return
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
  const net = useNetwork(space, spacePois, spaceSlots)
  const roadsActive = tab === 'roads'
  useEffect(() => {
    if (!net.dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [net.dirty])
  const one = selected.size === 1 ? (spacePois.find((p) => selected.has(p.id)) ?? null) : null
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
              moves.length === 1 ? '已保存并下发终端' : `${label ?? `移动 ${moves.length} 台`}，已下发终端`,
            tone: 'success',
            onUndo: () => void actions.undo(),
          }),
        )
        .catch(fail)
    },
    [actions, toast, fail, space?.id, space?.floor],
  )

  const moveSlotWithToast = useCallback(
    (id: string, from: Pixel | null, to: Pixel) => moveSlotsWithToast([{ id, from, to }]),
    [moveSlotsWithToast],
  )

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
    const s = spaceSlots.find((x) => x.id === id)
    moveSlotsWithToast([{ id, from: s?.position?.pixel ?? null, to: p }], '设备位放到地图中心')
  }

  const setSlotPixel = (id: string, pixel: Pixel) => {
    const s = spaceSlots.find((x) => x.id === id)
    if (!s?.position) return
    moveSlotsWithToast([{ id, from: s.position.pixel, to: pixel }], '改设备位坐标')
  }

  const rotateSlots = (degrees: number) => {
    const picked = spaceSlots
      .filter((s) => slotSel.has(s.id) && s.position)
      .map((s) => ({ id: s.id, pixel: s.position?.pixel as Pixel, heading: s.heading }))
    if (!picked.length) return
    moveSlotsWithToast(
      rotateMoves(picked, degrees, rotateHeading),
      picked.length === 1 ? '旋转设备位朝向' : `旋转 ${picked.length} 台设备位 ${degrees}°`,
    )
  }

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
    setSelected(new Set())
  }

  const saveNetwork = () => {
    if (net.saving) return
    void net
      .save()
      .then((r) => {
        if (!r) return
        const fixed = r.report.crossings + r.report.tJunctions
        toast.toast({
          title: r.changed ? '路网已保存' : '没有要保存的改动',
          description: fixed ? `自动连好了 ${fixed} 个路口` : undefined,
          tone: 'success',
        })
      })
      .catch(fail)
  }

  /** 点地图空白：已选中就先取消选中，没选中就放下一个新点位（立刻建好，可在 5 秒内撤销） */
  const placePoi = useCallback(
    (p: Pixel) => {
      if (!space) return
      if (selected.size || slotId) {
        setSelected(new Set())
        setSlotId(null)
        setSlotSel(new Set())
        return
      }
      if (!can(session, 'space.poi.create')) return
      void actions
        .create({ name: { zh: '新点位' }, pixel: p, typeIds: [] })
        .then((created) => {
          setSelected(new Set([created.id]))
          setTab('pois')
          setFocus({ id: created.id, nonce: Date.now() })
          setJustPlaced(created)
          window.setTimeout(() => setJustPlaced((cur) => (cur?.id === created.id ? null : cur)), 5000)
        })
        .catch(fail)
    },
    [space, selected.size, slotId, session, actions, fail],
  )

  // ── 键盘快捷键（输入框里不触发）──
  useEffect(() => {
    if (mobile) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [role="dialog"], [contenteditable="true"]')) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) performRedo()
        else performUndo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        performRedo()
        return
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setSelected(new Set(spacePois.map((p) => p.id)))
      } else if (!mod && (e.key === 'r' || e.key === 'R')) {
        startDraw()
      } else if (e.key === 'Enter' && mode === 'draw') {
        net.endDraw()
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
        setSelected(new Set())
        setSlotId(null)
      } else if (mod && e.key.toLowerCase() === 's' && roadsActive) {
        e.preventDefault()
        saveNetwork()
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

  const error = current.error ?? spaces.error ?? pois.error ?? net.error
  const loading = current.isPending || spaces.isPending || pois.isPending

  const sideBody: ReactNode = space ? (
    mode === 'move' ? (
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
    ) : slot ? (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-body text-text-primary">设备位</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSlotId(null)
              setSlotSel(new Set())
            }}
          >
            关闭
          </Button>
        </div>
        <SlotPanel slot={slot} space={space} onMoveSlot={moveSlotWithToast} />
      </div>
    ) : tab === 'roads' ? (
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
    ) : tab === 'basemap' ? (
      <div className="flex flex-col gap-6">
        <SpaceTree
          spaces={spaces.data ?? []}
          currentId={space.id}
          onPick={(id) => {
            setSpaceId(id)
            setSelected(new Set())
          }}
          onChanged={() => void spaces.refetch()}
        />
        <BasemapPanel space={space} onReady={() => void spaces.refetch()} />
      </div>
    ) : one ? (
      <PoiEditorPane
        key={`${one.id}-${one.version}`}
        projectId={projectId as string}
        poi={one}
        types={poiTypes.data ?? []}
        icons={poiIcons.data ?? []}
        actions={actions}
        onBack={() => setSelected(new Set())}
        onSaved={() => void Promise.all([pois.refetch(), poiTypes.refetch()])}
        onDeleted={() => setSelected(new Set())}
        onDraft={(d) => setLive({ name: d.name, body: d.body, status: d.status })}
        onManageIcons={() => void navigate({ to: '/poi-icons' })}
      />
    ) : (
      <PoiListPane
        projectId={projectId as string}
        pois={spacePois}
        types={poiTypes.data ?? []}
        selectedId={null}
        onPick={(poi) => {
          setSelected(new Set([poi.id]))
          setFocus({ id: poi.id, nonce: Date.now() })
        }}
        category={category}
        onCategory={setCategory}
        matrix={canNarration ? matrix.data : undefined}
        missingOnly={missingOnly}
        onMissingOnly={setMissingOnly}
        onStart={
          spacePois.length === 0 && basemap ? (
            <StartZone
              projectId={projectId as string}
              space={space}
              pois={pois.data ?? []}
              types={poiTypes.data ?? []}
              icons={poiIcons.data ?? []}
              mapApi={mapApi}
              onPlaced={() => void pois.refetch()}
            />
          ) : undefined
        }
      />
    )
  ) : null

  // 手机：地图在上、右栏内容在下面（选点位时改成抽屉）
  const toolbar = (
    <div className="flex min-h-12 items-center gap-2 border-b border-line-hairline px-2">
      <div className="flex items-center gap-0.5" role="tablist" aria-label="编辑内容">
        {(
          [
            ['pois', '点位'],
            ['roads', '路线'],
            ['basemap', '底图'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => {
              setTab(value)
              if (value !== 'roads' && mode === 'draw') net.endDraw()
              setSelected(new Set())
            }}
            data-testid={`zj-tab-${value}`}
            className={cx(
              'min-h-9 rounded-round px-3 text-small transition-colors',
              tab === value
                ? 'bg-surface-hover text-text-primary'
                : 'text-text-secondary hover:text-text-primary',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="flex-1" />
      {space && (
        <>
          <UndoRedoButtons
            canUndo={
              roadsActive
                ? net.canUndo
                : (actions.canUndo && !actions.busy) || Boolean(undoableOperation)
            }
            undoBusy={actions.busy || undoOperations.busyId !== null}
            canRedo={roadsActive ? net.canRedo : actions.canRedo && !actions.busy}
            onUndo={performUndo}
            onRedo={performRedo}
          />
          <ToolButton label="操作记录" onClick={() => setOperationsOpen(true)} testId="zj-history">
            <History {...toolIcon} aria-hidden />
          </ToolButton>
          <ToolButton
            label={one ? '大屏预览' : '先选一个点位'}
            disabled={!one}
            onClick={() => setPreviewOpen(true)}
            testId="zj-open-preview"
          >
            <MonitorPlay {...toolIcon} aria-hidden />
          </ToolButton>
          <details className="relative">
            <summary
              className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-control px-2 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
              data-testid="zj-display-menu"
            >
              显示
              <ChevronDown {...toolIcon} aria-hidden />
            </summary>
            <div className="absolute top-full right-0 z-(--zj-z-raised) mt-1 flex w-56 flex-col gap-3 rounded-card border border-line-hairline bg-surface-card p-3 shadow-lg">
              <Switch label="吸附对齐" checked={snap} onCheckedChange={setSnap} />
              <Switch label="碰撞避让" checked={collision} onCheckedChange={setCollision} />
              <Switch label="路网" checked={showRoutes} onCheckedChange={setShowRoutes} />
              <Switch label="名称" checked={showLabels} onCheckedChange={setShowLabels} />
              {canMoveSlots && (
                <Switch
                  label="拖动设备位"
                  checked={mode === 'move'}
                  onCheckedChange={(on) => {
                    setMode(on ? 'move' : 'select')
                    setSlotSel(new Set())
                    setSelected(new Set())
                  }}
                />
              )}
            </div>
          </details>
        </>
      )}
    </div>
  )

  let body: ReactNode
  if (error) {
    body = (
      <LoadError error={error} onRetry={() => void Promise.all([spaces.refetch(), pois.refetch()])} />
    )
  } else if (loading) {
    body = (
      <div aria-busy className="flex min-h-0 flex-1 gap-0">
        <Skeleton shape="block" className="min-h-(--zj-layout-sheet) flex-1" />
        <div className="w-[380px] shrink-0 border-l border-line-hairline">
          <RowsSkeleton rows={6} />
        </div>
      </div>
    )
  } else if (!current.project || !space) {
    body = (
      <div className="p-6">
        <EmptyState
          icon={<MapPinned {...icon} aria-hidden />}
          title="还没有空间"
          action={
            current.project ? (
              <div className="w-full max-w-(--zj-layout-dialog) text-left">
                <NewRootSpace
                  projectId={current.project.id}
                  onCreated={(created) => {
                    void spaces.refetch()
                    setSpaceId(created.id)
                  }}
                />
              </div>
            ) : undefined
          }
        />
      </div>
    )
  } else if (!basemap) {
    body = (
      <div className="flex max-w-(--zj-layout-sheet) flex-col gap-6 p-6">
        <EmptyState
          icon={<MapPinned {...icon} aria-hidden />}
          title="这个空间还没有底图"
        />
        <BasemapPanel space={space} onReady={() => void spaces.refetch()} />
      </div>
    )
  } else {
    const map = (
      <EditorMap
        basemap={basemap}
        pois={spacePois}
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
          }
        }}
        onBoxRoads={(box, additive) => {
          if (!roadsActive) return
          const hit = selectInBox(net.graph, box)
          setEdgeSel((prev) => new Set([...(additive ? prev : []), ...hit.edgeIds]))
          setNodeSel((prev) => new Set([...(additive ? prev : []), ...hit.nodeIds]))
        }}
        onSelectChain={(edgeId) => {
          setEdgeSel(new Set(chainOf(net.graph, edgeId)))
          setNodeSel(new Set())
        }}
        marks={roadsActive ? net.marks : null}
        routeCheck={tab === 'roads' ? checkView : null}
        onPickCheckRoute={(poiId) => setCheckView((v) => (v ? { ...v, active: poiId } : v))}
        slots={placedSlots}
        selectedIds={selected}
        selectedSlotId={slotId}
        selectedSlotIds={slotSel}
        mode={mode}
        readOnly={false}
        touchEdit
        apiRef={mapApi}
        showRoutes={showRoutes}
        collisionPreview={collision}
        snap={snap}
        focus={focus}
        onZoomTier={setTier}
        onSelect={(ids, additive) => {
          setSlotId(null)
          setSelected((prev) => {
            if (!additive) return new Set(ids)
            const next = new Set(prev)
            for (const id of ids) next.has(id) ? next.delete(id) : next.add(id)
            return next
          })
        }}
        onSelectSlot={(id) => {
          setSlotId(id)
          if (id) {
            setSelected(new Set())
            if (mode === 'move') setSlotSel(new Set([id]))
          }
        }}
        onSelectSlots={(ids, additive) => {
          setSelected(new Set())
          setSlotSel((prev) => {
            if (!additive) return new Set(ids)
            const next = new Set(prev)
            for (const id of ids) next.add(id)
            return next
          })
          if (!ids.length) setSlotId(null)
        }}
        onPlace={placePoi}
        onMovePois={(moves) => void actions.move(moves).catch(fail)}
        onMoveSlots={(moves) => moveSlotsWithToast(moves)}
        className="min-h-0 flex-1 rounded-none border-0"
      />
    )
    body = (
      <div className="flex min-h-0 flex-1 flex-col desktop:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {toolbar}
          <div className="relative min-h-0 flex-1">
            {map}
            {justPlaced && (
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-round bg-surface-card px-3 py-2 shadow-lg">
                <span className="text-small text-text-primary">已放下「{justPlaced.name.zh}」</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void actions
                      .remove([justPlaced.id])
                      .then(() => {
                        setSelected(new Set())
                        setJustPlaced(null)
                        toast.toast({ title: '已撤掉这个点位' })
                      })
                      .catch(fail)
                  }}
                >
                  撤销
                </Button>
              </div>
            )}
          </div>
          {mobile && tab === 'pois' && !one && (
            <div className="max-h-[45vh] shrink-0 overflow-auto border-t border-line-hairline p-3">
              {sideBody}
            </div>
          )}
        </div>
        {!mobile && (
          <aside
            aria-label="点位面板"
            className="flex w-[380px] shrink-0 flex-col gap-3 border-l border-line-hairline bg-surface-card p-4 tablet:w-[320px] desktop:w-[380px]"
            data-testid="zj-space-side"
          >
            {sideBody}
          </aside>
        )}
      </div>
    )
    if (mobile) {
      body = (
        <>
          {body}
          <Sheet
            open={Boolean(one || slot || mode === 'move')}
            onOpenChange={(open) => {
              if (!open) {
                setSelected(new Set())
                setSlotId(null)
                setSlotSel(new Set())
                if (mode === 'move') setMode('select')
              }
            }}
            title={one ? one.name.zh : slot ? '设备位' : '编辑'}
          >
            {one || slot || mode === 'move' ? sideBody : null}
          </Sheet>
        </>
      )
    }
  }

  return (
    <IconOverridesContext.Provider value={iconOverrides}>
      <main className="flex h-full min-h-0 w-full flex-col">
        <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <h1 className="truncate text-title text-text-primary">空间与点位</h1>
            <span className="truncate text-small text-text-muted">
              {current.project?.name ?? '—'}
              {space && ` · ${space.name.zh}`}
            </span>
          </div>
          <RecomputeNote run={recompute.data} />
        </div>
        {body}
        {space && (
          <>
            <OperationsDrawer
              spaceId={space.id}
              open={operationsOpen}
              onOpenChange={setOperationsOpen}
              onConflict={highlightConflict}
            />
            <PoiPreviewDialog
              open={previewOpen}
              onOpenChange={setPreviewOpen}
              space={space}
              poi={one}
              live={live}
              typeName={
                one
                  ? (poiTypes.data ?? []).find((t) => t.id === one.typeIds[0])?.name.zh ?? null
                  : null
              }
            />
          </>
        )}
      </main>
    </IconOverridesContext.Provider>
  )
}

/**
 * 起步区（点位为 0、底图已上传）：三块按顺序——导入点位表、拖入图标、在地图上点着打。
 * 做完一块就变成完成态并显示数量。
 */
function StartZone({
  projectId,
  space,
  pois,
  types,
  icons,
  mapApi,
  onPlaced,
}: {
  projectId: string
  space: Space
  pois: readonly Poi[]
  types: Parameters<typeof PoiSheetImport>[0]['types']
  icons: { iconKey: string }[]
  mapApi: { current: EditorMapApi | null }
  onPlaced: () => void
}) {
  const { toast } = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)

  const upload = async (files: readonly File[]) => {
    const list = files.filter((f) => /\.(svg|png)$/i.test(f.name))
    if (!list.length) return
    setBusy(true)
    let ok = 0
    for (const file of list) {
      try {
        await api.poiIcon.upload({ projectId, file })
        ok += 1
      } catch (e) {
        toast({ tone: 'danger', title: `${file.name} 没进库`, description: (e as Error).message })
      }
    }
    setBusy(false)
    if (ok) toast({ tone: 'success', title: `已入库 ${ok} 个图标` })
  }

  return (
    <div className="flex flex-col gap-3 p-3" data-testid="zj-start-zone">
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-2 text-small font-medium text-text-primary">
          <Download {...toolIcon} aria-hidden />
          导入点位表
        </span>
        <PoiSheetImport
          projectId={projectId}
          space={space}
          pois={pois}
          types={types}
          mapApi={mapApi}
        />
      </div>
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-2 text-small font-medium text-text-primary">
          <Palette {...toolIcon} aria-hidden />
          拖入本项目图标
          {icons.length > 0 && (
            <span className="font-mono text-caption text-text-muted">{icons.length}</span>
          )}
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept=".svg,.png,image/svg+xml,image/png"
          className="sr-only"
          onChange={(e) => {
            void upload([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            void upload([...e.dataTransfer.files])
          }}
          className={
            over
              ? 'flex min-h-20 flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed border-accent-secondary bg-surface-hover px-3'
              : 'flex min-h-20 flex-col items-center justify-center gap-1 rounded-card border-2 border-dashed border-line-strong px-3 transition-colors hover:bg-surface-hover'
          }
        >
          <Upload {...toolIcon} aria-hidden className="text-text-secondary" />
          <span className="text-small text-text-primary">拖图标到这里</span>
        </button>
      </div>
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-2 text-small font-medium text-text-primary">
          <MousePointer2 {...toolIcon} aria-hidden />
          在地图上点着打
          {pois.length > 0 && (
            <span className="font-mono text-caption text-text-muted">{pois.length}</span>
          )}
        </span>
        <button
          type="button"
          onClick={() => onPlaced()}
          className="flex min-h-20 items-center justify-center rounded-card border border-line-hairline text-small text-text-primary transition-colors hover:bg-surface-hover"
        >
          点地图空白处放下一个点位
        </button>
      </div>
    </div>
  )
}

export { SpacePage }
