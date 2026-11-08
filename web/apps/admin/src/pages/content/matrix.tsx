import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ContentMatrix, PoiText, ProjectLanguage } from '@zhijing/contract'
import {
  Button,
  cx,
  EmptyState,
  Field,
  focusRing,
  Input,
  icon,
  Sheet,
  Tabs,
  Textarea,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import { FileSpreadsheet, Languages, MapPinOff } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'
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
}: {
  projectId: string
  onImport: () => void
}) {
  const query = useContentMatrix(projectId)
  const bp = useBreakpoint()
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<{ poiId: string; lang: string } | null>(null)
  const [mobileLang, setMobileLang] = useState<string>('')
  const matrix = query.data
  const langs = useMemo(() => matrix?.languages.filter((l) => l.enabled) ?? [], [matrix])
  const rows = useMemo(
    () => (matrix ? matrix.rows.filter((r) => rowMatches(r, langs, filter)) : []),
    [matrix, langs, filter],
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
                  onOpen={() => setOpen({ poiId: r.poiId, lang: mobileLang })}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="overflow-auto rounded-card border border-line-hairline bg-surface-card">
          <table className="w-full border-collapse text-left" aria-label="多语言内容表">
            <thead className="sticky top-0 z-10 bg-surface-card">
              <tr className="border-b border-line-hairline">
                <th
                  scope="col"
                  className="sticky left-0 z-10 min-w-(--zj-layout-menu) bg-surface-card px-4 py-3 text-small font-normal text-text-muted"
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
                        onOpen={() => setOpen({ poiId: r.poiId, lang: l.lang })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <TextEditor
          projectId={projectId}
          matrix={matrix}
          poiId={open.poiId}
          lang={open.lang}
          onLang={(lang) => setOpen({ ...open, lang })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}

const FIELDS: {
  key: 'title' | 'summary' | 'body' | 'script'
  label: string
  rows?: number
  hint?: string
}[] = [
  { key: 'title', label: '标题' },
  { key: 'summary', label: '简介', rows: 2, hint: '列表、卡片、屏保用的一两句' },
  { key: 'body', label: '正文', rows: 5 },
  {
    key: 'script',
    label: '讲解稿',
    rows: 5,
    hint: '朗读用；留空时朗读正文。「[停顿 1 秒]」会转成停顿',
  },
]

/** 编辑抽屉：逐语种；左侧对照默认语种原文 */
function TextEditor({
  projectId,
  matrix,
  poiId,
  lang,
  onLang,
  onClose,
}: {
  projectId: string
  matrix: ContentMatrix
  poiId: string
  lang: string
  onLang: (lang: string) => void
  onClose: () => void
}) {
  const row = matrix.rows.find((r) => r.poiId === poiId)
  const defaultLang = matrix.languages.find((l) => l.isDefault)?.lang ?? 'zh-Hans'
  const cell = row?.cells[lang]
  const source = row?.cells[defaultLang]?.text
  const [draft, setDraft] = useState<Pick<PoiText, 'title' | 'summary' | 'body' | 'script'>>({
    title: '',
    summary: '',
    body: '',
    script: '',
  })
  useEffect(() => {
    const t = cell?.text
    setDraft({
      title: t?.title ?? '',
      summary: t?.summary ?? '',
      body: t?.body ?? '',
      script: t?.script ?? '',
    })
  }, [cell?.text])
  const qc = useQueryClient()
  const { toast } = useToast()
  const save = useMutation({
    mutationFn: () =>
      api.poiText.upsert({
        poiId,
        lang,
        ...draft,
        ...(cell?.text ? { expectedVersion: cell.text.version } : {}),
      }),
    onSuccess: async (t) => {
      await qc.invalidateQueries({ queryKey: contentKeys.matrix(projectId) })
      toast({
        title: `已保存${langName(lang)}`,
        description: `修订 ${t.revision}${cell?.audio.status === 'ready' ? '；讲解稿有变化时音频会标为过期' : ''}`,
      })
    },
    onError: (e) => toast({ tone: 'danger', title: '没保存成功', description: toUserMessage(e) }),
  })
  const dirty = (['title', 'summary', 'body', 'script'] as const).some(
    (k) => draft[k] !== (cell?.text?.[k] ?? ''),
  )
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={row?.name ?? '点位'}
      description={row?.code ?? undefined}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-text-muted">
            {cell?.text ? STATUS_META[cell.text.status].label : '新建'}
          </span>
          <Button
            disabled={!dirty || save.isPending || cell?.text?.status === 'locked'}
            onClick={() => save.mutate()}
          >
            保存{langName(lang)}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Tabs
          aria-label="语种"
          items={matrix.languages
            .filter((l) => l.enabled)
            .map((l) => ({ value: l.lang, label: langName(l.lang) }))}
          value={lang}
          onValueChange={onLang}
        />
        {lang !== defaultLang && source && (
          <section
            aria-label="原文对照"
            className="flex flex-col gap-1 rounded-control bg-surface-raised p-3"
          >
            <span className="flex items-center gap-1 text-caption text-text-muted">
              <Languages {...icon} aria-hidden />
              {langName(defaultLang)}原文
            </span>
            <span className="text-body text-text-primary">{source.title}</span>
            {(source.summary || source.body) && (
              <span className="line-clamp-4 text-small text-text-secondary">
                {source.summary || source.body}
              </span>
            )}
          </section>
        )}
        {cell?.text?.status === 'locked' && (
          <p className="text-small text-text-muted">这条内容已锁定，解锁后才能编辑</p>
        )}
        {FIELDS.map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint}>
            {f.rows ? (
              <Textarea
                rows={f.rows}
                value={draft[f.key]}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              />
            ) : (
              <Input
                value={draft[f.key]}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              />
            )}
          </Field>
        ))}
        {cell?.text && cell.text.issues.length > 0 && (
          <section aria-label="质检" className="flex flex-col gap-1">
            <span className="text-caption text-text-muted">质检</span>
            {cell.text.issues.map((i) => (
              <span
                key={`${i.rule}-${i.field}-${i.message}`}
                className={cx(
                  'text-small',
                  i.level === 'error' ? 'text-status-danger' : 'text-status-warning',
                )}
              >
                {FIELDS.find((f) => f.key === i.field)?.label}：{i.message}
              </span>
            ))}
          </section>
        )}
        {cell?.audio.assetId && (
          <section aria-label="讲解音频" className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-caption text-text-muted">
              讲解音频
              <StatusLabel meta={AUDIO_META[cell.audio.status]} />
            </span>
            <audio controls preload="none" src={assetUrl(cell.audio.assetId)} className="w-full">
              <track kind="captions" />
            </audio>
            <span className="font-mono text-caption text-text-muted tabular-nums">
              {formatDuration(cell.audio.durationMs)}
            </span>
          </section>
        )}
      </div>
    </Sheet>
  )
}
