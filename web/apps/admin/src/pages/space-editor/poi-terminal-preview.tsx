/**
 * 点位的大屏预览：把编辑器里的这一个点位按终端详情页的样子画出来（竖屏 1080×1920 / 横屏 1920×1080），
 * 整屏按比例缩进侧栏，所见即终端。
 *
 * 版式不另起一套：详情区直接用 device-preview/poi-detail-view.tsx（设备预览页同一份组件），
 * 颜色、字号、间距都是终端设计单位 × --u；顶栏、地图裁切与「您在这里」按终端 GuideScreen 的口径摆。
 * 未保存的名称/简介/正文用草稿覆盖，媒体与音频读已保存的数据（上传即保存，无需等点位保存）。
 */
import { useQuery } from '@tanstack/react-query'
import type { Poi, PoiIconKey, Space } from '@zhijing/contract'
import { cx, Dialog } from '@zhijing/ui'
import { Maximize2 } from 'lucide-react'
import { type CSSProperties, useEffect, useMemo, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { useCurrentProject } from '../../shell/project.ts'
import { PoiDetailBody, type PoiDetailMediaItem } from '../device-preview/poi-detail-view.tsx'
import { languageName, stringsOf, switchLabel } from '../device-preview/strings.ts'
import { POI_ICON_SVG, tintSvg } from './markers.ts'
import { usePoiContent } from './narration-panel.tsx'

export type PreviewOrient = 'portrait' | 'landscape'

/** 终端设计单位下的屏幕尺寸（与安卓大屏竖 / 横两种版式一致） */
export const SCREEN_UNITS = {
  portrait: { w: 1080, h: 1920 },
  landscape: { w: 1920, h: 1080 },
} as const

function Glyph({
  iconKey,
  size,
  color,
}: {
  iconKey: PoiIconKey | null
  size: number
  color: string
}) {
  const svg = POI_ICON_SVG[iconKey ?? 'ic_poi_scenic'] ?? ''
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, display: 'inline-flex', color }}
      // 图标集 SVG 来自仓库，不是用户输入
      dangerouslySetInnerHTML={{ __html: tintSvg(svg, 'currentColor') }}
    />
  )
}

/** 顶栏（项目名 + 语种切换），与终端 TopBar 的排布一致，少了时钟与大字开关 */
function TopBar({
  projectName,
  languages,
  lang,
  onLang,
}: {
  projectName: string
  languages: readonly string[]
  lang: string
  onLang: (lang: string) => void
}) {
  const t = stringsOf(lang)
  return (
    <header className="zj-term-top">
      <span className="zj-dp-brand" style={{ pointerEvents: 'none' }}>
        <span className="zj-term-name">{projectName}</span>
        <span className="zj-term-sub">{t.guide}</span>
      </span>
      <span className="zj-term-spacer" />
      {languages.length > 1 && (
        <div className="zj-term-langs">
          {languages.map((l) => (
            <button
              key={l}
              type="button"
              className="zj-term-lang"
              aria-label={languageName(l, lang)}
              aria-pressed={lang === l}
              onClick={() => onLang(l)}
            >
              <span data-on={lang === l}>{switchLabel(l)}</span>
            </button>
          ))}
        </div>
      )}
    </header>
  )
}

/** 地图区：底图按点位居中裁一块，点位上立图标，主入口标「您在这里」 */
function MapPane({
  space,
  poi,
  u,
  height,
  lang,
}: {
  space: Space
  poi: Poi
  u: number
  height: number
  lang: string
}) {
  const basemap = space.basemap
  const frame = basemap ? { width: basemap.width, height: basemap.height } : null
  // 显示多大一块底图：约 1/4 图宽，至少 480 像素，最多整图
  const crop = frame ? Math.min(frame.width, Math.max(480, frame.width * 0.25)) : 0
  const scale = frame && crop ? 1080 / crop : 1
  const iconSize = 56 * u
  const t = stringsOf(lang)
  return (
    <div
      className="zj-dp-mappane"
      style={{ position: 'relative', overflow: 'hidden', height, flex: 'none' }}
      aria-hidden
    >
      {basemap && frame && (
        <img
          src={new URL(`/v1/assets/${basemap.assetId}`, window.location.origin).toString()}
          alt=""
          draggable={false}
          style={{
            position: 'absolute',
            left: 540 * u - poi.pixel.x * scale * u,
            top: height / 2 - poi.pixel.y * scale * u,
            width: frame.width * scale * u,
            height: frame.height * scale * u,
            maxWidth: 'none',
          }}
        />
      )}
      {space.entrance?.pixel && (
        <span
          style={{
            position: 'absolute',
            left: 540 * u - (poi.pixel.x - space.entrance.pixel.x) * scale * u,
            top: height / 2 + (space.entrance.pixel.y - poi.pixel.y) * scale * u,
            transform: 'translate(-50%, -50%)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4 * u,
            color: 'var(--term-here)',
            fontSize: 22 * u * 1,
          }}
        >
          <span
            style={{
              width: 22 * u,
              height: 22 * u,
              borderRadius: '50%',
              background: 'var(--term-here)',
              boxShadow: `0 0 0 ${10 * u}px var(--term-here-halo)`,
            }}
          />
          <span style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>{t.youAreHere}</span>
        </span>
      )}
      <span
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          transform: 'translate(-50%, -60%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4 * u,
        }}
      >
        <span
          style={{
            width: iconSize * 1.35,
            height: iconSize * 1.35,
            borderRadius: 14 * u,
            background: 'var(--term-plate)',
            color: 'var(--term-plate-stroke)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: `0 0 0 ${2 * u}px var(--term-plate-stroke)`,
          }}
        >
          <Glyph iconKey={poi.iconKey} size={iconSize} color="var(--term-plate-stroke)" />
        </span>
        {poi.labelVisible && (
          <span
            style={{
              padding: `${2 * u}px ${8 * u}px`,
              borderRadius: 8 * u,
              background: 'var(--term-panel)',
              color: 'var(--term-text)',
              fontSize: 24 * u,
              whiteSpace: 'nowrap',
              maxWidth: 520 * u,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {poi.name.zh}
          </span>
        )}
      </span>
    </div>
  )
}

/**
 * 一个点位的终端详情屏。u 由调用方按可用宽高算好（每设计单位多少 CSS 像素）；
 * 竖屏详情页地图占 1/3，横屏地图在左、详情面板在右（840 设计单位宽），与终端一致。
 */
export function PoiTerminalScreen({
  space,
  poi,
  live,
  orient,
  u,
  lang,
  onLang,
  typeName,
}: {
  space: Space
  poi: Poi
  live: {
    name?: string
    summary?: string
    body?: string
    status?: Poi['status']
    closedReason?: string
  }
  orient: PreviewOrient
  u: number
  lang: string
  onLang: (lang: string) => void
  typeName?: string | null
}) {
  const { project } = useCurrentProject()
  const content = usePoiContent(poi.id)
  const media = useQuery({
    queryKey: ['poi', 'media', poi.id],
    queryFn: () => api.media.ofPoi({ poiId: poi.id }),
  })
  const t = stringsOf(lang)
  const cell = content.data?.row.cells[lang]
  const langs = (content.data?.languages ?? []).filter((l) => l.enabled).map((l) => l.lang)
  const languages = langs.length ? langs : [lang]
  const title = live.name?.trim() || cell?.text?.title || poi.name.zh
  const summary = live.summary ?? cell?.text?.summary ?? ''
  const body = live.body ?? cell?.text?.body ?? ''
  const audio = cell?.audio
  const audioUrl =
    audio?.assetId && (audio.status === 'ready' || audio.status === 'locked')
      ? assetUrl(audio.assetId)
      : null
  const items: PoiDetailMediaItem[] = (media.data?.items ?? [])
    .filter((m) => m.kind === 'image' || m.kind === 'video')
    .map((m) => ({
      kind: m.kind as 'image' | 'video',
      url: assetUrl(m.assetId),
      poster: m.posterAssetId ? assetUrl(m.posterAssetId) : null,
    }))
  const screen = SCREEN_UNITS[orient]
  const status = live.status ?? poi.status
  const style = {
    '--u': `${u}px`,
    '--fs': 1,
    width: screen.w * u,
    height: screen.h * u,
  } as CSSProperties
  const detail = (
    <div className="zj-dp-detail" data-testid="poi-preview-terminal">
      <div className="zj-dp-row">
        <span className="zj-dp-chip is-tall" style={{ pointerEvents: 'none' }}>
          <span>{t.back}</span>
        </span>
        <span className="zj-term-spacer" />
        {typeName && <span className="zj-dp-tag">{typeName}</span>}
      </div>
      <PoiDetailBody
        u={u}
        lang={lang}
        t={t}
        title={{ text: title, lang }}
        sub={[]}
        audio={audioUrl ? { url: audioUrl, lang: lang, fallbackFrom: null } : null}
        summary={summary ? { text: summary } : null}
        body={body ? { text: body } : null}
        hours={
          poi.openHours?.[0] ? { text: `${poi.openHours[0].open}–${poi.openHours[0].close}` } : null
        }
        media={items}
        carouselMs={6000}
      />
      <div className="zj-dp-actions">
        <span className="zj-dp-go" style={{ pointerEvents: 'none' }}>
          <span>{t.goHereLater}</span>
        </span>
      </div>
    </div>
  )
  const portrait = orient === 'portrait'
  return (
    <div
      className={cx('zj-term zj-dp-screen', status === 'closed' && 'opacity-80')}
      data-term-theme="light"
      data-term-orient={orient}
      style={style}
      data-testid="poi-terminal-screen"
      data-mode="detail"
    >
      <TopBar
        projectName={project?.name ?? '—'}
        languages={languages}
        lang={lang}
        onLang={onLang}
      />
      {portrait ? (
        <div className="zj-dp-body is-portrait">
          <MapPane space={space} poi={poi} u={u} height={(screen.h - 112) / 3} lang={lang} />
          <div className="zj-dp-panel is-natural">{detail}</div>
        </div>
      ) : (
        <div className="zj-dp-body is-landscape">
          <MapPane space={space} poi={poi} u={u} height={screen.h - 112} lang={lang} />
          <div className="zj-dp-panel is-side" style={{ width: 840 * u }}>
            {detail}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * 侧栏里的预览框：按可用宽度等比缩进一屏（竖屏可再按最大高度收一次），
 * 分段控件切竖 / 横，「放大看」在对话框里按 90% 屏高再画一遍。
 */
export function PoiTerminalPreview({
  space,
  poi,
  live,
  typeName,
  maxHeight,
  onExpand,
  orient,
  onOrient,
}: {
  space: Space
  poi: Poi
  live: {
    name?: string
    summary?: string
    body?: string
    status?: Poi['status']
    closedReason?: string
  }
  typeName?: string | null
  maxHeight: number
  onExpand: () => void
  orient: PreviewOrient
  onOrient: (o: PreviewOrient) => void
}) {
  const screen = SCREEN_UNITS[orient]
  const [lang, setLang] = useState<string>('zh')
  const u = useMemo(() => Math.min(maxHeight / screen.h, 1), [maxHeight, screen.h])
  return (
    <div className="flex flex-col gap-2" data-testid="poi-live-preview">
      <div className="flex items-center justify-between gap-2">
        <span className="text-small text-text-secondary">大屏预览</span>
        <span className="flex items-center gap-1">
          {/* biome-ignore lint/a11y/useSemanticElements: 一排分段按钮，fieldset 的默认边框与 legend 会打乱排版 */}
          <span role="group" className="flex gap-1" aria-label="预览方向">
            {(
              [
                ['portrait', '竖屏'],
                ['landscape', '横屏'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={orient === value}
                onClick={() => onOrient(value)}
                className={cx(
                  'min-h-8 rounded-control border px-2 py-1 text-caption transition-colors',
                  orient === value
                    ? 'border-accent-secondary text-text-primary'
                    : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                )}
              >
                {label}
              </button>
            ))}
          </span>
          <button
            type="button"
            onClick={onExpand}
            className="flex min-h-8 items-center gap-1 rounded-control border border-line-hairline px-2 py-1 text-caption text-text-secondary transition-colors hover:bg-surface-hover"
          >
            <Maximize2 className="size-4" aria-hidden />
            放大看
          </button>
        </span>
      </div>
      <div
        className="mx-auto overflow-hidden rounded-card border border-line-hairline bg-surface-sunken"
        style={{ width: screen.w * u, height: screen.h * u }}
      >
        <PoiTerminalScreen
          space={space}
          poi={poi}
          live={live}
          orient={orient}
          u={u}
          lang={lang}
          onLang={setLang}
          typeName={typeName ?? null}
        />
      </div>
    </div>
  )
}

/** 「放大看」用的全屏尺寸（按 90% 屏高算） */
export function previewUnitFor(vw: number, vh: number, orient: PreviewOrient): number {
  const screen = SCREEN_UNITS[orient]
  return Math.max(0.05, Math.min((vw * 0.9) / screen.w, (vh * 0.9) / screen.h))
}

/** 「大屏预览」浮层：按 90% 屏高等比放大，竖 / 横可切，语种可切 */
export function PoiPreviewDialog({
  open,
  onOpenChange,
  space,
  poi,
  live,
  typeName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  space: Space
  poi: Poi | null
  live: { name?: string; summary?: string; body?: string; status?: Poi['status'] }
  typeName?: string | null
}) {
  const [orient, setOrient] = useState<PreviewOrient>('portrait')
  const [size, setSize] = useState({ w: 1280, h: 800 })
  const [lang, setLang] = useState('zh')
  useEffect(() => {
    const read = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    read()
    window.addEventListener('resize', read)
    return () => window.removeEventListener('resize', read)
  }, [])
  const screen = SCREEN_UNITS[orient]
  const u = Math.max(0.05, Math.min((size.w * 0.86) / screen.w, (size.h * 0.84) / screen.h))
  return (
    <Dialog
      open={open && Boolean(poi)}
      onOpenChange={onOpenChange}
      title="大屏预览"
      width="fullscreen"
    >
      {poi && (
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-2">
            {/* biome-ignore lint/a11y/useSemanticElements: 一排分段按钮，fieldset 的默认边框与 legend 会打乱排版 */}
            <span role="group" className="flex gap-1" aria-label="预览方向">
              {(
                [
                  ['portrait', '竖屏'],
                  ['landscape', '横屏'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={orient === value}
                  onClick={() => setOrient(value)}
                  className={cx(
                    'min-h-12 rounded-control border px-3 text-small transition-colors',
                    orient === value
                      ? 'border-accent-secondary bg-surface-hover text-text-primary'
                      : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                  )}
                >
                  {label}
                </button>
              ))}
            </span>
            <span className="ml-auto font-mono text-caption text-text-muted">
              {screen.w}×{screen.h}
            </span>
          </div>
          <div className="flex justify-center">
            <div
              className="overflow-hidden rounded-card border border-line-hairline bg-surface-sunken"
              style={{ width: screen.w * u, height: screen.h * u }}
            >
              <PoiTerminalScreen
                space={space}
                poi={poi}
                live={live}
                orient={orient}
                u={u}
                lang={lang}
                onLang={setLang}
                typeName={typeName ?? null}
              />
            </div>
          </div>
        </div>
      )}
    </Dialog>
  )
}
