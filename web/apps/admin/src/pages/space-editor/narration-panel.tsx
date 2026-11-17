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
  Select,
  Sheet,
  Tabs,
  Textarea,
  useToast,
} from '@zhijing/ui'
import { Check, Languages, Maximize2, Pause, PencilLine, Play, RefreshCw } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import {
  AUDIO_META,
  type Cell,
  formatDuration,
  langName,
  STATUS_META,
  StatusLabel,
} from '../content/shared.tsx'
import {
  GENDER,
  ttsErrorText,
  useVoices,
  voiceKeys,
  voiceLocaleOf,
  voiceShortName,
} from '../content/voice-jobs.ts'
import { toUserMessage } from '../states.tsx'
import {
  effectiveSummary,
  type Fields,
  fieldsOf,
  payloadOf,
  SMALL_ACTION_CLASS,
  type SummaryMode,
  summaryModeOf,
  visibleIssues,
} from './narration-fields.ts'

export function usePoiContent(poiId: string) {
  return useQuery({
    queryKey: voiceKeys.poi(poiId),
    queryFn: () => api.poiText.ofPoi({ poiId }),
  })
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
              className={cx(focusRing, SMALL_ACTION_CLASS, 'shrink-0')}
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
              className={cx(focusRing, SMALL_ACTION_CLASS, 'shrink-0')}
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
              className={cx(focusRing, SMALL_ACTION_CLASS, 'gap-1 self-start')}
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
            className={cx(focusRing, SMALL_ACTION_CLASS, 'gap-1 self-start')}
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
          className={cx(focusRing, SMALL_ACTION_CLASS, 'gap-1')}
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
  const issues = text ? visibleIssues(text.issues, { summaryAuto: summaryMode === 'auto' }) : []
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
              className={cx(focusRing, SMALL_ACTION_CLASS, 'self-start')}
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
              className={cx(focusRing, SMALL_ACTION_CLASS, 'shrink-0')}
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
              className={cx(focusRing, SMALL_ACTION_CLASS, 'self-start')}
            >
              改回念介绍
            </button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="lg"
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
