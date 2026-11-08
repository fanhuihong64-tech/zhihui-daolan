import type { Phrase, PhraseAudioState, Phrasebook, PhraseCategory } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { cx, IconButton, icon } from '@zhijing/ui'
import { CircleAlert, Clock, Pause, Play, RefreshCw, Volume2, VolumeX } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { assetUrl } from '../../api/client.ts'

export const phrasebookKey = (projectId: string) => ['phrasebook', projectId] as const

/** 短语音频状态：图标 + 文字，不只靠颜色（与讲解语音的状态写法一致） */
export const PHRASE_AUDIO_META: Record<
  PhraseAudioState,
  { label: string; tone: string; icon: ReactNode }
> = {
  ready: { label: '可播放', tone: 'text-text-secondary', icon: <Volume2 {...icon} aria-hidden /> },
  stale: {
    label: '文字已变，音频过期',
    tone: 'text-status-warning',
    icon: <RefreshCw {...icon} aria-hidden />,
  },
  none: { label: '未生成', tone: 'text-text-muted', icon: <VolumeX {...icon} aria-hidden /> },
  pending: { label: '排队中', tone: 'text-status-info', icon: <Clock {...icon} aria-hidden /> },
  failed: {
    label: '生成失败',
    tone: 'text-status-danger',
    icon: <CircleAlert {...icon} aria-hidden />,
  },
}

export function AudioState({ state, compact }: { state: PhraseAudioState; compact?: boolean }) {
  const meta = PHRASE_AUDIO_META[state]
  return (
    <span
      className={cx('inline-flex shrink-0 items-center gap-1 text-caption', meta.tone)}
      title={meta.label}
    >
      {meta.icon}
      {compact ? <span className="sr-only">{meta.label}</span> : meta.label}
    </span>
  )
}

/** 分类在默认语种下的名字；没写就退到中文、英文、键 */
export function categoryName(c: PhraseCategory, defaultLang: string) {
  return c.names[defaultLang] || c.names['zh-Hans'] || c.names.en || c.key
}

/** 短语的标题：默认语种文字；没有时用意图键 */
export function phraseTitle(p: Phrase, defaultLang: string) {
  return p.texts.find((t) => t.lang === defaultLang)?.text || p.intent
}

/** 还要生成的格子：未生成、过期、失败（只算启用短语、启用语种、有文字的格子） */
export function audioTodo(book: Phrasebook) {
  return book.audio.none + book.audio.stale + book.audio.failed
}

export function langShort(lang: string) {
  return languageLabel(lang)
}

/**
 * 试听：整页共用一个 <audio>，同一时刻只放一条；再点同一条是暂停。
 * 后台试听放 mp3（浏览器兼容最好），没有 mp3 时放 Ogg Opus。
 */
export function usePreview() {
  const ref = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  useEffect(() => {
    const el = new Audio()
    el.preload = 'none'
    const stop = () => setPlaying(null)
    el.addEventListener('ended', stop)
    el.addEventListener('pause', stop)
    el.addEventListener('error', stop)
    ref.current = el
    return () => {
      el.pause()
      el.removeAttribute('src')
      ref.current = null
    }
  }, [])
  const toggle = useCallback(
    (key: string, assetId: string) => {
      const el = ref.current
      if (!el) return
      if (playing === key) {
        el.pause()
        return
      }
      el.src = assetUrl(assetId)
      setPlaying(key)
      void el.play().catch(() => setPlaying(null))
    },
    [playing],
  )
  return { playing, toggle }
}

export type Preview = ReturnType<typeof usePreview>

/** 一条短语一种语言的试听按钮；没有可播放的音频时不可点，并说明原因 */
export function PreviewButton({
  preview,
  phrase,
  lang,
}: {
  preview: Preview
  phrase: Phrase
  lang: string
}) {
  const t = phrase.texts.find((x) => x.lang === lang)
  const asset = t?.audio.mp3AssetId ?? t?.audio.opusAssetId ?? null
  const key = `${phrase.id}:${lang}`
  const on = preview.playing === key
  const playable = Boolean(asset) && (t?.audio.state === 'ready' || t?.audio.state === 'stale')
  return (
    <IconButton
      size="sm"
      variant="ghost"
      label={
        playable
          ? `${on ? '暂停' : '试听'}${langShort(lang)}`
          : `${langShort(lang)}还没有可播放的音频`
      }
      aria-pressed={on}
      disabled={!playable}
      onClick={(e) => {
        e.stopPropagation()
        if (asset) preview.toggle(key, asset)
      }}
    >
      {on ? <Pause {...icon} aria-hidden /> : <Play {...icon} aria-hidden />}
    </IconButton>
  )
}
