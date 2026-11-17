import type { PoiIconKey, TerminalCustomization, TerminalModuleKey } from '@zhijing/contract'
import { cx, Select } from '@zhijing/ui'
import {
  Accessibility,
  ArrowUpRight,
  Megaphone,
  Mic,
  Minus,
  Navigation2,
  Plus,
  QrCode,
  Route,
  Search,
} from 'lucide-react'
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { POI_ICON_SVG, tintSvg } from '../space-editor/markers.ts'
import {
  CATEGORY_META,
  fontFactor,
  LANG_LABELS,
  SCREEN_SIZES,
  type ScreenSize,
  sizeCoef,
  themeNow,
  unitMm,
} from './model.ts'
import { Segmented } from './segmented.tsx'
import './terminal-preview.css'

export type Orientation = 'portrait' | 'landscape'
export type PreviewScreen = 'home' | 'attract' | 'standby'

export interface PreviewPoi {
  id: string
  name: string
  icon: PoiIconKey
  x: number
  y: number
}

export interface PreviewBasemap {
  url: string
  width: number
  height: number
}

/** 预览里渲染的公告（调用方已按终端同一套规则选好生效中的并译成当前语种） */
export interface PreviewNotice {
  id: string
  title: string
  body: string
  level: 'normal' | 'important'
}

/** 跟随项目分类（t3g）：首页分类格子显示的名字与图标（按开关与顺序排好），不给就用固定 6 组 */
export interface PreviewCategory {
  key: string
  name: string
  icon: PoiIconKey
  enabled: boolean
}

const CategoryIcons = createContext<ReadonlyMap<string, PoiIconKey>>(new Map())

export interface TerminalPreviewProps {
  /** 项目分类转成的首页分类（customize 页按 projectCategoryRows 算好） */
  categories?: readonly PreviewCategory[] | undefined
  values: TerminalCustomization
  orientation: Orientation
  size: ScreenSize
  screen: PreviewScreen
  projectName: string
  /** 项目已启用的语种与默认语种（可选语言为空时跟随它们） */
  languages: readonly string[]
  defaultLanguage: string
  basemap: PreviewBasemap | null
  pois: readonly PreviewPoi[]
  now: Date
  /** 项目品牌色（定制没另设时用它） */
  brandColor?: string | null | undefined
  /** 顶栏横版 Logo（按主题挑好的） */
  logoUrl?: string | null | undefined
  /** 屏保 / 待机角标的方版 Logo */
  badgeUrl?: string | null | undefined
  /** 待机播放第一项（预览用） */
  standby?: { url: string | null; title: string; count: number } | null | undefined
  /** 当前生效的公告（首页模块用，最多 3 条）；不传时公告模块只显示说明 */
  notices?: readonly PreviewNotice[] | undefined
  /** 屏保上显示的最新 1 条重要公告；没有就不传 */
  standbyNotice?: PreviewNotice | null | undefined
}

/** 终端设计单位：短边 1080（终端体验设计 §2.1） */
const SHORT = 1080
const LONG = 1920

function Glyph({ name }: { name: PoiIconKey }) {
  return (
    <span
      aria-hidden
      className="zj-term-icon"
      // 图标集 SVG 来自仓库（docs/assets/terminal-icons 同源），不是用户输入
      dangerouslySetInnerHTML={{ __html: tintSvg(POI_ICON_SVG[name] ?? '', 'currentColor') }}
    />
  )
}

/** 宽度随容器变：返回元素的布局宽度（不受 transform 影响） */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** 元素在设计单位下的尺寸（offsetWidth 不受外层缩放影响） */
function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setBox({ w: el.offsetWidth, h: el.offsetHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, box] as const
}

function MapArea({
  basemap,
  pois,
  style,
  showHere,
  children,
}: {
  basemap: PreviewBasemap | null
  pois: readonly PreviewPoi[]
  style?: CSSProperties
  showHere: boolean
  children?: ReactNode
}) {
  const [ref, box] = useBox<HTMLDivElement>()
  // 底图按 cover 铺满地图区，「您在这里」放在地图区中心
  const scale =
    basemap && box.w && box.h ? Math.max(box.w / basemap.width, box.h / basemap.height) : 0
  const ox = basemap ? (box.w - basemap.width * scale) / 2 : 0
  const oy = basemap ? (box.h - basemap.height * scale) / 2 : 0
  const visible = scale
    ? pois
        .map((p) => ({ ...p, left: p.x * scale + ox, top: p.y * scale + oy }))
        .filter((p) => p.left > 48 && p.left < box.w - 48 && p.top > 48 && p.top < box.h - 48)
        .slice(0, 16)
    : []
  return (
    <div ref={ref} className="zj-term-map" style={style} data-testid="term-map">
      {basemap && scale > 0 && (
        <img
          className="zj-term-basemap"
          src={basemap.url}
          alt=""
          draggable={false}
          style={{
            left: ox,
            top: oy,
            width: basemap.width * scale,
            height: basemap.height * scale,
          }}
        />
      )}
      {visible.map((p) => (
        <span
          key={p.id}
          className="zj-term-marker"
          style={{ left: p.left, top: p.top }}
          title={p.name}
        >
          <Glyph name={p.icon} />
        </span>
      ))}
      {showHere && box.w > 0 && (
        <span
          className="zj-term-here"
          style={{ left: box.w / 2, top: box.h / 2 }}
          data-testid="term-here"
        >
          <span>您在这里</span>
        </span>
      )}
      {children}
    </div>
  )
}

function ModuleBlock({
  k,
  values,
  pois,
  notices,
}: {
  k: TerminalModuleKey
  values: TerminalCustomization
  pois: readonly PreviewPoi[]
  notices?: readonly PreviewNotice[] | undefined
}) {
  const icons = useContext(CategoryIcons)
  if (k === 'search')
    return (
      <div className="zj-term-search" key={k}>
        <div className="zj-term-input">
          <Search aria-hidden size={36} strokeWidth={1.5} />
          搜索地点，或说出想去哪里
        </div>
        <div className="zj-term-voice">
          <Mic aria-hidden size={44} strokeWidth={1.5} />
        </div>
      </div>
    )
  if (k === 'categories') {
    const cats = values.categories.filter((c) => c.enabled).slice(0, 6)
    return (
      <div
        className="zj-term-cats"
        style={{ '--cols': Math.max(cats.length, 1) } as CSSProperties}
        data-testid="term-cats"
      >
        {cats.map((c) => {
          const meta = CATEGORY_META[c.key]
          const glyph = meta?.icon ?? icons.get(c.key)
          return (
            <div className="zj-term-cat" key={c.key}>
              {glyph && <Glyph name={glyph} />}
              <span>{c.name ?? meta?.name ?? c.key}</span>
            </div>
          )
        })}
      </div>
    )
  }
  if (k === 'nearby') {
    const first = pois[0]
    return (
      <>
        <div className="zj-term-label">
          <span>附近的景区景点</span>
          <span>按步行距离</span>
        </div>
        <div className="zj-term-near">
          <span className="zj-term-thumb">
            <Glyph name={first?.icon ?? 'ic_poi_scenic'} />
          </span>
          <span className="zj-term-near-text">
            <b>{first?.name ?? '附近点位'}</b>
            <span>步行距离以现场路网为准</span>
          </span>
          <span className="zj-term-go">
            <ArrowUpRight aria-hidden size={32} strokeWidth={1.5} />
            到这去
          </span>
        </div>
      </>
    )
  }
  if (k === 'notices') {
    if (notices?.length)
      return (
        <div className="zj-term-notices" data-testid="term-notices">
          {notices.map((n) => (
            <div key={n.id} className="zj-term-notice-item">
              <Megaphone aria-hidden size={28} strokeWidth={1.5} />
              <span className="zj-term-notice-text">
                <b>
                  {n.level === 'important' && <em className="zj-term-notice-flag">重要</em>}
                  {n.title}
                </b>
                {n.body && <span>{n.body}</span>}
              </span>
            </div>
          ))}
        </div>
      )
    return (
      <div className="zj-term-notice">
        <Megaphone aria-hidden size={32} strokeWidth={1.5} />
        公告在内容里发布后显示在这里
      </div>
    )
  }
  return null
}

function HomePanel({
  values,
  layout,
  pois,
  style,
  notices,
}: {
  values: TerminalCustomization
  layout: 'map' | 'large' | 'list'
  pois: readonly PreviewPoi[]
  style: CSSProperties
  notices?: readonly PreviewNotice[] | undefined
}) {
  const enabled = values.modules.filter((m) => m.enabled).map((m) => m.key)
  const has = (k: TerminalModuleKey) => enabled.includes(k)
  const bar = (
    <div className="zj-term-bar">
      <span>
        <Accessibility aria-hidden strokeWidth={1.5} />
        无障碍
      </span>
      {has('routes') && (
        <span>
          <Route aria-hidden strokeWidth={1.5} />
          推荐路线
        </span>
      )}
      <span>
        <QrCode aria-hidden strokeWidth={1.5} />
        地图带走
      </span>
    </div>
  )
  const a11y = [
    values['a11y.voice'] ? '语音播报已开' : null,
    values['a11y.highContrast'] ? '高对比' : null,
  ].filter(Boolean)
  if (layout === 'large')
    return (
      <div className="zj-term-panel" style={style} data-testid="term-panel">
        <div className="zj-term-bigs">
          <span className="zj-term-big">
            <Glyph name="ic_poi_scenic" />
            看景点
          </span>
          <span className="zj-term-big">
            <Glyph name="ic_poi_toilet" />
            找厕所
          </span>
          <span className="zj-term-big">
            <Glyph name="ic_poi_entrance" />
            出入口
          </span>
          <span className="zj-term-big">
            <Mic aria-hidden strokeWidth={1.5} />
            问路
          </span>
        </div>
        {bar}
        {a11y.length > 0 && <p className="zj-term-a11y">{a11y.join(' · ')}</p>}
      </div>
    )
  return (
    <div className="zj-term-panel" style={style} data-testid="term-panel">
      {enabled.map((k) =>
        k === 'nearby' && layout === 'list' ? (
          <div key={k} className="flex flex-col gap-3">
            <div className="zj-term-label">
              <span>附近的景区景点</span>
              <span>按步行距离</span>
            </div>
            {(pois.length ? pois.slice(0, 4) : [undefined]).map((p, i) => (
              <div className="zj-term-near" key={p?.id ?? i}>
                <span className="zj-term-thumb">
                  <Glyph name={p?.icon ?? 'ic_poi_scenic'} />
                </span>
                <span className="zj-term-near-text">
                  <b>{p?.name ?? '附近点位'}</b>
                  <span>步行距离以现场路网为准</span>
                </span>
                {i === 0 && (
                  <span className="zj-term-go">
                    <ArrowUpRight aria-hidden size={32} strokeWidth={1.5} />
                    到这去
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <ModuleBlock key={k} k={k} values={values} pois={pois} notices={notices} />
        ),
      )}
      {bar}
      {a11y.length > 0 && <p className="zj-term-a11y">{a11y.join(' · ')}</p>}
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')
const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** 终端主界面的等比预览：按设计单位排版后整体缩放，字号按物理尺寸系数与字体档换算 */
export function TerminalPreview(props: TerminalPreviewProps) {
  const { orientation, size, screen, projectName, basemap, pois, now } = props
  // 跟随项目分类：首页分类格子换成项目的分类（名字、图标、开关、顺序都按算好的来）
  const values = props.categories
    ? {
        ...props.values,
        categories: props.categories.map((c) => ({ key: c.key, enabled: c.enabled, name: c.name })),
      }
    : props.values
  const categoryIcons = new Map((props.categories ?? []).map((c) => [c.key, c.icon] as const))
  const brand = values['theme.brandColor'] ?? props.brandColor ?? null
  const caption = values['standby.caption'] ?? '轻触屏幕开始导览'
  const [wrapRef, wrapWidth] = useWidth<HTMLDivElement>()
  const portrait = orientation === 'portrait'
  const W = portrait ? SHORT : LONG
  const H = portrait ? LONG : SHORT
  // 竖屏限高：桌面上不超过约 720px 高，手机上随宽度
  const maxW = portrait ? Math.min(wrapWidth < 600 ? wrapWidth * 0.72 : wrapWidth, 405) : wrapWidth
  const scale = maxW > 0 ? maxW / W : 0
  const theme = themeNow(values, now)
  const layout = values[portrait ? 'layout.portrait' : 'layout.landscape']
  const mods = new Set(values.modules.filter((m) => m.enabled).map((m) => m.key))
  const langs = values['languages.enabled'].length ? values['languages.enabled'] : props.languages
  const defLang = values['languages.default'] ?? props.defaultLanguage
  const fs = fontFactor(size, values)

  // 地图区占比：地图为主时地图吃掉剩余空间；大按钮与列表为主时地图收小
  const mapStyle: CSSProperties = portrait
    ? layout === 'map'
      ? { flex: '1 1 0', minHeight: 0 }
      : { height: layout === 'large' ? 760 : 620 }
    : { flex: '1 1 0', minWidth: 0 }
  const panelStyle: CSSProperties = portrait
    ? layout === 'map'
      ? { flex: 'none' }
      : {}
    : layout === 'list'
      ? { width: 840 }
      : {}

  return (
    <CategoryIcons.Provider value={categoryIcons}>
      <div ref={wrapRef} className="flex w-full justify-center" data-testid="term-preview-wrap">
        <div
          className="overflow-hidden rounded-card border border-line-strong"
          style={{ width: W * scale, height: H * scale }}
        >
          {scale > 0 && (
            <div
              className="zj-term"
              data-testid="term-preview"
              data-term-theme={theme}
              data-term-orient={orientation}
              data-term-layout={layout}
              data-term-screen={screen}
              data-term-contrast={values['a11y.highContrast'] ? 'high' : undefined}
              style={
                {
                  width: W,
                  height: H,
                  transform: `scale(${scale})`,
                  transformOrigin: '0 0',
                  '--fs': fs,
                  ...(brand ? { '--term-brand': brand } : {}),
                } as CSSProperties
              }
            >
              {screen === 'standby' ? (
                <div className="zj-term-standby" data-testid="term-standby">
                  {values['standby.enabled'] && props.standby?.url ? (
                    <img src={props.standby.url} alt="" className="zj-term-standby-media" />
                  ) : (
                    <div className="zj-term-standby-empty">
                      {values['standby.enabled']
                        ? props.standby
                          ? props.standby.title
                          : '播放列表还是空的'
                        : '待机播放没开：没人时显示地图屏保'}
                    </div>
                  )}
                  {props.badgeUrl && (
                    <img src={props.badgeUrl} alt="" className="zj-term-standby-badge" />
                  )}
                  {props.standbyNotice && (
                    <div className="zj-term-standby-notice" data-testid="term-standby-notice">
                      <b>
                        <em className="zj-term-notice-flag">重要</em>
                        {props.standbyNotice.title}
                      </b>
                      {props.standbyNotice.body && <span>{props.standbyNotice.body}</span>}
                    </div>
                  )}
                  <div className="zj-term-standby-foot">
                    <span>{caption}</span>
                    {values['standby.enabled'] && props.standby && (
                      <span className="zj-term-standby-count">1 / {props.standby.count}</span>
                    )}
                  </div>
                </div>
              ) : screen === 'attract' ? (
                <div className="zj-term-body">
                  <MapArea basemap={basemap} pois={[]} style={{ flex: '1 1 0' }} showHere={false}>
                    <div className="zj-term-attract">
                      <div className="zj-term-attract-card">
                        <b>{projectName}</b>
                        <span>
                          {values['attract.mode'] === 'drift'
                            ? `底图慢漂移，一个来回 ${values['attract.driftSeconds']} 秒`
                            : '底图静止'}
                          {values['attract.highlights'] &&
                            ` · 亮点每张 ${values['attract.carouselSeconds']} 秒`}
                        </span>
                        {values['attract.highlights'] && (
                          <span className="zj-term-dots" aria-hidden>
                            <i />
                            <i />
                            <i />
                          </span>
                        )}
                      </div>
                      <span className="zj-term-touch">{caption}</span>
                    </div>
                  </MapArea>
                </div>
              ) : (
                <>
                  <div className="zj-term-top">
                    {props.logoUrl ? (
                      <img src={props.logoUrl} alt={projectName} className="zj-term-logo" />
                    ) : (
                      <>
                        <span
                          className="zj-term-seal"
                          aria-hidden
                          style={{ background: 'var(--term-brand)', borderRadius: 14 }}
                        />
                        <span className="zj-term-name">{projectName}</span>
                      </>
                    )}
                    <span className="zj-term-sub">导览</span>
                    <span className="zj-term-spacer" />
                    {mods.has('weather') && <span className="zj-term-weather">天气联网获取</span>}
                    {langs.length > 1 && (
                      <span className="zj-term-langs" data-testid="term-langs">
                        {langs.map((l) => (
                          <span key={l} className="zj-term-lang" data-on={l === defLang}>
                            {LANG_LABELS[l]?.chip ?? l}
                          </span>
                        ))}
                      </span>
                    )}
                    {mods.has('time') && (
                      <span className="zj-term-clock">
                        <b>
                          {pad(now.getHours())}:{pad(now.getMinutes())}
                        </b>
                        <span>
                          {now.getMonth() + 1}月{now.getDate()}日 周{WEEK[now.getDay()]}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="zj-term-body">
                    <MapArea basemap={basemap} pois={pois} style={mapStyle} showHere>
                      <span className="zj-term-north" aria-hidden>
                        <Navigation2 size={24} strokeWidth={1.5} />北
                      </span>
                      <span className="zj-term-zoom" aria-hidden>
                        <span>
                          <Plus size={40} strokeWidth={1.5} />
                        </span>
                        <span>
                          <Minus size={40} strokeWidth={1.5} />
                        </span>
                      </span>
                    </MapArea>
                    <HomePanel
                      values={values}
                      layout={layout}
                      pois={pois}
                      style={panelStyle}
                      notices={props.notices}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </CategoryIcons.Provider>
  )
}

/** 预览上方的控制条：竖 / 横、物理尺寸、首页 / 屏保 */
export function PreviewToolbar({
  orientation,
  onOrientation,
  size,
  onSize,
  screen,
  onScreen,
}: {
  orientation: Orientation
  onOrientation: (o: Orientation) => void
  size: ScreenSize
  onSize: (s: ScreenSize) => void
  screen: PreviewScreen
  onScreen: (s: PreviewScreen) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        aria-label="屏幕方向"
        testId="preview-orientation"
        className="w-full desktop:w-auto desktop:flex-1"
        value={orientation}
        onChange={onOrientation}
        options={[
          { value: 'portrait', label: '竖屏 1080×1920' },
          { value: 'landscape', label: '横屏 1920×1080' },
        ]}
      />
      <Segmented
        aria-label="预览画面"
        className="flex-1 tablet:flex-none"
        value={screen}
        onChange={onScreen}
        options={[
          { value: 'home', label: '首页' },
          { value: 'attract', label: '屏保' },
          { value: 'standby', label: '待机播放' },
        ]}
      />
      <span className="w-24 shrink-0">
        <Select
          aria-label="屏幕尺寸"
          size="sm"
          value={String(size)}
          onValueChange={(v) => onSize(Number(v) as ScreenSize)}
          options={SCREEN_SIZES.map((s) => ({ value: String(s), label: `${s} 寸` }))}
        />
      </span>
    </div>
  )
}

/** 预览下方的说明：物理尺寸换算 */
export function PreviewCaption({
  size,
  values,
  className,
}: {
  size: ScreenSize
  values: TerminalCustomization
  className?: string
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(t)
  }, [])
  const theme = themeNow(values, now)
  return (
    <p className={cx('text-center text-caption text-text-muted', className)}>
      按 {size} 寸真机比例 · 每设计单位{' '}
      <span className="font-mono tabular-nums">{unitMm(size).toFixed(2)}</span> mm · 字号系数{' '}
      <span className="font-mono tabular-nums">{sizeCoef(size).toFixed(2)}</span>
      {values['theme.mode'] === 'timed' && ` · 此刻是${theme === 'light' ? '浅色' : '深色'}时段`}
    </p>
  )
}
