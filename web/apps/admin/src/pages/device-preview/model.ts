/**
 * 终端网页预览的内容模型：照抄安卓 core/content/GuideContent.kt 与 guide/GuideState.kt 的读法与规则，
 * 规则本身尽量直接用 @zhijing/pack/runtime（语种回退、讲解选择、定制运行规则、寻路），两端读同一份内容包。
 *
 * 其他分支会往内容包里加可选字段（设备层预计算路线、点位媒体轮播、待机播放与 Logo）：这里按它们的字段形状读，有就用，没有就跳过，
 * 不依赖那些分支先合入（字段形状照 feat/customize-v2 的 PackageStandby / PackageBrand）。
 */
import type {
  DevicePreviewContent,
  PackageCategory,
  PackageMediaRef,
  PackageNotice,
  PackagePoi,
  PackageTerminalConfig,
  PackageText,
} from '@zhijing/contract'
import type { RouteEndpoint, RoutePlan } from '@zhijing/core'
import {
  homeNotices as pickHomeNotices,
  standbyNotice as pickStandbyNotice,
  selectNotices,
} from '@zhijing/core'
import {
  languageChain,
  pickAudio,
  pickTerminal,
  planPackageRoute,
  routeGraphOf,
  type TerminalRuntime,
  terminalRuntime,
} from '@zhijing/pack/runtime'

export interface Localized {
  text: string
  lang: string
}

export interface SearchHit {
  poi: PackagePoi
  title: Localized
  /** 标题里要高亮的 [起, 止]（含），可为空 */
  highlight: [number, number] | null
  score: number
}

export interface Nearby {
  poi: PackagePoi
  pixels: number
  meters: number | null
}

export type RouteChoice = 'recommended' | 'step_free' | 'shortest'

export interface RouteStep {
  kind: 'start' | 'left' | 'right' | 'arrive'
  leg: number
  px: number
  meters: number | null
}

export interface NavResult {
  plan: RoutePlan
  steps: RouteStep[]
  /** 路线计算耗时（毫秒） */
  ms: number
  /** 起点：设备位挂在路网上 / 最近节点 / 没接上 */
  start: RouteEndpoint | null
  /** 用了设备层预计算的路线（feat/route-engine 合入后才有） */
  precomputed: boolean
}

/** 转角超过这个度数才算一次转向（照抄 RouteSteps.TURN_DEGREES） */
const TURN_DEGREES = 35
/** 屏保亮点最多几个（GuideContent.HIGHLIGHT_MAX） */
const HIGHLIGHT_MAX = 12

interface LogoLike {
  file?: string
  topbarFile?: string
  screensaverFile?: string
}
interface BrandLike {
  logos?: {
    horizontalLight?: LogoLike | null
    horizontalDark?: LogoLike | null
    squareLight?: LogoLike | null
    squareDark?: LogoLike | null
  }
  welcome?: PackageText[]
}
interface StandbyItemLike {
  kind: 'image' | 'video' | 'poi'
  poiId?: string | null
  file?: string | null
  posterFile?: string | null
  durationMs?: number | null
}
interface StandbyLike {
  idleSeconds?: number
  caption?: string
  items?: StandbyItemLike[]
  periods?: { from: string; to: string; weekdays?: number[]; items: StandbyItemLike[] }[]
}

export type StandbyEntry =
  | { kind: 'image' | 'video'; url: string; poster: string | null; ms: number }
  | { kind: 'poi'; poi: PackagePoi; ms: number }

export interface StandbyNow {
  /** 无人操作多少秒后进入待机（从最后一次触摸算起）；null = 按闲置设置 */
  idleSeconds: number | null
  /** 命中的时段（如 18:00–22:00）；null = 默认列表 */
  periodLabel: string | null
  items: StandbyEntry[]
}

const hhmmToMinutes = (v: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** 项目时区下的「当天第几分钟」与星期（1 = 周一 … 7 = 周日） */
export function zonedClock(
  epochMs: number,
  timeZone: string,
): { minutes: number; weekday: number } {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    }).formatToParts(new Date(epochMs))
  } catch {
    const d = new Date(epochMs)
    return { minutes: d.getHours() * 60 + d.getMinutes(), weekday: d.getDay() || 7 }
  }
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? ''
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1
  return { minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday: wd || 7 }
}

export const normalizeQuery = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

export class GuideModel {
  readonly manifest: DevicePreviewContent['manifest']
  readonly space: DevicePreviewContent['spaces']['spaces'][number]
  readonly basemap: DevicePreviewContent['spaces']['spaces'][number]['basemap']
  readonly pois: PackagePoi[]
  readonly device: DevicePreviewContent['device']
  readonly terminal: PackageTerminalConfig
  readonly runtime: TerminalRuntime
  readonly categories: PackageCategory[]
  readonly languages: string[]
  readonly defaultLanguage: string
  readonly uiDefaultLanguage: string
  readonly here: { x: number; y: number } | null
  /** 屏幕朝向（度，顺时针，0 = 底图上方）；只用于说明，地图不旋转 */
  readonly headingDeg: number | null
  readonly routes: DevicePreviewContent['routes']
  readonly hasRoutes: boolean
  readonly routeMetric: boolean
  /** v1.5：这个设备位的公告（设备层里已按设备位预过滤；没有设备层时为空） */
  readonly notices: PackageNotice[]

  readonly content: DevicePreviewContent
  readonly filesBase: string
  /** 项目自定义点位图标：图标位 → 原件地址（限时签名）；没上传时为空，用内置墨白线性图标 */
  readonly customIcons: ReadonlyMap<string, string>

  constructor(content: DevicePreviewContent, filesBase: string) {
    this.content = content
    this.filesBase = filesBase
    this.customIcons = new Map(
      (content.icons ?? []).flatMap((i) => {
        const url = this.fileUrl(i.file)
        return url ? [[i.iconKey, url] as const] : []
      }),
    )
    this.manifest = content.manifest
    const space = content.spaces.spaces[0]
    if (!space) throw new Error('内容包里没有空间')
    this.space = space
    this.basemap = space.basemap
    this.pois = content.pois.filter((p) => p.spaceId === space.id)
    this.device = content.device
    this.terminal = pickTerminal(content.manifest, content.device)
    this.runtime = terminalRuntime(this.terminal, {
      languages: content.manifest.languages,
      defaultLanguage: content.manifest.defaultLanguage,
    })
    this.categories = this.terminal.categories
    this.languages = this.runtime.languages.enabled
    this.defaultLanguage = content.manifest.defaultLanguage
    this.uiDefaultLanguage = this.runtime.languages.default
    const d = content.device
    this.here =
      d && typeof d.hereX === 'number' && typeof d.hereY === 'number'
        ? !d.hereSpaceId || d.hereSpaceId === space.id
          ? { x: d.hereX, y: d.hereY }
          : null
        : null
    this.headingDeg = d?.headingDeg ?? null
    this.routes = content.routes
    this.notices = content.device?.notices ?? []
    const graph = content.routes ? routeGraphOf(content.routes, space.id).graph : null
    this.hasRoutes = !!graph && graph.edges.length > 0
    this.routeMetric =
      !!graph && graph.edges.length > 0 && graph.edges.every((e) => e.lengthM != null)
  }

  fileUrl(path: string | null | undefined): string | null {
    if (!path) return null
    return `${this.filesBase}${path.replace(/^blobs\//, '')}`
  }

  chain(lang: string): string[] {
    return languageChain(this.manifest, lang)
  }

  pick(texts: readonly PackageText[], lang: string): Localized | null {
    for (const l of this.chain(lang)) {
      const t = texts.find((x) => x.lang === l && x.text.trim())
      if (t) return { text: t.text, lang: t.lang }
    }
    const any = texts.find((x) => x.text.trim())
    return any ? { text: any.text, lang: any.lang } : null
  }

  title(poi: PackagePoi, lang: string): Localized {
    for (const l of this.chain(lang)) {
      const t = poi.texts.find((x) => x.lang === l && x.title.trim())
      if (t) return { text: t.title, lang: t.lang }
    }
    const any = poi.texts.find((x) => x.title.trim())
    return any ? { text: any.title, lang: any.lang } : { text: poi.code ?? '', lang }
  }

  #field(poi: PackagePoi, lang: string, key: 'summary' | 'body' | 'script'): Localized | null {
    for (const l of this.chain(lang)) {
      const t = poi.texts.find((x) => x.lang === l && x[key]?.trim())
      if (t) return { text: t[key] as string, lang: t.lang }
    }
    return null
  }
  summary = (poi: PackagePoi, lang: string) => this.#field(poi, lang, 'summary')
  body = (poi: PackagePoi, lang: string) => this.#field(poi, lang, 'body')

  projectName(lang: string): string {
    return this.pick(this.manifest.projectNames, lang)?.text ?? ''
  }

  /**
   * 当前生效的公告（与安卓终端同一套规则，@zhijing/core selectNotices 对拍）：
   * 重要在前、同级按生效时间新的在前；首页最多 3 条，屏保只取最新 1 条重要。
   * 终端时钟早于内容包生成时间时按生成时间判断（clockSkew），公告不整体消失。
   */
  homeNotices(nowMs: number, lang: string) {
    const selection = selectNotices(this.notices, nowMs, Date.parse(this.manifest.generatedAt))
    return pickHomeNotices(selection).map((notice) => ({
      notice,
      title: this.pick(notice.titles, lang),
      body: this.pick(notice.bodies, lang),
    }))
  }

  standbyNotice(nowMs: number, lang: string) {
    const selection = selectNotices(this.notices, nowMs, Date.parse(this.manifest.generatedAt))
    const notice = pickStandbyNotice(selection)
    return notice
      ? { notice, title: this.pick(notice.titles, lang), body: this.pick(notice.bodies, lang) }
      : null
  }

  categoryOf(poi: PackagePoi): PackageCategory | null {
    return this.categories.find((c) => c.poiIconKeys.includes(poi.iconKey)) ?? null
  }

  inCategory(poi: PackagePoi, key: string | null): boolean {
    return key === null || this.categoryOf(poi)?.key === key
  }

  countIn(key: string): number {
    return this.pois.filter((p) => this.categoryOf(p)?.key === key).length
  }

  /** 每像素米数：只有配准过的底图才有，没有就不显示距离（不编数据） */
  metersBetween(x1: number, y1: number, x2: number, y2: number): number | null {
    const g = this.space.georef
    return g ? Math.hypot(x2 - x1, y2 - y1) * g.metersPerPixel : null
  }

  /** 附近：按离「您在这里」的底图直线距离排序；没设定「您在这里」时按底图中心 */
  nearby(categoryKey: string | null = null): Nearby[] {
    const h = this.here ?? { x: this.basemap.width / 2, y: this.basemap.height / 2 }
    return this.pois
      .filter((p) => this.inCategory(p, categoryKey))
      .map((p) => ({
        poi: p,
        pixels: Math.hypot(p.x - h.x, p.y - h.y),
        meters: this.metersBetween(h.x, h.y, p.x, p.y),
      }))
      .sort((a, b) => a.pixels - b.pixels)
  }

  /** 地图上相对「您在这里」的方位（底图方向，8 向，0 = 上，顺时针） */
  mapDirection(poi: PackagePoi): number | null {
    if (!this.here) return null
    const dx = poi.x - this.here.x
    const dy = poi.y - this.here.y
    if (Math.hypot(dx, dy) < 1) return null
    const angle = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
    return Math.floor((angle + 22.5) / 45) % 8
  }

  /**
   * 本地搜索：名称（任一语种）、别名、打包时生成的全拼与首字母（searchKeys）。
   * 排序：标题前缀 > 标题包含 > 其他名称包含 > 检索键前缀 > 检索键包含，同分按标题长短。
   */
  search(query: string, lang: string, categoryKey: string | null = null): SearchHit[] {
    const q = normalizeQuery(query)
    if (!q) return []
    const hits: SearchHit[] = []
    for (const poi of this.pois) {
      if (!this.inCategory(poi, categoryKey)) continue
      const title = this.title(poi, lang)
      const names = [...poi.texts.map((t) => t.title), ...poi.aliases]
      const nt = normalizeQuery(title.text)
      let score: number
      if (nt.startsWith(q)) score = 0
      else if (nt.includes(q)) score = 1
      else if (names.some((n) => normalizeQuery(n).includes(q))) score = 2
      else if (poi.searchKeys.some((k) => k.startsWith(q))) score = 3
      else if (poi.searchKeys.some((k) => k.includes(q))) score = 4
      else continue
      hits.push({ poi, title, highlight: highlightRange(title.text, q, poi.searchKeys), score })
    }
    return hits.sort((a, b) => a.score - b.score || a.title.text.length - b.title.text.length)
  }

  /** 讲解音频（终端取 opus，缺时 mp3；浏览器都能放） */
  audio(poi: PackagePoi, lang: string) {
    const picked = pickAudio(this.manifest, poi, lang, 'terminal')
    if (!picked) return null
    return {
      url: this.fileUrl(picked.ref.file) as string,
      lang: picked.lang,
      fallback: picked.fallback,
      durationMs: picked.ref.durationMs,
    }
  }

  images(poi: PackagePoi) {
    return poi.images.map((ref) => ({
      url: this.fileUrl(ref.file) as string,
      thumb: this.fileUrl(ref.thumbFile ?? ref.file) as string,
      ref,
    }))
  }

  /** 视频（v1.1 videos；feat/poi-media 合入后会带轮播时长）：有就列出来 */
  videos(poi: PackagePoi) {
    return (poi.videos ?? []).map((ref: PackageMediaRef) => ({
      url: this.fileUrl(ref.file) as string,
      poster: this.fileUrl(ref.posterFile ?? ref.thumbFile ?? null),
      ref,
    }))
  }

  /** 点位媒体轮播时长（feat/poi-media 的可选字段；没有时按终端默认 5 秒） */
  carouselMs(poi: PackagePoi): number {
    const v = (poi as unknown as Record<string, unknown>).carouselMs
    return typeof v === 'number' && v >= 1000 ? v : 5000
  }

  /** 屏保亮点：有图的点位，远看级在前 */
  highlights(): PackagePoi[] {
    const order = { far: 0, mid: 1, near: 2 } as Record<string, number>
    return this.pois
      .filter((p) => p.images.length > 0)
      .sort((a, b) => (order[a.displayLevel] ?? 3) - (order[b.displayLevel] ?? 3))
      .slice(0, HIGHLIGHT_MAX)
  }

  /**
   * 项目 Logo（feat/customize-v2 的 manifest.brand）：顶栏用 topbarFile，屏保角标用 screensaverFile。
   * 深色主题优先深底版，缺了退到另一种；横版优先，没有再用方版。没设品牌返回 null（顶栏只显示项目名）。
   */
  brandLogo(theme: 'light' | 'dark', use: 'topbar' | 'screensaver'): string | null {
    const brand = (this.manifest as unknown as { brand?: BrandLike }).brand
    const l = brand?.logos
    if (!l) return null
    const order =
      theme === 'dark'
        ? [l.horizontalDark, l.horizontalLight, l.squareDark, l.squareLight]
        : [l.horizontalLight, l.horizontalDark, l.squareLight, l.squareDark]
    const logo = order.find((x) => x?.file)
    if (!logo) return null
    return this.fileUrl(
      use === 'topbar' ? (logo.topbarFile ?? logo.file) : (logo.screensaverFile ?? logo.file),
    )
  }

  /** 项目欢迎语（manifest.brand.welcome，多语种；没有返回 null） */
  welcome(lang: string): Localized | null {
    const brand = (this.manifest as unknown as { brand?: BrandLike }).brand
    return brand?.welcome?.length ? this.pick(brand.welcome, lang) : null
  }

  /** 屏保 / 待机画面上的说明文字（定制里填的；没有返回 null，用默认的「触摸屏幕开始」） */
  attractCaption(): string | null {
    const t = this.terminal as unknown as { standby?: StandbyLike; attractCaption?: string }
    return t.standby?.caption?.trim() || t.attractCaption?.trim() || null
  }

  /**
   * 待机播放（feat/customize-v2 的 terminal.standby）。读的是 pickTerminal 之后的配置：
   * 这台设备在 devices/<设备位>.json 里有单台覆盖就用覆盖（整份替换 / 增减几项后的最终结果，打包时已合好），
   * 没有就用项目的。按项目时区的当前时刻挑时段列表，第一个命中的生效，都不命中用默认列表。
   * 没开待机播放返回 null（走原来的地图漂移屏保）。
   */
  standbyAt(epochMs: number): StandbyNow | null {
    const t = this.terminal as unknown as { standby?: StandbyLike }
    const sb = t.standby
    if (!sb) return null
    const { minutes, weekday } = zonedClock(epochMs, this.manifest.timeZone)
    const period = (sb.periods ?? []).find((p) => {
      const from = hhmmToMinutes(p.from)
      const to = hhmmToMinutes(p.to)
      if (from == null || to == null || from === to) return false
      const inside = from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to
      if (!inside) return false
      // 跨午夜的时段，午夜后那段算前一天的星期（与终端 StandbyPlan.slidesAt 一致）
      const day = from > to && minutes < to ? (weekday === 1 ? 7 : weekday - 1) : weekday
      return !p.weekdays?.length || p.weekdays.includes(day)
    })
    const items: StandbyEntry[] = []
    for (const it of period?.items ?? sb.items ?? []) {
      if (it.kind === 'poi') {
        const poi = this.pois.find((p) => p.id === it.poiId)
        if (poi) items.push({ kind: 'poi', poi, ms: it.durationMs ?? 8000 })
        continue
      }
      // 缺文件的媒体项终端跳过，预览也跳过
      const url = this.fileUrl(it.file)
      if (!url) continue
      items.push({
        kind: it.kind === 'video' ? 'video' : 'image',
        url,
        poster: this.fileUrl(it.posterFile),
        // 视频「播完为止」：预览不等真实时长，按 15 秒轮换（与真机差异，见文档）
        ms: it.durationMs ?? (it.kind === 'video' ? 15000 : 8000),
      })
    }
    return {
      idleSeconds: typeof sb.idleSeconds === 'number' ? sb.idleSeconds : null,
      periodLabel: period ? `${period.from}–${period.to}` : null,
      items,
    }
  }

  /** 导航起点：设备位挂在路网上就用它；否则取离「您在这里」最近的节点（≤ 底图长边 2.5%、至少 60 像素） */
  routeStart(): RouteEndpoint | null {
    if (!this.routes) return null
    const { graph } = routeGraphOf(this.routes, this.space.id)
    const slot = this.device?.slotId
    if (slot && graph.nodes.some((n) => n.slotId === slot)) return { slotId: slot }
    if (!this.here) return null
    const limit = Math.max(60, Math.max(this.basemap.width, this.basemap.height) * 0.025)
    let best: { id: string; d: number } | null = null
    for (const n of graph.nodes) {
      const d = Math.hypot(n.x - this.here.x, n.y - this.here.y)
      if (d <= limit && (!best || d < best.d)) best = { id: n.id, d }
    }
    return best ? { nodeId: best.id } : null
  }

  onNetwork(poi: PackagePoi): boolean {
    if (!this.routes || !this.hasRoutes) return false
    return this.routes.nodes.some((n) => n.poiId === poi.id && n.spaceId === this.space.id)
  }

  /** 设备层预计算的路线（feat/route-engine 的可选字段）：有就直接用它的几何，否则现场寻路 */
  precomputedLine(poiId: string): [number, number][] | null {
    const d = this.device as unknown as Record<string, unknown> | null
    const list = (d?.routes ?? d?.precomputedRoutes ?? null) as
      | { poiId?: string; points?: number[] | [number, number][] }[]
      | null
    const hit = Array.isArray(list) ? list.find((r) => r.poiId === poiId) : undefined
    if (!hit?.points?.length) return null
    const pts = hit.points
    if (Array.isArray(pts[0])) return pts as [number, number][]
    const flat = pts as number[]
    const out: [number, number][] = []
    for (let i = 0; i + 1 < flat.length; i += 2)
      out.push([flat[i] as number, flat[i + 1] as number])
    return out
  }

  /** 规划：从「您在这里」到一个或多个点位（RouteChoice 同安卓 planNav） */
  plan(stopIds: readonly string[], choice: RouteChoice, tour: boolean, at?: string): NavResult {
    const t0 = performance.now()
    const start = this.routeStart()
    let plan: RoutePlan
    if (!start || !this.routes)
      plan = {
        reachable: false,
        reason: 'start_not_on_network',
        stop: null,
        accessible: choice === 'step_free',
      }
    else
      plan = planPackageRoute(
        this.routes,
        this.space.id,
        start,
        stopIds.map((poiId) => ({ poiId })),
        {
          accessible: choice === 'step_free',
          ...(at ? { at } : {}),
          ...(choice === 'shortest' ? { stairsPenalty: 1 } : {}),
          optimizeOrder: tour && stopIds.length > 1,
        },
      )
    const steps = plan.reachable ? routeSteps(plan, this.routeMetric) : []
    const precomputed =
      !plan.reachable && stopIds.length === 1 && !!this.precomputedLine(stopIds[0] as string)
    return { plan, steps, ms: performance.now() - t0, start, precomputed }
  }
}

/** 原标题里与查询对应的字符区间（照抄 GuideContent.highlightRange） */
export function highlightRange(
  title: string,
  q: string,
  keys: readonly string[],
): [number, number] | null {
  const lower = title.toLowerCase()
  const indexMap: number[] = []
  for (let i = 0; i < lower.length; i++)
    if (/[\p{L}\p{N}]/u.test(lower[i] as string)) indexMap.push(i)
  const compact = indexMap.map((i) => lower[i]).join('')
  const at = compact.indexOf(q)
  if (at >= 0) return [indexMap[at] as number, indexMap[at + q.length - 1] as number]
  const chars: number[] = []
  for (let i = 0; i < title.length; i++) if (!/\s/.test(title[i] as string)) chars.push(i)
  const initials = keys.find((k) => k.length === chars.length && k.includes(q))
  if (!initials) return null
  const start = initials.indexOf(q)
  return [chars[start] as number, chars[start + q.length - 1] as number]
}

/** 路线拆步骤：每段先「沿路前行」，转角 > 35° 记一次左 / 右转（底图 y 向下：叉积为正 = 右转），段尾「到达」 */
export function routeSteps(
  plan: Extract<RoutePlan, { reachable: true }>,
  metric: boolean,
): RouteStep[] {
  const out: RouteStep[] = []
  plan.legs.forEach((leg, legIndex) => {
    const pts = leg.points
    let kind: RouteStep['kind'] = 'start'
    let runPx = 0
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i] as [number, number]
      const [bx, by] = pts[i + 1] as [number, number]
      if (i > 0) {
        const [px, py] = pts[i - 1] as [number, number]
        const v1x = ax - px
        const v1y = ay - py
        const v2x = bx - ax
        const v2y = by - ay
        const angle = (Math.atan2(v1x * v2y - v1y * v2x, v1x * v2x + v1y * v2y) * 180) / Math.PI
        if (Math.abs(angle) > TURN_DEGREES && runPx > 0) {
          out.push({ kind, leg: legIndex, px: runPx, meters: null })
          kind = angle > 0 ? 'right' : 'left'
          runPx = 0
        }
      }
      runPx += Math.hypot(bx - ax, by - ay)
    }
    if (runPx > 0) out.push({ kind, leg: legIndex, px: runPx, meters: null })
    out.push({ kind: 'arrive', leg: legIndex, px: 0, meters: null })
  })
  // 米数按像素比例从这一段的总米数分摊（没有尺度时不报）
  if (metric)
    for (const s of out) {
      const leg = plan.legs[s.leg]
      if (!leg?.meters || s.kind === 'arrive') continue
      const legPx = leg.points.slice(1).reduce((t, p, i) => {
        const a = leg.points[i] as [number, number]
        return t + Math.hypot(p[0] - a[0], p[1] - a[1])
      }, 0)
      s.meters = legPx > 0 ? (leg.meters * s.px) / legPx : null
    }
  return out
}

/** 步行分钟：不足 1 分钟按 1 分钟，向上取整 */
export const walkMinutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60))

/** 米数取整：100 米内按 5 米，以上按 10 米 */
export const roundMeters = (m: number) =>
  m < 100 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 10) * 10

/** 终端设计单位：短边 1080（终端体验设计 §2.1） */
export const BASE_UNIT = 1080

/** 字号系数（物理尺寸，照抄 TerminalScale.fontCoefficient）：表插值，钳制 0.85–1.25 */
export function fontCoefficient(diagonalInches: number | null | undefined): number {
  if (!diagonalInches || diagonalInches <= 0) return 1
  const table: [number, number][] = [
    [32, 1.15],
    [43, 1.0],
    [55, 1.0],
    [65, 0.92],
    [75, 0.88],
    [86, 0.85],
  ]
  const lerp = (a: [number, number], b: [number, number], x: number) =>
    a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])
  let raw: number
  if (diagonalInches <= 32)
    raw = lerp(table[0] as [number, number], table[1] as [number, number], diagonalInches)
  else if (diagonalInches >= 86) raw = 0.85
  else {
    const upper = table.findIndex((t) => t[0] >= diagonalInches)
    raw = lerp(
      table[upper - 1] as [number, number],
      table[upper] as [number, number],
      diagonalInches,
    )
  }
  return Math.min(1.25, Math.max(0.85, raw))
}

export type TerminalLayout = 'tall_portrait' | 'portrait' | 'square' | 'landscape' | 'ultra_wide'

/** 布局形态（按宽高比，照抄 TerminalScale.layoutFor） */
export function layoutFor(widthPx: number, heightPx: number): TerminalLayout {
  const a = widthPx / heightPx
  if (a < 0.5) return 'tall_portrait'
  if (a < 0.8) return 'portrait'
  if (a <= 1.25) return 'square'
  if (a <= 2.1) return 'landscape'
  return 'ultra_wide'
}

export const isPortraitFamily = (l: TerminalLayout) => l === 'tall_portrait' || l === 'portrait'

/**
 * 屏幕在预览里的尺寸：按设备位屏幕（像素）与预览方向换成设计单位（短边 1080），再按可用区域等比缩小。
 * 返回设计单位宽高与每设计单位的 CSS 像素（--u）。
 */
export function fitScreen(
  screen: { widthPx: number; heightPx: number } | null,
  orientation: 'portrait' | 'landscape',
  avail: { w: number; h: number },
) {
  const long = screen ? Math.max(screen.widthPx, screen.heightPx) : 1920
  const short = screen ? Math.min(screen.widthPx, screen.heightPx) : 1080
  const pxW = orientation === 'portrait' ? short : long
  const pxH = orientation === 'portrait' ? long : short
  const w = (pxW / short) * BASE_UNIT
  const h = (pxH / short) * BASE_UNIT
  const u = avail.w > 0 && avail.h > 0 ? Math.min(avail.w / w, avail.h / h) : 0
  return { w, h, u, pxW, pxH }
}

/** 项目时区当地 HH:mm */
export function clockOf(epochMs: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(epochMs))
  } catch {
    return ''
  }
}

/** 闲置阶段（照抄 IdlePolicy）：无操作 idleHome 秒回首页（前 10 秒倒计时），干净首页再 idleAttract 秒进屏保 */
export function idlePhase(
  elapsedMs: number,
  homeSeconds: number,
  attractSeconds: number,
  clean: boolean,
):
  | { kind: 'active' }
  | { kind: 'countdown'; left: number }
  | { kind: 'reset' }
  | { kind: 'attract' } {
  const s = Math.floor(elapsedMs / 1000)
  if (clean) return s >= homeSeconds + attractSeconds ? { kind: 'attract' } : { kind: 'active' }
  if (s >= homeSeconds) return { kind: 'reset' }
  if (s >= homeSeconds - 10) return { kind: 'countdown', left: homeSeconds - s }
  return { kind: 'active' }
}
