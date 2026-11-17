/**
 * 右栏·选中一个点位：整栏变成它的编辑。从上到下就是顺序——
 * 名称 → 分类（下拉多选，可就地新建）→ 图标（图标库与内置图标）→ 介绍（只有一个框）→
 * 图片与视频 → 语音（介绍的朗读音频） →「更多」（编号、搜索别名、开放状态、英文名，默认收起）。
 * 底部只有一个主按钮「保存这个点位」；删除是按住 1 秒的危险按钮。
 *
 * 编号与别名系统自己生成（服务端：新建时按名称给编号与拼音别名，改名时跟着换），这里默认看不见。
 * 介绍：旧数据的正文 / 简介 / 讲解稿合成一段放进框里，保存这个语种时写回正文、清空另两段
 * （终端简介按正文自动摘、语音朗读正文）；没改的语种原样不动。
 */
import { useQueryClient } from '@tanstack/react-query'
import type { Poi, PoiIconKey, PoiType, ProjectPoiIcon } from '@zhijing/contract'
import { useToast } from '@zhijing/ui'
import { ArrowLeft, ChevronRight, Pause, Play, Plus, Trash2, Volume2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { Field, ObjButton } from '../../objects/components.tsx'
import { useVoiceJob } from '../content/voice-jobs.ts'
import { toUserMessage } from '../states.tsx'
import { guessBuiltinType } from './builtin-poi-types.ts'
import { CategoryPicker } from './category-picker.tsx'
import { IconGlyph } from './icon-glyph.tsx'
import { iconChoices } from './icon-library.tsx'
import { usePoiContent } from './narration-panel.tsx'
import { introChanged, mergeIntro, typeIdsOf } from './poi-categories.ts'
import { PoiMediaPanel } from './poi-media-panel.tsx'
import type { EditorActions } from './use-editor.ts'

export interface PoiDraft {
  name: string
  body: string
  lang: string
  typeIds: string[]
  iconKey: PoiIconKey | null
}

const LANG_CHIP: Record<string, string> = {
  'zh-Hans': '中文',
  'zh-Hant': '繁体',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
}

const ICONS_FOLDED = 14

function fmt(ms: number | null | undefined) {
  if (!ms || ms < 0) return '0:00'
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function PoiEditPane({
  projectId,
  poi,
  types,
  icons,
  actions,
  canEdit,
  fresh,
  onBack,
  onDeleted,
  onDraft,
}: {
  projectId: string
  poi: Poi
  types: readonly PoiType[]
  icons: readonly ProjectPoiIcon[]
  actions: EditorActions
  canEdit: boolean
  /** 刚在地图上点下的：名称框选中「新点位」方便直接改 */
  fresh?: boolean
  onBack: () => void
  onDeleted: () => void
  onDraft: (draft: PoiDraft) => void
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const content = usePoiContent(poi.id)
  const voice = useVoiceJob(projectId, poi.id)
  const langs = useMemo(
    () => content.data?.languages.filter((l) => l.enabled) ?? [],
    [content.data?.languages],
  )
  const defaultLang = langs.find((l) => l.isDefault)?.lang ?? langs[0]?.lang ?? 'zh-Hans'
  const [lang, setLang] = useState<string | null>(null)
  const curLang = lang ?? defaultLang

  const [name, setName] = useState(poi.name.zh)
  const [nameEn, setNameEn] = useState(poi.name.en ?? '')
  const [typeIds, setTypeIds] = useState<string[]>(() => typeIdsOf(poi))
  const [iconKey, setIconKey] = useState<PoiIconKey | null>(poi.iconKey)
  const [intro, setIntro] = useState<Record<string, string> | null>(null)
  const [code, setCode] = useState(poi.code ?? '')
  const [aliases, setAliases] = useState<string[]>(poi.aliases)
  const [aliasDraft, setAliasDraft] = useState('')
  const [status, setStatus] = useState<Poi['status']>(poi.status)
  const [touchedType, setTouchedType] = useState(typeIdsOf(poi).length > 0)
  const [allIcons, setAllIcons] = useState(false)
  const [busy, setBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  // 第一次拿到内容：各语种的正文 / 简介 / 讲解稿合成一个介绍
  useEffect(() => {
    if (!content.data || intro) return
    const next: Record<string, string> = {}
    for (const l of content.data.languages)
      next[l.lang] = mergeIntro(content.data.row.cells[l.lang]?.text ?? {})
    setIntro(next)
  }, [content.data, intro])

  useEffect(() => {
    if (!fresh) return
    const el = nameRef.current
    if (!el) return
    el.focus()
    el.select()
  }, [fresh])

  // 改名时按名字猜分类（只在还没人选过分类时）：猜中的就是本项目里同名的分类
  useEffect(() => {
    if (touchedType) return
    const guess = guessBuiltinType(name)
    if (!guess) return
    const hit = types.find((t) => t.name.zh === guess.name.zh)
    if (hit) setTypeIds([hit.id])
  }, [name, touchedType, types])

  const body = intro?.[curLang] ?? ''
  useEffect(() => {
    onDraft({ name, body, lang: curLang, typeIds, iconKey })
  }, [name, body, curLang, typeIds, iconKey, onDraft])

  const choices = useMemo(() => iconChoices(icons), [icons])
  const shownIcons = allIcons ? choices : choices.slice(0, ICONS_FOLDED)

  const cell = content.data?.row.cells[curLang]
  const audioReady = cell?.audio.status === 'ready' || cell?.audio.status === 'locked'
  const audioUrl = audioReady && cell?.audio.assetId ? assetUrl(cell.audio.assetId) : null

  const save = async () => {
    if (!name.trim()) {
      nameRef.current?.focus()
      return
    }
    setBusy(true)
    try {
      await actions.update(poi, {
        name: { zh: name.trim(), ...(nameEn.trim() ? { en: nameEn.trim() } : {}) },
        typeIds,
        iconKey,
        ...(code.trim() !== (poi.code ?? '') ? { code: code.trim() || null } : {}),
        aliases,
        status,
        ...(status === 'closed' ? {} : { closedReason: null }),
      })
      for (const [l, text] of Object.entries(intro ?? {})) {
        const saved = content.data?.row.cells[l]?.text ?? undefined
        if (!introChanged(text, saved ?? undefined)) continue
        await api.poiText.upsert({
          poiId: poi.id,
          lang: l,
          body: text.trim(),
          summary: '',
          script: '',
          ...(saved?.version !== undefined ? { expectedVersion: saved.version } : {}),
        })
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.pois(projectId) }),
        qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) }),
        qc.invalidateQueries({ queryKey: ['content'] }),
      ])
      toast({ tone: 'success', title: `已保存「${name.trim()}」` })
    } catch (e) {
      toast({ tone: 'danger', title: '没保存成功', description: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    try {
      await actions.remove([poi.id])
      onDeleted()
      toast({ title: `已删除「${poi.name.zh}」`, onUndo: () => void actions.undo() })
    } catch (e) {
      toast({ tone: 'danger', title: '没删掉', description: toUserMessage(e) })
    }
  }

  const generate = async () => {
    try {
      const r = await api.voice.generate({
        projectId,
        mode: 'selected',
        poiIds: [poi.id],
        langs: [curLang],
      })
      if (r.outcome === 'unconfigured') {
        toast({ tone: 'danger', title: '朗读服务没有启用' })
        return
      }
      if (r.outcome === 'nothing') {
        toast({ title: '语音已经是最新的' })
        return
      }
      voice.start(r.job)
    } catch (e) {
      toast({ tone: 'danger', title: '语音没开始生成', description: toUserMessage(e) })
    }
  }

  const addAlias = () => {
    const a = aliasDraft.trim()
    if (!a) return
    if (!aliases.includes(a)) setAliases([...aliases, a])
    setAliasDraft('')
  }

  return (
    <>
      <div className="zj-sp-side__head">
        <div className="zj-sp-title">
          <button
            type="button"
            className="zj-sp-tool"
            aria-label="回到点位列表"
            data-testid="zj-poi-back"
            onClick={onBack}
          >
            <ArrowLeft aria-hidden />
          </button>
          <Field
            ref={nameRef}
            label="名称"
            className="zj-sp-name"
            value={name}
            maxLength={60}
            disabled={!canEdit}
            data-testid="zj-poi-name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save()
            }}
          />
        </div>
      </div>
      <div className="zj-sp-side__scroll" data-testid="zj-poi-editor">
        <section className="zj-sp-sec" aria-label="分类">
          <span className="zj-sp-sec__label">
            <span>分类</span>
          </span>
          <CategoryPicker
            projectId={projectId}
            types={types}
            value={typeIds}
            canCreate={canEdit}
            onChange={(ids) => {
              setTouchedType(true)
              setTypeIds(ids)
            }}
          />
        </section>

        <section className="zj-sp-sec" aria-label="图标">
          <span className="zj-sp-sec__label">
            <span>图标</span>
          </span>
          {/* biome-ignore lint/a11y/useSemanticElements: 一排分段按钮，fieldset 的默认边框与 legend 会打乱排版 */}
          <div role="group" className="zj-sp-icons" aria-label="图标" data-testid="zj-poi-icons">
            {shownIcons.map((c) => (
              <button
                key={c.key}
                type="button"
                className="zj-sp-icon"
                aria-label={c.name}
                title={c.name}
                aria-pressed={iconKey === c.key}
                disabled={!canEdit}
                onClick={() => setIconKey(iconKey === c.key ? null : c.key)}
              >
                <IconGlyph name={c.key} className="zj-sp-glyph" />
              </button>
            ))}
            {choices.length > ICONS_FOLDED && (
              <button
                type="button"
                className="zj-sp-icon"
                aria-label={allIcons ? '收起图标' : '全部图标'}
                aria-expanded={allIcons}
                onClick={() => setAllIcons(!allIcons)}
              >
                {allIcons ? (
                  <X className="size-4" aria-hidden />
                ) : (
                  <span className="zj-sp-count">+{choices.length - ICONS_FOLDED}</span>
                )}
              </button>
            )}
          </div>
        </section>

        <section className="zj-sp-sec" aria-label="介绍">
          <span className="zj-sp-sec__label">
            <span>介绍</span>
            {langs.length > 1 && (
              // biome-ignore lint/a11y/useSemanticElements: 一排分段按钮，fieldset 的默认边框与 legend 会打乱排版
              <span role="group" className="zj-sp-seg" aria-label="语种">
                {langs.map((l) => (
                  <button
                    key={l.lang}
                    type="button"
                    aria-pressed={l.lang === curLang}
                    onClick={() => setLang(l.lang)}
                  >
                    {LANG_CHIP[l.lang] ?? l.displayName}
                  </button>
                ))}
              </span>
            )}
          </span>
          <textarea
            className="zj-sp-text"
            aria-label="介绍"
            data-testid="zj-poi-intro"
            data-filled={body ? '' : undefined}
            disabled={!canEdit || !intro}
            value={body}
            onChange={(e) => setIntro({ ...(intro ?? {}), [curLang]: e.target.value })}
          />
        </section>

        <section className="zj-sp-sec" aria-label="图片与视频">
          <span className="zj-sp-sec__label">
            <span>图片与视频</span>
          </span>
          <PoiMediaPanel projectId={projectId} poiId={poi.id} compact />
        </section>

        <section className="zj-sp-sec" aria-label="语音">
          <span className="zj-sp-sec__label">
            <span>语音</span>
          </span>
          <AudioRow
            url={audioUrl}
            durationMs={cell?.audio.durationMs ?? null}
            running={voice.running}
            canGenerate={canEdit && Boolean(body.trim())}
            stale={cell?.audio.status === 'stale'}
            onGenerate={() => void generate()}
          />
        </section>

        <details className="zj-sp-more" data-testid="zj-poi-more">
          <summary>
            <ChevronRight aria-hidden />
            更多
          </summary>
          <div className="zj-sp-more__body">
            <section className="zj-sp-sec" aria-label="状态">
              <span className="zj-sp-sec__label">
                <span>状态</span>
              </span>
              {/* biome-ignore lint/a11y/useSemanticElements: 一排分段按钮，fieldset 的默认边框与 legend 会打乱排版 */}
              <span role="group" className="zj-sp-seg" aria-label="状态">
                {(
                  [
                    ['active', '开放'],
                    ['closed', '临时关闭'],
                    ['hidden', '不显示'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={status === v}
                    disabled={!canEdit}
                    onClick={() => setStatus(v)}
                  >
                    {label}
                  </button>
                ))}
              </span>
            </section>
            <section className="zj-sp-sec" aria-label="英文名">
              <span className="zj-sp-sec__label">
                <span>英文名</span>
              </span>
              <Field
                label="英文名"
                value={nameEn}
                maxLength={120}
                disabled={!canEdit}
                onChange={(e) => setNameEn(e.target.value)}
              />
            </section>
            <section className="zj-sp-sec" aria-label="编号">
              <span className="zj-sp-sec__label">
                <span>编号</span>
              </span>
              <Field
                label="编号"
                value={code}
                maxLength={24}
                disabled={!canEdit}
                data-testid="zj-poi-code"
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </section>
            <section className="zj-sp-sec" aria-label="搜索别名">
              <span className="zj-sp-sec__label">
                <span>搜索别名</span>
              </span>
              <div className="zj-sp-chips" data-testid="zj-poi-aliases">
                {aliases.map((a) => (
                  <span key={a} className="zj-sp-tag">
                    {a}
                    {canEdit && (
                      <button
                        type="button"
                        aria-label={`去掉别名 ${a}`}
                        onClick={() => setAliases(aliases.filter((x) => x !== a))}
                      >
                        <X aria-hidden />
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {canEdit && (
                <Field
                  label="加一个别名"
                  icon={<Plus className="size-4" aria-hidden />}
                  placeholder="加别名"
                  value={aliasDraft}
                  maxLength={60}
                  onChange={(e) => setAliasDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addAlias()
                    }
                  }}
                  onBlur={addAlias}
                />
              )}
            </section>
          </div>
        </details>
      </div>
      {canEdit && (
        <div className="zj-sp-side__foot">
          <ObjButton
            variant="danger"
            ariaLabel="按住删除这个点位"
            title="按住删除"
            data-testid="zj-poi-delete"
            onPress={() => void remove()}
          >
            <Trash2 className="size-4" aria-hidden />
          </ObjButton>
          <ObjButton
            variant="primary"
            loading={busy}
            data-testid="zj-poi-save"
            onPress={() => void save()}
          >
            保存这个点位
          </ObjButton>
        </div>
      )}
    </>
  )
}

function AudioRow({
  url,
  durationMs,
  running,
  canGenerate,
  stale,
  onGenerate,
}: {
  url: string | null
  durationMs: number | null
  running: boolean
  canGenerate: boolean
  stale: boolean
  onGenerate: () => void
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const total = durationMs ?? 0
  return (
    <div className="zj-sp-audio" data-testid="zj-poi-audio">
      <audio
        ref={audio}
        preload="none"
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime * 1000)}
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        {...(url ? { src: url } : {})}
      />
      <button
        type="button"
        className="zj-sp-audio__play"
        aria-label={playing ? '暂停语音' : '播放语音'}
        disabled={!url}
        onClick={() => {
          const a = audio.current
          if (!a) return
          if (a.paused) void a.play().catch(() => setPlaying(false))
          else a.pause()
        }}
      >
        {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
      </button>
      <span className="zj-sp-audio__bar" aria-hidden>
        <span style={{ transform: `scaleX(${total ? Math.min(1, at / total) : 0})` }} />
      </span>
      <span className="zj-sp-audio__time">{fmt(total)}</span>
      {(!url || stale) && (
        <ObjButton
          size="sm"
          variant="secondary"
          disabled={!canGenerate || running}
          loading={running}
          onPress={onGenerate}
        >
          <Volume2 className="size-4" aria-hidden />
          {url ? '重新生成' : '生成'}
        </ObjButton>
      )}
    </div>
  )
}
