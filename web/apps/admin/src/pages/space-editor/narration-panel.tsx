import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ContentRow, ProjectLanguage } from '@zhijing/contract'
import { defaultVoiceOf } from '@zhijing/core'
import {
  Button,
  cx,
  Field,
  focusRing,
  Input,
  icon,
  Notice,
  Select,
  Sheet,
  Skeleton,
  Tabs,
  Textarea,
  useToast,
} from '@zhijing/ui'
import {
  AudioLines,
  Check,
  ClipboardPaste,
  Columns3,
  Languages,
  Maximize2,
  Pause,
  PencilLine,
  Play,
  RefreshCw,
  WandSparkles,
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { ProjectLanguagesSheet } from '../content/languages-sheet.tsx'
import {
  AUDIO_META,
  type Cell,
  formatDuration,
  langName,
  STATUS_META,
  StatusLabel,
} from '../content/shared.tsx'
import {
  finished,
  GENDER,
  ttsErrorText,
  useVoiceHealth,
  useVoiceJob,
  useVoices,
  voiceKeys,
  voiceLocaleOf,
  voiceShortName,
} from '../content/voice-jobs.ts'
import { LoadError, toUserMessage } from '../states.tsx'
import {
  effectiveSummary,
  type Fields,
  fieldsOf,
  payloadOf,
  type SummaryMode,
  summaryModeOf,
  visibleIssues,
} from './narration-fields.ts'
import { CompareDialog, PasteSplitSheet, useFillMissing } from './narration-tools.tsx'

export function usePoiContent(poiId: string) {
  return useQuery({
    queryKey: voiceKeys.poi(poiId),
    queryFn: () => api.poiText.ofPoi({ poiId }),
  })
}

/**
 * 点位面板「介绍与讲解」：按项目启用语种每种一行——标题 + 一段介绍就地编辑；简介从介绍自动摘（可改），
 * 讲解稿默认收起（语音念介绍）；讲解音频挂在介绍下（试听、时长、生成 / 重新生成、过期提示）、声音。
 * 顶部一键为本点位生成全部语种。人写的文字保存即为已审（可发布）；机器译稿要点「通过」。
 */
export function NarrationPanel({
  projectId,
  poiId,
  focusLang,
  onDefaultTextDraft,
}: {
  projectId: string
  poiId: string
  /** 从内容表跳过来：直接打开这一语种的编辑 */
  focusLang?: string | undefined
  /** 实时预览（R01）：默认语种标题/简介输入即上报草稿 */
  onDefaultTextDraft?: ((draft: { title: string; summary: string }) => void) | undefined
}) {
  const session = useSession()
  const { toast } = useToast()
  const query = usePoiContent(poiId)
  const health = useVoiceHealth()
  const { job, running, start } = useVoiceJob(projectId, poiId)
  const [editing, setEditing] = useState<string | null>(focusLang ?? null)
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [tool, setTool] = useState<'languages' | 'paste' | 'compare' | null>(null)
  const fill = useFillMissing(projectId, poiId)
  useEffect(() => {
    if (focusLang) setEditing(focusLang)
  }, [focusLang])
  // 换点位时停掉试听
  useEffect(() => {
    void poiId
    audio.current?.pause()
    setPlaying(null)
  }, [poiId])

  const langs = useMemo(
    () => query.data?.languages.filter((l) => l.enabled) ?? [],
    [query.data?.languages],
  )
  const row = query.data?.row
  const canGenerate = can(session, 'content.voice.generate')
  const edgeOk = health.data?.available ?? true

  const generate = useMutation({
    mutationFn: (args: { langs?: string[]; voice?: string; force?: boolean }) =>
      api.voice.generate({
        projectId,
        mode: 'selected',
        poiIds: [poiId],
        ...(args.langs ? { langs: args.langs } : {}),
        ...(args.voice ? { voice: args.voice } : {}),
        ...(args.force ? { force: true } : {}),
      }),
    onSuccess: (r) => {
      if (r.outcome === 'unconfigured')
        toast({
          tone: 'danger',
          title: 'Edge 朗读服务没有启用',
          description: '请运维按部署说明打开',
        })
      else if (r.outcome === 'nothing') toast({ title: '音频都是最新的' })
      else start(r.job)
    },
    onError: (e) => toast({ tone: 'danger', title: '没开始生成', description: toUserMessage(e) }),
  })

  if (query.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <Skeleton className="h-(--zj-control-md)" />
        <Skeleton className="h-(--zj-layout-bottom-nav)" />
        <Skeleton className="h-(--zj-layout-bottom-nav)" />
      </div>
    )
  if (query.isError || !row)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />

  const withText = langs.filter((l) => row.cells[l.lang]?.text)
  const withAudio = langs.filter((l) => {
    const s = row.cells[l.lang]?.audio.status
    return s === 'ready' || s === 'locked'
  })
  const needs = langs.filter((l) => {
    const c = row.cells[l.lang]
    return c?.text && c.text.units > 0 && c.audio.status !== 'ready' && c.audio.status !== 'locked'
  })
  const missing = langs.filter((l) => !row.cells[l.lang]?.text).map((l) => l.lang)
  const canEditText = can(session, 'content.translation.edit')
  const mine = running && job ? job : null
  const play = (lang: string, assetId: string) => {
    const el = audio.current
    if (!el) return
    if (playing === lang) {
      el.pause()
      setPlaying(null)
      return
    }
    el.src = assetUrl(assetId)
    void el.play().then(
      () => setPlaying(lang),
      () => setPlaying(null),
    )
  }

  return (
    <section aria-label="介绍与讲解" className="flex flex-col gap-4">
      {/* biome-ignore lint/a11y/useMediaCaption: 讲解试听，文字就在旁边 */}
      <audio ref={audio} onEnded={() => setPlaying(null)} onPause={() => setPlaying(null)} />
      <div className="flex flex-col gap-3">
        <p className="text-small text-text-secondary">
          <span className="font-mono tabular-nums text-text-primary">{withText.length}</span> /{' '}
          {langs.length} 种语言有介绍 · 音频{' '}
          <span className="font-mono tabular-nums text-text-primary">{withAudio.length}</span> 条
        </p>
        <div className="flex flex-wrap gap-1" role="toolbar" aria-label="多语言工具">
          {can(session, 'project.language.update') && (
            <Button
              size="sm"
              variant="ghost"
              leading={<Languages {...icon} aria-hidden />}
              onClick={() => setTool('languages')}
            >
              语种
            </Button>
          )}
          {canEditText && (
            <Button
              size="sm"
              variant="ghost"
              leading={<ClipboardPaste {...icon} aria-hidden />}
              onClick={() => setTool('paste')}
            >
              整段粘贴
            </Button>
          )}
          {canEditText && langs.length > 1 && (
            <Button
              size="sm"
              variant="ghost"
              leading={<Columns3 {...icon} aria-hidden />}
              onClick={() => setTool('compare')}
            >
              多语对照
            </Button>
          )}
          {missing.length > 0 &&
            withText.length > 0 &&
            can(session, 'content.translation.machine') && (
              <Button
                size="sm"
                variant="ghost"
                leading={<WandSparkles {...icon} aria-hidden />}
                loading={fill.busy}
                onClick={() => void fill.run(missing)}
              >
                补全缺的 <span className="font-mono tabular-nums">{missing.length}</span> 种
              </Button>
            )}
        </div>
        {canGenerate && (
          <Button
            variant={needs.length ? 'primary' : 'secondary'}
            leading={<AudioLines {...icon} aria-hidden />}
            disabled={!withText.length || !edgeOk || Boolean(mine)}
            loading={generate.isPending}
            onClick={() => generate.mutate({})}
          >
            为本点位生成全部语种音频
          </Button>
        )}
        {!edgeOk && health.data?.detail && <Notice tone="warning">{health.data.detail}</Notice>}
        {mine && (
          <div className="flex flex-col gap-1" aria-live="polite">
            <div className="h-1 overflow-hidden rounded-round bg-surface-raised">
              <div
                className="h-full origin-left bg-text-primary transition-transform"
                style={{ transform: `scaleX(${mine.total ? finished(mine) / mine.total : 0})` }}
              />
            </div>
            <span className="font-mono text-caption text-text-muted tabular-nums">
              正在生成 {finished(mine)} / {mine.total}
            </span>
          </div>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-line-hairline border-y border-line-hairline">
        {langs.map((l) => {
          const progress = mine?.byLang.find((b) => b.lang === l.lang)
          return (
            <LangRow
              key={l.lang}
              lang={l}
              cell={row.cells[l.lang]}
              poiId={poiId}
              projectId={projectId}
              generating={Boolean(progress && finished(progress) < progress.total)}
              playing={playing === l.lang}
              edgeOk={edgeOk}
              busy={Boolean(mine) || generate.isPending}
              onPlay={(assetId) => play(l.lang, assetId)}
              onGenerate={(args) => generate.mutate({ langs: [l.lang], ...args })}
              onExpand={() => setEditing(l.lang)}
              onTextDraft={l.isDefault ? onDefaultTextDraft : undefined}
            />
          )
        })}
      </ul>
      <p className="text-caption text-text-muted">
        人写的文字保存即为已审，发布时进内容包；机器译稿点「通过」后才发布。音频由 Edge
        朗读免费生成，终端下载到本地离线播放
      </p>
      <ProjectLanguagesSheet
        projectId={projectId}
        open={tool === 'languages'}
        onOpenChange={(o) => setTool(o ? 'languages' : null)}
      />
      <PasteSplitSheet
        poiId={poiId}
        row={row}
        languages={langs}
        open={tool === 'paste'}
        onOpenChange={(o) => setTool(o ? 'paste' : null)}
      />
      <CompareDialog
        poiId={poiId}
        poiName={row.name}
        row={row}
        languages={langs}
        open={tool === 'compare'}
        onOpenChange={(o) => setTool(o ? 'compare' : null)}
      />
      {editing && (
        <TextSheet
          row={row}
          languages={langs}
          lang={editing}
          onLang={setEditing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

export function LangRow({
  lang,
  cell,
  poiId,
  projectId,
  generating,
  playing,
  edgeOk,
  busy,
  onPlay,
  onGenerate,
  onExpand,
  onTextDraft,
}: {
  lang: ProjectLanguage
  cell: Cell | undefined
  poiId: string
  projectId: string
  generating: boolean
  playing: boolean
  edgeOk: boolean
  busy: boolean
  onPlay: (assetId: string) => void
  onGenerate: (args: { voice?: string; force?: boolean }) => void
  onExpand: () => void
  onTextDraft?: ((draft: { title: string; summary: string }) => void) | undefined
}) {
  const session = useSession()
  const text = cell?.text ?? null
  const name = langName(lang.lang)
  const save = useSaveText(poiId, lang.lang)
  const [draft, setDraft] = useState<Fields>(() => fieldsOf(text))
  const [summaryMode, setSummaryMode] = useState<SummaryMode>(() => summaryModeOf(text, lang.lang))
  const [scriptOpen, setScriptOpen] = useState(() => Boolean(text?.script.trim()))
  const summaryRef = useRef<HTMLInputElement>(null)
  const scriptRef = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const canEdit = can(session, 'content.translation.edit') && text?.status !== 'locked'
  const summary = effectiveSummary(draft.body, draft.summary, summaryMode, lang.lang)
  // 实时预览：默认语种的草稿输入即上报（父级合并时按值去重，不会循环渲染）
  useEffect(() => {
    onTextDraft?.({ title: draft.title, summary })
  }, [draft.title, summary, onTextDraft])
  // 只有服务端版本变了（保存回来 / 换点位）才对齐，不覆盖正在输入的内容
  useEffect(() => {
    setDraft(fieldsOf(text))
    setSummaryMode(summaryModeOf(text, lang.lang))
    setScriptOpen(Boolean(text?.script.trim()))
  }, [text?.id, text?.version, lang.lang])

  const reference = payloadOf(fieldsOf(text), {
    summaryMode: summaryModeOf(text, lang.lang),
    scriptOpen: Boolean(text?.script.trim()),
  })
  const persist = (patch: Partial<Fields>, opts: { mode?: SummaryMode; open?: boolean } = {}) => {
    if (!canEdit) return
    const next = { ...draft, ...patch }
    const mode = opts.mode ?? summaryMode
    const open = opts.open ?? scriptOpen
    setDraft(next)
    setSummaryMode(mode)
    setScriptOpen(open)
    const payload = payloadOf(next, { summaryMode: mode, scriptOpen: open })
    const dirty = (Object.keys(payload) as (keyof Fields)[]).some(
      (k) => payload[k] !== reference[k],
    )
    if (!dirty) return
    if (!text && !payload.title.trim() && !payload.body.trim() && !payload.script.trim()) return
    save.mutate({ fields: payload, version: text?.version })
  }
  const status = cell?.audio.status ?? 'missing'

  return (
    <li className="flex flex-col gap-3 py-4" aria-labelledby={`${id}-name`}>
      <div className="flex items-center justify-between gap-2">
        <span id={`${id}-name`} className="flex items-center gap-2 text-body text-text-primary">
          {name}
          {lang.isDefault && <span className="text-caption text-text-muted">默认语种</span>}
        </span>
        <span className="flex items-center gap-2">
          {save.isPending ? (
            <span className="text-caption text-text-muted">保存中</span>
          ) : save.isSuccess ? (
            <span className="inline-flex items-center gap-1 text-caption text-text-muted">
              <Check {...icon} aria-hidden />
              已保存
            </span>
          ) : null}
          {text ? (
            <StatusLabel meta={STATUS_META[text.status]} />
          ) : (
            <span className="text-caption text-text-muted">缺</span>
          )}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <Input
          aria-label={`${name}标题`}
          placeholder="标题"
          value={draft.title}
          disabled={!canEdit}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          onBlur={() => persist({})}
          onKeyDown={(e) => e.key === 'Enter' && persist({})}
        />
        <div
          className={cx(
            'rounded-control border px-3 py-2 transition-colors',
            draft.body.trim()
              ? 'border-line-hairline bg-surface-card'
              : 'border-dashed border-line-strong bg-surface-raised',
          )}
        >
          <textarea
            aria-label={`${name}介绍`}
            placeholder="介绍：一段话就够。简介自动从这段里摘，语音默认念这段"
            rows={3}
            value={draft.body}
            disabled={!canEdit}
            className={cx(
              focusRing,
              'field-sizing-content block max-h-(--zj-layout-popover) w-full resize-none overflow-y-auto bg-transparent text-body text-text-primary placeholder:text-(--zj-input-placeholder) disabled:cursor-not-allowed disabled:opacity-50',
            )}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            onBlur={() => persist({})}
          />
        </div>
        {summaryMode === 'custom' ? (
          <div className="flex items-end gap-2">
            <Input
              ref={summaryRef}
              aria-label={`${name}简介`}
              placeholder="简介：列表、卡片上的一两句"
              className="flex-1"
              value={draft.summary}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              onBlur={() => persist({})}
            />
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => persist({ summary: '' }, { mode: 'auto' })}
              className={cx(
                focusRing,
                'h-(--zj-control-lg) shrink-0 rounded-control text-caption text-text-secondary hover:text-text-primary',
              )}
            >
              用自动简介
            </button>
          </div>
        ) : summary ? (
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 text-caption text-text-muted">{summary}</p>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                setSummaryMode('custom')
                setDraft({ ...draft, summary })
                requestAnimationFrame(() => summaryRef.current?.focus())
              }}
              className={cx(
                focusRing,
                'shrink-0 rounded-control text-caption text-text-secondary hover:text-text-primary',
              )}
            >
              改简介
            </button>
          </div>
        ) : null}
        {text && (
          <AudioStrip
            lang={lang}
            cell={cell as Cell}
            hasScript={text.units > 0}
            generating={generating}
            playing={playing}
            edgeOk={edgeOk}
            busy={busy}
            onPlay={onPlay}
            onGenerate={onGenerate}
          />
        )}
        {scriptOpen ? (
          <div className="flex flex-col gap-1">
            <Textarea
              ref={scriptRef}
              aria-label={`${name}讲解稿`}
              placeholder="讲解稿：只在想让语音念得和介绍不一样时写"
              rows={4}
              value={draft.script}
              disabled={!canEdit}
              onChange={(e) => setDraft({ ...draft, script: e.target.value })}
              onBlur={() => persist({})}
            />
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => persist({ script: '' }, { open: false })}
              className={cx(
                focusRing,
                'inline-flex h-(--zj-control-lg) items-center gap-1 self-start rounded-control text-caption text-text-secondary hover:text-text-primary',
              )}
            >
              改回念介绍
            </button>
          </div>
        ) : canEdit ? (
          <button
            type="button"
            onClick={() => {
              setScriptOpen(true)
              requestAnimationFrame(() => scriptRef.current?.focus())
            }}
            className={cx(
              focusRing,
              'inline-flex h-(--zj-control-lg) items-center gap-1 self-start rounded-control text-caption text-text-secondary hover:text-text-primary',
            )}
          >
            <PencilLine {...icon} aria-hidden />
            另写讲解稿
          </button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={onExpand}
          className={cx(
            focusRing,
            'inline-flex items-center gap-1 rounded-control text-caption text-text-secondary hover:text-text-primary',
          )}
        >
          <Maximize2 {...icon} aria-hidden />
          全屏写
        </button>
        {text?.status === 'machine' && can(session, 'content.translation.review') && (
          <ApproveButton id={text.id} projectId={projectId} />
        )}
      </div>
      {save.isError && (
        <span className="text-caption text-status-danger">{toUserMessage(save.error)}</span>
      )}
      {status === 'failed' && (
        <span className="text-caption text-status-danger">
          {ttsErrorText(cell?.audio.errorKey)}
        </span>
      )}
    </li>
  )
}

/** 音频条：试听、时长、状态、声音、生成 / 重新生成 */
function AudioStrip({
  lang,
  cell,
  hasScript,
  generating,
  playing,
  edgeOk,
  busy,
  onPlay,
  onGenerate,
}: {
  lang: ProjectLanguage
  cell: Cell
  hasScript: boolean
  generating: boolean
  playing: boolean
  edgeOk: boolean
  busy: boolean
  onPlay: (assetId: string) => void
  onGenerate: (args: { voice?: string; force?: boolean }) => void
}) {
  const session = useSession()
  const canGenerate = can(session, 'content.voice.generate')
  const a = cell.audio
  const locale = voiceLocaleOf(lang)
  const fallback = defaultVoiceOf(lang)
  const voices = useVoices(locale, edgeOk)
  const current = a.voice ?? fallback
  const options = useMemo(() => {
    const items = (voices.data?.items ?? []).map((v) => ({
      value: v.name,
      label: `${voiceShortName(v.name)}${v.gender ? ` · ${GENDER[v.gender] ?? ''}` : ''}${v.name === fallback ? ' · 默认' : ''}`,
    }))
    if (!items.some((i) => i.value === current))
      items.unshift({
        value: current,
        label: `${voiceShortName(current)}${current === fallback ? ' · 默认' : ''}`,
      })
    return items
  }, [voices.data, current, fallback])
  const status = generating ? 'generating' : a.status
  const ready = status === 'ready' || status === 'locked'
  const stale = status === 'stale'
  return (
    <div className="flex flex-col gap-2 rounded-control bg-surface-raised p-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={playing ? '暂停' : `试听${langName(lang.lang)}讲解`}
          disabled={!a.assetId || generating}
          onClick={() => a.assetId && onPlay(a.assetId)}
          className={cx(
            focusRing,
            'inline-flex size-(--zj-control-sm) shrink-0 items-center justify-center rounded-round border border-line-hairline bg-surface-card text-text-primary transition-colors hover:bg-surface-hover disabled:opacity-40',
          )}
        >
          {playing ? <Pause {...icon} aria-hidden /> : <Play {...icon} aria-hidden />}
        </button>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-mono text-small tabular-nums text-text-primary">
            {a.durationMs != null && !generating ? formatDuration(a.durationMs) : '—'}
          </span>
          <span
            className={cx(
              'truncate text-caption',
              stale ? 'text-status-warning' : 'text-text-muted',
            )}
          >
            {generating
              ? '生成中'
              : stale
                ? '文字已改，可更新'
                : !hasScript
                  ? '先写介绍'
                  : AUDIO_META[status].label}
          </span>
        </span>
        {canGenerate && hasScript && (
          <Button
            size="sm"
            variant={stale || status === 'missing' || status === 'failed' ? 'secondary' : 'ghost'}
            leading={<RefreshCw {...icon} aria-hidden />}
            disabled={!edgeOk || busy || status === 'locked'}
            onClick={() => onGenerate(ready ? { force: true } : {})}
          >
            {stale ? '更新' : ready ? '重新生成' : '生成'}
          </Button>
        )}
      </div>
      {hasScript && (
        <Select
          size="sm"
          aria-label={`${langName(lang.lang)}声音`}
          options={options}
          value={current}
          disabled={!canGenerate || !edgeOk || busy || status === 'locked'}
          onValueChange={(v) => v !== current && onGenerate({ voice: v })}
        />
      )}
    </div>
  )
}

function ApproveButton({ id, projectId }: { id: string; projectId: string }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const approve = useMutation({
    mutationFn: () => api.poiText.setStatus({ projectId, ids: [id], status: 'approved' }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['content'] })
      toast({ title: '已通过，发布时会进内容包' })
    },
    onError: (e) => toast({ tone: 'danger', title: '没通过', description: toUserMessage(e) }),
  })
  return (
    <Button
      size="sm"
      variant="secondary"
      leading={<Check {...icon} aria-hidden />}
      loading={approve.isPending}
      onClick={() => approve.mutate()}
    >
      通过
    </Button>
  )
}

/** 保存一个语种（带版本号做乐观并发）；成功后刷新点位格子与内容表 */
function useSaveText(poiId: string, lang: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { fields: Partial<Fields>; version?: number | undefined }) =>
      api.poiText.upsert({
        poiId,
        lang,
        ...args.fields,
        ...(args.version !== undefined ? { expectedVersion: args.version } : {}),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['content'] }),
  })
}

const FIELD_NAMES: Record<keyof Fields, string> = {
  title: '标题',
  summary: '简介',
  body: '介绍',
  script: '讲解稿',
}

/** 长文抽屉：标题 + 介绍；简介默认从介绍自动摘（可改）；讲解稿只在想另写时展开 */
export function TextSheet({
  row,
  languages,
  lang,
  onLang,
  onClose,
}: {
  row: ContentRow
  languages: readonly ProjectLanguage[]
  lang: string
  onLang: (lang: string) => void
  onClose: () => void
}) {
  const { toast } = useToast()
  const cell = row.cells[lang]
  const text = cell?.text ?? null
  const defaultLang = languages.find((l) => l.isDefault)?.lang ?? languages[0]?.lang ?? 'zh-Hans'
  const source = row.cells[defaultLang]?.text
  const [draft, setDraft] = useState<Fields>(() => fieldsOf(text))
  const [summaryMode, setSummaryMode] = useState<SummaryMode>(() => summaryModeOf(text, lang))
  const [scriptOpen, setScriptOpen] = useState(() => Boolean(text?.script.trim()))
  const save = useSaveText(row.poiId, lang)
  const locked = text?.status === 'locked'
  useEffect(() => {
    setDraft(fieldsOf(cell?.text))
    setSummaryMode(summaryModeOf(cell?.text, lang))
    setScriptOpen(Boolean(cell?.text?.script.trim()))
  }, [cell?.text?.id, cell?.text?.version, lang])
  const reference = payloadOf(fieldsOf(cell?.text), {
    summaryMode: summaryModeOf(cell?.text, lang),
    scriptOpen: Boolean(cell?.text?.script.trim()),
  })
  const payload = payloadOf(draft, { summaryMode, scriptOpen })
  const dirty = (Object.keys(payload) as (keyof Fields)[]).some((k) => payload[k] !== reference[k])
  const summary = effectiveSummary(draft.body, draft.summary, summaryMode, lang)
  const issues = text ? visibleIssues(text.issues) : []
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={row.name}
      description={row.code ?? undefined}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-text-muted">
            {text ? STATUS_META[text.status].label : '新建'}
          </span>
          <Button
            variant="primary"
            disabled={!dirty || locked}
            loading={save.isPending}
            onClick={() =>
              save.mutate(
                { fields: payload, version: cell?.text?.version },
                {
                  onSuccess: (t) =>
                    toast({
                      title: `已保存${langName(lang)}`,
                      description:
                        t.status === 'machine'
                          ? '机器译稿点「通过」后发布'
                          : cell?.audio.status === 'ready'
                            ? '讲解内容有变化时音频会提示可更新'
                            : undefined,
                    }),
                  onError: (e) =>
                    toast({ tone: 'danger', title: '没保存成功', description: toUserMessage(e) }),
                },
              )
            }
          >
            保存{langName(lang)}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Tabs
          aria-label="语种"
          items={languages.map((l) => ({ value: l.lang, label: langName(l.lang) }))}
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
            {(source.body || source.summary) && (
              <span className="line-clamp-6 text-small text-text-secondary">
                {source.body || source.summary}
              </span>
            )}
          </section>
        )}
        {locked && <p className="text-small text-text-muted">这条内容已锁定，解锁后才能编辑</p>}
        <Field label="标题">
          <Input
            value={draft.title}
            disabled={locked}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </Field>
        <Field label="介绍">
          <Textarea
            rows={10}
            value={draft.body}
            disabled={locked}
            placeholder="一段话就够。简介自动从这段里摘，语音默认念这段"
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
        </Field>
        {summaryMode === 'custom' ? (
          <div className="flex flex-col gap-2">
            <Field label="简介">
              <Input
                aria-label="简介"
                value={draft.summary}
                disabled={locked}
                onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              />
            </Field>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setSummaryMode('auto')
                setDraft({ ...draft, summary: '' })
              }}
              className={cx(
                focusRing,
                'inline-flex h-(--zj-control-lg) items-center self-start rounded-control text-caption text-text-secondary hover:text-text-primary',
              )}
            >
              用自动简介
            </button>
          </div>
        ) : summary ? (
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 text-caption text-text-muted">{summary}</p>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setSummaryMode('custom')
                setDraft({ ...draft, summary })
              }}
              className={cx(
                focusRing,
                'shrink-0 rounded-control text-caption text-text-secondary hover:text-text-primary',
              )}
            >
              改简介
            </button>
          </div>
        ) : null}
        {scriptOpen ? (
          <div className="flex flex-col gap-2">
            <Field label="讲解稿">
              <Textarea
                aria-label="讲解稿"
                rows={6}
                value={draft.script}
                disabled={locked}
                placeholder="只在想让语音念得和介绍不一样时写"
                onChange={(e) => setDraft({ ...draft, script: e.target.value })}
              />
            </Field>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setScriptOpen(false)
                setDraft({ ...draft, script: '' })
              }}
              className={cx(
                focusRing,
                'inline-flex h-(--zj-control-lg) items-center self-start rounded-control text-caption text-text-secondary hover:text-text-primary',
              )}
            >
              改回念介绍
            </button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            disabled={locked}
            leading={<PencilLine {...icon} aria-hidden />}
            onClick={() => setScriptOpen(true)}
          >
            另写讲解稿
          </Button>
        )}
        {issues.length > 0 && (
          <section aria-label="质检" className="flex flex-col gap-1">
            <span className="text-caption text-text-muted">质检</span>
            {issues.map((i) => (
              <span
                key={`${i.rule}-${i.field}-${i.message}`}
                className={cx(
                  'text-small',
                  i.level === 'error' ? 'text-status-danger' : 'text-status-warning',
                )}
              >
                {FIELD_NAMES[i.field]}：{i.message}
              </span>
            ))}
          </section>
        )}
      </div>
    </Sheet>
  )
}
