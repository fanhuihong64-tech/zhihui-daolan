import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { ContentMatrix, ProjectLanguage } from '@zhijing/contract'
import { Button, cx, EmptyState, focusRing, icon, Tabs, useBreakpoint } from '@zhijing/ui'
import { FileSpreadsheet, MapPinOff } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { TextSheet } from '../space-editor/narration-panel.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { matrixRowMatchesTodo, type TodoKey } from '../todo-filter.ts'
import {
  AUDIO_META,
  type Cell,
  Figure,
  formatDuration,
  langName,
  STATUS_META,
  StatusLabel,
} from './shared.tsx'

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
    if (filter === 'missing') return !cell?.text
    if (filter === 'review')
      return cell?.text?.status === 'review' || cell?.text?.status === 'machine'
    if (filter === 'stale') return cell?.audio.status === 'stale'
    return Boolean(cell?.text?.issues.length)
  })
}

/** 一格：标题 + 文本状态 + 字数 / 朗读时长 + 音频状态；缺失时虚线框高亮 */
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
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className={cx(
        focusRing,
        'flex h-full min-h-16 w-full flex-col justify-between gap-1 rounded-control px-3 py-2 text-left transition-colors hover:bg-surface-hover',
        !text && 'border border-dashed border-line-strong',
      )}
    >
      {text ? (
        <>
          <span className="truncate text-body text-text-primary">{text.title || '（无标题）'}</span>
          <span className="flex items-center gap-3">
            <StatusLabel meta={STATUS_META[text.status]} compact />
            <span className="font-mono text-caption text-text-muted tabular-nums">
              {text.units}
              {['zh-Hans', 'zh-Hant', 'ja', 'ko'].includes(text.lang) ? ' 字' : ' 词'} ·{' '}
              {formatDuration(text.readMs)}
            </span>
            {cell && <StatusLabel meta={AUDIO_META[cell.audio.status]} compact />}
            {text.issues.length > 0 && (
              <span className="text-caption text-status-warning">{text.issues.length} 项质检</span>
            )}
          </span>
        </>
      ) : (
        <span className="text-small text-text-muted">缺 · 点击填写</span>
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
  const [mobileLang, setMobileLang] = useState<string>('')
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
  useEffect(() => {
    if (!mobileLang && langs[0]) setMobileLang(langs[0].lang)
  }, [langs, mobileLang])

  if (query.isPending) return <RowsSkeleton rows={6} />
  if (query.isError) return <LoadError error={query.error} onRetry={() => query.refetch()} />
  if (!matrix?.rows.length)
    return (
      <EmptyState
        icon={<FileSpreadsheet {...icon} aria-hidden />}
        title="还没有点位内容"
        description="导入一张介绍表，每个点位的每种语言会自动归位"
        action={<Button onClick={onImport}>导入介绍表</Button>}
      />
    )
  const total = matrix.rows.length
  const mobile = bp === 'mobile'
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="覆盖率"
        className="grid grid-cols-2 gap-4 rounded-card border border-line-hairline bg-surface-card p-4 tablet:grid-cols-4 tablet:p-6"
      >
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
      {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="筛选">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cx(
              focusRing,
              'h-(--zj-control-sm) rounded-control border px-3 text-small transition-colors',
              filter === f.value
                ? 'border-text-primary bg-surface-inverse text-text-inverse'
                : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
            )}
          >
            {f.label}
          </button>
        ))}
        <span className="ml-auto font-mono text-caption text-text-muted tabular-nums">
          {rows.length} 个点位
        </span>
      </div>
      {mobile ? (
        <div className="flex flex-col gap-2">
          <Tabs
            aria-label="语种"
            items={langs.map((l) => ({ value: l.lang, label: langName(l.lang) }))}
            value={mobileLang}
            onValueChange={setMobileLang}
          />
          <ul className="flex flex-col divide-y divide-line-hairline rounded-card border border-line-hairline bg-surface-card">
            {rows.map((r) => (
              <li key={r.poiId} className="flex flex-col gap-1 px-3 py-2">
                <span className="flex items-center gap-2 text-small text-text-secondary">
                  {r.name}
                  {r.code && (
                    <span className="font-mono text-caption text-text-muted">{r.code}</span>
                  )}
                </span>
                <MatrixCell
                  cell={r.cells[mobileLang]}
                  label={`${r.name} ${langName(mobileLang)}`}
                  onOpen={() => edit(r, mobileLang)}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="overflow-auto rounded-card border border-line-hairline bg-surface-card">
          <table className="w-full border-collapse text-left" aria-label="多语言内容表">
            <thead className="sticky top-0 z-(--zj-z-raised) bg-surface-card">
              <tr className="border-b border-line-hairline">
                <th
                  scope="col"
                  className="sticky left-0 z-(--zj-z-raised) min-w-(--zj-layout-menu) bg-surface-card px-4 py-3 text-small font-normal text-text-muted"
                >
                  点位
                </th>
                {langs.map((l) => (
                  <th
                    key={l.lang}
                    scope="col"
                    className="min-w-(--zj-layout-tooltip) px-3 py-3 text-small font-normal text-text-muted"
                  >
                    {langName(l.lang, l.displayName)}
                    {l.isDefault && (
                      <span className="ml-2 text-caption text-accent-secondary">默认</span>
                    )}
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
                    <td key={l.lang} className="p-1 align-top">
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
