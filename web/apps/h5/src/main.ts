/**
 * 扫码带走 H5：/t/<token>。读 /v1/takeaways/<token>（公开，按 token 鉴权），显示：
 * 路线（前往 / 顺路游、用时与距离——只在路网有尺度时；简化路线图；「看底图」按需加载 MapLibre）、
 * 各站详情（多语言，缺语种按回退链并标注）、讲解音频（mp3）、离线提示。不登录、不存任何访客信息（不写 Cookie / localStorage）。
 */
import './style.css'
import type { TakeawayStop, TakeawayView } from '@zhijing/contract'
import { languageName, type Strings, strings } from './i18n.ts'
import { routeSvg } from './map-svg.ts'

const app = document.getElementById('app') as HTMLElement
const token = /^\/t\/([A-Za-z0-9_-]{16,64})\/?$/.exec(location.pathname)?.[1] ?? null
const fileUrl = (name: string) => `/v1/takeaways/${token}/files/${name}`

let view: TakeawayView | null = null
let lang = navigator.language?.startsWith('en') ? 'en' : 'zh-Hans'
let audio: HTMLAudioElement | null = null

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Array<Node | string | null | undefined | false>
) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  for (const c of children) if (c) node.append(c)
  return node
}

/** 回退链：请求语种 → 它的回退语种（逐级、防环）→ 清单回退链 → 默认语种（与 @zhijing/pack select.ts 同一规则） */
function chain(v: TakeawayView, requested: string): string[] {
  const out: string[] = []
  const add = (l: string | null | undefined) => {
    if (l && !out.includes(l)) out.push(l)
  }
  let at: string | null | undefined = requested
  const seen = new Set<string>()
  while (at && !seen.has(at)) {
    seen.add(at)
    add(at)
    at = v.languages.find((l) => l.lang === at)?.fallbackLang
  }
  for (const l of v.fallbackLanguages) add(l)
  add(v.defaultLanguage)
  return out
}

function pickText(v: TakeawayView, stop: TakeawayStop) {
  const c = chain(v, lang)
  for (const l of c) {
    const t = stop.texts.find((x) => x.lang === l && x.title.trim())
    if (t) return t
  }
  return stop.texts[0] ?? null
}

function pickAudio(v: TakeawayView, stop: TakeawayStop) {
  for (const l of chain(v, lang)) {
    const a = stop.audio.find((x) => x.lang === l)
    if (a) return a
  }
  return null
}

function projectName(v: TakeawayView) {
  for (const l of chain(v, lang)) {
    const n = v.projectNames.find((x) => x.lang === l)
    if (n) return n.text
  }
  return v.projectNames[0]?.text ?? ''
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const roundMeters = (m: number) =>
  m < 100 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 10) * 10

function offlineBanner(s: Strings) {
  return h('p', { class: 'offline', role: 'status', hidden: '' }, s.offline)
}

function syncOnline() {
  const banner = document.querySelector<HTMLElement>('.offline')
  if (banner) banner.hidden = navigator.onLine
}

/** 讲解播放条：圆形播放键（主操作色）、可拖动进度、已播 / 总长；同时只放一条 */
function player(v: TakeawayView, stop: TakeawayStop, s: Strings) {
  const a = pickAudio(v, stop)
  if (!a) return h('p', { class: 'muted' }, s.noAudio)
  const button = h('button', { class: 'play', type: 'button', 'aria-label': s.play })
  button.append(h('span', { class: 'play-icon', 'aria-hidden': 'true' }))
  const seek = h('input', {
    class: 'seek',
    type: 'range',
    min: '0',
    max: '1000',
    value: '0',
    'aria-label': s.narration,
  }) as HTMLInputElement
  const total = (a.durationMs ?? 0) / 1000
  const time = h('span', { class: 'time' }, `0:00 / ${mmss(total)}`)
  const element = new Audio()
  element.preload = 'none'
  element.src = fileUrl(a.file)
  const update = () => {
    const d = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : total
    seek.value = d > 0 ? String(Math.round((element.currentTime / d) * 1000)) : '0'
    time.textContent = `${mmss(element.currentTime)} / ${mmss(d)}`
    const playing = !element.paused
    button.classList.toggle('on', playing)
    button.setAttribute('aria-label', playing ? s.pause : s.play)
  }
  element.addEventListener('timeupdate', update)
  element.addEventListener('play', update)
  element.addEventListener('pause', update)
  element.addEventListener('ended', update)
  element.addEventListener('loadedmetadata', update)
  button.addEventListener('click', () => {
    if (element.paused) {
      if (audio && audio !== element) audio.pause()
      audio = element
      void element.play().catch(() => update())
    } else element.pause()
  })
  seek.addEventListener('input', () => {
    const d = Number.isFinite(element.duration) && element.duration > 0 ? element.duration : total
    if (d > 0) element.currentTime = (Number(seek.value) / 1000) * d
  })
  const head = h(
    'div',
    { class: 'player-head' },
    h('span', { class: 'player-title' }, s.narration),
    h('span', { class: 'muted' }, languageName(a.lang, lang)),
    time,
  )
  const note =
    a.lang !== lang
      ? h(
          'p',
          { class: 'note' },
          s.audioFallback(languageName(lang, lang), languageName(a.lang, lang)),
        )
      : null
  return h(
    'div',
    { class: 'player', 'data-testid': 'player' },
    button,
    h('div', { class: 'player-body' }, head, seek, note),
  )
}

/** 点位图片：按后台排好的顺序横向滑动，说明按语种回退链取 */
function gallery(v: TakeawayView, items: NonNullable<TakeawayStop['gallery']>, s: Strings) {
  const c = chain(v, lang)
  const captionOf = (captions: { lang: string; text: string }[]) =>
    c.map((l) => captions.find((x) => x.lang === l && x.text.trim())).find(Boolean)?.text ??
    captions.find((x) => x.text.trim())?.text ??
    null
  return h(
    'div',
    { class: 'gallery', role: 'group', 'aria-label': s.photos, 'data-testid': 'gallery' },
    ...items.map((g, i) => {
      const caption = captionOf(g.captions)
      return h(
        'figure',
        { class: 'gallery-item' },
        h('img', {
          src: fileUrl(g.file),
          alt: caption ?? '',
          loading: i === 0 ? 'eager' : 'lazy',
        }),
        caption ? h('figcaption', {}, caption) : null,
        items.length > 1
          ? h('span', { class: 'gallery-count' }, `${i + 1} / ${items.length}`)
          : null,
      )
    }),
  )
}

function stopCard(v: TakeawayView, stop: TakeawayStop, index: number, count: number, s: Strings) {
  const t = pickText(v, stop)
  const fallback = t && t.lang !== lang ? s.textFallback(languageName(lang, lang)) : null
  const body = t?.body || t?.summary
  return h(
    'article',
    { class: 'stop-card' },
    stop.gallery?.length
      ? gallery(v, stop.gallery, s)
      : stop.image
        ? h('img', { class: 'cover', src: fileUrl(stop.image), alt: '', loading: 'lazy' })
        : null,
    h(
      'div',
      { class: 'stop-head' },
      count > 1 ? h('span', { class: 'stop-badge' }, String(index + 1)) : null,
      h(
        'div',
        {},
        count > 1 ? h('p', { class: 'muted small' }, s.stop(index + 1, count)) : null,
        h('h2', {}, t?.title ?? ''),
      ),
    ),
    fallback ? h('p', { class: 'note' }, fallback) : null,
    player(v, stop, s),
    body ? h('div', { class: 'body' }, ...body.split(/\n{2,}/).map((p) => h('p', {}, p))) : null,
  )
}

function render() {
  const v = view
  if (!v) return
  const s = strings(lang)
  document.documentElement.lang = lang
  audio?.pause()
  audio = null
  const order = v.route?.order ?? v.stops.map((_, i) => i)
  const ordered = order.map((i) => v.stops[i]).filter((x): x is TakeawayStop => x !== undefined)
  const nameOf = (i: number) => {
    const st = ordered[i]
    return st ? (pickText(v, st)?.title ?? '') : ''
  }

  const langs = h(
    'div',
    { class: 'langs', role: 'group', 'aria-label': s.language },
    ...v.languages.map((l) => {
      const b = h(
        'button',
        {
          type: 'button',
          class: l.lang === lang ? 'lang on' : 'lang',
          'aria-pressed': String(l.lang === lang),
        },
        l.displayName,
      )
      b.addEventListener('click', () => {
        lang = l.lang
        render()
      })
      return b
    }),
  )
  const header = h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'brand' },
      h('span', { class: 'seal', 'aria-hidden': 'true' }),
      h('span', {}, projectName(v)),
    ),
    langs,
  )

  let routeBlock: HTMLElement | null = null
  if (v.route) {
    const r = v.route
    const title = ordered.length > 1 ? s.tour(ordered.length) : s.navTo(nameOf(0))
    const metric = r.unit === 'm' && r.meters !== null && r.seconds !== null
    const figure = metric
      ? h(
          'p',
          { class: 'figure' },
          h(
            'span',
            { class: 'minutes' },
            String(Math.max(1, Math.ceil((r.seconds as number) / 60))),
          ),
          h('span', { class: 'unit' }, s.minutes),
        )
      : null
    const sub = metric ? s.walk(roundMeters(r.meters as number)) : s.unscaled
    const mapBox = h('div', { class: 'map', 'data-testid': 'route-map' })
    mapBox.append(routeSvg(v, { start: s.start, stopName: nameOf }))
    const more = h('button', { type: 'button', class: 'secondary' }, s.showBasemap)
    more.addEventListener('click', async () => {
      more.disabled = true
      more.textContent = s.loadingBasemap
      try {
        const { showBasemap } = await import('./basemap.ts')
        mapBox.replaceChildren()
        mapBox.classList.add('live')
        showBasemap(mapBox, v, fileUrl)
        more.remove()
      } catch {
        more.disabled = false
        more.textContent = s.basemapFailed
      }
    })
    routeBlock = h(
      'section',
      { class: 'route', 'aria-label': title },
      h(
        'div',
        { class: 'route-head' },
        h('div', {}, h('h1', {}, title), h('p', { class: 'muted' }, sub)),
        figure,
      ),
      h(
        'p',
        { class: 'tags' },
        h('span', { class: 'tag' }, r.hasStairs ? s.hasStairs : s.allStepFree),
        r.accessible ? h('span', { class: 'tag' }, s.stepFreeRoute) : null,
      ),
      mapBox,
      more,
    )
  }

  const stops = h(
    'section',
    { class: 'stops' },
    ...ordered.map((st, i) => stopCard(v, st, i, ordered.length, s)),
  )
  const expires = new Date(v.expiresAt).toLocaleDateString(lang, { month: 'long', day: 'numeric' })
  const footer = h(
    'footer',
    { class: 'foot' },
    h('p', {}, s.expires(expires)),
    h('p', {}, s.privacy),
  )
  app.replaceChildren(offlineBanner(s), header, ...(routeBlock ? [routeBlock] : []), stops, footer)
  syncOnline()
}

function message(text: string, retry: boolean) {
  const s = strings(lang)
  const box = h(
    'div',
    { class: 'message' },
    h('span', { class: 'seal', 'aria-hidden': 'true' }),
    h('p', {}, text),
  )
  if (retry) {
    const b = h('button', { type: 'button', class: 'secondary' }, s.retry)
    b.addEventListener('click', () => void load())
    box.append(b)
  }
  app.replaceChildren(box)
}

async function load() {
  const s = strings(lang)
  if (!token) return message(s.notFound, false)
  app.replaceChildren(h('p', { class: 'loading muted' }, s.loading))
  let res: Response
  try {
    res = await fetch(`/v1/takeaways/${token}`, {
      headers: { accept: 'application/json' },
      credentials: 'omit',
    })
  } catch {
    return message(navigator.onLine ? s.failed : s.offlineFirst, true)
  }
  if (res.status === 404) return message(s.notFound, false)
  if (res.status === 410) return message(s.expired, false)
  if (res.status === 429) return message(s.limited, true)
  if (!res.ok) return message(s.failed, true)
  view = (await res.json()) as TakeawayView
  lang = view.languages.some((l) => l.lang === view?.lang) ? view.lang : view.defaultLanguage
  render()
}

addEventListener('online', syncOnline)
addEventListener('offline', syncOnline)
void load()
