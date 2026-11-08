import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ImportBatch, ImportColumn, ImportRow, ProjectLanguage } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { Button, cx, focusRing, Notice, Select, useToast } from '@zhijing/ui'
import { ArrowRight, AudioLines, Check, FileUp, Undo2 } from 'lucide-react'
import { type DragEvent, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { toUserMessage } from '../states.tsx'
import { contentKeys } from './matrix.tsx'
import { Figure } from './shared.tsx'

const FIELD_LABELS: Record<NonNullable<ImportColumn['field']>, string> = {
  code: '编号',
  title: '标题 / 名称',
  summary: '简介',
  body: '正文',
  script: '讲解稿',
  lang: '语种列',
  alias: '别名',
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

type Step = 'upload' | 'map' | 'check' | 'preview' | 'done'
const STEPS: { id: Step; label: string }[] = [
  { id: 'upload', label: '上传' },
  { id: 'map', label: '对列' },
  { id: 'check', label: '核对' },
  { id: 'preview', label: '预览' },
]

function Stepper({ step }: { step: Step }) {
  const at = STEPS.findIndex((s) => s.id === step)
  return (
    <ol className="flex items-center gap-2 text-small" aria-label="导入步骤">
      {STEPS.map((s, i) => (
        <li key={s.id} className="flex items-center gap-2">
          <span
            aria-current={i === at ? 'step' : undefined}
            className={cx(
              'inline-flex items-center gap-1',
              i === at
                ? 'text-text-primary'
                : i < at || step === 'done'
                  ? 'text-text-secondary'
                  : 'text-text-muted',
            )}
          >
            <span
              className={cx(
                'inline-flex size-6 items-center justify-center rounded-round border font-mono text-caption',
                i === at ? 'border-text-primary' : 'border-line-hairline',
              )}
            >
              {i < at || step === 'done' ? <Check className="size-3" aria-hidden /> : i + 1}
            </span>
            {s.label}
          </span>
          {i < STEPS.length - 1 && <span className="h-px w-6 bg-line-hairline" aria-hidden />}
        </li>
      ))}
    </ol>
  )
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
  const [result, setResult] = useState<{
    created: number
    updated: number
    newPois: number
    staleAudio: number
  } | null>(null)
  const [spaceId, setSpaceId] = useState<string>(spaces[0]?.id ?? '')
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const qc = useQueryClient()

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
    onSuccess: setBatch,
    onError: (e) => toast({ tone: 'danger', title: '没改成功', description: toUserMessage(e) }),
  })
  const rowsQuery = useQuery({
    queryKey: ['content', 'import', batch?.id, step, batch?.stats],
    queryFn: () =>
      api.contentImport.rows({
        id: batch?.id as string,
        ...(step === 'check' ? { needsDecision: true } : {}),
      }),
    enabled: Boolean(batch) && (step === 'check' || step === 'preview'),
  })
  const resolve = useMutation({
    mutationFn: (
      items: {
        rowId: string
        resolution?: ImportRow['resolution']
        poiId?: string
        lang?: string
      }[],
    ) => api.contentImport.resolve({ id: batch?.id as string, items: items as never }),
    onSuccess: setBatch,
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

  return (
    <div className="flex flex-col gap-6 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Stepper step={step} />
        {batch && (
          <span className="truncate font-mono text-caption text-text-muted">{batch.fileName}</span>
        )}
      </div>

      {step === 'upload' && (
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
            {upload.isPending ? '正在解析…' : '把介绍表拖到这里，或点击选择文件'}
          </span>
          <span className="max-w-(--zj-layout-dialog) text-small text-text-muted">
            xlsx 或 csv，不超过 20 MB。宽表、长表、每种语言一张工作表都能认；中文 Excel 另存的 GBK
            csv 也行。语种在本地识别，表不会发给任何外部服务
          </span>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,text/csv"
            className="sr-only"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
        </label>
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
            {rowsQuery.data?.items.map((r) => (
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
                  </span>
                  <span className="text-small text-status-warning">
                    {r.diff === 'unmatched'
                      ? '没找到对应的点位'
                      : r.conflictReason
                        ? REASON_LABELS[r.conflictReason]
                        : r.langBand === 'low'
                          ? '语种拿不准'
                          : DIFF_LABELS[r.diff]}
                  </span>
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
                  {r.diff === 'conflict' && r.conflictReason !== 'ambiguous_match' && (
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

      {step === 'preview' && batch && stats && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4 tablet:grid-cols-5">
            <Figure label="新增" value={stats.new} />
            <Figure label="更新" value={stats.update} />
            <Figure label="无变化" value={stats.unchanged} />
            <Figure
              label="冲突"
              value={stats.conflict}
              tone={stats.conflict ? 'text-status-warning' : undefined}
            />
            <Figure
              label="未匹配"
              value={stats.unmatched}
              tone={stats.unmatched ? 'text-status-warning' : undefined}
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
                    {r.lang ? languageLabel(r.lang) : '—'}
                  </span>
                  {(['title', 'summary', 'body', 'script'] as const)
                    .filter((k) => r.after[k] && r.after[k] !== (r.before?.[k] ?? ''))
                    .map((k) => (
                      <DiffText key={k} before={r.before?.[k] ?? ''} after={r.after[k]} />
                    ))}
                </li>
              ))}
          </ul>
          <div className="flex items-center justify-between gap-4">
            <Button variant="ghost" onClick={() => setStep(needs ? 'check' : 'map')}>
              上一步
            </Button>
            <Button loading={apply.isPending} onClick={() => apply.mutate()}>
              导入：新增 {stats.new} 条，更新 {stats.update} 条
            </Button>
          </div>
        </div>
      )}

      {step === 'done' && result && (
        <div className="flex flex-col gap-4">
          <p className="text-body-large text-text-primary">
            已导入 {result.created + result.updated} 条
            {result.newPois ? `，新建 ${result.newPois} 个待落位点位` : ''}
          </p>
          <p className="text-small text-text-secondary">
            介绍表是你们自己写的文字，导入即为已审，不用逐条审核。下一步：一键生成讲解音频，然后发布，终端下载到本地离线播放
            {result.staleAudio > 0 && `。其中 ${result.staleAudio} 条讲解稿有变化，音频会一并更新`}
          </p>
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
