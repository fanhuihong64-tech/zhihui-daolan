import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ImportBatch, ImportColumn, ImportRow, ProjectLanguage } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { Button, cx, focusRing, Input, Notice, Select, useToast } from '@zhijing/ui'
import { ArrowRight, AudioLines, Check, FileUp, Undo2 } from 'lucide-react'
import { type DragEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { api, assetUrl, thumbUrl } from '../../api/client.ts'
import { usePoiTypes, useSpaces } from '../../api/queries.ts'
import { MediaViewer } from '../../media/media-viewer.tsx'
import { toUserMessage } from '../states.tsx'
import {
  AMBIGUOUS_ACTIONS,
  applyButtonLabel,
  checkListRows,
  countNewPois,
  type DuplicateGroup,
  doneExtras,
  doneHeadline,
  doneMediaLine,
  doneMediaSplit,
  doneTranslationLine,
  duplicateGroupByRowId,
  duplicateHint,
  mediaNotice,
  newPoiRows,
  placedNewPoiCount,
  previewFigures,
  type RowEdit,
  recomputeAfterEdit,
  stepScrollLeft,
  unhandledRedIds,
  WIZARD_STEPS,
  type WizardStep,
} from './import-wizard-logic.ts'
import { contentKeys } from './matrix.tsx'
import { Figure } from './shared.tsx'

const FIELD_LABELS: Record<NonNullable<ImportColumn['field']>, string> = {
  code: '编号',
  title: '标题 / 名称',
  summary: '简介（可选，默认自动摘）',
  body: '介绍',
  script: '讲解稿（可选）',
  lang: '语种列',
  alias: '别名',
  type: '类型',
}
const LAYOUT_LABELS = {
  wide: '宽表：每个点位一行，每种语言一组列',
  long: '长表：每个「点位 × 语种」一行',
  sheets: '分表：每种语言一张工作表',
}
const BAND_LABELS = { high: '确定', medium: '建议确认', low: '需要人选' }
const DIFF_LABELS: Record<ImportRow['diff'], string> = {
  new: '新增',
  update: '更新',
  unchanged: '无变化',
  conflict: '冲突',
  unmatched: '未匹配',
}
const REASON_LABELS: Record<NonNullable<ImportRow['conflictReason']>, string> = {
  locked: '后台已锁定',
  approved: '后台已审核',
  edited_after_import: '上次导入后有人在后台改过',
  duplicate_in_file: '表里同一点位同一语种出现多次',
  ambiguous_match: '名称接近多个点位',
}

type Step = WizardStep

/**
 * R31：五步与流水线对应（上传/认值/核对/落位/完成）。
 * 第二轮返工小问题：390 下步骤条曾被右侧裁掉（只见「4 落」）——窄屏只显示
 * 当前步名（其余步只留序号），且整条可横滑、容器可收缩，五步不得被裁切。
 * C05：390 下文件名单独一行（见向导头部布局），步骤条占满整行；
 * 当前步变化时把当前步滚到可视区中间（窄屏横滑时当前步名必须完整可见）。
 */
function Stepper({ step }: { step: Step }) {
  const at = WIZARD_STEPS.findIndex((s) => s.id === step)
  const listRef = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const ol = listRef.current
    const li = ol?.children[at] as HTMLElement | undefined
    if (!ol || !li) return
    ol.scrollTo({
      left: stepScrollLeft({
        itemLeft: li.offsetLeft,
        itemWidth: li.offsetWidth,
        containerWidth: ol.clientWidth,
        maxScrollLeft: ol.scrollWidth - ol.clientWidth,
      }),
      behavior: 'smooth',
    })
  }, [at])
  return (
    <ol
      ref={listRef}
      className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto text-small whitespace-nowrap"
      aria-label="导入步骤"
    >
      {WIZARD_STEPS.map((s, i) => (
        <li key={s.id} className="flex shrink-0 items-center gap-2">
          <span
            aria-current={i === at ? 'step' : undefined}
            className={cx(
              'inline-flex items-center gap-1',
              i === at ? 'text-text-primary' : i < at ? 'text-text-secondary' : 'text-text-muted',
            )}
          >
            <span
              className={cx(
                'inline-flex size-6 items-center justify-center rounded-round border font-mono text-caption',
                i === at ? 'border-text-primary' : 'border-line-hairline',
              )}
            >
              {i < at ? <Check className="size-3" aria-hidden /> : i + 1}
            </span>
            <span className={i === at ? undefined : 'hidden tablet:inline'}>{s.label}</span>
          </span>
          {i < WIZARD_STEPS.length - 1 && (
            <span className="h-px w-6 shrink-0 bg-line-hairline" aria-hidden />
          )}
        </li>
      ))}
    </ol>
  )
}

/** 整行把握分：绿直接过、黄建议看一眼、红必须处理（band/confidence 可传行内编辑后的重算值） */
function BandChip({
  row,
  band = row.band,
  confidence = row.confidence,
}: {
  row: ImportRow
  band?: ImportRow['band']
  confidence?: number
}) {
  const label = band === 'green' ? '把握大' : band === 'yellow' ? '建议看一眼' : '必须处理'
  return (
    <span
      className={cx(
        'font-mono text-caption tabular-nums',
        band === 'green'
          ? 'text-text-secondary'
          : band === 'yellow'
            ? 'text-status-warning'
            : 'text-status-danger',
      )}
    >
      {label} {confidence}
    </span>
  )
}

const SOURCE_KIND_LABELS: Record<ImportBatch['sourceKind'], string> = {
  sheet: '表格',
  document: '文档',
  zip: '压缩包',
}

function DiffText({ before, after }: { before: string; after: string }) {
  if (!before) return <span className="text-small text-text-primary">{after}</span>
  return (
    <span className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
      <span className="text-small text-text-muted line-through decoration-line-strong">
        {before}
      </span>
      <span className="text-small text-text-primary">{after}</span>
    </span>
  )
}

/**
 * 预览步落位：要新建的点位可以在底图上先点好位置（点一下放下、拖动微调），
 * 入库时直接落位；不落的入库后是「待落位」，之后在空间页补。不强制。
 */
function PlacementStep({
  batchId,
  projectId,
  spaceId,
  rows,
  onPlaced,
}: {
  batchId: string
  projectId: string
  spaceId: string
  rows: readonly ImportRow[]
  onPlaced: () => void
}) {
  const spaces = useSpaces(projectId)
  const space = spaces.data?.find((s) => s.id === spaceId)
  const basemap = space?.basemap ?? null
  const { toast } = useToast()
  // 第四轮 C06：落位列表与按钮新建数同源——按 resolution='create' 分组取代表行
  // （含歧义行选新建的，旧口径只认 diff='unmatched' 会漏列）
  const placeable = useMemo(() => newPoiRows(rows), [rows])
  const [points, setPoints] = useState<ReadonlyMap<string, { x: number; y: number }>>(new Map())
  const [active, setActive] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [viewing, setViewing] = useState(false)
  useEffect(() => {
    setPoints((prev) => {
      const next = new Map(prev)
      for (const r of placeable) if (r.pixel && !next.has(r.id)) next.set(r.id, r.pixel)
      return next
    })
  }, [placeable])

  if (placeable.length === 0) return null
  const toPixel = (e: PointerEvent<HTMLDivElement>) => {
    if (!basemap) return null
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.round(((e.clientX - rect.left) / rect.width) * basemap.width),
      y: Math.round(((e.clientY - rect.top) / rect.height) * basemap.height),
    }
  }
  const put = (rowId: string, p: { x: number; y: number }) =>
    setPoints((prev) => new Map(prev).set(rowId, p))
  const save = async () => {
    setSaving(true)
    try {
      const placed = placeable.filter((row) => points.get(row.id)).length
      await api.contentImport.place({
        id: batchId,
        items: placeable.map((row) => ({ rowId: row.id, pixel: points.get(row.id) ?? null })),
      })
      toast({ tone: 'success', title: `已落位 ${placed} 个，其余留待落位` })
      onPlaced()
    } catch (e) {
      toast({ tone: 'danger', title: '落位没存上', description: toUserMessage(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-control border border-line-hairline p-3">
      <p className="flex flex-wrap items-center gap-2 text-body text-text-primary">
        给新建点位落位（可跳过）
        <span className="text-small text-text-muted">
          先点一个点位，再在底图上点它的位置；放好的点可以拖动。不落位的入库后在空间页补。
        </span>
        {basemap && (
          <Button size="sm" variant="ghost" onClick={() => setViewing(true)}>
            看大图
          </Button>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {placeable.map((r) => (
          <button
            key={r.id}
            type="button"
            className={cx(
              focusRing,
              'rounded-control border px-2 py-1 text-small transition-colors',
              active === r.id
                ? 'border-text-primary text-text-primary'
                : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
            )}
            onClick={() => setActive(r.id)}
          >
            {r.after.title || r.key}
            <span className="ml-1 text-caption text-text-muted">
              {points.get(r.id) ? '已落位' : '未落位'}
            </span>
          </button>
        ))}
      </div>
      {basemap ? (
        <div
          className="relative w-full overflow-hidden rounded-control border border-line-hairline bg-surface-page"
          style={{ aspectRatio: `${basemap.width} / ${basemap.height}` }}
          onPointerDown={(e) => {
            if (!active || dragging) return
            const p = toPixel(e)
            if (p) put(active, p)
          }}
          onPointerMove={(e) => {
            if (!dragging) return
            const p = toPixel(e)
            if (p) put(dragging, p)
          }}
          onPointerUp={() => setDragging(null)}
        >
          <img
            src={assetUrl(basemap.assetId)}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full select-none"
          />
          {placeable.map((r) => {
            const p = points.get(r.id)
            if (!p) return null
            return (
              <span
                key={r.id}
                role="img"
                aria-label={`${r.after.title || r.key} 的落位点`}
                className={cx(
                  'absolute flex size-6 -translate-x-1/2 -translate-y-full cursor-grab items-start justify-center',
                  active === r.id ? 'text-accent-primary' : 'text-text-primary',
                )}
                style={{
                  left: `${(p.x / basemap.width) * 100}%`,
                  top: `${(p.y / basemap.height) * 100}%`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  setActive(r.id)
                  setDragging(r.id)
                }}
              >
                <span className="size-3 rounded-round bg-current ring-2 ring-surface-card" />
              </span>
            )
          })}
        </div>
      ) : (
        <p className="text-small text-text-muted">这个空间还没有底图，先入库，之后在空间页落位。</p>
      )}
      <div>
        <Button size="sm" variant="secondary" loading={saving} onClick={() => void save()}>
          保存落位
        </Button>
      </div>
      {basemap && (
        <MediaViewer
          open={viewing}
          items={[
            {
              id: basemap.assetId,
              title: `${space?.name.zh ?? '底图'} · 落位`,
              kind: 'image',
              src: assetUrl(basemap.assetId),
              thumb: thumbUrl(basemap.assetId, 960),
              width: basemap.width,
              height: basemap.height,
            },
          ]}
          index={0}
          onIndexChange={() => undefined}
          onClose={() => setViewing(false)}
          label="底图"
        />
      )}
    </div>
  )
}

/** 导入向导：上传 → 对列 → 核对（只摆需要人决定的）→ 差异预览 → 导入；完成后可撤销 */
export function ImportWizard({
  projectId,
  languages,
  spaces,
  onDone,
  onVoice,
}: {
  projectId: string
  languages: readonly ProjectLanguage[]
  spaces: readonly { id: string; name: string }[]
  onDone: () => void
  /** 导入后下一步：去讲解语音页一键生成 */
  onVoice?: (() => void) | undefined
}) {
  const [step, setStep] = useState<Step>('upload')
  const [batch, setBatch] = useState<ImportBatch | null>(null)
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.contentImport.apply>> | null>(
    null,
  )
  const [spaceId, setSpaceId] = useState<string>(spaces[0]?.id ?? '')
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const qc = useQueryClient()
  // R09：核对步行内改名称/类型——输入时本地即时重算把握分展示，失焦时经 resolve
  // 把 title/typeName 持久化到后端（后端按新名重新匹配并重算），apply 按新值入库
  const [rowEdits, setRowEdits] = useState<Record<string, RowEdit>>({})
  const [placedCount, setPlacedCount] = useState(0)
  const poiTypes = usePoiTypes(projectId)
  const typeNames = useMemo(() => (poiTypes.data ?? []).map((t) => t.name.zh), [poiTypes.data])
  const editOf = (r: ImportRow): RowEdit => rowEdits[r.id] ?? {}
  const commitEdit = (r: ImportRow) => {
    const edit = editOf(r)
    if (edit.title === undefined && edit.typeName === undefined) return
    resolve.mutate(
      [
        {
          rowId: r.id,
          ...(edit.title !== undefined ? { title: edit.title } : {}),
          ...(edit.typeName !== undefined ? { typeName: edit.typeName } : {}),
        },
      ],
      {
        onSuccess: () =>
          setRowEdits((prev) => {
            const next = { ...prev }
            delete next[r.id]
            return next
          }),
      },
    )
  }
  const displayRow = (r: ImportRow): ImportRow => {
    const edit = editOf(r)
    if (edit.title === undefined && edit.typeName === undefined) return r
    const rec = recomputeAfterEdit(r, edit)
    return {
      ...r,
      after: { ...r.after, title: edit.title ?? r.after.title },
      typeName: edit.typeName !== undefined ? edit.typeName || null : r.typeName,
      confidence: rec.confidence,
      band: rec.band,
    }
  }

  const upload = useMutation({
    mutationFn: (file: File) => api.contentImport.upload({ projectId, file, encoding: 'auto' }),
    onSuccess: (b) => {
      setBatch(b)
      setStep('map')
    },
    onError: (e) => toast({ tone: 'danger', title: '读不出这张表', description: toUserMessage(e) }),
  })
  const remap = useMutation({
    mutationFn: (c: {
      sheet: string
      index: number
      field: ImportColumn['field']
      lang: string | null
    }) => api.contentImport.remap({ id: batch?.id as string, columns: [c] }),
    onSuccess: (b) => {
      setBatch(b)
      void qc.invalidateQueries({ queryKey: ['content', 'import', batch?.id] })
    },
    onError: (e) => toast({ tone: 'danger', title: '没改成功', description: toUserMessage(e) }),
  })
  const rowsQuery = useQuery({
    // B03：key 不再挂 batch.stats——resolve 后行分数变了但 stats 计数可能没变，
    // 旧 key 会让列表停留在旧行（后端已存黄 70、界面仍显示必须处理 56）。
    // 改成稳定 key，resolve/remap 成功时显式失效刷新。
    queryKey: ['content', 'import', batch?.id, 'rows', step],
    queryFn: () =>
      api.contentImport.rows({
        id: batch?.id as string,
        ...(step === 'check' ? { needsDecision: true } : {}),
      }),
    enabled: Boolean(batch) && (step === 'check' || step === 'preview'),
  })
  // C03：核对步另查一份全量行——已匹配重复选行后，被选行 diff 变 new/update
  // 离开 needsDecision 集合，只靠待决定行算分组会丢掉已选行、整组状态错乱。
  // 全量行只用于补齐重复组与算分组，不改变待决定行的处置语义。
  const allRowsQuery = useQuery({
    queryKey: ['content', 'import', batch?.id, 'rows', 'all'],
    queryFn: () => api.contentImport.rows({ id: batch?.id as string }),
    enabled: Boolean(batch) && step === 'check',
  })
  const resolve = useMutation({
    mutationFn: (
      items: {
        rowId: string
        resolution?: ImportRow['resolution']
        poiId?: string
        lang?: string
        title?: string
        typeName?: string
      }[],
    ) => api.contentImport.resolve({ id: batch?.id as string, items: items as never }),
    onSuccess: (b) => {
      setBatch(b)
      // B03：决定一存就刷新行列表，分数/带色即时更新（如全部新建后红 56 → 黄 70）
      void qc.invalidateQueries({ queryKey: ['content', 'import', batch?.id] })
    },
  })
  const apply = useMutation({
    mutationFn: () =>
      api.contentImport.apply({ id: batch?.id as string, ...(spaceId ? { spaceId } : {}) }),
    onSuccess: async (r) => {
      setResult(r)
      setStep('done')
      await qc.invalidateQueries({ queryKey: contentKeys.matrix(projectId) })
    },
    onError: (e) => toast({ tone: 'danger', title: '导入没完成', description: toUserMessage(e) }),
  })
  const undo = useMutation({
    mutationFn: () => api.contentImport.undo({ id: batch?.id as string }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: contentKeys.matrix(projectId) })
      toast({
        title: `已撤销：还原 ${r.restored} 条，移除 ${r.removed} 条`,
        description: r.kept.length ? `${r.kept.length} 条导入后被人改过，已保留` : undefined,
      })
      onDone()
    },
    onError: (e) => toast({ tone: 'danger', title: '撤销没完成', description: toUserMessage(e) }),
  })

  const downloadTemplate = async () => {
    try {
      const t = await api.contentImport.template({ projectId })
      const bin = atob(t.base64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const url = URL.createObjectURL(new Blob([bytes], { type: t.mimeType }))
      const a = document.createElement('a')
      a.href = url
      a.download = t.fileName
      // 挂到文档里再点：游离锚点在部分浏览器/自动化环境里会丢 download 文件名
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast({ tone: 'danger', title: '模板没下载下来', description: toUserMessage(e) })
    }
  }

  const onFile = (file: File | undefined) => file && upload.mutate(file)
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    onFile(e.dataTransfer.files[0])
  }
  const langOptions = [
    { value: '', label: '未定' },
    ...languages.map((l) => ({ value: l.lang, label: languageLabel(l.lang) })),
  ]
  const fieldOptions = [
    { value: '', label: '忽略' },
    ...Object.entries(FIELD_LABELS).map(([value, label]) => ({ value, label })),
  ]
  const stats = batch?.stats
  const needs = stats ? stats.conflict + stats.unmatched + stats.lowLang : 0
  // B02/B04：重复分组、未处理红行数（band 取展示口径，含行内编辑的本地重算）、
  // 将新建点位数——都从当前步的行现算，resolve 刷新后即时跟随
  const currentRows = rowsQuery.data?.items ?? []
  // C03：分组按全组算——核对步用全量行（已选行已离开待决定集合），预览步本就是全量
  const groupSourceRows = step === 'check' ? (allRowsQuery.data?.items ?? currentRows) : currentRows
  const groupByRow = useMemo(() => duplicateGroupByRowId(groupSourceRows), [groupSourceRows])
  // C03：核对步显示行 = 待决定行 + 已处置重复组的缺席成员（整组状态一起看）
  const checkRows = useMemo(
    () =>
      step === 'check' ? checkListRows(currentRows, allRowsQuery.data?.items ?? []) : currentRows,
    [step, currentRows, allRowsQuery.data],
  )
  const redCount = unhandledRedIds(currentRows.map((r) => displayRow(r))).size
  const newPoiCount = countNewPois(currentRows)
  // C06 + 第四轮：预览五格与按钮条数都由全量行现算（previewFigures 内部即
  // predictApplyCounts 口径），与完成页同源同数，不读 batch.stats 旧口径
  const figures = useMemo(() => previewFigures(currentRows), [currentRows])
  const groupOf = (r: ImportRow): DuplicateGroup | undefined => groupByRow.get(r.id)
  const hintOf = (r: ImportRow): string | null => {
    const g = groupByRow.get(r.id)
    return g ? duplicateHint(r, g) : null
  }
  // B11：预览步媒体清单（格式不支持的不算配上，单列提示）
  const media = useMemo(() => mediaNotice(batch?.mediaFiles ?? []), [batch])

  return (
    <div className="flex flex-col gap-6 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6">
      {/* C05：窄屏纵排——文件名单独一行（可截断），步骤条占满整行，当前步不被挤出可视区 */}
      <div className="flex flex-col gap-2 tablet:flex-row tablet:flex-wrap tablet:items-center tablet:justify-between tablet:gap-4">
        <Stepper step={step} />
        {batch && (
          <span className="truncate font-mono text-caption text-text-muted">
            {batch.fileName} · {SOURCE_KIND_LABELS[batch.sourceKind]}
          </span>
        )}
      </div>

      {step === 'upload' && (
        <div className="flex flex-col gap-3">
          <label
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cx(
              'flex cursor-pointer flex-col items-center justify-center gap-3 rounded-card border border-dashed px-6 py-16 text-center transition-colors',
              dragging ? 'border-text-primary bg-surface-hover' : 'border-line-strong',
            )}
          >
            <FileUp className="size-6 text-text-secondary" aria-hidden />
            <span className="text-body-large text-text-primary">
              {upload.isPending ? '正在解析…' : '把文件拖到这里，或点击选择文件'}
            </span>
            <span className="max-w-(--zj-layout-dialog) text-small text-text-muted">
              表格（xlsx / csv）、文档（docx / pdf，没表格的按「标题 + 段落」切分）、压缩包（zip，含
              表格和图片视频，图片按文件名如「烈士陵园-1.jpg」配到点位）都能导入，不超过 20
              MB。有名称和介绍就能导入；没有表头也能按内容认列；标准模板不用填坐标。识别都在本地做，文件不会发给任何外部服务
            </span>
            <input
              ref={input}
              type="file"
              accept=".xlsx,.csv,.docx,.pdf,.zip,text/csv"
              className="sr-only"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </label>
          <div>
            <Button variant="ghost" onClick={() => void downloadTemplate()}>
              下载标准模板
            </Button>
          </div>
        </div>
      )}

      {step === 'map' && batch && (
        <div className="flex flex-col gap-4">
          <p className="text-body text-text-primary">
            {batch.layout ? LAYOUT_LABELS[batch.layout] : '没认出排法'}
            {batch.detectedLangs.length > 0 && `，识别到 ${batch.detectedLangs.length} 种语言`}
            {batch.templateApplied && (
              <span className="ml-2 text-small text-text-muted">已套用上次记住的映射</span>
            )}
          </p>
          {batch.detectedLangs
            .filter((d) => !d.enabled)
            .map((d) => (
              <Notice key={d.lang} tone="warning">
                检测到 {d.cells} 条{languageLabel(d.lang)}
                ，项目还没启用这种语言；在项目语种里启用后再导入，或在下表把这些列设为忽略
              </Notice>
            ))}
          <div className="overflow-auto">
            <table
              className="w-full min-w-(--zj-layout-dialog-wide) border-collapse text-left"
              aria-label="列映射"
            >
              <thead>
                <tr className="border-b border-line-hairline text-small text-text-muted">
                  <th className="px-2 py-2 font-normal">表头</th>
                  <th className="px-2 py-2 font-normal">字段</th>
                  <th className="px-2 py-2 font-normal">语种</th>
                  <th className="px-2 py-2 font-normal">识别</th>
                  <th className="px-2 py-2 font-normal">样例</th>
                </tr>
              </thead>
              <tbody>
                {batch.columns.map((c) => {
                  const textField =
                    c.field && ['title', 'summary', 'body', 'script'].includes(c.field)
                  return (
                    <tr
                      key={`${c.sheet}-${c.index}`}
                      className="border-b border-line-hairline last:border-0 align-top"
                    >
                      <td className="px-2 py-2 text-body text-text-primary">
                        {c.header || <span className="text-text-muted">（空表头）</span>}
                        {batch.sheets.length > 1 && (
                          <span className="block text-caption text-text-muted">{c.sheet}</span>
                        )}
                      </td>
                      <td className="w-1/5 px-2 py-2">
                        <Select
                          size="sm"
                          options={fieldOptions}
                          value={c.field ?? ''}
                          onValueChange={(v) =>
                            remap.mutate({
                              sheet: c.sheet,
                              index: c.index,
                              field: (v || null) as ImportColumn['field'],
                              lang: c.lang,
                            })
                          }
                        />
                      </td>
                      <td className="w-1/6 px-2 py-2">
                        {textField ? (
                          <Select
                            size="sm"
                            options={langOptions}
                            value={c.lang ?? ''}
                            onValueChange={(v) =>
                              remap.mutate({
                                sheet: c.sheet,
                                index: c.index,
                                field: c.field,
                                lang: v || null,
                              })
                            }
                          />
                        ) : (
                          <span className="text-small text-text-muted">—</span>
                        )}
                      </td>
                      <td className="w-1/6 px-2 py-2 text-small">
                        {textField ? (
                          <span
                            className={cx(
                              c.band === 'low' ? 'text-status-warning' : 'text-text-secondary',
                            )}
                          >
                            {c.decidedBy === 'user' ? '已手动设定' : BAND_LABELS[c.band]}
                            <span className="ml-1 font-mono text-caption text-text-muted tabular-nums">
                              {Math.round(c.langConfidence * 100)}%
                            </span>
                            {c.headerConflict && (
                              <span className="block text-caption text-status-warning">
                                表头写的语种与内容不一致，以内容为准
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                      <td className="max-w-(--zj-layout-popover) px-2 py-2 text-small text-text-secondary">
                        <span className="line-clamp-2">{c.samples.join(' · ')}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-4">
            <Button variant="ghost" onClick={() => setStep('upload')}>
              换一张表
            </Button>
            <Button
              trailing={<ArrowRight className="size-4" aria-hidden />}
              onClick={() => setStep(needs ? 'check' : 'preview')}
            >
              {needs ? `核对 ${needs} 处` : '看差异'}
            </Button>
          </div>
        </div>
      )}

      {step === 'check' && batch && (
        <div className="flex flex-col gap-4">
          <p className="text-body text-text-primary">只列出需要你决定的；其余已自动处理</p>
          <datalist id={`import-type-options-${batch.id}`}>
            {[
              ...new Set([
                ...typeNames,
                ...(checkRows.map((r) => r.typeName).filter((t): t is string => Boolean(t)) ?? []),
              ]),
            ].map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          {(stats?.unmatched ?? 0) > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-control bg-surface-raised p-3 text-small">
              <span className="text-text-secondary">未匹配的点位新建为「待落位」，放在</span>
              <Select
                size="sm"
                options={spaces.map((s) => ({ value: s.id, label: s.name }))}
                value={spaceId}
                onValueChange={setSpaceId}
                className="w-(--zj-layout-menu)"
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const ids =
                    rowsQuery.data?.items
                      .filter((r) => r.diff === 'unmatched')
                      .map((r) => ({ rowId: r.id, resolution: 'create' as const })) ?? []
                  resolve.mutate(ids)
                }}
              >
                全部新建
              </Button>
            </div>
          )}
          <ul className="flex flex-col divide-y divide-line-hairline">
            {checkRows.map((r) => (
              <li
                key={r.id}
                className="flex flex-col gap-2 py-3 tablet:flex-row tablet:items-start tablet:justify-between"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-body text-text-primary">
                    {r.after.title || r.key}
                    <span className="ml-2 text-small text-text-muted">
                      {r.lang ? languageLabel(r.lang) : '语种未定'} · 第 {r.rowNo} 行
                    </span>
                    <span className="ml-2">
                      <BandChip
                        row={r}
                        band={displayRow(r).band}
                        confidence={displayRow(r).confidence}
                      />
                    </span>
                    {displayRow(r).typeName && (
                      <span className="ml-2 text-small text-text-muted">
                        类型：{displayRow(r).typeName}
                      </span>
                    )}
                  </span>
                  <span className="text-small text-status-warning">
                    {r.conflictReason === 'duplicate_in_file' && hintOf(r)
                      ? hintOf(r)
                      : r.diff === 'unmatched'
                        ? '没找到对应的点位'
                        : r.conflictReason
                          ? REASON_LABELS[r.conflictReason]
                          : r.langBand === 'low'
                            ? '语种拿不准'
                            : DIFF_LABELS[r.diff]}
                  </span>
                  {/* B04：未匹配重复的第一行也把话说清——同名行只建这一个 */}
                  {r.conflictReason !== 'duplicate_in_file' && hintOf(r) && (
                    <span className="text-small text-text-secondary">{hintOf(r)}</span>
                  )}
                  {r.candidates.length > 0 && !r.match && (
                    <span className="flex flex-wrap gap-2">
                      {r.candidates.map((c) => (
                        <button
                          key={c.poiId}
                          type="button"
                          className={cx(
                            focusRing,
                            'rounded-control border border-line-hairline px-2 py-1 text-small text-text-secondary hover:bg-surface-hover',
                          )}
                          onClick={() => resolve.mutate([{ rowId: r.id, poiId: c.poiId }])}
                        >
                          {c.title}
                          <span className="ml-1 font-mono text-caption text-text-muted">
                            {Math.round(c.score * 100)}%
                          </span>
                        </button>
                      ))}
                    </span>
                  )}
                  {/* R09：逐行改名称、类型（类型可从已有里选，也可打字新建）；改完即重算把握分 */}
                  <span className="flex flex-wrap items-center gap-2 pt-1">
                    <Input
                      size="sm"
                      aria-label={`第 ${r.rowNo} 行名称`}
                      className="w-(--zj-layout-menu)"
                      value={editOf(r).title ?? r.after.title}
                      onChange={(e) =>
                        setRowEdits((prev) => ({
                          ...prev,
                          [r.id]: { ...editOf(r), title: e.target.value },
                        }))
                      }
                      onBlur={() => commitEdit(r)}
                    />
                    <Input
                      size="sm"
                      aria-label={`第 ${r.rowNo} 行类型`}
                      className="w-(--zj-layout-menu)"
                      placeholder="类型（可打字新建）"
                      list={`import-type-options-${batch.id}`}
                      value={editOf(r).typeName ?? r.typeName ?? ''}
                      onChange={(e) =>
                        setRowEdits((prev) => ({
                          ...prev,
                          [r.id]: { ...editOf(r), typeName: e.target.value },
                        }))
                      }
                      onBlur={() => commitEdit(r)}
                    />
                  </span>
                </span>
                <span className="flex shrink-0 flex-wrap items-center gap-2">
                  {r.langBand === 'low' && r.langDecidedBy === 'auto' && (
                    <Select
                      size="sm"
                      className="w-24"
                      options={langOptions.slice(1)}
                      value={r.lang ?? ''}
                      placeholder="选语种"
                      onValueChange={(v) => resolve.mutate([{ rowId: r.id, lang: v }])}
                    />
                  )}
                  {r.diff === 'unmatched' && (
                    <>
                      <Button
                        size="sm"
                        variant={r.resolution === 'create' ? 'primary' : 'secondary'}
                        onClick={() => resolve.mutate([{ rowId: r.id, resolution: 'create' }])}
                      >
                        新建
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => resolve.mutate([{ rowId: r.id, resolution: 'skip' }])}
                      >
                        跳过
                      </Button>
                    </>
                  )}
                  {/* R10：歧义行除了选候选，还能新建或跳过 */}
                  {r.conflictReason === 'ambiguous_match' &&
                    !r.match &&
                    AMBIGUOUS_ACTIONS.map((a) => (
                      <Button
                        key={a.resolution}
                        size="sm"
                        variant={
                          r.resolution === a.resolution
                            ? 'primary'
                            : a.resolution === 'create'
                              ? 'secondary'
                              : 'ghost'
                        }
                        onClick={() =>
                          resolve.mutate([
                            { rowId: r.id, resolution: a.resolution as 'create' | 'skip' },
                          ])
                        }
                      >
                        {a.label}
                      </Button>
                    ))}
                  {/* B04：未匹配重复行——跳过，或合并到第一组那一行（不再给保留后台/用表里的）；
                      C03：合并后按钮要有选中态（主按钮 + aria-pressed），文案在行提示里写清并入与介绍口径 */}
                  {groupOf(r) &&
                    !groupOf(r)?.matched &&
                    r.conflictReason === 'duplicate_in_file' && (
                      <>
                        <Button
                          size="sm"
                          variant={r.resolution === 'merge' ? 'primary' : 'secondary'}
                          aria-pressed={r.resolution === 'merge'}
                          onClick={() => {
                            resolve.mutate([{ rowId: r.id, resolution: 'merge' }])
                          }}
                        >
                          合并到第 {groupOf(r)?.targetRowNo} 行
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => resolve.mutate([{ rowId: r.id, resolution: 'skip' }])}
                        >
                          跳过
                        </Button>
                      </>
                    )}
                  {/* B04：已匹配重复行——先选一行用，选定给整组存决定（选中的 apply、其余 skip） */}
                  {groupOf(r)?.matched && (
                    <span
                      className="flex flex-wrap items-center gap-2"
                      role="radiogroup"
                      aria-label={`第 ${r.rowNo} 行：重复内容选一行用`}
                    >
                      {groupOf(r)?.members.map((m) => (
                        <Button
                          key={m.id}
                          size="sm"
                          variant={groupOf(r)?.chosenRowNo === m.rowNo ? 'primary' : 'secondary'}
                          aria-pressed={groupOf(r)?.chosenRowNo === m.rowNo}
                          onClick={() =>
                            resolve.mutate(
                              (groupOf(r)?.members ?? []).map((x) => ({
                                rowId: x.id,
                                resolution: (x.rowNo === m.rowNo
                                  ? 'apply'
                                  : 'skip') as ImportRow['resolution'],
                              })),
                            )
                          }
                        >
                          用第 {m.rowNo} 行
                        </Button>
                      ))}
                    </span>
                  )}
                  {/* 重复行没能分组时的兜底：至少能跳过，不给保留后台/用表里的 */}
                  {!groupOf(r) && r.conflictReason === 'duplicate_in_file' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => resolve.mutate([{ rowId: r.id, resolution: 'skip' }])}
                    >
                      跳过
                    </Button>
                  )}
                  {r.diff === 'conflict' &&
                    r.conflictReason !== 'ambiguous_match' &&
                    r.conflictReason !== 'duplicate_in_file' && (
                      <>
                        <Button
                          size="sm"
                          variant={
                            r.resolution === 'keep' || r.resolution === 'skip'
                              ? 'primary'
                              : 'secondary'
                          }
                          onClick={() => resolve.mutate([{ rowId: r.id, resolution: 'keep' }])}
                        >
                          保留后台
                        </Button>
                        <Button
                          size="sm"
                          variant={
                            r.resolution === 'overwrite' || r.resolution === 'apply'
                              ? 'primary'
                              : 'secondary'
                          }
                          onClick={() => resolve.mutate([{ rowId: r.id, resolution: 'overwrite' }])}
                        >
                          用表里的
                        </Button>
                      </>
                    )}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-4">
            <Button variant="ghost" onClick={() => setStep('map')}>
              回到对列
            </Button>
            <Button
              trailing={<ArrowRight className="size-4" aria-hidden />}
              onClick={() => setStep('preview')}
            >
              看差异
            </Button>
          </div>
        </div>
      )}

      {step === 'preview' && batch && (
        <div className="flex flex-col gap-4">
          <datalist id={`import-type-options-${batch.id}`}>
            {typeNames.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
          {media && <Notice tone={media.hasUnsupported ? 'warning' : 'info'}>{media.text}</Notice>}
          <PlacementStep
            batchId={batch.id}
            projectId={projectId}
            spaceId={spaceId}
            rows={rowsQuery.data?.items ?? []}
            onPlaced={() => void rowsQuery.refetch()}
          />
          {/* 第四轮 C06：五格全部现算——新增/更新与按钮、完成页同数；
              后两格是待决定计数（还没给处置的行），处置完归零 */}
          <div className="grid grid-cols-2 gap-4 tablet:grid-cols-5">
            <Figure label="新增" value={figures.created} />
            <Figure label="更新" value={figures.updated} />
            <Figure label="无变化" value={figures.unchanged} />
            <Figure
              label="冲突待选"
              value={figures.conflictPending}
              tone={figures.conflictPending ? 'text-status-warning' : undefined}
            />
            <Figure
              label="未匹配待定"
              value={figures.unmatchedPending}
              tone={figures.unmatchedPending ? 'text-status-warning' : undefined}
            />
          </div>
          <ul
            className="flex max-h-(--zj-layout-dialog) flex-col divide-y divide-line-hairline overflow-auto"
            aria-label="差异"
          >
            {rowsQuery.data?.items
              .filter((r) => r.diff === 'update' || r.diff === 'new')
              .map((r) => (
                <li key={r.id} className="flex flex-col gap-1 py-3">
                  <span className="text-small text-text-muted">
                    {DIFF_LABELS[r.diff]} · {r.match?.title ?? r.key} ·{' '}
                    {r.lang ? languageLabel(r.lang) : '—'} ·{' '}
                    <BandChip
                      row={r}
                      band={displayRow(r).band}
                      confidence={displayRow(r).confidence}
                    />
                    {displayRow(r).typeName && ` · 类型：${displayRow(r).typeName}`}
                  </span>
                  {/* R09：预览步也能逐行改名称、类型 */}
                  <span className="flex flex-wrap items-center gap-2">
                    <Input
                      size="sm"
                      aria-label={`预览第 ${r.rowNo} 行名称`}
                      className="w-(--zj-layout-menu)"
                      value={editOf(r).title ?? r.after.title}
                      onChange={(e) =>
                        setRowEdits((prev) => ({
                          ...prev,
                          [r.id]: { ...editOf(r), title: e.target.value },
                        }))
                      }
                      onBlur={() => commitEdit(r)}
                    />
                    <Input
                      size="sm"
                      aria-label={`预览第 ${r.rowNo} 行类型`}
                      className="w-(--zj-layout-menu)"
                      placeholder="类型（可打字新建）"
                      list={`import-type-options-${batch.id}`}
                      value={editOf(r).typeName ?? r.typeName ?? ''}
                      onChange={(e) =>
                        setRowEdits((prev) => ({
                          ...prev,
                          [r.id]: { ...editOf(r), typeName: e.target.value },
                        }))
                      }
                      onBlur={() => commitEdit(r)}
                    />
                  </span>
                  {(['title', 'summary', 'body', 'script'] as const)
                    .filter((k) => r.after[k] && r.after[k] !== (r.before?.[k] ?? ''))
                    .map((k) => (
                      <DiffText key={k} before={r.before?.[k] ?? ''} after={r.after[k]} />
                    ))}
                </li>
              ))}
          </ul>
          {/* R15：390 下这一行（上一步 + 长文案导入按钮）横向溢出 37px——小屏纵向堆叠，平板起恢复两端对齐（与对列步 538 行同款排法） */}
          <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4">
            <Button variant="ghost" onClick={() => setStep(needs ? 'check' : 'map')}>
              上一步
            </Button>
            <span className="flex flex-wrap items-center justify-end gap-3">
              {redCount > 0 && (
                <span className="text-small text-status-danger">
                  标红的行还没处理完，回到核对步处理后才能导入
                </span>
              )}
              <Button
                loading={apply.isPending}
                disabled={redCount > 0}
                onClick={() => {
                  // 已落位数：与落位列表同组口径——组内任一成员落过位就算（R28）
                  setPlacedCount(placedNewPoiCount(rowsQuery.data?.items ?? []))
                  apply.mutate()
                }}
              >
                {applyButtonLabel({
                  redCount,
                  newPois: newPoiCount,
                  addedTexts: figures.created,
                  updatedTexts: figures.updated,
                })}
              </Button>
            </span>
          </div>
        </div>
      )}

      {step === 'done' && result && (
        <div className="flex flex-col gap-4">
          <p className="text-body-large text-text-primary">
            {doneHeadline({ ...result, placedPois: placedCount })}
          </p>
          <p className="text-small text-text-secondary">
            介绍表是你们自己写的文字，导入即为已审，不用逐条审核。下一步：一键生成讲解音频，然后发布，终端下载到本地离线播放
            {result.staleAudio > 0 && `。其中 ${result.staleAudio} 条讲解稿有变化，音频会一并更新`}
          </p>
          {/* C06：媒体拆开写——图片/视频与讲解音频分开，合计与后端 mediaAttached 一致 */}
          {doneExtras(result, doneMediaSplit(batch?.mediaFiles ?? [], result.mediaAttached)) && (
            <p className="text-small text-text-secondary">
              {doneExtras(result, doneMediaSplit(batch?.mediaFiles ?? [], result.mediaAttached))}
            </p>
          )}
          {/* B07：翻译结果必须写出来——生成了写条数，没生成写接口给的原因 */}
          {doneTranslationLine(result) && (
            <p className="text-small text-text-secondary">{doneTranslationLine(result)}</p>
          )}
          {doneMediaLine(result) && (
            <p className="text-small text-text-secondary">{doneMediaLine(result)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {onVoice && (
              <Button
                variant="primary"
                leading={<AudioLines className="size-4" aria-hidden />}
                onClick={onVoice}
              >
                生成讲解音频
              </Button>
            )}
            <Button variant={onVoice ? 'secondary' : 'primary'} onClick={onDone}>
              看内容表
            </Button>
            <Button
              variant="secondary"
              leading={<Undo2 className="size-4" aria-hidden />}
              loading={undo.isPending}
              onClick={() => undo.mutate()}
            >
              撤销这次导入
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
