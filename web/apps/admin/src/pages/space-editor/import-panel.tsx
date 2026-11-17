/**
 * 点位表一键落图（三期 二·零学习②）：把 Excel / WPS / csv 点位清单拖进空间页，
 * 先读成一张表、把对不上的行挑出来，再一键放到图上；不确认不写。
 *
 * 形状：
 * - 文件拖进页面 → 整页虚线投放面（能放进来）；
 * - 底部一张纸 = 预览；纸顶上的虚线凹槽 = 还没落位的草稿牌（抓手件，能拖）；
 * - 草稿牌拖到地图上 → 地图上出现同号圆点；点一下牌再点地图也能落位（触屏）。
 */

import { useQueryClient } from '@tanstack/react-query'
import type { Poi, PoiType, Space } from '@zhijing/contract'
import { basemapMaxLevel } from '@zhijing/core'
import { Checkbox, cx, focusRing, Input, icon, Select, useToast } from '@zhijing/ui'
import {
  Check,
  CircleAlert,
  CircleHelp,
  Copy,
  FileUp,
  Hand,
  Info,
  Layers,
  MapPin,
  MapPinOff,
  Minus,
  Plus,
  RefreshCw,
  Tag,
  Undo2,
  X,
} from 'lucide-react'
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { keys } from '../../api/queries.ts'
import { Grip, ObjButton, Slot } from '../../objects/components.tsx'
import type { EditorMapApi } from './editor-map.tsx'
import { importDeps, rememberImport, useImportUndo, useLastImport } from './import-history.tsx'
import { screenToPixel } from './import-map.ts'
import {
  evaluateRows,
  type ImportContext,
  type ImportRow,
  leadIssue,
  type RowInput,
  rowInputsOf,
  statusText,
  typeKey,
  writeCount,
} from './import-model.ts'
import { type ColumnMap, mapHeaders, readSheetFile, type SheetTable } from './import-sheet.ts'
import { applyImport, type ImportResult, ImportWriteError } from './import-write.ts'

type Phase = 'closed' | 'parsing' | 'review' | 'writing' | 'done'

interface Placed {
  pixel: { x: number; y: number }
  n: number
}

const MAX_BYTES = 20 * 1024 * 1024
/** 下拉里「按表里的名字新建分类」那一项 */
const NEW_TYPE = '__new__'
const MAP_CLASS = '.maplibregl-canvas'

function mapElement(): HTMLElement | null {
  return document.querySelector<HTMLElement>(MAP_CLASS)
}

function sameBox(a: DOMRect | null, b: DOMRect) {
  return (
    a !== null &&
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height
  )
}

/** 表头没认出来时退回第一列当名称，只用于「名称 + 其它」这类表 */
function columnsOf(sheet: SheetTable): { columns: ColumnMap; note: string | null } {
  const columns = mapHeaders(sheet.header)
  if (columns.name !== undefined) return { columns, note: null }
  const width = sheet.header.length
  if (!width) return { columns, note: null }
  return { columns: { ...columns, name: 0 }, note: '名称按第一列' }
}

type Mark = ImportRow['issues'][number]['code'] | ImportRow['action'] | 'excluded'

function IconFor({ code }: { code: Mark }) {
  switch (code) {
    case 'excluded':
      return <Minus {...icon} aria-hidden />
    case 'type_new':
      return <Tag {...icon} aria-hidden />
    case 'coord_partial':
    case 'coord_invalid':
    case 'coord_range':
      return <MapPinOff {...icon} aria-hidden />
    case 'duplicate_in_file':
      return <Copy {...icon} aria-hidden />
    case 'ambiguous_name':
      return <CircleHelp {...icon} aria-hidden />
    case 'floor_mismatch':
      return <Layers {...icon} aria-hidden />
    case 'no_georef':
    case 'draft':
      return <Hand {...icon} aria-hidden />
    case 'same_name_elsewhere':
      return <Info {...icon} aria-hidden />
    case 'create':
      return <Plus {...icon} aria-hidden />
    case 'update':
      return <RefreshCw {...icon} aria-hidden />
    case 'unchanged':
      return <Check {...icon} aria-hidden />
    default:
      return <CircleAlert {...icon} aria-hidden />
  }
}

/** 勾掉的行不算错：不再标红 */
const isError = (row: ImportRow) => row.included && row.issues.some((item) => item.blocking)

function toneOf(row: ImportRow): string {
  if (!row.included) return 'text-text-muted'
  const lead = leadIssue(row)
  if (lead?.blocking) return 'text-status-danger'
  if (lead?.code === 'same_name_elsewhere') return 'text-status-warning'
  return 'text-text-secondary'
}

function markOf(row: ImportRow): Mark {
  if (!row.included) return 'excluded'
  const lead = leadIssue(row)
  if (lead) return lead.code
  return row.action
}

export interface PoiSheetImportProps {
  projectId: string
  space: Space
  pois: readonly Poi[]
  types: readonly PoiType[]
  mapApi: { current: EditorMapApi | null }
  onOpenChange?: (open: boolean) => void
  /** 不摆自带的「导入表格」按钮（起步区用自己的凹槽触发） */
  hideTrigger?: boolean
  /** 外面要触发「挑文件」或直接读一个文件时用 */
  controlRef?: { current: PoiSheetImportControl | null }
}

export interface PoiSheetImportControl {
  pick: () => void
  open: (file: File) => void
}

export function PoiSheetImport({
  projectId,
  space,
  pois,
  types,
  mapApi,
  onOpenChange,
  hideTrigger,
  controlRef,
}: PoiSheetImportProps) {
  const toast = useToast()
  const qc = useQueryClient()
  const [phase, setPhase] = useState<Phase>('closed')
  const [fileName, setFileName] = useState('')
  const [sheetName, setSheetName] = useState('')
  const [columnNote, setColumnNote] = useState<string | null>(null)
  const [inputs, setInputs] = useState<RowInput[]>([])
  const [placed, setPlaced] = useState<Record<string, Placed>>({})
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [fileOver, setFileOver] = useState(false)
  const [dragRow, setDragRow] = useState<string | null>(null)
  const [selectedRow, setSelectedRow] = useState<string | null>(null)
  const [mapBox, setMapBox] = useState<DOMRect | null>(null)
  const [ghosts, setGhosts] = useState<{ id: string; left: number; top: number; n: number }[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const dragRowRef = useRef<string | null>(null)
  const pressFrom = useRef<{ x: number; y: number } | null>(null)
  const trayIds = useRef<Set<string>>(new Set())
  const sheetTypes = useRef<Record<string, string>>({})
  const commitToast = useRef<number | null>(null)
  const handleFrom = useRef<number | null>(null)
  const last = useLastImport(space.id)
  const { undo: undoLast, busy: undoBusy } = useImportUndo(space.id)
  // 这块面板里写的那一批撤过了（不管是在面板、提示条还是操作记录里撤的）
  const undone = Boolean(result && last?.result === result && last.undone)
  const notext = useMemo(
    () => new URLSearchParams(window.location.search).get('notext') === '1',
    [],
  )

  const frame = useMemo(() => {
    if (!space.basemap) return null
    return {
      width: space.basemap.width,
      height: space.basemap.height,
      maxLevel: space.tiles?.maxLevel ?? basemapMaxLevel(space.basemap.width, space.basemap.height),
      ...(space.tiles?.zoomOffset === undefined ? {} : { zoomOffset: space.tiles.zoomOffset }),
    }
  }, [space.basemap, space.tiles])

  const context: ImportContext = useMemo(
    () => ({
      frame,
      georef: space.georef?.transform ?? null,
      floor: space.floor,
      types,
      pois: pois.filter((poi) => poi.spaceId === space.id),
      spaceId: space.id,
    }),
    [frame, space.georef, space.floor, space.id, types, pois],
  )

  const merged = useMemo(
    () =>
      inputs.map((input) => {
        const here = placed[input.id]
        if (!here) return input
        return {
          ...input,
          pixelInput: { x: String(here.pixel.x), y: String(here.pixel.y) },
          coordPartial: false,
          geo: null,
        }
      }),
    [inputs, placed],
  )
  const rows = useMemo(() => evaluateRows(merged, context), [merged, context])

  const trayRows = useMemo(
    () =>
      rows.filter((row) => {
        if (!row.included || row.targetId) return false
        if (row.issues.some((item) => item.blocking)) return false
        return Boolean(placed[row.id]) || row.action === 'draft'
      }),
    [rows, placed],
  )
  trayIds.current = new Set(trayRows.map((row) => row.id))

  const count = writeCount(rows)
  const blocked = rows.filter((row) => row.included && row.issues.some((item) => item.blocking))
  const pendingDrafts = trayRows.filter((row) => !placed[row.id]).length

  useEffect(() => {
    onOpenChange?.(phase !== 'closed')
  }, [phase, onOpenChange])

  const reset = useCallback(() => {
    setPhase('closed')
    setInputs([])
    setPlaced({})
    setError(null)
    setResult(null)
    setExpanded(false)
    setFileName('')
    setSheetName('')
    setColumnNote(null)
    setSelectedRow(null)
    setDragRow(null)
    dragRowRef.current = null
  }, [])

  // 换项目/空间时把上一张表关掉：预览里的行只能写进打开时的那个空间
  const target = useRef(`${projectId}/${space.id}`)
  useEffect(() => {
    const next = `${projectId}/${space.id}`
    if (target.current === next) return
    target.current = next
    reset()
  }, [projectId, space.id, reset])

  const openFile = useCallback(async (file: File) => {
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      setError('只认 .xlsx 和 .csv')
      setPhase('review')
      return
    }
    if (file.size > MAX_BYTES) {
      setError('文件超过 20 MB')
      setPhase('review')
      return
    }
    setPhase('parsing')
    setError(null)
    setResult(null)
    setPlaced({})
    setInputs([])
    setSheetName('')
    setColumnNote(null)
    setFileName(file.name)
    try {
      const workbook = await readSheetFile(file)
      const sheet = workbook.sheets[0]
      if (!sheet) throw new Error('这张表里没有可读的行')
      const { columns, note } = columnsOf(sheet)
      setSheetName(sheet.sheetName)
      setColumnNote(note)
      const next = rowInputsOf(sheet, columns, sheet.headerRow)
      sheetTypes.current = Object.fromEntries(next.map((row) => [row.id, row.typeName.trim()]))
      setInputs(next)
      setPhase('review')
    } catch (reason) {
      setInputs([])
      setPhase('review')
      setError((reason as Error).message || '读不了这张表')
    }
  }, [])

  useEffect(() => {
    if (!controlRef) return
    controlRef.current = { pick: () => fileInput.current?.click(), open: (f) => void openFile(f) }
    return () => {
      controlRef.current = null
    }
  }, [controlRef, openFile])

  // 文件拖进空间页：整页虚线投放面；不拦普通文字拖放
  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files')
    // 拖的全是图片（往图标库里放）就不摆「松手读这张表」
    const onlyImages = (event: DragEvent) => {
      const items = Array.from(event.dataTransfer?.items ?? [])
      return items.length > 0 && items.every((i) => /^image\/|zip/.test(i.type))
    }
    const enter = (event: DragEvent) => {
      if (!hasFiles(event) || onlyImages(event)) return
      event.preventDefault()
      dragDepth.current += 1
      setFileOver(true)
    }
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    }
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setFileOver(false)
    }
    // 投放面要在任何落点都收起：起步区与图标凹槽接住文件后会 stopPropagation，
    // 冒泡到 window 的 drop 收不到，所以收起放在捕获阶段（t3g×t3i 合并后发现）
    const clear = () => {
      dragDepth.current = 0
      setFileOver(false)
    }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      const file = event.dataTransfer?.files[0]
      // 图片等别的文件留给页面原有的投放区（比如上传底图），这里只接表格
      if (!file || !/\.(xlsx|csv)$/i.test(file.name)) return
      event.preventDefault()
      void openFile(file)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('drop', clear, true)
    window.addEventListener('dragend', clear, true)
    return () => {
      window.removeEventListener('drop', clear, true)
      window.removeEventListener('dragend', clear, true)
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [openFile])

  useEffect(() => {
    if (phase === 'closed') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (phase === 'writing') return
      if (selectedRow) {
        setSelectedRow(null)
        return
      }
      reset()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, selectedRow, reset])

  const placeAt = useCallback(
    (rowId: string, clientX: number, clientY: number, box: DOMRect) => {
      const camera = mapApi.current?.camera()
      if (!camera || !frame) return false
      const pixel = screenToPixel(
        { x: clientX - box.left, y: clientY - box.top },
        { width: box.width, height: box.height },
        camera,
        frame,
      )
      if (!pixel) {
        toast.toast({ title: '点在底图上', tone: 'neutral' })
        return false
      }
      setPlaced((prev) => {
        const n = trayRows.findIndex((row) => row.id === rowId) + 1
        return { ...prev, [rowId]: { pixel, n: n || 1 } }
      })
      setSelectedRow(null)
      return true
    },
    [frame, mapApi, toast, trayRows],
  )
  const placeAtRef = useRef(placeAt)
  placeAtRef.current = placeAt

  // 抓手件拖到地图：松手在底图矩形里就落位
  useEffect(() => {
    const onObjectDrag = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; slot?: string | null }>).detail
      if (!detail?.id || !trayIds.current.has(detail.id)) return
      if (dragRowRef.current === detail.id) return
      dragRowRef.current = detail.id
      setDragRow(detail.id)
    }
    const finish = (event: PointerEvent) => {
      const id = dragRowRef.current
      dragRowRef.current = null
      setDragRow(null)
      if (!id) return
      const box = mapElement()?.getBoundingClientRect()
      if (!box) return
      if (
        event.clientX < box.left ||
        event.clientY < box.top ||
        event.clientX > box.right ||
        event.clientY > box.bottom
      )
        return
      placeAtRef.current(id, event.clientX, event.clientY, box)
    }
    const cancel = () => {
      dragRowRef.current = null
      setDragRow(null)
    }
    window.addEventListener('zj-object-drag', onObjectDrag)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', cancel, true)
    return () => {
      window.removeEventListener('zj-object-drag', onObjectDrag)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', cancel, true)
    }
  }, [])

  // 点选草稿牌后再点地图：触屏没有拖拽也能落位
  useEffect(() => {
    if (!selectedRow) return
    const el = mapElement()
    if (!el) return
    const onClick = (event: MouseEvent) => {
      const target = event.target as Element | null
      if (
        !(target instanceof HTMLCanvasElement) &&
        !target?.closest?.('.maplibregl-canvas-container')
      )
        return
      placeAt(selectedRow, event.clientX, event.clientY, el.getBoundingClientRect())
    }
    el.addEventListener('click', onClick)
    return () => el.removeEventListener('click', onClick)
  }, [selectedRow, placeAt])

  // 已落位的草稿在地图上画同号圆点；镜头一动就跟着走
  const traySignature = trayRows.map((row) => row.id).join('|')
  useEffect(() => {
    if (phase !== 'review' && phase !== 'writing') {
      setGhosts([])
      return
    }
    const tick = () => {
      const el = mapElement()
      const api = mapApi.current
      if (!el || !api) return
      const box = el.getBoundingClientRect()
      setMapBox((prev) => (prev && sameBox(prev, box) ? prev : box))
      const next: { id: string; left: number; top: number; n: number }[] = []
      for (const row of trayRows) {
        const here = placed[row.id]
        if (!here) continue
        const screen = api.project(here.pixel.x, here.pixel.y)
        if (screen.x < 0 || screen.y < 0 || screen.x > box.width || screen.y > box.height) continue
        next.push({
          id: row.id,
          left: box.left + screen.x,
          top: box.top + screen.y,
          n: here.n,
        })
      }
      setGhosts((prev) =>
        prev.length === next.length &&
        prev.every((item, i) => {
          const other = next[i]
          return (
            other &&
            item.id === other.id &&
            item.left === other.left &&
            item.top === other.top &&
            item.n === other.n
          )
        })
          ? prev
          : next,
      )
    }
    tick()
    const timer = window.setInterval(tick, 150)
    return () => window.clearInterval(timer)
    // traySignature 让「改了名字/类型」也重算；trayRows 本身每次渲染都是新数组
  }, [phase, placed, traySignature, mapApi])

  const patch = (id: string, changes: Partial<RowInput>) => {
    setInputs((prev) => prev.map((row) => (row.id === id ? { ...row, ...changes } : row)))
  }

  const clearPosition = (id: string) => {
    patch(id, { pixelInput: null, geo: null, coordPartial: false })
    setPlaced((prev) => {
      if (!prev[id]) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  const typeOptions = useMemo(
    () => [
      { value: '', label: '未分类' },
      ...types.map((type) => ({ value: type.id, label: type.name.zh })),
    ],
    [types],
  )

  /** 每行的分类下拉：表里写了项目里没有的分类，就多一项「新建「X」」，改选已有后还能选回来 */
  const typeOptionsOf = (row: ImportRow) => {
    const fromSheet = sheetTypes.current[row.id] ?? ''
    const known = fromSheet && types.some((type) => typeKey(type.name.zh) === typeKey(fromSheet))
    if (!fromSheet || known) return typeOptions
    return [...typeOptions, { value: NEW_TYPE, label: `新建「${fromSheet}」` }]
  }

  const deps = useMemo(() => importDeps(projectId), [projectId])

  // 提示条上的「撤销」只能用一次：撤过（任何入口）就把提示条收起来
  useEffect(() => {
    if (!undone || commitToast.current === null) return
    toast.dismiss(commitToast.current)
    commitToast.current = null
  }, [undone, toast])

  const refresh = useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: keys.pois(projectId) }),
      qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) }),
      qc.invalidateQueries({ queryKey: keys.spaces(projectId) }),
    ])
  }, [qc, projectId])

  const commit = async () => {
    if (!count) return
    setPhase('writing')
    setError(null)
    try {
      const written = await applyImport(rows, context, deps)
      rememberImport({ spaceId: space.id, projectId, fileName, result: written })
      setResult(written)
      setPhase('done')
      setPlaced({})
      setSelectedRow(null)
      await refresh()
      const added = written.created.length
      const changed = written.updated.length
      const typesAdded = written.createdTypes.length
      commitToast.current = toast.toast({
        title: `已放上 ${added + changed} 个点位`,
        description: [
          added ? `新建 ${added} 个` : null,
          changed ? `更新 ${changed} 个` : null,
          typesAdded ? `新分类 ${typesAdded} 个` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone: 'success',
        onUndo: () => {
          commitToast.current = null
          void undoLast()
        },
      })
    } catch (reason) {
      setPhase('review')
      const extra =
        reason instanceof ImportWriteError && reason.rollbackErrors.length
          ? `；已退回，但${reason.rollbackErrors[0]}`
          : ''
      setError(`${(reason as Error).message}${extra}`)
    }
  }

  const trigger = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".xlsx,.csv"
        className="sr-only"
        data-testid="zj-poi-import-file"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void openFile(file)
        }}
      />
      <span className={hideTrigger ? 'hidden' : 'hidden tablet:inline-flex'}>
        <ObjButton
          variant="secondary"
          ariaLabel="导入表格"
          className="min-h-(--zj-touch-admin) tablet:min-h-0"
          data-testid="zj-poi-import-trigger"
          disabled={phase === 'writing'}
          onPress={() => fileInput.current?.click()}
        >
          <FileUp className="size-4" aria-hidden />
          <span className="hidden tablet:inline">导入表格</span>
        </ObjButton>
      </span>
      {phase === 'closed' &&
        !hideTrigger &&
        createPortal(
          <span className="fixed right-4 bottom-(--zj-layout-bottom-nav) z-(--zj-z-nav) tablet:hidden">
            <ObjButton
              variant="secondary"
              ariaLabel="导入表格"
              className="min-h-(--zj-touch-admin)"
              data-testid="zj-poi-import-trigger-mobile"
              onPress={() => fileInput.current?.click()}
            >
              <FileUp className="size-4" aria-hidden />
              导入表格
            </ObjButton>
          </span>,
          document.body,
        )}
    </>
  )

  const tray = trayRows.length ? (
    <Slot id="poi-draft-tray" className="min-h-0 gap-2 p-2">
      <div
        role="toolbar"
        className="flex gap-2 overflow-x-auto"
        data-testid="zj-poi-import-tray"
        aria-label="待放的点位"
      >
        {trayRows.map((row, index) => {
          const here = placed[row.id]
          const selected = selectedRow === row.id
          return (
            // biome-ignore lint/a11y/useSemanticElements: 抓手件要能拖，不能用 <button> 包住拖动区域
            <div
              key={row.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={`待放点位 ${row.name}`}
              data-testid="zj-poi-import-draft"
              className={cx(
                focusRing,
                'w-(--zj-layout-menu) shrink-0 rounded-card',
                selected && 'outline-2 outline-solid outline-offset-2 outline-text-primary',
              )}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setSelectedRow(selected ? null : row.id)
              }}
              onPointerDown={(event) => {
                pressFrom.current = { x: event.clientX, y: event.clientY }
              }}
              onPointerUp={(event) => {
                const start = pressFrom.current
                pressFrom.current = null
                if (!start) return
                if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) return
                setSelectedRow(selected ? null : row.id)
              }}
            >
              <Grip
                id={row.id}
                onDrop={(slot) => {
                  if (slot !== 'poi-draft-tray') return
                  setPlaced((prev) => {
                    if (!prev[row.id]) return prev
                    const next = { ...prev }
                    delete next[row.id]
                    return next
                  })
                }}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className={cx(
                      'inline-flex size-6 shrink-0 items-center justify-center rounded-round border font-mono text-caption',
                      here
                        ? 'border-text-primary text-text-primary'
                        : 'border-line-strong text-text-muted',
                    )}
                    aria-hidden
                  >
                    {here ? <MapPin {...icon} aria-hidden /> : index + 1}
                  </span>
                  <span className="truncate text-body text-text-primary">
                    {row.name || '未命名'}
                  </span>
                </span>
              </Grip>
            </div>
          )
        })}
      </div>
    </Slot>
  ) : null

  const rowFix = (row: ImportRow) => {
    const codes = new Set(row.issues.map((item) => item.code))
    if (codes.has('ambiguous_name') && row.matches.length) {
      return (
        <Select
          size="sm"
          aria-label={`第 ${row.line} 行选同名点位`}
          className="w-(--zj-layout-menu) min-h-(--zj-touch-admin) tablet:min-h-0"
          options={row.matches.map((match) => ({ value: match.id, label: match.name }))}
          value={row.targetId ?? ''}
          onValueChange={(value) => patch(row.id, { targetId: value || null })}
        />
      )
    }
    if (codes.has('floor_mismatch'))
      return (
        <button
          type="button"
          className={cx(
            focusRing,
            'min-h-(--zj-touch-admin) text-small text-text-secondary underline underline-offset-2 hover:text-text-primary tablet:min-h-0',
          )}
          onClick={() => patch(row.id, { floorText: '' })}
        >
          按 {space.floor} 层
        </button>
      )
    if (codes.has('coord_range') || codes.has('coord_invalid') || codes.has('coord_partial'))
      return (
        <button
          type="button"
          className={cx(
            focusRing,
            'min-h-(--zj-touch-admin) text-small text-text-secondary underline underline-offset-2 hover:text-text-primary tablet:min-h-0',
          )}
          onClick={() => clearPosition(row.id)}
        >
          拖到图上
        </button>
      )
    return null
  }

  const statusCell = (row: ImportRow, compact = false) => {
    const mark = markOf(row)
    const tone = toneOf(row)
    const fix = row.included ? rowFix(row) : null
    const detail = leadIssue(row)?.detail ?? (row.newType ? row.newType : undefined)
    if (compact)
      return (
        <span className={cx('flex items-center gap-1 text-small', tone)} title={detail}>
          <IconFor code={mark} />
          {!notext && <span className="whitespace-nowrap">{statusText(row)}</span>}
        </span>
      )
    return (
      <span
        className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-small', tone)}
        title={detail}
      >
        <span className="flex items-center gap-1 whitespace-nowrap">
          <IconFor code={mark} />
          {!notext && <span>{statusText(row)}</span>}
        </span>
        {fix}
      </span>
    )
  }

  const positionText = (row: ImportRow) => {
    if (row.pixel) return <span>{`${row.pixel.x}, ${row.pixel.y}`}</span>
    // 已有点位没给新位置：沿用原位
    if (row.targetPixel)
      return <span className="text-text-muted">{`${row.targetPixel.x}, ${row.targetPixel.y}`}</span>
    return <span className="text-text-muted">{row.geo ? '需落位' : '待放'}</span>
  }

  // csv 只有一张表，表名就是文件名，不再重复
  const sheetLabel =
    sheetName && !/\.csv$/i.test(fileName) && sheetName !== fileName.replace(/\.[^.]+$/, '')
      ? sheetName
      : ''

  const panel =
    phase === 'closed'
      ? null
      : createPortal(
          <section
            aria-label="点位表导入"
            data-testid="zj-poi-import-panel"
            data-expanded={expanded ? '' : undefined}
            className={cx(
              // 手机：停在底部导航上方；抓手上拉铺到顶栏下
              'fixed inset-x-4 bottom-(--zj-layout-bottom-nav) z-(--zj-z-overlay) mx-auto mb-2 flex w-auto max-w-(--zj-layout-content) flex-col overflow-hidden rounded-panel border border-line-hairline bg-surface-card shadow-lg',
              expanded ? 'top-(--zj-layout-topbar) mt-2' : 'max-h-(--zj-layout-sheet)',
              'tablet:top-(--zj-layout-topbar) tablet:right-4 tablet:left-auto tablet:bottom-4 tablet:mx-0 tablet:mt-0 tablet:mb-0 tablet:max-h-none tablet:w-(--zj-layout-sheet) desktop:w-(--zj-layout-dialog-wide)',
            )}
          >
            <button
              type="button"
              aria-label={expanded ? '收起点位表' : '展开点位表'}
              aria-expanded={expanded}
              data-testid="zj-poi-import-handle"
              className={cx(
                focusRing,
                'flex h-(--zj-touch-admin) w-full shrink-0 touch-none items-center justify-center tablet:hidden',
              )}
              onPointerDown={(event) => {
                handleFrom.current = event.clientY
                // 上拉时手指会离开抓手：抓住指针，松手仍算在抓手上
                event.currentTarget.setPointerCapture?.(event.pointerId)
              }}
              onPointerCancel={() => {
                handleFrom.current = null
              }}
              onPointerUp={(event) => {
                const from = handleFrom.current
                handleFrom.current = null
                if (from === null) return
                const dy = event.clientY - from
                if (dy < -16) setExpanded(true)
                else if (dy > 16) setExpanded(false)
                else setExpanded((open) => !open)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setExpanded((open) => !open)
              }}
            >
              <span aria-hidden className="h-1 w-12 rounded-round bg-line-strong" />
            </button>
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line-hairline px-4 pb-3 tablet:pt-3">
              <div className="flex min-w-0 flex-col gap-0">
                <h2 className="text-body-large text-text-primary">点位表</h2>
                <p className="truncate text-caption text-text-muted">
                  <span className="font-mono">{fileName || '—'}</span>
                  {sheetLabel && <span> · {sheetLabel}</span>}
                  {columnNote && !notext && <span> · {columnNote}</span>}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-small text-text-secondary" aria-live="polite">
                  {rows.length} 行
                </span>
                {phase === 'done' && result && !undone && (
                  <ObjButton
                    variant="secondary"
                    ariaLabel="撤销这次导入"
                    className="min-h-(--zj-touch-admin) tablet:min-h-0"
                    loading={undoBusy}
                    onPress={() => void undoLast()}
                    data-testid="zj-poi-import-undo"
                  >
                    <Undo2 className="size-4" aria-hidden />
                    <span className="hidden tablet:inline">撤销这次导入</span>
                  </ObjButton>
                )}
                {phase === 'done' && result && (
                  <ObjButton
                    variant="primary"
                    className="min-h-(--zj-touch-admin) tablet:min-h-0"
                    onPress={reset}
                  >
                    完成
                  </ObjButton>
                )}
                <ObjButton
                  variant="secondary"
                  ariaLabel="关闭"
                  className="min-h-(--zj-touch-admin) tablet:min-h-0"
                  onPress={() => (phase === 'writing' ? undefined : reset())}
                  disabled={phase === 'writing'}
                >
                  <X className="size-4" aria-hidden />
                </ObjButton>
              </div>
            </header>

            {tray && phase !== 'done' && (
              <div className="shrink-0 border-b border-line-hairline px-4 py-2">{tray}</div>
            )}

            <div className="min-h-0 flex-1 overflow-auto">
              {phase === 'parsing' ? (
                <p className="px-4 py-6 text-body text-text-secondary">正在读表</p>
              ) : phase === 'done' && result ? (
                <div className="flex flex-col gap-2 px-4 py-6" data-testid="zj-poi-import-done">
                  {undone ? (
                    <p className="flex items-center gap-2 text-body-large text-text-primary">
                      <Undo2 {...icon} aria-hidden /> 已撤销
                    </p>
                  ) : (
                    <p className="text-body-large text-text-primary">
                      已放上{' '}
                      <span className="font-mono">
                        {result.created.length + result.updated.length}
                      </span>{' '}
                      个点位
                    </p>
                  )}
                  <p className="text-small text-text-muted">
                    新建 <span className="font-mono">{result.created.length}</span> 个 · 更新{' '}
                    <span className="font-mono">{result.updated.length}</span> 个
                    {result.createdTypes.length > 0 && (
                      <>
                        {' '}
                        · 新分类 <span className="font-mono">{result.createdTypes.length}</span> 个
                      </>
                    )}
                    {result.skipped.length > 0 && (
                      <>
                        {' '}
                        · 没写 <span className="font-mono">{result.skipped.length}</span> 行
                      </>
                    )}
                  </p>
                  <ul
                    className={cx(
                      'mt-2 flex max-h-(--zj-layout-sheet) flex-col divide-y divide-line-hairline overflow-auto rounded-card border border-line-hairline',
                      undone && 'opacity-50',
                    )}
                  >
                    {result.created.map((item) => (
                      <li
                        key={item.rowId}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-small"
                      >
                        <span className="truncate text-text-primary">{item.poi.name.zh}</span>
                        <span className="shrink-0 text-status-success">
                          <span className="font-mono">{item.line}</span> 新建
                        </span>
                      </li>
                    ))}
                    {result.updated.map((item) => (
                      <li
                        key={item.rowId}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-small"
                      >
                        <span className="truncate text-text-primary">{item.before.name.zh}</span>
                        <span className="shrink-0 text-status-warning">
                          <span className="font-mono">{item.line}</span> 更新
                        </span>
                      </li>
                    ))}
                  </ul>
                  {error && (
                    <p className="flex items-center gap-2 text-small text-status-danger">
                      <CircleAlert {...icon} aria-hidden /> {error}
                    </p>
                  )}
                </div>
              ) : inputs.length === 0 ? (
                <div className="flex flex-col items-start gap-3 px-4 py-6">
                  <p className="flex items-center gap-2 text-body text-status-danger">
                    <CircleAlert {...icon} aria-hidden /> {error ?? '这张表里没有可读的行'}
                  </p>
                  <ObjButton variant="secondary" onPress={() => fileInput.current?.click()}>
                    换一张表
                  </ObjButton>
                </div>
              ) : (
                <div className="min-w-0">
                  {error && (
                    <p className="flex items-center gap-2 border-b border-line-hairline bg-(--zj-status-danger-subtle) px-4 py-2 text-small text-status-danger">
                      <CircleAlert {...icon} aria-hidden /> {error}
                    </p>
                  )}
                  <table
                    className="w-full table-fixed border-collapse text-left"
                    // 列宽按间距阶梯拼：类型 96+48，状态 96+64（短语一行放下）
                    style={
                      {
                        '--zj-import-type-col': 'calc(var(--zj-space-24) + var(--zj-space-12))',
                        '--zj-import-status-col': 'calc(var(--zj-space-24) + var(--zj-space-16))',
                      } as CSSProperties
                    }
                  >
                    <thead className="sticky top-0 z-(--zj-z-raised) bg-surface-card">
                      <tr className="border-b border-line-hairline text-caption text-text-muted">
                        <th className="w-8 px-2 py-2 font-normal">
                          <span className="sr-only">纳入</span>
                        </th>
                        <th className="hidden w-8 px-2 py-2 font-normal desktop:table-cell">行</th>
                        <th className="px-2 py-2 font-normal">名称</th>
                        <th className="w-24 px-2 py-2 font-normal tablet:w-(--zj-import-type-col)">
                          类型
                        </th>
                        <th className="hidden w-24 px-2 py-2 font-normal desktop:table-cell">
                          位置
                        </th>
                        <th className="hidden w-(--zj-import-status-col) px-2 py-2 font-normal desktop:table-cell">
                          状态
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const blocking = isError(row)
                        return (
                          <tr
                            key={row.id}
                            data-testid="zj-poi-import-row"
                            data-line={row.line}
                            data-state={
                              !row.included ? 'excluded' : blocking ? 'error' : row.action
                            }
                            className={cx(
                              'border-b border-line-hairline align-top last:border-0',
                              blocking && 'bg-(--zj-status-danger-subtle)',
                              row.included &&
                                !blocking &&
                                row.issues.some((item) => item.code === 'same_name_elsewhere') &&
                                'bg-(--zj-status-warning-subtle)',
                              !row.included && 'opacity-50',
                            )}
                          >
                            <td className="px-2 py-2">
                              <Checkbox
                                aria-label={`第 ${row.line} 行纳入导入`}
                                checked={row.included}
                                onCheckedChange={(value) =>
                                  patch(row.id, { included: value === true })
                                }
                              />
                            </td>
                            <td className="hidden px-2 py-2 font-mono text-caption text-text-muted desktop:table-cell">
                              {row.line}
                            </td>
                            <td className="min-w-0 px-2 py-2">
                              <Input
                                className="min-h-(--zj-touch-admin) tablet:min-h-0"
                                aria-label={`第 ${row.line} 行名称`}
                                aria-invalid={
                                  row.included &&
                                  row.issues.some((item) => item.code === 'missing_name')
                                }
                                value={row.name}
                                onChange={(event) => patch(row.id, { name: event.target.value })}
                              />
                              {row.enName && (
                                <span className="mt-1 block truncate text-caption text-text-muted">
                                  {row.enName}
                                </span>
                              )}
                              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-small desktop:hidden">
                                <span className="font-mono text-caption text-text-muted">
                                  {positionText(row)}
                                </span>
                                {statusCell(row, true)}
                              </span>
                            </td>
                            <td className="px-2 py-2">
                              <Select
                                className="min-h-(--zj-touch-admin) tablet:min-h-0"
                                aria-label={`第 ${row.line} 行类型`}
                                options={typeOptionsOf(row)}
                                value={row.newType ? NEW_TYPE : (row.typeId ?? '')}
                                onValueChange={(value) => {
                                  if (value === NEW_TYPE) {
                                    patch(row.id, { typeName: sheetTypes.current[row.id] ?? '' })
                                    return
                                  }
                                  const type = types.find((item) => item.id === value)
                                  patch(row.id, { typeName: type?.name.zh ?? '' })
                                }}
                              />
                            </td>
                            <td className="hidden px-2 py-2 font-mono text-caption text-text-secondary desktop:table-cell">
                              {positionText(row)}
                            </td>
                            <td className="hidden px-2 py-2 desktop:table-cell">
                              {statusCell(row)}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {phase !== 'done' && (
              <footer className="flex shrink-0 flex-col gap-3 border-t border-line-hairline bg-surface-card px-4 py-3 tablet:flex-row tablet:items-center tablet:justify-between">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
                  {blocked.length > 0 ? (
                    <span className="flex items-center gap-1 text-status-danger">
                      <CircleAlert {...icon} aria-hidden />
                      <span className="font-mono">{blocked.length}</span>
                      {!notext && ' 行要改'}
                    </span>
                  ) : pendingDrafts > 0 ? (
                    <span className="flex items-center gap-1 text-text-secondary">
                      <Hand {...icon} aria-hidden />
                      <span className="font-mono">{pendingDrafts}</span>
                      {!notext && ' 个待放'}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-text-secondary">
                      <Check {...icon} aria-hidden />
                      {!notext && '都对齐了'}
                    </span>
                  )}
                  {!notext && (
                    <span className="text-text-muted">
                      新建{' '}
                      <span className="font-mono text-text-secondary">
                        {rows.filter((row) => row.included && row.action === 'create').length}
                      </span>
                      {' · '}更新{' '}
                      <span className="font-mono text-text-secondary">
                        {rows.filter((row) => row.included && row.action === 'update').length}
                      </span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <ObjButton
                    variant="secondary"
                    className="min-h-(--zj-touch-admin) tablet:min-h-0"
                    disabled={phase === 'writing'}
                    onPress={reset}
                  >
                    取消
                  </ObjButton>
                  <ObjButton
                    variant="primary"
                    className="min-h-(--zj-touch-admin) tablet:min-h-0"
                    disabled={!count || phase !== 'review'}
                    loading={phase === 'writing'}
                    onPress={() => void commit()}
                    data-testid="zj-poi-import-commit"
                  >
                    放到图上 <span className="font-mono">{count}</span> 个点位
                  </ObjButton>
                </div>
              </footer>
            )}
          </section>,
          document.body,
        )

  return (
    <>
      {trigger}
      {fileOver && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-4 z-(--zj-z-modal) flex items-center justify-center rounded-panel border-2 border-dashed border-line-strong bg-surface-card/80"
        >
          <span className="flex flex-col items-center gap-3 text-text-primary">
            <FileUp className="size-6" {...icon} aria-hidden />
            <span className="text-body-large">松手读这张表</span>
          </span>
        </div>
      )}
      {(dragRow || selectedRow) && mapBox && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-(--zj-z-raised) rounded-card border-2 border-dashed border-text-primary/40"
          style={{
            left: mapBox.left,
            top: mapBox.top,
            width: mapBox.width,
            height: mapBox.height,
          }}
        />
      )}
      {ghosts.map((ghost) => (
        <span
          key={ghost.id}
          aria-hidden
          className="pointer-events-none fixed z-(--zj-z-raised) flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-round border border-surface-card bg-(--zj-map-marker-selected-fill) font-mono text-caption text-(--zj-map-poi-ring) shadow-md"
          style={{ left: ghost.left, top: ghost.top }}
        >
          {ghost.n}
        </span>
      ))}
      {panel}
    </>
  )
}
