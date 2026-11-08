import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ProjectLanguage, TtsJob } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { Button, Checkbox, cx, focusRing, Input, icon, RadioGroup, useToast } from '@zhijing/ui'
import { AudioLines, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { toUserMessage } from '../states.tsx'
import { useContentMatrix } from './matrix.tsx'
import { Figure } from './shared.tsx'
import { finished, isRunning, ttsErrorText, useVoiceHealth, useVoiceJob } from './voice-jobs.ts'

type Range = 'pending' | 'everything' | 'selected'
const RANGES = [
  { value: 'pending', label: '缺的和过期的', description: '没有音频的，和文字改过、音频还是旧的' },
  { value: 'everything', label: '全部重新生成', description: '连已是最新的也重新合成一遍' },
  { value: 'selected', label: '选中的点位', description: '只给下面勾选的点位生成' },
] as const

const scopeOf = (range: Range, poiIds: readonly string[]) =>
  range === 'selected'
    ? { mode: 'selected' as const, poiIds: [...poiIds] }
    : { mode: 'all' as const, ...(range === 'everything' ? { force: true } : {}) }

/**
 * 讲解语音（批量页）：按「导入介绍表 → 一键生成 → 发布 → 终端离线播放」讲清流程；
 * 范围、语种、估算、各语种进度；Edge 朗读状态卡只说可用与否和原因。生成在后台跑，离开页面回来接着看进度。
 */
export function VoicePanel({
  projectId,
  languages,
  initialLang,
  onImport,
}: {
  projectId: string
  languages: readonly ProjectLanguage[]
  initialLang?: string | undefined
  onImport?: () => void
}) {
  const session = useSession()
  const { toast } = useToast()
  const enabled = useMemo(() => languages.filter((l) => l.enabled), [languages])
  const [langs, setLangs] = useState<string[]>(
    initialLang ? [initialLang] : enabled.map((l) => l.lang),
  )
  useEffect(() => {
    if (initialLang) setLangs([initialLang])
    else if (!langs.length && enabled.length) setLangs(enabled.map((l) => l.lang))
  }, [initialLang, enabled, langs.length])
  const [range, setRange] = useState<Range>('pending')
  const [picked, setPicked] = useState<string[]>([])
  const { job, running, start } = useVoiceJob(projectId)
  const health = useVoiceHealth()
  const edgeOk = health.data?.available ?? false

  const scope = { projectId, langs, ...scopeOf(range, picked) }
  const ready = langs.length > 0 && (range !== 'selected' || picked.length > 0)
  const estimate = useQuery({
    queryKey: ['voice', 'estimate', scope],
    queryFn: () => api.voice.estimate(scope),
    enabled: ready,
  })
  const generate = useMutation({
    mutationFn: () => api.voice.generate(scope),
    onSuccess: (r) => {
      if (r.outcome === 'unconfigured')
        toast({
          tone: 'danger',
          title: 'Edge 朗读服务没有启用',
          description: '请运维按部署说明打开',
        })
      else if (r.outcome === 'nothing') toast({ title: '这个范围里的音频都是最新的' })
      else start(r.job)
    },
    onError: (e) => toast({ tone: 'danger', title: '没开始生成', description: toUserMessage(e) }),
  })
  const e = ready ? estimate.data : undefined
  const canGenerate = can(session, 'content.voice.generate')

  return (
    <div className="flex flex-col gap-4">
      <Flow onImport={onImport} />
      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start">
        <section
          aria-label="生成讲解音频"
          className="flex min-w-0 flex-1 flex-col gap-6 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6"
        >
          <div className="flex flex-col gap-2">
            <span className="text-small text-text-muted">范围</span>
            <RadioGroup
              aria-label="范围"
              value={range}
              onValueChange={(v) => setRange(v as Range)}
              options={RANGES.map((r) => ({ ...r }))}
            />
          </div>
          {range === 'selected' && (
            <PoiPicker projectId={projectId} value={picked} onChange={setPicked} />
          )}
          <div className="flex flex-col gap-2">
            <span className="text-small text-text-muted">语种</span>
            {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
            <div className="flex flex-wrap gap-2" role="group" aria-label="语种">
              {enabled.map((l) => {
                const on = langs.includes(l.lang)
                return (
                  <button
                    key={l.lang}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setLangs(on ? langs.filter((x) => x !== l.lang) : [...langs, l.lang])
                    }
                    className={cx(
                      focusRing,
                      'h-(--zj-control-sm) rounded-control border px-3 text-small transition-colors',
                      on
                        ? 'border-text-primary bg-surface-inverse text-text-inverse'
                        : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                    )}
                  >
                    {languageLabel(l.lang)}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 tablet:grid-cols-4">
            <Figure label="范围内" value={e?.items ?? '—'} hint="条讲解" />
            <Figure label="要合成" value={e?.toSynthesize ?? '—'} />
            <Figure label="直接复用" value={e?.deduped ?? '—'} hint="同样的稿子与声音" />
            <Figure label="费用" value="免费" hint="Edge 朗读不计额度" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {canGenerate && (
              <Button
                variant="primary"
                leading={<AudioLines {...icon} aria-hidden />}
                disabled={!ready || !edgeOk || !e?.items || running}
                loading={generate.isPending}
                onClick={() => generate.mutate()}
              >
                {e?.items ? `生成 ${e.items} 条讲解音频` : '生成讲解音频'}
              </Button>
            )}
            {ready && e && !e.items && (
              <span className="text-small text-text-muted">这个范围里的音频都是最新的</span>
            )}
          </div>
          {job && <Progress job={job} languages={enabled} />}
        </section>
        <EdgeCard />
      </div>
    </div>
  )
}

/** 流程：导入 → 一键生成 → 发布 → 终端离线播放；中间不用逐条审核 */
function Flow({ onImport }: { onImport?: (() => void) | undefined }) {
  const steps = [
    {
      n: '1',
      title: '导入介绍表',
      text: '客户自己写的文字，导入即已审',
      action: onImport ? (
        <button
          type="button"
          onClick={onImport}
          className={cx(
            focusRing,
            'self-start rounded-control text-small text-text-primary underline underline-offset-4',
          )}
        >
          去导入
        </button>
      ) : null,
    },
    { n: '2', title: '一键生成音频', text: 'Edge 朗读，每个点位每种语言一条', action: null },
    {
      n: '3',
      title: '发布',
      text: '文字与音频一起进内容包',
      action: (
        <Link
          to="/release"
          search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
          className={cx(
            focusRing,
            'self-start rounded-control text-small text-text-primary underline underline-offset-4',
          )}
        >
          去发布
        </Link>
      ),
    },
    { n: '4', title: '终端离线播放', text: '终端下载到本地，断网也能听', action: null },
  ]
  return (
    <ol
      aria-label="讲解语音流程"
      className="grid grid-cols-2 gap-4 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6 desktop:grid-cols-4"
    >
      {steps.map((s) => (
        <li key={s.n} className="flex gap-3">
          <span className="font-mono text-title tabular-nums text-text-muted">{s.n}</span>
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-body text-text-primary">{s.title}</span>
            <span className="text-small text-text-secondary">{s.text}</span>
            {s.action}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** 进度：总进度 + 各语种；生成中可以离开页面 */
function Progress({ job, languages }: { job: TtsJob; languages: readonly ProjectLanguage[] }) {
  const running = isRunning(job)
  const when = new Date(job.finishedAt ?? job.createdAt).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  const byLang = job.byLang.length
    ? job.byLang
    : languages.map((l) => ({ lang: l.lang, total: 0, done: 0, skipped: 0, failed: 0 }))
  const failures = [...new Set(job.failures.map((f) => ttsErrorText(f.errorKey)))]
  return (
    <section
      aria-label="生成进度"
      aria-live="polite"
      className="flex flex-col gap-3 border-t border-line-hairline pt-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body text-text-primary">
          {running ? '正在生成' : job.status === 'paused_quota' ? '已暂停' : '上次生成'}
        </span>
        <span className="font-mono text-caption tabular-nums text-text-muted">
          {running ? `${finished(job)} / ${job.total}` : when}
        </span>
      </div>
      {running && (
        <p className="text-small text-text-secondary">
          在后台生成，可以离开这个页面，回来接着看进度
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {byLang.map((b) => (
          <li key={b.lang} className="grid grid-cols-4 items-center gap-3 tablet:grid-cols-6">
            <span className="truncate text-small text-text-secondary">{languageLabel(b.lang)}</span>
            <span className="col-span-2 h-1 overflow-hidden rounded-round bg-surface-raised tablet:col-span-4">
              <span
                className="block h-full origin-left bg-text-primary transition-transform"
                style={{ transform: `scaleX(${b.total ? finished(b) / b.total : 0})` }}
              />
            </span>
            <span className="text-right font-mono text-caption tabular-nums text-text-muted">
              {finished(b)} / {b.total}
              {b.failed > 0 && <span className="text-status-danger"> · 失败 {b.failed}</span>}
            </span>
          </li>
        ))}
      </ul>
      {!running && (
        <span className="font-mono text-caption tabular-nums text-text-muted">
          合成 {job.done} · 复用 {job.skipped} · 失败 {job.failed}
        </span>
      )}
      {failures.length > 0 && (
        <span className="text-small text-status-danger">{failures.join('；')}</span>
      )}
    </section>
  )
}

/** Edge 朗读状态：可用 / 不可用 + 原因；本月合成量 */
function EdgeCard() {
  const health = useVoiceHealth()
  const status = useQuery({ queryKey: ['voice', 'status'], queryFn: () => api.voice.status({}) })
  const edge = status.data?.providers.find((p) => p.kind === 'edge-readaloud')
  const h = health.data
  return (
    <aside
      aria-label="Edge 朗读"
      className="flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6 desktop:w-(--zj-layout-sheet) desktop:shrink-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-title text-text-primary">Edge 朗读</span>
        <span
          className={cx(
            'inline-flex items-center gap-2 text-small',
            !h ? 'text-text-muted' : h.available ? 'text-status-success' : 'text-status-danger',
          )}
        >
          <span aria-hidden className="size-2 rounded-round bg-current" />
          {!h ? '检查中' : h.available ? '可用' : '不可用'}
        </span>
      </div>
      <p className="text-small text-text-secondary">
        {h && !h.available
          ? h.detail
          : '免费，不用注册账号，不计额度。微软的声音，每种语言有多种男女声可选'}
      </p>
      {h?.retryAt && (
        <span className="font-mono text-caption tabular-nums text-text-muted">
          {new Date(h.retryAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}{' '}
          自动重试
        </span>
      )}
      <dl className="grid grid-cols-2 gap-y-2 text-small">
        <dt className="text-text-muted">本月已合成</dt>
        <dd className="text-right font-mono tabular-nums text-text-primary">
          {edge ? `${edge.usage.chars.toLocaleString('zh-CN')} 字` : '—'}
        </dd>
        {h?.version && (
          <>
            <dt className="text-text-muted">朗读服务版本</dt>
            <dd className="text-right font-mono tabular-nums text-text-primary">{h.version}</dd>
          </>
        )}
      </dl>
      <Button
        size="sm"
        variant="ghost"
        loading={health.isFetching}
        onClick={() => void health.refetch()}
      >
        重新检查
      </Button>
    </aside>
  )
}

/** 选点位：搜索 + 勾选（含待落位的点位） */
function PoiPicker({
  projectId,
  value,
  onChange,
}: {
  projectId: string
  value: readonly string[]
  onChange: (ids: string[]) => void
}) {
  const matrix = useContentMatrix(projectId)
  const [q, setQ] = useState('')
  const rows = (matrix.data?.rows ?? []).filter(
    (r) => !q.trim() || r.name.includes(q.trim()) || (r.code ?? '').includes(q.trim()),
  )
  const set = new Set(value)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Input
          aria-label="搜索点位"
          placeholder="名称或编号"
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
          leading={<Search {...icon} aria-hidden />}
        />
        <span className="shrink-0 font-mono text-caption tabular-nums text-text-muted">
          已选 {value.length}
        </span>
      </div>
      <ul
        aria-label="点位"
        className="flex max-h-(--zj-layout-popover) flex-col overflow-auto rounded-control border border-line-hairline"
      >
        {rows.map((r) => (
          <li key={r.poiId} className="px-3 py-2">
            <Checkbox
              label={
                <span className="flex items-center gap-2">
                  {r.name}
                  {r.code && (
                    <span className="font-mono text-caption text-text-muted">{r.code}</span>
                  )}
                </span>
              }
              checked={set.has(r.poiId)}
              onCheckedChange={(on) =>
                onChange(on ? [...value, r.poiId] : value.filter((id) => id !== r.poiId))
              }
            />
          </li>
        ))}
        {!rows.length && (
          <li className="px-3 py-4 text-small text-text-muted">没有符合条件的点位</li>
        )}
      </ul>
    </div>
  )
}
