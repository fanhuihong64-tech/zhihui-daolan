/**
 * 终端详情页的可见部分（从 terminal.tsx 抽出，版式与行为原样）：
 * 图集/视频轮播、讲解音频播放条、标题、方位距离、简介、正文、开放时间。
 *
 * 抽出的目的：设备预览页仍由 terminal.tsx 的 DetailPanel 用它（内容包模型换算成 props），
 * 空间编辑器的侧栏预览用同一套组件渲染「未保存的草稿」——两处长得一样，编辑器里看到的就是终端上的样子。
 */
import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { languageName, type TermStrings } from './strings.ts'
import { ic, Press } from './ui-parts.tsx'
import '../customize/terminal-preview.css'
import './device-preview.css'

export interface PoiDetailMediaItem {
  kind: 'image' | 'video'
  url: string
  poster: string | null
}

export interface PoiDetailViewProps {
  /** 每个终端设计单位多少 CSS 像素 */
  u: number
  /** 当前界面语种 */
  lang: string
  t: TermStrings
  title: { text: string; lang: string }
  /** 方位 · 距离这类小字 */
  sub: string[]
  audio: { url: string; lang: string; fallbackFrom: string | null } | null
  summary: { text: string } | null
  body: { text: string } | null
  hours: { text: string } | null
  media: PoiDetailMediaItem[]
  carouselMs: number
}

function Media({
  media,
  u,
  carouselMs,
}: {
  media: PoiDetailMediaItem[]
  u: number
  carouselMs: number
}) {
  const [i, setI] = useState(0)
  useEffect(() => setI(0), [media.length])
  useEffect(() => {
    if (media.length < 2) return
    const timer = setInterval(() => setI((x) => (x + 1) % media.length), carouselMs)
    return () => clearInterval(timer)
  }, [media.length, carouselMs])
  const cur = media[i % Math.max(1, media.length)]
  if (!cur) return null
  return (
    <div className="zj-dp-cover" style={{ height: 360 * u }} data-hit="点位图片">
      {cur.kind === 'image' ? (
        <img src={cur.url} alt="" />
      ) : (
        <video src={cur.url} poster={cur.poster ?? undefined} muted autoPlay loop playsInline />
      )}
      {media.length > 1 && (
        <div className="zj-dp-dots" aria-hidden>
          {media.map((it, k) => (
            <i key={`${it.url}-${k}`} data-on={k === i % media.length} />
          ))}
        </div>
      )}
    </div>
  )
}

function Narration({
  url,
  lang,
  fallbackFrom,
  t,
  u,
  uiLang,
}: {
  url: string
  lang: string
  fallbackFrom: string | null
  t: TermStrings
  u: number
  uiLang: string
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState({ at: 0, dur: 0 })
  useEffect(() => {
    setPlaying(false)
    setPos({ at: 0, dur: 0 })
  }, [url])
  const mmss = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
  return (
    <div className="zj-dp-narr" data-testid="term-narration">
      {/* biome-ignore lint/a11y/useMediaCaption: 讲解音频的文字就是下方正文 */}
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) =>
          setPos({ at: e.currentTarget.currentTime, dur: e.currentTarget.duration || 0 })
        }
        onLoadedMetadata={(e) => setPos({ at: 0, dur: e.currentTarget.duration || 0 })}
      />
      <Press
        hit={playing ? '暂停讲解' : '播放讲解'}
        label={playing ? t.pause : t.play}
        className="zj-dp-play"
        onClick={() => {
          const a = audio.current
          if (!a) return
          if (a.paused) void a.play().catch(() => {})
          else a.pause()
        }}
      >
        {playing ? <Pause {...ic(40, u)} /> : <Play {...ic(40, u)} />}
      </Press>
      <div className="zj-dp-narr-text">
        <b>
          {t.narration} · {languageName(lang, uiLang)}
        </b>
        <div className="zj-dp-progress" aria-hidden>
          <i style={{ width: pos.dur ? `${(pos.at / pos.dur) * 100}%` : 0 }} />
        </div>
        <span>
          {fallbackFrom
            ? t.narrationFallback(languageName(fallbackFrom, uiLang), languageName(lang, uiLang))
            : `${mmss(pos.at)} / ${mmss(pos.dur)}`}
        </span>
      </div>
    </div>
  )
}

/** 详情页的滚动区内容（与终端 DetailPanel 中 `.zj-dp-scroll` 里的顺序一致） */
export function PoiDetailBody({
  u,
  lang,
  t,
  title,
  sub,
  audio,
  summary,
  body,
  hours,
  media,
  carouselMs,
}: PoiDetailViewProps) {
  return (
    <div className="zj-dp-scroll">
      <Media media={media} u={u} carouselMs={carouselMs} />
      <h2 className="zj-dp-title">{title.text}</h2>
      {title.lang !== lang && (
        <p className="zj-dp-muted">{t.missingLang(languageName(lang, lang))}</p>
      )}
      {sub.length > 0 && <p className="zj-dp-sub">{sub.join(' · ')}</p>}
      {audio && (
        <Narration
          url={audio.url}
          lang={audio.lang}
          fallbackFrom={audio.fallbackFrom}
          t={t}
          u={u}
          uiLang={lang}
        />
      )}
      {summary && <p className="zj-dp-summary">{summary.text}</p>}
      {body && <p className="zj-dp-text">{body.text}</p>}
      <div className="zj-dp-hours">
        <span>{t.openHours}</span>
        <b className={hours ? undefined : 'zj-dp-muted'}>{hours?.text ?? t.openHoursMissing}</b>
      </div>
    </div>
  )
}
