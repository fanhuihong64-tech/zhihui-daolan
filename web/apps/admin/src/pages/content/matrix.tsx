import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { ContentMatrix, ProjectLanguage } from '@zhijing/contract'
import { cx, icon, useBreakpoint } from '@zhijing/ui'
import { FileSpreadsheet, MapPinOff } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { Choice, EmptySlot, ObjButton } from '../../objects/components.tsx'
import { summaryModeOf, visibleIssues } from '../space-editor/narration-fields.ts'
import { TextSheet } from '../space-editor/narration-panel.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { matrixRowMatchesTodo, type TodoKey } from '../todo-filter.ts'
import { AUDIO_META, type Cell, Figure, langName, STATUS_META, StatusLabel } from './shared.tsx'

export const contentKeys = {
  matrix: (projectId: string) => ['content', 'matrix', projectId] as const,
}

export function useContentMatrix(projectId: string | undefined) {
  return useQuery({
    queryKey: contentKeys.matrix(projectId ?? ''),
    queryFn: () => api.poiText.matrix({ projectId: projectId as string }),
    enabled: Boolean(projectId),
  })
}

type Filter = 'all' | 'missing' | 'review' | 'stale' | 'issues'
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'missing', label: '缺译' },
  { value: 'review', label: '待审' },
  { value: 'stale', label: '音频过期' },
  { value: 'issues', label: '质检有问题' },
]

function rowMatches(
  row: ContentMatrix['rows'][number],
  langs: readonly ProjectLanguage[],
  filter: Filter,
) {
  if (filter === 'all') return true
  return langs.some((l) => {
    const cell = row.cells[l.lang]
    const text = cell?.text
    if (filter === 'missing') return !text?.title.trim() || !text.body.trim()
    if (filter === 'review')
      return cell?.text?.status === 'review' || cell?.text?.status === 'machine'
    if (filter === 'stale') return cell?.audio.status === 'stale'
    return (
      visibleIssues(cell?.text?.issues ?? [], {
        summaryAuto: cell?.text ? summaryModeOf(cell.text, l.lang) === 'auto' : false,
      }).length > 0
    )
  })
}

/** 一格：标题 + 有没有介绍 + 文本与音频状态；没有介绍时是小凹槽 */
function MatrixCell({
  cell,
  onOpen,
  label,
}: {
  cell: Cell | undefined
  onOpen: () => void
  label: string
}) {
  const text = cell?.text
  const hasIntro = Boolean(text?.body.trim())
  const issues = text
    ? visibleIssues(text.issues, {
        summaryAuto: summaryModeOf(text, text.lang) === 'auto',
      })
    : []
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      data-filled={text ? '' : undefined}
      className={cx('zj-matrix-cell')}
    >
      {text ? (
        <>
          <span className="min-w-0 truncate text-body text-text-primary">
            {text.title || '（无标题）'}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cx(
                'inline-flex h-6 items-center rounded-tag px-2 text-caption',
                hasIntro
                  ? 'bg-surface-raised text-text-secondary'
                  : 'border border-dashed border-line-strong text-text-muted',
              )}
            >
              介绍
            </span>
            <StatusLabel meta={STATUS_META[text.status]} compact />
            <span className="font-mono text-caption text-text-muted tabular-nums">
              {text.units}
              {['zh-Hans', 'zh-Hant', 'ja', 'ko'].includes(text.lang) ? ' 字' : ' 词'}
            </span>
            {cell && <StatusLabel meta={AUDIO_META[cell.audio.status]} compact />}
            {issues.length > 0 && (
              <span className="whitespace-nowrap text-caption text-status-warning">
                {issues.length} 项质检
              </span>
            )}
          </span>
        </>
      ) : (
        <span className="text-small text-text-muted">填写</span>
      )}
    </button>
  )
}

export function ContentMatrixView({
  projectId,
  onImport,
  todo,
}: {
  projectId: string
  onImport: () => void
  /** 待办过滤（R02）：audio 只列缺音频行、en 只列缺英文行；从路由 search 读，响应同页跳转 */
  todo?: TodoKey | null
}) {
  const query = useContentMatrix(projectId)
  const bp = useBreakpoint()
  const [filter, setFilter] = useState<Filter>('all')
  // 待落位的点位在地图上选不中，就地用同一个编辑抽屉；其余跳到点位面板「介绍与讲解」，保持一处编辑
  const [open, setOpen] = useState<{ poiId: string; lang: string } | null>(null)
  const navigate = useNavigate()
  const edit = (row: ContentMatrix['rows'][number], lang: string) => {
    if (!row.placed) return setOpen({ poiId: row.poiId, lang })
    void navigate({
      to: '/space',
      search: ((prev: Record<string, unknown>) => ({
        p: prev.p,
        space: row.spaceId,
        poi: row.poiId,
        panel: 'narration',
        lang,
      })) as never,
    })
  }
  const matrix = query.data
  const langs = useMemo(() => matrix?.languages.filter((l) => l.enabled) ?? [], [matrix])
  const rows = useMemo(
    () =>
      matrix
        ? matrix.rows.filter(
            (r) => rowMatches(r, langs, filter) && matrixRowMatchesTodo(r, todo ?? null, langs),
          )
        : [],
    [matrix, langs, filter, todo],
  )
  if (query.isPending) return <RowsSkeleton rows={6} />
  if (query.isError) return <LoadError error={query.error} onRetry={() => query.refetch()} />
  if (!matrix?.rows.length)
    return (
      <EmptySlot title="内容">
        <ObjButton variant="primary" onPress={onImport}>
          <FileSpreadsheet {...icon} aria-hidden />
          导入介绍表
        </ObjButton>
      </EmptySlot>
    )
  const total = matrix.rows.length
  const mobile = bp === 'mobile'
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="覆盖率" className="zj-coverage">
        {langs.map((l) => {
          const c = matrix.coverage[l.lang]
          return (
            <Figure
              key={l.lang}
              label={langName(l.lang, l.displayName)}
              value={
                <>
                  {c?.texts ?? 0}
                  <span className="text-text-muted"> / {total}</span>
                </>
              }
              hint={`已审 ${c?.approved ?? 0} · 音频 ${c?.audio ?? 0}${c?.stale ? ` · 过期 ${c.stale}` : ''}`}
            />
          )
        })}
      </section>
      <div className="zj-matrix-filters" role="toolbar" aria-label="筛选">
        {FILTERS.map((f) => (
          <Choice key={f.value} selected={filter === f.value} onSelect={() => setFilter(f.value)}>
            {f.label}
          </Choice>
        ))}
        <span className="zj-matrix-count">{rows.length} 个点位</span>
      </div>
      {mobile ? (
        <ul className="zj-matrix-list">
          {rows.map((r) => (
            <li key={r.poiId} className="flex flex-col gap-3 px-3 py-3">
              <span className="flex items-center gap-2 text-body text-text-primary">
                {r.name}
                {r.code && <span className="font-mono text-caption text-text-muted">{r.code}</span>}
              </span>
              <div className="flex flex-col gap-2">
                {langs.map((l) => (
                  <div key={l.lang} className="flex flex-col gap-1">
                    <span className="flex items-center gap-2 text-caption text-text-muted">
                      {langName(l.lang, l.displayName)}
                      {l.isDefault && <span className="zj-tag">默认</span>}
                    </span>
                    <MatrixCell
                      cell={r.cells[l.lang]}
                      label={`${r.name} ${langName(l.lang)}`}
                      onOpen={() => edit(r, l.lang)}
                    />
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="zj-matrix-table">
          <table className="w-full table-fixed border-collapse text-left" aria-label="多语言内容表">
            <thead className="sticky top-0 z-(--zj-z-raised) bg-surface-card">
              <tr className="border-b border-line-hairline">
                <th
                  scope="col"
                  className="sticky left-0 z-(--zj-z-raised) w-(--zj-layout-menu) bg-surface-card px-4 py-3 text-small font-normal text-text-muted"
                >
                  点位
                </th>
                {langs.map((l) => (
                  <th
                    key={l.lang}
                    scope="col"
                    className="min-w-0 px-3 py-3 text-small font-normal text-text-muted"
                  >
                    {langName(l.lang, l.displayName)}
                    {l.isDefault && <span className="zj-tag ml-2">默认</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.poiId} className="border-b border-line-hairline last:border-0">
                  <th
                    scope="row"
                    className="sticky left-0 bg-surface-card px-4 py-2 align-top text-body font-normal text-text-primary"
                  >
                    <span className="flex flex-col gap-1">
                      <span className="truncate">{r.name}</span>
                      <span className="flex items-center gap-2 text-caption text-text-muted">
                        {r.code && <span className="font-mono">{r.code}</span>}
                        {!r.placed && (
                          <span className="inline-flex items-center gap-1 text-status-warning">
                            <MapPinOff {...icon} aria-hidden />
                            待落位
                          </span>
                        )}
                      </span>
                    </span>
                  </th>
                  {langs.map((l) => (
                    <td key={l.lang} className="min-w-0 p-1 align-top">
                      <MatrixCell
                        cell={r.cells[l.lang]}
                        label={`${r.name} ${langName(l.lang)}`}
                        onOpen={() => edit(r, l.lang)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && matrix.rows.find((r) => r.poiId === open.poiId) && (
        <TextSheet
          row={matrix.rows.find((r) => r.poiId === open.poiId) as ContentMatrix['rows'][number]}
          languages={langs}
          lang={open.lang}
          onLang={(lang) => setOpen({ ...open, lang })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}
