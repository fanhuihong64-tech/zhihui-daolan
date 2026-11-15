import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ContentMatrix, ProjectLanguage, TtsJob } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { toUserFacingError } from '@zhijing/sdk'
import { cx, useToast } from '@zhijing/ui'
import { Check, ChevronDown, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { useSpaces } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { Choice, Field, ObjButton, ObjSelect, objButtonAttrs } from '../../objects/components.tsx'
import { TextSheet } from '../space-editor/narration-panel.tsx'
import { useContentMatrix } from './matrix.tsx'
import { langName } from './shared.tsx'
import {
  alreadyReadyCount,
  type BatchScope,
  type BatchScopeState,
  canEstimate,
  estimateCopy,
  existingVoiceCount,
  failureRows,
  isUnconfigured,
  jobActions,
  jobNumbers,
  jobStatusLabel,
  type MissingTextGroup,
  missingTextGroups,
  scopeFingerprint,
  toggleLang,
  voiceButtonBlock,
  voiceScopeOf,
} from './voice-batch.ts'
import { finished, isRunning, useVoiceJob } from './voice-jobs.ts'

type Lang = ProjectLanguage['lang']
type Row = ContentMatrix['rows'][number]

const SCOPES: ReadonlyArray<{ value: BatchScope; label: string }> = [
  { value: 'single', label: '一个点位' },
  { value: 'selected', label: '选中几个' },
  { value: 'space', label: '整个空间' },
  { value: 'project', label: '整个项目' },
]

const urlPoi = () =>
  new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).get('poi')

/**
 * 批量讲解语音（二期 2C）：范围分段选择、提交前估算、幂等提交、进度、取消与只重试失败项。
 * 范围与语种一改就重新估算；离开页面再回来按最近批次接上进度。
 */
export function VoiceBatchPanel({
  projectId,
  languages,
  initialLang,
}: {
  projectId: string
  languages: readonly ProjectLanguage[]
  initialLang?: string | undefined
}) {
  const session = useSession()
  const { toast } = useToast()
  const qc = useQueryClient()
  const enabled = useMemo(() => languages.filter((l) => l.enabled), [languages])
  const spaces = useSpaces(projectId)
  const matrix = useContentMatrix(projectId)
  const rows = matrix.data?.rows ?? []
  const [scope, setScope] = useState<BatchScope>(urlPoi() ? 'single' : 'project')
  const [singlePoiId, setSinglePoiId] = useState<string | null>(urlPoi())
  const [poiIds, setPoiIds] = useState<string[]>([])
  const [spaceId, setSpaceId] = useState<string | null>(null)
  const [langs, setLangs] = useState<Lang[]>(
    initialLang ? [initialLang as Lang] : enabled.map((l) => l.lang),
  )
  const [unconfigured, setUnconfigured] = useState(false)
  const [sheet, setSheet] = useState<{ poiId: string; lang: string } | null>(null)

  useEffect(() => {
    if (initialLang) setLangs([initialLang as Lang])
    else if (!langs.length && enabled.length) setLangs(enabled.map((l) => l.lang))
  }, [initialLang, enabled, langs.length])

  useEffect(() => {
    if (spaceId || !spaces.data?.length) return
    setSpaceId(spaces.data[0]?.id ?? null)
  }, [spaceId, spaces.data])

  const state: BatchScopeState = {
    projectId,
    scope,
    poiIds,
    currentPoiId: singlePoiId,
    spaceId,
    langs,
  }
  const body = voiceScopeOf(state)
  const ready = canEstimate(state)
  const estimate = useQuery({
    queryKey: ['voice', 'estimate', body],
    queryFn: () => api.voice.estimate(body),
    enabled: ready,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })
  const est = ready ? estimate.data : undefined
  const { job, running, start } = useVoiceJob(projectId)
  const generateKey = useRef(createKey())
  const submitting = useRef(false)

  const generate = useMutation({
    mutationFn: () =>
      api.voice.generate(body, {
        context: { idempotencyKey: generateKey.current.take(scopeFingerprint(state)) },
      }),
    onSuccess: (result) => {
      generateKey.current.finish()
      if (result.outcome === 'unconfigured') {
        setUnconfigured(true)
        return
      }
      if (result.outcome === 'nothing') {
        toast({ title: '这个范围里的语音都是最新的' })
        void estimate.refetch()
        return
      }
      setUnconfigured(false)
      if (result.job) start(result.job)
      void qc.invalidateQueries({ queryKey: ['voice', 'estimate'] })
    },
    onError: (error) => {
      const facing = toUserFacingError(error)
      toast({ title: facing.reason, description: facing.action, tone: 'danger' })
    },
  })

  const actionKey = useRef(createKey())
  const afterJobChange = (next: TtsJob) => {
    actionKey.current.finish()
    start(next)
    void qc.invalidateQueries({ queryKey: ['voice', 'jobs'] })
    void qc.invalidateQueries({ queryKey: ['content'] })
  }
  const cancel = useMutation({
    mutationFn: () =>
      api.voice.cancel(
        { id: job?.id ?? '' },
        { context: { idempotencyKey: actionKey.current.take(`cancel:${job?.id ?? ''}`) } },
      ),
    onSuccess: afterJobChange,
    onError: (error) => {
      const facing = toUserFacingError(error)
      toast({ title: facing.reason, description: facing.action, tone: 'danger' })
    },
  })
  const retry = useMutation({
    mutationFn: () =>
      api.voice.retryFailed(
        { id: job?.id ?? '' },
        { context: { idempotencyKey: actionKey.current.take(`retry:${job?.id ?? ''}`) } },
      ),
    onSuccess: afterJobChange,
    onError: (error) => {
      const facing = toUserFacingError(error)
      if (facing.key === 'TTS_NOT_CONFIGURED') {
        setUnconfigured(true)
        return
      }
      toast({ title: facing.reason, description: facing.action, tone: 'danger' })
    },
  })

  const described = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows) {
      for (const [lang, cell] of Object.entries(row.cells)) {
        if (cell.text) map.set(cell.text.id, `${row.name} · ${languageLabel(lang)}`)
      }
    }
    return map
  }, [rows])

  const block = voiceButtonBlock({
    estimate: est,
    unconfigured: unconfigured || isUnconfigured(est),
    running: running || generate.isPending,
  })
  const alreadyReady = useMemo(() => alreadyReadyCount(rows, state), [rows, state])
  const copy = estimateCopy(est, alreadyReady)
  const missing = useMemo(() => missingTextGroups(rows, state), [rows, state])
  const existing = existingVoiceCount(est, alreadyReady)
  const sheetRow = sheet ? (rows.find((row) => row.poiId === sheet.poiId) ?? null) : null
  const openSheet = (poi: MissingTextGroup['pois'][number], lang: string) =>
    setSheet({ poiId: poi.poiId, lang })
  const failures = failureRows(job, (id) => described.get(id) ?? null)
  const canConfigure = can(session, 'content.voice.provider')

  return (
    <section
      aria-label="批量生成讲解语音"
      className="flex min-w-0 flex-1 flex-col gap-6 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6"
    >
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-muted">范围</span>
        {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
        <div role="group" aria-label="范围" className="flex flex-wrap gap-2">
          {SCOPES.map((item) => (
            <Choice
              key={item.value}
              selected={scope === item.value}
              onSelect={() => setScope(item.value)}
            >
              {item.label}
            </Choice>
          ))}
        </div>
      </div>

      {scope === 'single' && (
        <div className="flex flex-col gap-2">
          <span className="text-small text-text-muted">点位</span>
          {rows.length ? (
            <ObjSelect
              label="点位"
              value={singlePoiId ?? ''}
              onValueChange={(value) => setSinglePoiId(value || null)}
              items={[
                { value: '', label: '选一个点位' },
                ...rows.map((row) => ({ value: row.poiId, label: row.name })),
              ]}
            />
          ) : (
            <p className="text-small text-text-muted">这个项目还没有点位</p>
          )}
        </div>
      )}

      {scope === 'selected' && <PoiPickList rows={rows} value={poiIds} onChange={setPoiIds} />}

      {scope === 'space' && (
        <div className="flex flex-col gap-2">
          <span className="text-small text-text-muted">空间</span>
          {spaces.data?.length ? (
            <ObjSelect
              label="空间"
              value={spaceId ?? ''}
              onValueChange={(value) => setSpaceId(value || null)}
              items={spaces.data.map((space) => ({ value: space.id, label: space.name.zh }))}
            />
          ) : (
            <p className="text-small text-text-muted">这个项目还没有空间</p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-small text-text-muted">语种</span>
        {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
        <div role="group" aria-label="语种" className="flex flex-wrap gap-2">
          {enabled.map((language) => (
            <Choice
              key={language.lang}
              selected={langs.includes(language.lang)}
              onSelect={() => setLangs(toggleLang(langs, language.lang))}
            >
              {langName(language.lang, language.displayName)}
            </Choice>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <ObjButton
            variant="primary"
            disabled={block !== null}
            loading={generate.isPending}
            onPress={() => {
              if (submitting.current || block !== null) return
              submitting.current = true
              generate.mutate(undefined, {
                onSettled: () => {
                  submitting.current = false
                },
              })
            }}
          >
            {copy.primary}
          </ObjButton>
        </div>
        {est && (missing.length > 0 || existing > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {missing.map((group) => (
              <span key={group.lang} className="text-small text-text-secondary">
                缺{languageLabel(group.lang)}稿{' '}
                <span className="font-mono text-body tabular-nums text-accent-primary">
                  {group.pois.length}
                </span>{' '}
                个点位
              </span>
            ))}
            {existing > 0 && (
              <span className="text-small text-text-secondary">
                已有语音{' '}
                <span className="font-mono text-body tabular-nums text-accent-primary">
                  {existing}
                </span>{' '}
                条
              </span>
            )}
          </div>
        )}
        {est &&
          missing.map((group) => {
            const first = group.pois[0]
            if (!first) return null
            return (
              <details
                key={group.lang}
                className="group rounded-card border border-line-hairline bg-surface-card"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-small text-text-secondary">
                  <span>缺{languageLabel(group.lang)}稿的点位</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-caption tabular-nums text-text-muted">
                      {group.pois.length}
                    </span>
                    <ChevronDown
                      className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                      strokeWidth={1.75}
                      aria-hidden
                    />
                  </span>
                </summary>
                <div className="flex flex-col gap-3 border-t border-line-hairline p-4">
                  <WriteTextAction
                    poi={first}
                    lang={group.lang}
                    onOpenSheet={openSheet}
                    count={group.pois.length}
                  />
                  <ul
                    aria-label={`缺${languageLabel(group.lang)}稿的点位`}
                    className="flex flex-col"
                  >
                    {group.pois.map((poi) => (
                      <li
                        key={poi.poiId}
                        className="flex items-center justify-between gap-3 border-t border-line-hairline py-2 first:border-t-0 first:pt-0 last:pb-0"
                      >
                        <span className="min-w-0 truncate text-body text-text-primary">
                          {poi.name}
                        </span>
                        <WriteTextAction poi={poi} lang={group.lang} onOpenSheet={openSheet} />
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            )
          })}
        {(unconfigured || isUnconfigured(est)) && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-small text-text-secondary">语音服务未开启</span>
            {canConfigure && (
              <Link
                to="/platform/system"
                search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
                {...objButtonAttrs('secondary', undefined, 'sm')}
              >
                去开启
              </Link>
            )}
          </div>
        )}
      </div>

      {job && (
        <JobProgress
          job={job}
          failures={failures}
          cancelBusy={cancel.isPending}
          retryBusy={retry.isPending}
          onCancel={() => cancel.mutate()}
          onRetry={() => retry.mutate()}
        />
      )}
      {sheet && sheetRow && (
        <TextSheet
          row={sheetRow}
          languages={enabled}
          lang={sheet.lang}
          onLang={(lang) => setSheet((current) => (current ? { ...current, lang } : current))}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  )
}

/**
 * 「去写英文稿」：已落位的点位跳到地图的点位面板并选好语种；
 * 没落位的点位在内容表里本来就用同一个编辑抽屉，这里就地打开。
 */
function WriteTextAction({
  poi,
  lang,
  onOpenSheet,
  count,
}: {
  poi: MissingTextGroup['pois'][number]
  lang: string
  onOpenSheet: (poi: MissingTextGroup['pois'][number], lang: string) => void
  count?: number
}) {
  const label = count ? `去写 ${count} 个${languageLabel(lang)}稿` : `去写${languageLabel(lang)}稿`
  if (poi.placed) {
    return (
      <Link
        to="/space"
        search={
          ((prev: Record<string, unknown>) => ({
            p: prev.p,
            space: poi.spaceId,
            poi: poi.poiId,
            panel: 'narration',
            lang,
          })) as never
        }
        {...objButtonAttrs('secondary', count ? 'shrink-0 self-start' : 'shrink-0', 'sm')}
      >
        {label}
      </Link>
    )
  }
  return (
    <ObjButton
      size="sm"
      variant="secondary"
      className={count ? 'shrink-0 self-start' : 'shrink-0'}
      onPress={() => onOpenSheet(poi, lang)}
    >
      {label}
    </ObjButton>
  )
}

/** 多选列表：凹槽式的行，点整行勾选；搜索只筛不提交 */
function PoiPickList({
  rows,
  value,
  onChange,
}: {
  rows: readonly Row[]
  value: readonly string[]
  onChange: (ids: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const q = query.trim()
  const shown = rows.filter((row) => !q || row.name.includes(q) || (row.code ?? '').includes(q))
  const picked = new Set(value)
  const toggle = (id: string) => {
    onChange(picked.has(id) ? value.filter((x) => x !== id) : [...value, id])
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Field
          label="搜索点位"
          placeholder="名称或编号"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          icon={<Search className="size-4" strokeWidth={1.75} aria-hidden />}
          className="min-w-0 flex-1"
        />
        <span className="shrink-0 font-mono text-caption tabular-nums text-text-muted">
          已选 {value.length}
        </span>
      </div>
      <ul
        aria-label="点位"
        className="flex max-h-(--zj-layout-popover) flex-col gap-2 overflow-auto"
      >
        {shown.map((row) => {
          const on = picked.has(row.poiId)
          return (
            <li key={row.poiId}>
              <label
                className={cx(
                  'flex min-h-12 cursor-pointer items-center gap-3 rounded-control border px-3 text-body transition-colors',
                  on
                    ? 'border-accent-primary bg-surface-card text-text-primary'
                    : 'border-line-hairline bg-surface-raised text-text-primary hover:bg-surface-card',
                )}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => toggle(row.poiId)}
                />
                <span
                  aria-hidden
                  className={cx(
                    'flex size-4 shrink-0 items-center justify-center rounded-tag border',
                    on
                      ? 'border-surface-inverse bg-surface-inverse text-text-inverse'
                      : 'border-line-strong bg-surface-card',
                  )}
                >
                  {on && <Check className="size-3" strokeWidth={1.75} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                {row.code && (
                  <span className="shrink-0 font-mono text-caption tabular-nums text-text-muted">
                    {row.code}
                  </span>
                )}
              </label>
            </li>
          )
        })}
        {!shown.length && <li className="text-small text-text-muted">没有符合条件的点位</li>}
      </ul>
    </div>
  )
}

/** 进度：一条进度条 + 四个关键数字；可取消 / 可重试时才出对应次按钮 */
export function JobProgress({
  job,
  failures,
  cancelBusy,
  retryBusy,
  onCancel,
  onRetry,
}: {
  job: TtsJob
  failures: ReadonlyArray<{ key: string; label: string; format: string }>
  cancelBusy: boolean
  retryBusy: boolean
  onCancel: () => void
  onRetry: () => void
}) {
  const numbers = jobNumbers(job)
  const actions = jobActions(job)
  const when = new Date(job.finishedAt ?? job.createdAt).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <section
      aria-label="生成进度"
      aria-live="polite"
      className="flex flex-col gap-3 border-t border-line-hairline pt-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body text-text-primary">{jobStatusLabel(job)}</span>
        <span className="font-mono text-caption tabular-nums text-text-muted">
          {isRunning(job) ? `${finished(job)} / ${job.total}` : when}
        </span>
      </div>
      <div
        className="h-1 overflow-hidden rounded-round bg-surface-raised"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={job.total}
        aria-valuenow={numbers.finished}
      >
        <span
          className="block h-full origin-left bg-text-primary"
          style={{ transform: `scaleX(${numbers.progress})` }}
        />
      </div>
      <dl className="grid grid-cols-4 gap-2">
        <Stat label="完成" value={numbers.done} />
        <Stat label="跳过" value={numbers.skipped} />
        <Stat label="失败" value={numbers.failed} danger={numbers.failed > 0} />
        <Stat label="共" value={numbers.total} />
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        {actions.canCancel && (
          <ObjButton size="sm" variant="secondary" loading={cancelBusy} onPress={onCancel}>
            取消没开始的
          </ObjButton>
        )}
        {actions.canRetry && (
          <ObjButton size="sm" variant="secondary" loading={retryBusy} onPress={onRetry}>
            重试失败的 {job.failed} 条
          </ObjButton>
        )}
      </div>
      {failures.length > 0 && (
        <details className="text-small text-text-secondary">
          <summary className="cursor-pointer">失败明细（{failures.length} 条）</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {failures.map((failure) => (
              <li key={failure.key} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-text-primary">{failure.label}</span>
                <span className="shrink-0 font-mono text-caption text-text-muted">
                  {failure.format}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function Stat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-caption text-text-muted">{label}</dt>
      <dd
        className={cx(
          'font-mono text-body tabular-nums',
          danger ? 'text-status-danger' : 'text-text-primary',
        )}
      >
        {value}
      </dd>
    </div>
  )
}

/** 每个面板一份键池：generate / cancel / retry 各自指纹复用，互不串键 */
function createKey() {
  let fingerprint = ''
  let key: string | null = null
  return {
    take(next: string): string {
      if (fingerprint !== next || key === null) {
        fingerprint = next
        key = crypto.randomUUID()
      }
      return key
    },
    finish() {
      fingerprint = ''
      key = null
    },
  }
}
