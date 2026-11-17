/**
 * 空间与点位页的右侧栏（14:17 的硬布局）：
 * - 没选点位：搜索、分类标签（第一个是「+ 新建分类」，最后「管理」）、缺内容筛选、点位列表；
 * - 选中点位：整栏变成这个点位的编辑——名称、分类多选、图标（来自图标库）、唯一一个介绍框、
 *   照片、讲解音频、英文名、更多（编号/别名/显示状态）与删除。
 *
 * 形状即用法：分类是能点的标签，图标是能点的图块，介绍是一个框，主按钮只有一个（保存这个点位）。
 * 不写操作说明段落。
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ContentMatrix, Poi, PoiIconKey, PoiType, ProjectPoiIcon } from '@zhijing/contract'
import { POI_ICON_KEYS } from '@zhijing/contract'
import { Input, Select, useToast } from '@zhijing/ui'
import {
  ArrowLeft,
  Check,
  Pause,
  Play,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { api, assetUrl } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { IconGlyph } from './icon-glyph.tsx'
import { useVoiceJob } from '../content/voice-jobs.ts'
import { PoiMediaPanel } from './poi-media-panel.tsx'
import { usePoiContent } from './narration-panel.tsx'
import { BUILTIN_POI_TYPES, type BuiltinPoiType, guessBuiltinType } from './builtin-poi-types.ts'
import { POI_ICON_LABELS } from './markers.ts'
import type { EditorActions } from './use-editor.ts'

export type CategoryFilter = string | null

const smallIcon = { size: 16, strokeWidth: 1.75 } as const

/* ── 分类标签（多选）────────────────────────────────────────────── */

function TypeChip({
  on,
  children,
  onClick,
  testId,
}: {
  on: boolean
  children: React.ReactNode
  onClick: () => void
  testId?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      data-testid={testId}
      className={
        on
          ? 'inline-flex min-h-9 items-center gap-1 rounded-round bg-accent-fill px-3 text-small text-accent-on-fill'
          : 'inline-flex min-h-9 items-center gap-1 rounded-round border border-line-hairline px-3 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary'
      }
    >
      {children}
    </button>
  )
}

/** 「+ 新建分类」：与分类标签同尺寸、排在最前；点一下就地出输入框，回车建好并选中 */
function NewTypeChip({
  projectId,
  onCreated,
  label = '新建分类',
}: {
  projectId: string
  onCreated: (type: PoiType) => void
  label?: string
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  const create = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    try {
      const created = await api.poi.createType({ projectId, name: { zh: name.trim() } })
      await qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) })
      onCreated(created)
      setName('')
      setOpen(false)
    } catch (e) {
      toast({ tone: 'danger', title: '没建成', description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="zj-new-type"
        className="inline-flex min-h-9 items-center gap-1 rounded-round border border-dashed border-line-strong px-3 text-small font-medium text-text-primary transition-colors hover:bg-surface-hover"
      >
        <Plus {...smallIcon} aria-hidden />
        {label}
      </button>
    )
  return (
    <span className="inline-flex min-h-9 items-center gap-1">
      <Input
        ref={input}
        aria-label="新分类名称"
        className="h-9 w-32 text-small"
        value={name}
        maxLength={20}
        placeholder="分类名"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void create()
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      <button
        type="button"
        aria-label="建好这个分类"
        onClick={() => void create()}
        className="inline-flex size-9 items-center justify-center rounded-round bg-accent-fill text-accent-on-fill"
      >
        <Check {...smallIcon} aria-hidden />
      </button>
    </span>
  )
}

/* ── 未选中：列表态 ──────────────────────────────────────────────── */

export function PoiListPane({
  projectId,
  pois,
  types,
  selectedId,
  onPick,
  category,
  onCategory,
  matrix,
  missingOnly,
  onMissingOnly,
  onStart,
}: {
  projectId: string
  pois: readonly Poi[]
  types: readonly PoiType[]
  selectedId: string | null
  onPick: (poi: Poi) => void
  category: CategoryFilter
  onCategory: (value: CategoryFilter) => void
  matrix: ContentMatrix | undefined
  missingOnly: boolean
  onMissingOnly: (value: boolean) => void
  /** 没有点位时的起步区（由页面给） */
  onStart?: React.ReactNode
}) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const missing = useMemo(() => {
    const set = new Set<string>()
    for (const row of matrix?.rows ?? []) {
      const body = Object.values(row.cells).some((c) => (c.text?.body ?? '').trim().length > 0)
      if (!body) set.add(row.poiId)
    }
    return set
  }, [matrix])
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of pois) for (const id of p.typeIds) map.set(id, (map.get(id) ?? 0) + 1)
    return map
  }, [pois])
  const q = query.trim().toLowerCase()
  const listed = pois.filter(
    (p) =>
      (!category || p.typeIds.includes(category)) &&
      (!missingOnly || missing.has(p.id)) &&
      (!q ||
        p.name.zh.toLowerCase().includes(q) ||
        (p.code ?? '').toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q))),
  )
  const missingCount = missing.size

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Input
        aria-label="搜索点位"
        placeholder="搜名称、编号或别名"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        leading={<Search {...smallIcon} aria-hidden />}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <NewTypeChip
          projectId={projectId}
          onCreated={(t) => {
            onCategory(t.id)
            void qc.invalidateQueries({ queryKey: keys.pois(projectId) })
          }}
        />
        {types.map((t) => (
          <TypeChip
            key={t.id}
            on={category === t.id}
            onClick={() => onCategory(category === t.id ? null : t.id)}
            testId={`zj-type-chip-${t.id}`}
          >
            {t.name.zh}
            <span className="font-mono text-caption tabular-nums opacity-70">
              {counts.get(t.id) ?? 0}
            </span>
          </TypeChip>
        ))}
        <button
          type="button"
          onClick={() => void navigate({ to: '/poi-types' })}
          data-testid="zj-manage-types"
          className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-round px-2 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
        >
          <Settings2 {...smallIcon} aria-hidden />
          管理
        </button>
      </div>
      <div className="flex items-center gap-2">
        <TypeChip on={missingOnly} onClick={() => onMissingOnly(!missingOnly)} testId="zj-missing-filter">
          缺内容
          <span className="font-mono text-caption tabular-nums opacity-70">{missingCount}</span>
        </TypeChip>
        <span className="ml-auto text-caption text-text-muted">
          <span className="font-mono tabular-nums">{pois.length}</span> 个点位
        </span>
      </div>
      <div className="-mx-2 min-h-0 flex-1 overflow-auto">
        {pois.length === 0 && onStart ? (
          onStart
        ) : listed.length === 0 ? (
          <p className="px-2 py-6 text-small text-text-muted">没有符合条件的点位</p>
        ) : (
          <ul className="flex flex-col" aria-label="点位列表">
            {listed.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onPick(p)}
                  aria-current={selectedId === p.id ? 'true' : undefined}
                  className={
                    selectedId === p.id
                      ? 'flex w-full items-center gap-2 rounded-control bg-surface-hover px-2 py-2 text-left'
                      : 'flex w-full items-center gap-2 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-hover'
                  }
                >
                  <IconGlyph name={p.iconKey ?? 'ic_poi_scenic'} className="size-5 text-text-secondary" />
                  <span className="min-w-0 flex-1 truncate text-body text-text-primary">
                    {p.name.zh}
                  </span>
                  {missing.has(p.id) && (
                    <span
                      aria-label="缺内容"
                      title="缺内容"
                      className="size-2 shrink-0 rounded-round bg-(--zj-color-status-danger)"
                    />
                  )}
                  {p.code && (
                    <span className="shrink-0 font-mono text-caption text-text-muted">{p.code}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ── 已选中：编辑态 ─────────────────────────────────────────────── */

export interface PoiDraft {
  name?: string
  summary?: string
  body?: string
  status?: Poi['status']
}

export function PoiEditorPane({
  projectId,
  poi,
  types,
  icons,
  actions,
  onBack,
  onSaved,
  onDeleted,
  onDraft,
  onManageIcons,
}: {
  projectId: string
  poi: Poi
  types: readonly PoiType[]
  icons: readonly ProjectPoiIcon[]
  actions: EditorActions
  onBack: () => void
  onSaved: (poi: Poi) => void
  onDeleted: () => void
  onDraft: (draft: PoiDraft) => void
  onManageIcons: () => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const content = usePoiContent(poi.id)
  const { start } = useVoiceJob(projectId, poi.id)
  const langs = useMemo(
    () => content.data?.languages.filter((l) => l.enabled) ?? [],
    [content.data?.languages],
  )
  const defaultLang = langs.find((l) => l.isDefault)?.lang ?? langs[0]?.lang ?? 'zh'
  const [lang, setLang] = useState(defaultLang)
  useEffect(() => setLang(defaultLang), [defaultLang])

  const [nameZh, setNameZh] = useState(poi.name.zh)
  const [nameEn, setNameEn] = useState(poi.name.en ?? '')
  const [typeIds, setTypeIds] = useState<string[]>(poi.typeIds)
  const [pendingTypes, setPendingTypes] = useState<BuiltinPoiType[]>([])
  const [iconKey, setIconKey] = useState<PoiIconKey | null>(poi.iconKey)
  const [intro, setIntro] = useState<Record<string, string>>({})
  const [code, setCode] = useState(poi.code ?? '')
  const [aliases, setAliases] = useState<string[]>(poi.aliases)
  const [aliasDraft, setAliasDraft] = useState('')
  const [status, setStatus] = useState<Poi['status']>(poi.status)
  const [busy, setBusy] = useState(false)
  const [touchedType, setTouchedType] = useState(false)
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)

  // 换点位时整组重置
  useEffect(() => {
    setNameZh(poi.name.zh)
    setNameEn(poi.name.en ?? '')
    setTypeIds(poi.typeIds)
    setPendingTypes([])
    setIconKey(poi.iconKey)
    setCode(poi.code ?? '')
    setAliases(poi.aliases)
    setStatus(poi.status)
    setIntro({})
    setTouchedType(false)
  }, [poi.id, poi.version])

  // 第一次拿到内容时把各语种的介绍灌进草稿
  useEffect(() => {
    if (!content.data || Object.keys(intro).length) return
    const next: Record<string, string> = {}
    for (const l of content.data.languages) next[l.lang] = content.data.row.cells[l.lang]?.text?.body ?? ''
    setIntro(next)
  }, [content.data, intro])

  const cell = content.data?.row.cells[lang]
  const body = intro[lang] ?? ''

  useEffect(() => {
    onDraft({ name: nameZh, body, status })
  }, [nameZh, body, status, onDraft])

  // 改名且没手动选过分类：按规则猜一个（猜不中留空）
  const guess = useMemo(() => guessBuiltinType(nameZh), [nameZh])
  useEffect(() => {
    if (touchedType || !guess) return
    const existing = types.find((t) => t.name.zh === guess.name.zh)
    if (existing) setTypeIds([existing.id])
  }, [guess, touchedType, types])

  const toggleType = (t: PoiType) => {
    setTouchedType(true)
    setTypeIds((prev) => (prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]))
  }
  const toggleBuiltin = (b: BuiltinPoiType) => {
    setTouchedType(true)
    const existing = types.find((t) => t.name.zh === b.name.zh)
    if (existing) {
      setTypeIds((prev) =>
        prev.includes(existing.id) ? prev.filter((x) => x !== existing.id) : [...prev, existing.id],
      )
      return
    }
    setPendingTypes((prev) => {
      const on = prev.some((x) => x.key === b.key)
      return on ? prev.filter((x) => x.key !== b.key) : [...prev, b]
    })
  }

  const save = async () => {
    if (!nameZh.trim()) {
      toast({ title: '先写个名称' })
      return
    }
    setBusy(true)
    try {
      // 内置类型还没建过的：现在建（带图标与内置译名）
      const ids = [...typeIds]
      for (const b of pendingTypes) {
        const created = await api.poi.createType({
          projectId,
          name: { zh: b.name.zh, en: b.name.en, ja: b.name.ja, ko: b.name.ko },
          iconKey: b.iconKey,
        })
        ids.push(created.id)
      }
      await actions.update(poi, {
        name: { zh: nameZh.trim(), ...(nameEn.trim() ? { en: nameEn.trim() } : {}) },
        typeIds: [...new Set(ids)],
        iconKey,
        code: code.trim() || null,
        aliases,
        status,
        ...(status === 'closed' ? {} : { closedReason: null }),
      })
      // 介绍（每个语种一个框）：简介与讲解稿留空，由介绍自动摘句 / 朗读
      for (const [l, text] of Object.entries(intro)) {
        const saved = content.data?.row.cells[l]?.text?.body ?? ''
        if (l !== lang && text === saved) continue
        if (l === lang && text === saved) continue
        await api.poiText.upsert({
          poiId: poi.id,
          lang: l,
          body: text,
          summary: '',
          script: '',
          ...(content.data?.row.cells[l]?.text?.version
            ? { expectedVersion: content.data.row.cells[l]?.text?.version }
            : {}),
        })
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.pois(projectId) }),
        qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) }),
        qc.invalidateQueries({ queryKey: ['content', 'poi', poi.id] }),
        qc.invalidateQueries({ queryKey: ['content'] }),
      ])
      const fresh = await api.poi.get({ id: poi.id })
      toast({ tone: 'success', title: `已保存「${nameZh.trim()}」` })
      onSaved(fresh)
    } catch (e) {
      toast({
        tone: 'danger',
        title: '没保存成功',
        description: (e as { message?: string }).message,
      })
    } finally {
      setBusy(false)
    }
  }

  const generateAudio = async () => {
    try {
      const r = await api.voice.generate({
        projectId,
        mode: 'selected',
        poiIds: [poi.id],
        langs: [lang],
      })
      if (r.outcome === 'unconfigured') {
        toast({ tone: 'danger', title: '朗读服务没有启用' })
        return
      }
      if (r.outcome === 'nothing') {
        toast({ title: '音频已经是最新的' })
        return
      }
      start(r.job)
      toast({ title: '正在生成讲解' })
    } catch (e) {
      toast({ tone: 'danger', title: '没开始生成', description: (e as Error).message })
    }
  }

  const play = () => {
    const a = audio.current
    if (!a) return
    if (!a.src) return
    if (a.paused) void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    else {
      a.pause()
      setPlaying(false)
    }
  }

  const builtinOn = (b: BuiltinPoiType) => {
    const existing = types.find((t) => t.name.zh === b.name.zh)
    return existing ? typeIds.includes(existing.id) : pendingTypes.some((x) => x.key === b.key)
  }

  const audioReady = cell?.audio.status === 'ready' || cell?.audio.status === 'locked'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <audio
        ref={audio}
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        {...(audioReady && cell?.audio.assetId ? { src: assetUrl(cell.audio.assetId) } : {})}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto pb-4 pr-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="返回点位列表"
            data-testid="zj-poi-back"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-control text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
          >
            <ArrowLeft {...smallIcon} aria-hidden />
          </button>
          <Input
            aria-label="点位名称"
            className="text-body-large font-medium"
            value={nameZh}
            onChange={(e) => setNameZh(e.target.value)}
            autoFocus
          />
        </div>

        {/* 分类：多选标签 */}
        <section className="flex flex-col gap-2" aria-label="分类">
          <div className="flex flex-wrap gap-1.5">
            <NewTypeChip projectId={projectId} label="新建分类" onCreated={(t) => toggleType(t)} />
            {BUILTIN_POI_TYPES.map((b) => (
              <TypeChip
                key={b.key}
                on={builtinOn(b)}
                onClick={() => toggleBuiltin(b)}
                testId={`zj-builtin-${b.key}`}
              >
                {b.name.zh}
              </TypeChip>
            ))}
            {types
              .filter((t) => !BUILTIN_POI_TYPES.some((b) => b.name.zh === t.name.zh))
              .map((t) => (
                <TypeChip key={t.id} on={typeIds.includes(t.id)} onClick={() => toggleType(t)}>
                  {t.name.zh}
                </TypeChip>
              ))}
          </div>
        </section>

        {/* 图标：点位图标库 */}
        <section className="flex flex-col gap-2" aria-label="图标">
          <div className="flex items-center justify-between">
            <span className="text-small text-text-secondary">图标</span>
            <button
              type="button"
              onClick={onManageIcons}
              data-testid="zj-manage-icons"
              className="inline-flex min-h-9 items-center gap-1 rounded-round px-2 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
            >
              <Settings2 {...smallIcon} aria-hidden />
              管理
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {icons.map((i) => (
              <button
                key={i.iconKey}
                type="button"
                aria-pressed={iconKey === i.iconKey}
                aria-label={i.name}
                title={i.name}
                onClick={() => setIconKey(iconKey === i.iconKey ? null : i.iconKey)}
                className={
                  iconKey === i.iconKey
                    ? 'inline-flex size-10 items-center justify-center rounded-control border border-(--zj-color-accent) bg-surface-hover'
                    : 'inline-flex size-10 items-center justify-center rounded-control border border-line-hairline transition-colors hover:bg-surface-hover'
                }
              >
                <IconGlyph name={i.iconKey} className="size-5 text-text-primary" />
              </button>
            ))}
            {POI_ICON_KEYS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={iconKey === k}
                aria-label={POI_ICON_LABELS[k]}
                title={POI_ICON_LABELS[k]}
                onClick={() => setIconKey(iconKey === k ? null : k)}
                className={
                  iconKey === k
                    ? 'inline-flex size-10 items-center justify-center rounded-control border border-(--zj-color-accent) bg-surface-hover'
                    : 'inline-flex size-10 items-center justify-center rounded-control border border-line-hairline opacity-70 transition-colors hover:bg-surface-hover hover:opacity-100'
                }
              >
                <IconGlyph name={k} className="size-5 text-text-secondary" builtin />
              </button>
            ))}
          </div>
        </section>

        {/* 介绍：唯一一个文本框 */}
        <section className="flex flex-col gap-2" aria-label="介绍">
          <div className="flex items-center justify-between gap-2">
            <span className="text-small text-text-secondary">介绍</span>
            {langs.length > 1 && (
              <span className="flex gap-1" role="group" aria-label="介绍语种">
                {langs.map((l) => (
                  <button
                    key={l.lang}
                    type="button"
                    aria-pressed={lang === l.lang}
                    onClick={() => setLang(l.lang)}
                    className={
                      lang === l.lang
                        ? 'rounded-round bg-accent-fill px-2 py-1 text-caption text-accent-on-fill'
                        : 'rounded-round px-2 py-1 text-caption text-text-secondary transition-colors hover:bg-surface-hover'
                    }
                  >
                    {l.displayName}
                  </button>
                ))}
              </span>
            )}
          </div>
          <textarea
            aria-label="介绍"
            data-testid="zj-poi-intro"
            rows={7}
            value={body}
            onChange={(e) => setIntro((prev) => ({ ...prev, [lang]: e.target.value }))}
            className="min-h-32 w-full resize-y rounded-control border border-line-hairline bg-surface-card px-3 py-2 text-body leading-relaxed text-text-primary outline-none focus-visible:border-text-primary"
          />
        </section>

        {/* 讲解音频 */}
        <section className="flex flex-col gap-2" aria-label="讲解音频">
          <span className="text-small text-text-secondary">讲解音频</span>
          <div className="flex items-center gap-2 rounded-control bg-surface-raised px-3 py-2">
            <button
              type="button"
              aria-label={playing ? '暂停讲解' : '播放讲解'}
              disabled={!audioReady}
              onClick={play}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-round border border-line-hairline bg-surface-card text-text-primary transition-colors hover:bg-surface-hover disabled:opacity-40"
            >
              {playing ? <Pause {...smallIcon} aria-hidden /> : <Play {...smallIcon} aria-hidden />}
            </button>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-small text-text-primary">
                {audioReady
                  ? `${langs.find((l) => l.lang === lang)?.displayName ?? lang} · 已生成`
                  : cell?.audio.status === 'stale'
                    ? '介绍改过，可重新生成'
                    : '还没生成'}
              </span>
              <span className="truncate text-caption text-text-muted">
                {audioReady
                  ? '按这段介绍朗读'
                  : '保存介绍后按它生成讲解'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => void generateAudio()}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-round border border-line-hairline px-2 text-small text-text-primary transition-colors hover:bg-surface-hover"
            >
              <Volume2 {...smallIcon} aria-hidden />
              {audioReady ? '重新生成' : '生成'}
            </button>
          </div>
        </section>

        {/* 照片 */}
        <section className="flex flex-col gap-2" aria-label="照片">
          <span className="text-small text-text-secondary">照片</span>
          <PoiMediaPanel projectId={projectId} poiId={poi.id} />
        </section>

        {/* 英文名 */}
        <section className="flex flex-col gap-2" aria-label="英文名">
          <span className="text-small text-text-secondary">英文名</span>
          <Input
            aria-label="英文名"
            value={nameEn}
            onChange={(e) => setNameEn(e.target.value)}
            placeholder="English name"
          />
        </section>

        {/* 更多 */}
        <details className="group rounded-control border border-line-hairline">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-small text-text-secondary">
            更多
          </summary>
          <div className="flex flex-col gap-3 px-3 pb-3">
            <label className="flex flex-col gap-1 text-small text-text-secondary">
              编号
              <Input
                aria-label="编号"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="自动生成"
                className="font-mono"
              />
            </label>
            <div className="flex flex-col gap-1">
              <span className="text-small text-text-secondary">搜索别名</span>
              <span className="flex flex-wrap gap-1">
                {aliases.map((a) => (
                  <span
                    key={a}
                    className="inline-flex items-center gap-1 rounded-round bg-surface-hover px-2 py-1 text-caption text-text-secondary"
                  >
                    {a}
                    <button
                      type="button"
                      aria-label={`删掉别名 ${a}`}
                      onClick={() => setAliases((prev) => prev.filter((x) => x !== a))}
                      className="text-text-muted hover:text-text-primary"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <Input
                  aria-label="加一个搜索别名"
                  className="h-8 w-28 text-caption"
                  placeholder="+ 别名"
                  value={aliasDraft}
                  onChange={(e) => setAliasDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    const v = aliasDraft.trim()
                    if (v && !aliases.includes(v)) setAliases((prev) => [...prev, v])
                    setAliasDraft('')
                  }}
                />
              </span>
            </div>
            <label className="flex flex-col gap-1 text-small text-text-secondary">
              显示
              <Select
                aria-label="显示状态"
                value={status}
                onValueChange={(v) => setStatus(v as Poi['status'])}
                options={[
                  { value: 'active', label: '正常' },
                  { value: 'closed', label: '临时关闭' },
                  { value: 'hidden', label: '不显示' },
                ]}
              />
            </label>
          </div>
        </details>

        <button
          type="button"
          onClick={() => {
            if (!window.confirm(`删除「${poi.name.zh}」？删除后可以撤销。`)) return
            void actions
              .remove([poi.id])
              .then(() => {
                toast({ title: '已删除点位', onUndo: () => void actions.undo() })
                onDeleted()
              })
              .catch((e: unknown) =>
                toast({ tone: 'danger', title: '没删掉', description: (e as Error).message }),
              )
          }}
          data-testid="zj-poi-delete"
          className="inline-flex min-h-11 items-center justify-center gap-1 self-start rounded-control px-3 text-small text-status-danger transition-colors hover:bg-(--zj-color-status-danger-subtle)"
        >
          <Trash2 {...smallIcon} aria-hidden />
          删除这个点位
        </button>
      </div>

      <div className="border-t border-line-hairline pt-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy}
          data-testid="zj-poi-save"
          className="zj-obj-btn w-full"
          data-variant="primary"
          data-size="md"
        >
          {busy ? '正在保存' : '保存这个点位'}
        </button>
      </div>
    </div>
  )
}

/** 小工具：图片上传按钮（起步区 / 图标库共用） */
export function UploadTile({
  label,
  accept,
  multiple,
  onFiles,
}: {
  label: string
  accept: string
  multiple?: boolean
  onFiles: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="inline-flex min-h-11 items-center gap-2 rounded-control border border-dashed border-line-strong px-4 text-small font-medium text-text-primary transition-colors hover:bg-surface-hover"
      >
        <Upload {...smallIcon} aria-hidden />
        {label}
      </button>
    </>
  )
}
