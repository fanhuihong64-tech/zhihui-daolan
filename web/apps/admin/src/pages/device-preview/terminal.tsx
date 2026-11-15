/**
 * 终端界面的 Web 渲染器：版式与行为照抄安卓 guide/GuideScreen.kt、HomeLayouts.kt、GuideParts.kt、Navigation.kt。
 * 全部尺寸用终端设计单位（短边 1080），乘 --u 得到 CSS 像素（不用 transform 缩放，地图点击坐标才准）；
 * 颜色沿用终端定制预览的局部变量（customize/terminal-preview.css）。
 */
import type { PackagePoi } from '@zhijing/contract'
import { cx } from '@zhijing/ui'
import {
  Accessibility,
  ArrowLeft,
  ArrowUp,
  CornerUpLeft,
  CornerUpRight,
  Delete,
  Flag,
  LocateFixed,
  MapPin,
  Minus,
  Navigation2,
  Pause,
  Play,
  Plus,
  Route as RouteIcon,
  Search,
} from 'lucide-react'
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { POI_ICON_SVG, tintSvg } from '../space-editor/markers.ts'
import { GuideMap, type GuideMapHandle } from './map.tsx'
import {
  clockOf,
  type GuideModel,
  isPortraitFamily,
  layoutFor,
  type NavResult,
  roundMeters,
  type StandbyEntry,
  walkMinutes,
} from './model.ts'
import { recenterSecondsOf, shouldRecenter } from './recenter.ts'
import { type GuideActions, type GuideSession, TRIP_MAX } from './session.ts'
import { languageName, stringsOf, switchLabel, type TermStrings } from './strings.ts'
import '../customize/terminal-preview.css'
import './device-preview.css'

export interface TerminalScreenProps {
  model: GuideModel
  session: GuideSession
  act: GuideActions
  /** 设计单位宽高 */
  w: number
  h: number
  /** 每设计单位多少 CSS 像素 */
  u: number
  theme: 'light' | 'dark'
  /** 字号倍数（物理尺寸系数 × 字体档 / 大字） */
  fs: number
  now: number
  idleLeft: number | null
  onNav?: (nav: NavResult | null) => void
}

const ic = (n: number, u: number) => ({ size: n * u, strokeWidth: 1.75, 'aria-hidden': true })

/** 项目自定义点位图标（图标位 → 地址）；TerminalScreen 顶层提供，分类格、列表、搜索结果都读它 */
const CustomIconsContext = createContext<ReadonlyMap<string, string>>(new Map())

/** 自定义图标按轮廓染成当前文字色（CSS 遮罩），与终端的单色剪影着色、后台空间编辑器一致 */
export const maskStyle = (url: string): CSSProperties => ({
  maskImage: `url("${url}")`,
  WebkitMaskImage: `url("${url}")`,
})

function PoiGlyph({ iconKey, size, u }: { iconKey: string; size: number; u: number }) {
  const custom = useContext(CustomIconsContext).get(iconKey)
  if (custom)
    return (
      <span
        aria-hidden
        className="zj-dp-glyph zj-dp-icon-mask"
        data-custom-icon={iconKey}
        style={{ width: size * u, height: size * u, ...maskStyle(custom) }}
      />
    )
  const svg = POI_ICON_SVG[iconKey as keyof typeof POI_ICON_SVG] ?? ''
  return (
    <span
      aria-hidden
      className="zj-dp-glyph"
      style={{ width: size * u, height: size * u }}
      // 图标集 SVG 来自仓库（docs/assets/terminal-icons 同源），不是用户输入
      dangerouslySetInnerHTML={{ __html: tintSvg(svg, 'currentColor') }}
    />
  )
}

/** 终端上的可按元素：带 data-hit，调试面板据此显示「最近一次点击命中了什么」 */
function Press({
  hit,
  onClick,
  disabled,
  className,
  style,
  children,
  label,
  testId,
  pressed,
}: {
  hit: string
  onClick?: (() => void) | undefined
  disabled?: boolean
  className?: string
  style?: CSSProperties
  children: ReactNode
  label?: string
  testId?: string
  pressed?: boolean
}) {
  return (
    <button
      type="button"
      className={cx('zj-dp-press', className)}
      style={style}
      data-hit={hit}
      data-testid={testId}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled || !onClick}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function TerminalScreen(props: TerminalScreenProps) {
  const { model, session: s, act, w, h, u, theme, fs, now } = props
  const t = stringsOf(s.lang)
  const layoutKind = layoutFor(w, h)
  const portrait = isPortraitFamily(layoutKind)
  const square = layoutKind === 'square'
  const template = portrait ? model.runtime.layoutPortrait : model.runtime.layoutLandscape
  const mapRef = useRef<GuideMapHandle>(null)
  const [mapState, setMapState] = useState({
    canZoomIn: true,
    canZoomOut: true,
    farFromHere: false,
  })
  const selected = s.selectedId ? (model.pois.find((p) => p.id === s.selectedId) ?? null) : null

  // 无操作 N 秒后地图回中（每段闲置只回一次；触摸后重新计时）
  const recentered = useRef(0)
  const recenterSeconds = recenterSecondsOf(model.terminal)
  useEffect(() => {
    if (
      shouldRecenter({
        seconds: recenterSeconds,
        idleMs: now - s.lastTouch,
        home: s.mode === 'home' && !s.selectedId,
        alreadyDone: recentered.current === s.lastTouch,
      })
    ) {
      recentered.current = s.lastTouch
      mapRef.current?.recenter()
    }
  }, [now, s.lastTouch, s.mode, s.selectedId, recenterSeconds])

  const nav = useMemo(() => {
    if (!s.navStops.length) return null
    return model.plan(s.navStops, s.routeChoice, s.navTour, clockOf(now, model.manifest.timeZone))
  }, [model, s.navStops, s.navTour, s.routeChoice])
  useEffect(() => props.onNav?.(nav), [nav, props.onNav])
  const navigating = s.mode === 'nav' && nav !== null
  const navStops = useMemo(() => {
    if (!nav) return []
    const stops = s.navStops
      .map((id) => model.pois.find((p) => p.id === id))
      .filter((p): p is PackagePoi => !!p)
    return nav.plan.reachable ? nav.plan.order.map((i) => stops[i] as PackagePoi) : stops
  }, [nav, s.navStops, model])
  const lines = useMemo((): [number, number][][] => {
    if (!nav) return []
    if (nav.plan.reachable) return nav.plan.legs.map((l) => l.points)
    const pre = s.navStops.length === 1 ? model.precomputedLine(s.navStops[0] as string) : null
    return pre ? [pre] : []
  }, [nav, s.navStops, model])

  const style = {
    '--u': `${u}px`,
    '--fs': fs,
    width: w * u,
    height: h * u,
    ...(model.runtime.brandColor ? { '--term-brand': model.runtime.brandColor } : {}),
  } as CSSProperties

  const map = (
    <div className="zj-dp-mappane">
      <GuideMap
        ref={mapRef}
        model={model}
        u={u}
        portrait={portrait}
        lang={s.lang}
        hereLabel={t.youAreHere}
        category={s.category}
        selectedId={s.selectedId}
        lines={navigating ? lines : []}
        stops={navigating ? navStops : []}
        homeRevision={s.homeRevision}
        navRevision={s.navRevision}
        navigating={navigating}
        attract={s.mode === 'attract' ? { driftMs: model.runtime.attract.driftMs } : null}
        onSelect={(id) => !navigating && act.select(id)}
        onState={setMapState}
      />
      {s.mode !== 'attract' && (
        <>
          <div className="zj-term-north" data-hit="「北」指示" aria-hidden>
            <ArrowUp {...ic(28, u)} />
            <span>{t.north}</span>
          </div>
          <div className="zj-dp-mapbtns">
            {model.here && (
              <Press
                hit="回到您在这里"
                label={t.locate}
                className={cx('zj-dp-mapbtn', mapState.farFromHere && 'is-far')}
                onClick={() => mapRef.current?.home()}
              >
                <LocateFixed {...ic(40, u)} />
              </Press>
            )}
            <Press
              hit="放大"
              label={t.zoomIn}
              className="zj-dp-mapbtn"
              disabled={!mapState.canZoomIn}
              onClick={() => mapRef.current?.zoomBy(2)}
            >
              <Plus {...ic(40, u)} />
            </Press>
            <Press
              hit="缩小"
              label={t.zoomOut}
              className="zj-dp-mapbtn"
              disabled={!mapState.canZoomOut}
              onClick={() => mapRef.current?.zoomBy(0.5)}
            >
              <Minus {...ic(40, u)} />
            </Press>
          </div>
        </>
      )}
    </div>
  )

  if (s.mode === 'attract')
    return (
      <div
        className="zj-term zj-dp-screen"
        data-term-theme={theme}
        data-term-orient={portrait ? 'portrait' : 'landscape'}
        style={style}
        data-testid="term-screen"
        data-mode="attract"
      >
        <div className="zj-dp-attract-map">{map}</div>
        <Attract model={model} u={u} now={now} theme={theme} />
      </div>
    )

  // 竖屏各状态下地图的高度（设计单位，照抄 GuideScreen）
  const screenUnits = h - 112
  let mapH: number | null = null
  if (portrait) {
    if (s.mode === 'detail' && selected) mapH = screenUnits / 3
    else if (navigating) mapH = screenUnits * 0.48
    else if (s.mode === 'home' && template !== 'map') {
      const fraction = template === 'list' ? 0.4 : 0.36
      mapH = Math.max((screenUnits + 112) * fraction - 112, screenUnits * 0.25)
    }
  }
  const panelW = portrait
    ? null
    : s.mode === 'home'
      ? template === 'map'
        ? square
          ? 600
          : 720
        : template === 'list'
          ? square
            ? 680
            : 960
          : square
            ? 680
            : 880
      : 840

  let panel: ReactNode
  if (navigating && nav) panel = <NavPanel {...{ model, s, act, t, u, nav, stops: navStops }} />
  else if (s.mode === 'detail' && selected)
    panel = <DetailPanel {...{ model, s, act, t, u, poi: selected }} />
  else if (s.mode === 'search') panel = <SearchPanel {...{ model, s, act, t, u, portrait }} />
  else panel = <HomePanel {...{ model, s, act, t, u, portrait, template, now }} />

  return (
    <CustomIconsContext.Provider value={model.customIcons}>
      <div
        className="zj-term zj-dp-screen"
        data-term-theme={theme}
        data-term-orient={portrait ? 'portrait' : 'landscape'}
        data-term-contrast={model.runtime.accessibility.highContrast ? 'high' : undefined}
        style={style}
        data-testid="term-screen"
        data-mode={s.mode}
      >
        <TopBar model={model} s={s} act={act} t={t} u={u} now={now} theme={theme} />
        {portrait ? (
          <div className="zj-dp-body is-portrait">
            <div
              className="zj-dp-mapslot"
              style={mapH !== null ? { height: mapH * u, flex: 'none' } : { flex: 1 }}
            >
              {map}
            </div>
            <div
              className={cx('zj-dp-panel', mapH === null && s.mode !== 'search' && 'is-natural')}
              style={s.mode === 'search' ? { height: 1000 * u, flex: 'none' } : undefined}
            >
              {panel}
            </div>
          </div>
        ) : (
          <div className="zj-dp-body is-landscape">
            <div className="zj-dp-mapslot" style={{ flex: 1 }}>
              {map}
            </div>
            <div className="zj-dp-panel is-side" style={{ width: (panelW ?? 720) * u }}>
              {panel}
            </div>
          </div>
        )}
        {props.idleLeft !== null && (
          <div className="zj-dp-countdown" role="status">
            <span>{t.returning}</span>
            <b>{props.idleLeft}</b>
          </div>
        )}
      </div>
    </CustomIconsContext.Provider>
  )
}

interface PartProps {
  model: GuideModel
  s: GuideSession
  act: GuideActions
  t: TermStrings
  u: number
}

function TopBar({
  model,
  s,
  act,
  t,
  now,
  theme,
}: PartProps & { now: number; theme: 'light' | 'dark' }) {
  const logo = model.brandLogo(theme, 'topbar')
  return (
    <header className="zj-term-top">
      <Press
        hit="项目名（回首页）"
        label={t.home}
        className="zj-dp-brand"
        onClick={act.resetToHome}
      >
        {logo && <img className="zj-dp-logo" src={logo} alt="" />}
        <span className="zj-term-name">{model.projectName(s.lang)}</span>
        <span className="zj-term-sub">{t.guide}</span>
      </Press>
      <span className="zj-term-spacer" />
      <span className="zj-dp-clock">{clockOf(now, model.manifest.timeZone)}</span>
      {model.languages.length > 1 && (
        <div className="zj-term-langs">
          {model.languages.map((l) => (
            <Press
              key={l}
              hit={`切换语言 ${l}`}
              className="zj-term-lang"
              label={languageName(l, s.lang)}
              pressed={s.lang === l}
              testId={`term-lang-${l}`}
              onClick={() => act.setLang(l)}
            >
              <span data-on={s.lang === l}>{switchLabel(l)}</span>
            </Press>
          ))}
        </div>
      )}
      <Press
        hit="大字开关"
        className={cx('zj-dp-chip', s.largeText && 'is-on')}
        pressed={s.largeText}
        onClick={act.toggleLarge}
      >
        <span>{t.largeText}</span>
      </Press>
    </header>
  )
}

function SearchEntry({ t, act, u, big }: Pick<PartProps, 't' | 'act' | 'u'> & { big?: boolean }) {
  return (
    <Press
      hit="搜索框"
      className={cx('zj-dp-searchentry', big && 'is-big')}
      onClick={act.openSearch}
      testId="term-search-entry"
    >
      <Search {...ic(big ? 56 : 40, u)} />
      <span>{t.searchHint}</span>
    </Press>
  )
}

function CategoryGrid({
  model,
  s,
  act,
  t,
  u,
  columns,
  tile,
  big,
}: PartProps & { columns: number; tile: number; big?: boolean }) {
  if (!model.categories.length) return null
  return (
    <fieldset
      className={cx('zj-dp-cats', big && 'is-big')}
      aria-label={t.categories}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {model.categories.map((c) => {
        const count = model.countIn(c.key)
        const on = s.category === c.key
        const name = model.pick(c.names, s.lang)?.text ?? c.key
        return (
          <Press
            key={c.key}
            hit={`分类「${name}」${count ? '' : '（没有点位，不可点）'}`}
            className={cx('zj-dp-cat', on && 'is-on')}
            style={{ height: tile * u }}
            pressed={on}
            disabled={count === 0}
            testId={`term-cat-${c.key}`}
            onClick={() => act.toggleCategory(c.key)}
          >
            <PoiGlyph iconKey={c.iconKey} size={big ? 64 : 48} u={u} />
            <span>{name}</span>
          </Press>
        )
      })}
    </fieldset>
  )
}

function NearbyList({
  model,
  s,
  act,
  t,
  u,
  max,
  fill,
}: PartProps & { max: number; fill: boolean }) {
  const items = model.nearby(s.category).slice(0, max)
  return (
    <section className={cx('zj-dp-near', fill && 'is-fill')} aria-label={t.nearby}>
      <div className="zj-dp-near-head">
        <b>{t.nearby}</b>
      </div>
      <div className="zj-dp-near-list">
        {items.map(({ poi, meters }) => {
          const dir = model.mapDirection(poi)
          const sub = [
            dir !== null ? t.directions[dir] : null,
            meters !== null ? t.meters(roundMeters(meters)) : null,
          ]
            .filter(Boolean)
            .join(' · ')
          const title = model.title(poi, s.lang).text
          return (
            <Press
              key={poi.id}
              hit={`附近「${title}」`}
              className="zj-dp-near-item"
              testId="term-nearby-item"
              onClick={() => act.select(poi.id)}
            >
              <span className="zj-dp-near-icon">
                <PoiGlyph iconKey={poi.iconKey} size={40} u={u} />
              </span>
              <span className="zj-dp-near-text">
                <b>{title}</b>
                {sub && <span>{sub}</span>}
              </span>
            </Press>
          )
        })}
      </div>
    </section>
  )
}

function RouteBar({ model, s, act, t, u }: PartProps) {
  if (!model.hasRoutes) return null
  const n = s.trip.length
  return (
    <div className="zj-dp-routebar">
      <Press
        hit="无障碍（导航走无台阶路线）"
        className={cx('zj-dp-chip is-wide', s.stepFree && 'is-on')}
        pressed={s.stepFree}
        onClick={act.toggleStepFree}
      >
        <Accessibility {...ic(36, u)} />
        <span>{t.accessible}</span>
      </Press>
      <Press
        hit="顺路游"
        className="zj-dp-chip is-wide"
        disabled={n === 0}
        onClick={n ? () => act.startNav(s.trip, true) : undefined}
      >
        <RouteIcon {...ic(36, u)} />
        <span>{t.tour(n)}</span>
      </Press>
    </div>
  )
}

function NoticesModule({ model, s, t, now }: PartProps & { now: number }) {
  const items = model.homeNotices(now, s.lang)
  if (!items.length) return null
  return (
    <section className="zj-dp-notices" aria-label="公告" data-testid="term-notices">
      {items.map(({ notice, title, body }) => (
        <div
          key={notice.id}
          className={cx('zj-dp-notice-item', notice.level === 'important' && 'is-important')}
        >
          <span className="zj-dp-near-text">
            <span className="zj-dp-notice-title">
              {notice.level === 'important' && <em className="zj-dp-notice-flag">{t.important}</em>}
              {title?.text}
            </span>
            {body && <span>{body.text}</span>}
          </span>
        </div>
      ))}
    </section>
  )
}

function HomePanel({
  model,
  s,
  act,
  t,
  u,
  portrait,
  template,
  now,
}: PartProps & { portrait: boolean; template: 'map' | 'large' | 'list'; now: number }) {
  const large = template === 'large'
  const list = template === 'list'
  const nearbyMax = large ? 2 : list ? (portrait ? 8 : 7) : portrait ? 3 : 4
  const fill = list || !portrait
  const parts: ReactNode[] = []
  for (const m of model.runtime.modules) {
    if (m === 'search') parts.push(<SearchEntry key={m} t={t} act={act} u={u} big={large} />)
    else if (m === 'categories')
      parts.push(
        large ? (
          <CategoryGrid key={m} {...{ model, s, act, t, u }} columns={2} tile={176} big />
        ) : portrait ? (
          <CategoryGrid key={m} {...{ model, s, act, t, u }} columns={6} tile={list ? 120 : 136} />
        ) : (
          <CategoryGrid key={m} {...{ model, s, act, t, u }} columns={3} tile={112} />
        ),
      )
    else if (m === 'nearby')
      parts.push(<NearbyList key={m} {...{ model, s, act, t, u }} max={nearbyMax} fill={fill} />)
    else if (m === 'notices')
      parts.push(<NoticesModule key={m} {...{ model, s, act, t, u }} now={now} />)
    // 推荐路线、天气：内容包里还没有数据来源，开了也不显示（同终端，不编内容）
  }
  return (
    <div className={cx('zj-dp-home', large && 'is-large')} data-testid="term-home">
      {parts}
      {fill && !model.runtime.modules.includes('nearby') && <span className="zj-term-spacer" />}
      <RouteBar {...{ model, s, act, t, u }} />
    </div>
  )
}

const KEY_ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']

function SearchPanel({ model, s, act, t, u, portrait }: PartProps & { portrait: boolean }) {
  const hits = model.search(s.query, s.lang, s.category)
  // 预览里也能直接用电脑键盘打字（终端上是屏幕键盘）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Backspace') act.setQuery(s.query.slice(0, -1))
      else if (e.key === 'Escape') act.closeSearch()
      else if (/^[a-z0-9]$/i.test(e.key)) act.setQuery(s.query + e.key.toLowerCase())
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [s.query, act])
  const keyW = portrait ? 92 : 68
  const keyH = portrait ? 104 : 88
  return (
    <div className="zj-dp-search" data-testid="term-search">
      <div className="zj-dp-search-row">
        <div className="zj-dp-search-input" aria-live="polite">
          <Search {...ic(40, u)} />
          {s.query ? <b>{s.query.toUpperCase()}</b> : <span>{t.searchHint}</span>}
        </div>
        <Press hit="搜索「完成」" className="zj-dp-chip is-tall" onClick={act.closeSearch}>
          <span>{t.done}</span>
        </Press>
      </div>
      <section className="zj-dp-search-results" aria-label={t.results}>
        {s.query && !hits.length && <p className="zj-dp-muted">{t.noResults}</p>}
        {hits.slice(0, 3).map((hit) => {
          const [a, b] = hit.highlight ?? [-1, -2]
          const text = hit.title.text
          return (
            <Press
              key={hit.poi.id}
              hit={`搜索结果「${text}」`}
              className="zj-dp-near-item"
              testId="term-search-hit"
              onClick={() => act.select(hit.poi.id)}
            >
              <span className="zj-dp-near-icon">
                <PoiGlyph iconKey={hit.poi.iconKey} size={40} u={u} />
              </span>
              <span className="zj-dp-near-text">
                <b>
                  {a >= 0 ? (
                    <>
                      {text.slice(0, a)}
                      <mark>{text.slice(a, b + 1)}</mark>
                      {text.slice(b + 1)}
                    </>
                  ) : (
                    text
                  )}
                </b>
              </span>
            </Press>
          )
        })}
      </section>
      <fieldset className="zj-dp-keys" aria-label="屏幕键盘">
        {KEY_ROWS.map((row, i) => (
          <div key={row} className="zj-dp-keyrow">
            {row.split('').map((k) => (
              <Press
                key={k}
                hit={`键盘 ${k}`}
                className="zj-dp-key"
                style={{ width: keyW * u, height: keyH * u }}
                onClick={() => act.setQuery(s.query + k.toLowerCase())}
              >
                <span>{k}</span>
              </Press>
            ))}
            {i === KEY_ROWS.length - 1 && (
              <>
                <Press
                  hit="键盘 删除"
                  className="zj-dp-key"
                  label="删除"
                  style={{ width: keyW * 1.5 * u, height: keyH * u }}
                  onClick={() => act.setQuery(s.query.slice(0, -1))}
                >
                  <Delete {...ic(36, u)} />
                </Press>
                <Press
                  hit="键盘 清空"
                  className="zj-dp-key"
                  style={{ width: keyW * 1.5 * u, height: keyH * u }}
                  onClick={() => act.setQuery('')}
                >
                  <span className="zj-dp-small">{t.clear}</span>
                </Press>
              </>
            )}
          </div>
        ))}
      </fieldset>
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

function Media({ model, poi, u }: { model: GuideModel; poi: PackagePoi; u: number }) {
  const images = model.images(poi)
  const videos = model.videos(poi)
  const items = [
    ...images.map((i) => ({ kind: 'image' as const, url: i.url, poster: null as string | null })),
    ...videos.map((v) => ({ kind: 'video' as const, url: v.url, poster: v.poster })),
  ]
  const [i, setI] = useState(0)
  const ms = model.carouselMs(poi)
  useEffect(() => setI(0), [poi.id])
  useEffect(() => {
    if (items.length < 2) return
    const timer = setInterval(() => setI((x) => (x + 1) % items.length), ms)
    return () => clearInterval(timer)
  }, [items.length, ms])
  const cur = items[i % Math.max(1, items.length)]
  if (!cur) return null
  return (
    <div className="zj-dp-cover" style={{ height: 360 * u }} data-hit="点位图片">
      {cur.kind === 'image' ? (
        <img src={cur.url} alt="" />
      ) : (
        <video src={cur.url} poster={cur.poster ?? undefined} muted autoPlay loop playsInline />
      )}
      {items.length > 1 && (
        <div className="zj-dp-dots" aria-hidden>
          {items.map((it, k) => (
            <i key={it.url} data-on={k === i % items.length} />
          ))}
        </div>
      )}
    </div>
  )
}

function DetailPanel({ model, s, act, t, u, poi }: PartProps & { poi: PackagePoi }) {
  const lang = s.lang
  const title = model.title(poi, lang)
  const cat = model.categoryOf(poi)
  const catName = cat ? model.pick(cat.names, lang)?.text : null
  const summary = model.summary(poi, lang)
  const body = model.body(poi, lang)
  const hours = model.pick(poi.openHours, lang)
  const dir = model.mapDirection(poi)
  const meters = model.here ? model.metersBetween(model.here.x, model.here.y, poi.x, poi.y) : null
  const audio = model.audio(poi, lang)
  const onNet = model.onNetwork(poi)
  const inTrip = s.trip.includes(poi.id)
  const sub = [
    dir !== null ? t.position(t.directions[dir] as string) : null,
    meters !== null ? t.meters(roundMeters(meters)) : null,
  ].filter(Boolean)
  return (
    <div className="zj-dp-detail" data-testid="term-detail">
      <div className="zj-dp-row">
        <Press hit="详情「返回」" className="zj-dp-chip is-tall" onClick={() => act.select(null)}>
          <ArrowLeft {...ic(36, u)} />
          <span>{t.back}</span>
        </Press>
        <span className="zj-term-spacer" />
        {catName && <span className="zj-dp-tag">{catName}</span>}
      </div>
      <div className="zj-dp-scroll">
        <Media model={model} poi={poi} u={u} />
        <h2 className="zj-dp-title">{title.text}</h2>
        {title.lang !== lang && (
          <p className="zj-dp-muted">{t.missingLang(languageName(lang, lang))}</p>
        )}
        {sub.length > 0 && <p className="zj-dp-sub">{sub.join(' · ')}</p>}
        {audio && (
          <Narration
            url={audio.url}
            lang={audio.lang}
            fallbackFrom={audio.fallback ? lang : null}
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
      <div className="zj-dp-actions">
        {model.hasRoutes && (
          <Press
            hit={`「加入顺路游」${inTrip ? '（移出）' : ''}`}
            className={cx('zj-dp-chip is-tall', inTrip && 'is-on')}
            pressed={inTrip}
            disabled={!inTrip && s.trip.length >= TRIP_MAX}
            onClick={() => act.toggleTrip(poi.id)}
          >
            <Flag {...ic(36, u)} />
            <span>{inTrip ? t.inTrip : t.addTrip}</span>
          </Press>
        )}
        <Press
          hit={onNet ? '「到这去」' : '「到这去」（还没接到路网，不可点）'}
          className="zj-dp-go"
          testId="term-go"
          disabled={!onNet}
          onClick={onNet ? () => act.startNav([poi.id], false) : undefined}
        >
          <Navigation2 {...ic(40, u)} />
          <span>{onNet ? t.goHere : model.hasRoutes ? t.poiOff : t.goHereLater}</span>
        </Press>
      </div>
    </div>
  )
}

function NavPanel({
  model,
  s,
  act,
  t,
  u,
  nav,
  stops,
}: PartProps & { nav: NavResult; stops: PackagePoi[] }) {
  const lang = s.lang
  const plan = nav.plan.reachable ? nav.plan : null
  const first = stops[0]
  const title = s.navTour
    ? t.tour(stops.length)
    : t.navTo(first ? model.title(first, lang).text : '')
  const sub = !plan
    ? null
    : model.routeMetric && plan.meters !== null
      ? t.walk(roundMeters(plan.meters))
      : t.unscaled
  let reason: string | null = null
  if (!nav.plan.reachable) {
    const r = nav.plan.reason
    reason =
      r === 'start_not_on_network'
        ? t.startOff
        : r === 'stop_not_on_network'
          ? t.poiOff
          : nav.plan.accessible
            ? t.noStepFree
            : t.noPath
  }
  return (
    <div className="zj-dp-nav" data-testid="term-nav">
      <div className="zj-dp-row">
        <Press hit="「结束导航」" className="zj-dp-chip is-tall" onClick={act.exitNav}>
          <ArrowLeft {...ic(36, u)} />
          <span>{t.exit}</span>
        </Press>
      </div>
      <div className="zj-dp-navhead">
        <div>
          <h2 className="zj-dp-title">{title}</h2>
          {sub && <p className="zj-dp-sub">{sub}</p>}
        </div>
        {plan && model.routeMetric && plan.seconds !== null && (
          <div className="zj-dp-minutes" data-testid="term-minutes">
            <b>{walkMinutes(plan.seconds)}</b>
            <span>{t.minutes}</span>
          </div>
        )}
      </div>
      <div className="zj-dp-choices" role="radiogroup" aria-label="路线选项">
        {(
          [
            ['recommended', t.recommended],
            ['step_free', t.stepFree],
            ['shortest', t.shortest],
          ] as const
        ).map(([k, label]) => (
          <Press
            key={k}
            hit={`路线选项「${label}」`}
            className={cx('zj-dp-choice', s.routeChoice === k && 'is-on')}
            pressed={s.routeChoice === k}
            onClick={() => act.setRouteChoice(k)}
          >
            <span>{label}</span>
          </Press>
        ))}
      </div>
      {plan && <p className="zj-dp-muted">{plan.hasStairs ? t.hasStairs : t.allStepFree}</p>}
      <div className="zj-dp-scroll zj-dp-steps">
        {reason && <p className="zj-dp-sub">{reason}</p>}
        {plan &&
          nav.steps.map((step, i) => {
            const poi = stops[step.leg]
            const name = poi ? model.title(poi, lang).text : ''
            const text =
              step.kind === 'start'
                ? t.start
                : step.kind === 'left'
                  ? t.left
                  : step.kind === 'right'
                    ? t.right
                    : t.arrive(name)
            const Icon =
              step.kind === 'start'
                ? ArrowUp
                : step.kind === 'left'
                  ? CornerUpLeft
                  : step.kind === 'right'
                    ? CornerUpRight
                    : MapPin
            const amount =
              step.kind === 'arrive'
                ? null
                : step.meters !== null
                  ? t.stepMeters(roundMeters(step.meters))
                  : null
            return (
              <div key={i} className="zj-dp-step" data-kind={step.kind}>
                <Icon {...ic(36, u)} />
                <span>{text}</span>
                {amount && <em>{amount}</em>}
              </div>
            )
          })}
      </div>
    </div>
  )
}

function Attract({
  model,
  u,
  now,
  theme,
}: {
  model: GuideModel
  u: number
  now: number
  theme: 'light' | 'dark'
}) {
  const ui = model.uiDefaultLanguage
  const t = stringsOf(ui)
  // 待机播放：按这台设备最终生效的定制（单台覆盖优先）和当前时段挑列表
  const standby = model.standbyAt(now)
  const items = standby?.items ?? []
  let playing: StandbyEntry | null = null
  if (items.length) {
    const cycle = items.reduce((sum, it) => sum + it.ms, 0)
    let at = now % cycle
    for (const it of items) {
      if (at < it.ms) {
        playing = it
        break
      }
      at -= it.ms
    }
  }
  // 没开待机播放时，照旧轮播点位亮点
  const highlights = !standby && model.runtime.attract.highlights ? model.highlights() : []
  const hl =
    playing?.kind === 'poi'
      ? playing.poi
      : highlights.length
        ? highlights[Math.floor(now / model.runtime.attract.carouselMs) % highlights.length]
        : null
  const img = hl ? model.images(hl)[0] : null
  const media = playing && playing.kind !== 'poi' ? playing : null
  const logo = model.brandLogo(theme, 'screensaver')
  const caption = model.attractCaption()
  const welcome = model.welcome(ui)
  // 屏保上也显示最新 1 条重要公告（与终端同一套选取规则）
  const attractNotice = model.standbyNotice(now, ui)
  return (
    <div className="zj-dp-attract" data-testid="term-attract" data-standby={standby ? 'on' : 'off'}>
      {media &&
        (media.kind === 'image' ? (
          <img key={media.url} className="zj-dp-standby" src={media.url} alt="" />
        ) : (
          <video
            key={media.url}
            className="zj-dp-standby"
            src={media.url}
            poster={media.poster ?? undefined}
            muted
            autoPlay
            loop
            playsInline
          />
        ))}
      {hl && (
        <div className="zj-dp-highlight">
          {img && <img src={img.thumb} alt="" style={{ width: 320 * u, height: 200 * u }} />}
          <div>
            <b>{model.title(hl, ui).text}</b>
            {model.summary(hl, ui) && <span>{model.summary(hl, ui)?.text}</span>}
          </div>
        </div>
      )}
      {attractNotice && (
        <div className="zj-dp-attract-notice" data-testid="term-attract-notice">
          <span className="zj-dp-attract-notice-title">
            <em className="zj-dp-notice-flag">{t.important}</em>
            {attractNotice.title?.text}
          </span>
          {attractNotice.body && <span>{attractNotice.body.text}</span>}
        </div>
      )}
      <div className="zj-dp-touch">
        {logo && <img className="zj-dp-attract-logo" src={logo} alt="" />}
        <b>{model.projectName(ui)}</b>
        {welcome && <span>{welcome.text}</span>}
        <span>{caption ?? t.touchToStart}</span>
        {!caption && (
          <em>
            {model.languages
              .filter((l) => l !== ui)
              .map((l) => stringsOf(l).touchToStart)
              .join('  ·  ')}
          </em>
        )}
      </div>
    </div>
  )
}
