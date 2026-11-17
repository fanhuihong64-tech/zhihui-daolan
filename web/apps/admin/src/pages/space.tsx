import type { Poi } from '@zhijing/contract'
import { chainOf, type Pt, selectInBox } from '@zhijing/core'
import {
  Dialog,
  EmptyState,
  icon,
  Menu,
  type MenuEntry,
  Skeleton,
  setSheetPresent,
  Tooltip,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import {
  ChevronDown,
  Ellipsis,
  History,
  Layers,
  MapPinned,
  MonitorPlay,
  Redo2,
  Undo2,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDeviceSlots, usePoiIcons, usePois, usePoiTypes, useSpaces } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { Choice, ObjButton } from '../objects/components.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { useRegisterSelection } from '../shell/selection.ts'
import { ImportWizard } from './content/import-wizard.tsx'
import { ProjectLanguagesSheet } from './content/languages-sheet.tsx'
import { ContentMatrixView, useContentMatrix } from './content/matrix.tsx'
import { MediaLibraryView } from './content/media-library.tsx'
import { TypeNamesBlock } from './content/type-names.tsx'
import { VoicePanel } from './content/voice-panel.tsx'
import { CategoryManager } from './space-editor/category-manager.tsx'
import { EditorMap, type EditorMapApi } from './space-editor/editor-map.tsx'
import { IconOverridesContext } from './space-editor/icon-glyph.tsx'
import { IconLibrary } from './space-editor/icon-library.tsx'
import { iconOverridesOf } from './space-editor/icon-manager.tsx'
import { PoiSheetImport, type PoiSheetImportControl } from './space-editor/import-panel.tsx'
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
import { type PoiDraft, PoiEditPane } from './space-editor/poi-edit-pane.tsx'
import { type ListFilter, PoiListPane } from './space-editor/poi-list-pane.tsx'
import { PoiPreviewDialog } from './space-editor/poi-terminal-preview.tsx'
import type { RouteCheckView } from './space-editor/route-check.tsx'
import { alignMoves, rotateMoves, translateMoves } from './space-editor/slot-move.ts'
import { StartZone } from './space-editor/start-zone.tsx'
import { type SlotMove, useEditorActions } from './space-editor/use-editor.ts'
import { useNetwork } from './space-editor/use-network.ts'
import { LoadError, RowsSkeleton, toUserMessage } from './states.tsx'
import './space-editor/space-page.css'

/**
 * 空间与点位（t3g 整页重做）：
 * 左边地图铺满，上沿一条细工具条（点位 | 路线 | 底图，撤销、重做、操作记录、显示、大屏预览、更多）；
 * 右边一个固定宽度的侧栏，在「列表 / 分类 / 图标 / 编辑」之间切换——没选点位时是搜索 + 分类 + 列表，
 * 选中点位时整栏变成这个点位的编辑。底图有了、还没有点位时右栏是起步区三块凹槽。
 *
 * 落点：点位页签下，没选中任何东西时点地图空白处直接放下一个新点位（名称框聚焦，侧栏打开）；
 * 已选中的时候点空白先取消选中（防误触）。落点后 5 秒内可一键撤掉。
 *
 * 原「内容与讲解」页并进来：批量生成讲解、项目语种、素材库、导入介绍表、多语言总表都在「更多」里，
 * 旧链接 /content?tab=… 重定向到 /space?panel=… 直接打开对应的那一块。
 */
function params() {
  return new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
}

type Pane = 'list' | 'categories' | 'icons'

/** 「更多」里的内容工具（原 /content 的各分区） */
export type ContentPanel = 'voice' | 'languages' | 'media' | 'import' | 'texts'

const CONTENT_PANELS: Record<ContentPanel, string> = {
  voice: '批量生成讲解',
  languages: '项目语种',
  media: '素材库',
  import: '导入介绍表',
  texts: '多语言总表',
}

/** 地址里的 panel=…（也接旧 /content 的 tab 名）→ 要打开的内容工具 */
export function contentPanelOf(value: string | null | undefined): ContentPanel | null {
  if (!value) return null
  if (value === 'langs') return 'languages'
  return value in CONTENT_PANELS ? (value as ContentPanel) : null
}

function BarTool({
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
  onClick?: () => void
  children: ReactNode
  testId?: string
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        className="zj-sp-tool"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        data-testid={testId}
      >
        {children}
      </button>
    </Tooltip>
  )
}

type Tab = 'pois' | 'roads' | 'basemap'

function SpacePage() {
  const bp = useBreakpoint()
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

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(params().get('poi') ? [params().get('poi') as string] : []),
  )
  const [slotId, setSlotId] = useState<string | null>(() => params().get('slot'))
  const [mode, setMode] = useState<'select' | 'place' | 'draw' | 'move'>('select')
  const [slotSel, setSlotSel] = useState<Set<string>>(new Set())
  const [rotateHeading, setRotateHeading] = useState(true)
  const mapApi = useRef<EditorMapApi | null>(null)
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [filter, setFilter] = useState<ListFilter>('all')
  const [pane, setPane] = useState<Pane>('list')
  const [freshId, setFreshId] = useState<string | null>(null)
  const [contentPanel, setContentPanel] = useState<ContentPanel | null>(() =>
    contentPanelOf(params().get('panel')),
  )
  const importControl = useRef<PoiSheetImportControl | null>(null)
  const [snap, setSnap] = useState(true)
  const [collision, setCollision] = useState(false)
  const [showRoutes, setShowRoutes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [tab, setTab] = useState<Tab>('pois')
  const [justPlaced, setJustPlaced] = useState<Poi | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [live, setLive] = useState<{ name?: string; body?: string; status?: Poi['status'] }>({})
  const onDraft = useCallback((d: PoiDraft) => setLive({ name: d.name, body: d.body }), [])
  const poiTypes = usePoiTypes(projectId)
  const languages = useContentMatrix(canNarration ? projectId : undefined)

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
  // 编辑栏底部有主按钮：编辑期间通知挪到顶部居中，不压住「保存这个点位」（与抽屉同一套避让）
  const editing = Boolean(one)
  useEffect(() => {
    if (!editing) return
    setSheetPresent(true)
    return () => setSheetPresent(false)
  }, [editing])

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
              moves.length === 1
                ? '已保存并下发终端'
                : `${label ?? `移动 ${moves.length} 台`}，已下发终端`,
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
          setPane('list')
          setFreshId(created.id)
          setFocus({ id: created.id, nonce: Date.now() })
          setJustPlaced(created)
          window.setTimeout(
            () => setJustPlaced((cur) => (cur?.id === created.id ? null : cur)),
            5000,
          )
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
      // 下拉、弹窗开着时 Esc 是关它们的，不能顺带把正在编辑的点位关掉（焦点可能已不在框里）
      if (document.querySelector('[data-radix-popper-content-wrapper], [role="dialog"]')) return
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
  const canEdit = can(session, 'space.poi.create')
  const types = poiTypes.data ?? []
  const icons = poiIcons.data ?? []

  const toPane = (next: Pane) => {
    setSelected(new Set())
    setSlotId(null)
    setPane(next)
  }

  const scroll = (children: ReactNode) => <div className="zj-sp-side__scroll">{children}</div>

  const sideBody: ReactNode = !space ? null : mode === 'move' ? (
    scroll(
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
      />,
    )
  ) : slot ? (
    <>
      <div className="zj-sp-side__head">
        <div className="zj-sp-title">
          <h2>设备位</h2>
          <ObjButton
            variant="secondary"
            size="sm"
            onPress={() => {
              setSlotId(null)
              setSlotSel(new Set())
            }}
          >
            关闭
          </ObjButton>
        </div>
      </div>
      {scroll(<SlotPanel slot={slot} space={space} onMoveSlot={moveSlotWithToast} />)}
    </>
  ) : tab === 'roads' ? (
    scroll(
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
      />,
    )
  ) : tab === 'basemap' ? (
    scroll(
      <>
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
      </>,
    )
  ) : one ? (
    <PoiEditPane
      key={one.id}
      projectId={projectId as string}
      poi={one}
      types={types}
      icons={icons}
      actions={actions}
      canEdit={canEdit}
      fresh={freshId === one.id}
      onBack={() => setSelected(new Set())}
      onDeleted={() => setSelected(new Set())}
      onDraft={onDraft}
    />
  ) : pane === 'categories' ? (
    <CategoryManager
      projectId={projectId as string}
      types={types}
      pois={pois.data ?? []}
      canEdit={canEdit}
      onBack={() => setPane('list')}
    />
  ) : pane === 'icons' ? (
    <IconLibrary
      projectId={projectId as string}
      icons={icons}
      canEdit={canEdit}
      onBack={() => setPane('list')}
    />
  ) : (
    <PoiListPane
      pois={spacePois}
      types={types}
      filter={filter}
      onFilter={setFilter}
      onPick={(poi) => {
        setSelected(new Set([poi.id]))
        setFocus({ id: poi.id, nonce: Date.now() })
      }}
      onCategories={() => toPane('categories')}
      onIcons={() => toPane('icons')}
      onImport={canEdit ? () => importControl.current?.pick() : undefined}
      start={
        spacePois.length === 0 && basemap ? (
          <StartZone
            projectId={projectId as string}
            iconCount={icons.length}
            poiCount={spacePois.length}
            importControl={importControl}
            canEdit={canEdit}
          />
        ) : undefined
      }
    />
  )

  const canUndoNow = roadsActive
    ? net.canUndo
    : (actions.canUndo && !actions.busy) || Boolean(undoableOperation)
  const canRedoNow = roadsActive ? net.canRedo : actions.canRedo && !actions.busy

  const displayItems: MenuEntry[] = [
    { type: 'checkbox', label: '吸附对齐', checked: snap, onCheckedChange: setSnap },
    { type: 'checkbox', label: '碰撞避让', checked: collision, onCheckedChange: setCollision },
    { type: 'checkbox', label: '路网', checked: showRoutes, onCheckedChange: setShowRoutes },
    { type: 'checkbox', label: '名称', checked: showLabels, onCheckedChange: setShowLabels },
  ]

  const moreItems: MenuEntry[] = [
    ...(canNarration
      ? ([
          { label: CONTENT_PANELS.voice, onSelect: () => setContentPanel('voice') },
          { label: CONTENT_PANELS.languages, onSelect: () => setContentPanel('languages') },
          { label: CONTENT_PANELS.import, onSelect: () => setContentPanel('import') },
          { label: CONTENT_PANELS.texts, onSelect: () => setContentPanel('texts') },
        ] satisfies MenuEntry[])
      : []),
    ...(can(session, 'media.asset.read')
      ? ([
          { label: CONTENT_PANELS.media, onSelect: () => setContentPanel('media') },
        ] satisfies MenuEntry[])
      : []),
    ...(canMoveSlots
      ? ([
          { type: 'separator' },
          {
            type: 'checkbox',
            label: '拖动设备位',
            checked: mode === 'move',
            onCheckedChange: (on: boolean) => {
              setMode(on ? 'move' : 'select')
              setSlotSel(new Set())
              setSelected(new Set())
            },
          },
        ] satisfies MenuEntry[])
      : []),
  ]

  const toolbar = (
    <div className="zj-sp-bar" data-testid="zj-space-bar">
      <div className="zj-sp-bar__tabs" role="tablist" aria-label="编辑内容">
        {(
          [
            ['pois', '点位'],
            ['roads', '路线'],
            ['basemap', '底图'],
          ] as const
        ).map(([value, label]) => (
          <span key={value} data-testid={`zj-tab-${value}`} className="contents">
            <Choice
              role="tab"
              selected={tab === value}
              onSelect={() => {
                setTab(value)
                if (value !== 'roads' && mode === 'draw') net.endDraw()
                setSelected(new Set())
              }}
            >
              {label}
            </Choice>
          </span>
        ))}
      </div>
      <span className="zj-sp-bar__fill">
        {roadsActive && <RecomputeNote run={recompute.data} />}
      </span>
      {space && (
        <>
          <BarTool
            label="撤销"
            disabled={!canUndoNow || undoOperations.busyId !== null}
            onClick={performUndo}
            testId="zj-undo"
          >
            <Undo2 aria-hidden />
          </BarTool>
          <BarTool label="重做" disabled={!canRedoNow} onClick={performRedo} testId="zj-redo">
            <Redo2 aria-hidden />
          </BarTool>
          <BarTool label="操作记录" onClick={() => setOperationsOpen(true)} testId="zj-history">
            <History aria-hidden />
          </BarTool>
          <span className="zj-sp-bar__sep" aria-hidden />
          <Menu
            aria-label="显示"
            align="end"
            items={displayItems}
            trigger={
              <button
                type="button"
                className="zj-sp-tool"
                aria-label="显示"
                data-testid="zj-display-menu"
              >
                <Layers aria-hidden />
                <span className="zj-sp-tool__label">显示</span>
                <ChevronDown aria-hidden className="zj-sp-tool__label" />
              </button>
            }
          />
          <BarTool
            label={one ? '大屏预览' : '先选一个点位'}
            disabled={!one}
            onClick={() => setPreviewOpen(true)}
            testId="zj-open-preview"
          >
            <MonitorPlay aria-hidden />
          </BarTool>
          {moreItems.length > 0 && (
            <Menu
              aria-label="更多"
              align="end"
              items={moreItems}
              trigger={
                <button
                  type="button"
                  className="zj-sp-tool"
                  aria-label="更多"
                  data-testid="zj-more-menu"
                >
                  <Ellipsis aria-hidden />
                </button>
              }
            />
          )}
        </>
      )}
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
      <div aria-busy className="zj-sp-body">
        <div className="zj-sp-map">
          <Skeleton shape="block" className="zj-sp-map__fill" />
        </div>
        <aside className="zj-sp-side">
          <RowsSkeleton rows={6} />
        </aside>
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
        <EmptyState icon={<MapPinned {...icon} aria-hidden />} title="这个空间还没有底图" />
        <BasemapPanel space={space} onReady={() => void spaces.refetch()} />
      </div>
    )
  } else {
    body = (
      <div className="zj-sp-body">
        <div className="zj-sp-map" data-testid="zj-space-map">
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
            className="zj-sp-map__fill"
          />
          {justPlaced && (
            <div className="zj-sp-placed" data-testid="zj-just-placed">
              <span>已放下「{justPlaced.name.zh}」</span>
              <ObjButton
                size="sm"
                variant="secondary"
                onPress={() => {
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
                撤掉
              </ObjButton>
            </div>
          )}
        </div>
        <aside aria-label="点位面板" className="zj-sp-side" data-testid="zj-space-side">
          {sideBody}
        </aside>
        {canEdit && (
          <PoiSheetImport
            projectId={projectId as string}
            space={space}
            pois={pois.data ?? []}
            types={types}
            mapApi={mapApi}
            hideTrigger
            controlRef={importControl}
          />
        )}
      </div>
    )
  }

  const panelLanguages = languages.data?.languages ?? []
  const closePanel = (open: boolean) => !open && setContentPanel(null)

  return (
    <IconOverridesContext.Provider value={iconOverrides}>
      <main className="zj-sp" data-testid="zj-space-page">
        <h1 className="zj-sp-sr">
          空间与点位 · {current.project?.name ?? '—'}
          {space && ` · ${space.name.zh}`}
        </h1>
        {toolbar}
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
              typeName={one ? (types.find((t) => t.id === one.typeIds[0])?.name.zh ?? null) : null}
            />
          </>
        )}
        {projectId && (
          <>
            <ProjectLanguagesSheet
              projectId={projectId}
              open={contentPanel === 'languages'}
              onOpenChange={closePanel}
            />
            <Dialog
              open={contentPanel !== null && contentPanel !== 'languages'}
              onOpenChange={closePanel}
              title={contentPanel ? CONTENT_PANELS[contentPanel] : ''}
              width="fullscreen"
            >
              <div className="pb-2" data-testid={`zj-content-${contentPanel ?? ''}`}>
                {contentPanel === 'voice' ? (
                  <VoicePanel
                    projectId={projectId}
                    languages={panelLanguages}
                    initialLang={params().get('lang') ?? undefined}
                    onImport={() => setContentPanel('import')}
                  />
                ) : contentPanel === 'media' ? (
                  <MediaLibraryView projectId={projectId} />
                ) : contentPanel === 'import' ? (
                  languages.data ? (
                    <ImportWizard
                      projectId={projectId}
                      languages={panelLanguages.filter((l) => l.enabled)}
                      spaces={(spaces.data ?? []).map((s) => ({ id: s.id, name: s.name.zh }))}
                      onDone={() => setContentPanel('texts')}
                      onVoice={() => setContentPanel('voice')}
                    />
                  ) : (
                    <RowsSkeleton rows={4} />
                  )
                ) : contentPanel === 'texts' ? (
                  <div className="flex flex-col gap-4">
                    <ContentMatrixView
                      projectId={projectId}
                      onImport={() => setContentPanel('import')}
                      todo={null}
                    />
                    {languages.data && (
                      <TypeNamesBlock
                        projectId={projectId}
                        languages={languages.data.languages}
                        canEdit={canEdit}
                        canAddLanguage={can(session, 'project.language.update')}
                        onAddLanguage={() => setContentPanel('languages')}
                      />
                    )}
                  </div>
                ) : null}
              </div>
            </Dialog>
          </>
        )}
      </main>
    </IconOverridesContext.Provider>
  )
}

export { SpacePage }
