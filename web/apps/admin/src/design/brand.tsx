import { Logo, LogoMark } from '@zhijing/icons'
import { color } from '@zhijing/tokens'
import { Badge, Notice, Status, TAG_COLORS, Tag, textLink } from '@zhijing/ui'
import { MapMarker, type MarkerKind } from '../pages/map-marker.tsx'
import { useResolvedTheme } from '../settings.ts'
import { Meta, Section, Specimen } from './section.tsx'

type Theme = 'light' | 'dark'
type Flat = Record<string, string | Record<string, string | Record<string, string>>>

/** 语义色的解析值（给色板标注色值用），如 'tag.azurite.dot' */
function hexOf(theme: Theme, key: string): string {
  let node: unknown = color[theme] as unknown as Flat
  for (const part of key.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[part]
  }
  return typeof node === 'string' ? node : ''
}

const cssVar = (key: string) =>
  `var(--zj-${key.replace(/\./g, '-').replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)})`

const BRAND: { key: string; name: string; use: string }[] = [
  { key: 'accent.primary', name: '朱砂', use: '发布、当前选中、您在这里、品牌印面' },
  { key: 'accent.secondary', name: '石青', use: '链接、地图选中、路线、信息提示' },
  { key: 'brand.nightRaised', name: '黛蓝', use: '导览终端深色底、启动页' },
  { key: 'tag.gamboge.dot', name: '藤黄', use: '警告、待发布、地图高亮光圈' },
  { key: 'tag.ochre.dot', name: '赭石', use: '图表与标签的第三层、人文类点位' },
  { key: 'brand.paper', name: '暖纸', use: '终端与印刷物的纸面' },
]

// 类名写全，Tailwind 才扫得到
const MARK_SIZES = [
  [16, 'size-4'],
  [24, 'size-6'],
  [32, 'size-8'],
  [48, 'size-12'],
] as const

const DATAVIZ = ['石青', '藤黄', '朱砂', '石绿', '天青', '赭石', '胭脂', '黛']

const MARKERS: { kind: MarkerKind; label: string }[] = [
  { kind: 'poi', label: '点位' },
  { kind: 'selected', label: '选中' },
  { kind: 'you-are-here', label: '您在这里' },
  { kind: 'device', label: '设备' },
]

function Swatch({ k, name, use, theme }: { k: string; name: string; use: string; theme: Theme }) {
  return (
    <li className="flex items-center gap-3">
      <span
        aria-hidden
        className="size-8 shrink-0 rounded-control border border-line-hairline"
        style={{ background: cssVar(k) }}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body text-text-primary">
          {name}
          <span className="text-text-muted"> · {use}</span>
        </span>
        <Meta>{k}</Meta>
      </span>
      <Meta className="shrink-0">{hexOf(theme, k)}</Meta>
    </li>
  )
}

/** /_design「品牌」一节：logo「径印」、品牌色、语义色、数据色、标签色、地图标记 */
export function Brand() {
  // 品牌样张只对照共享 token 的浅/深两套；护眼在浅色纸面上取浅色那组展示
  const resolved = useResolvedTheme()
  const theme: 'light' | 'dark' = resolved === 'dark' ? 'dark' : 'light'
  return (
    <Section
      id="brand"
      title="品牌"
      description="径印：一方朱砂印，小径拾级而上，止于目的地。框架保持墨白，颜色留给地图、图表、状态与标签。"
    >
      <div className="grid gap-4 desktop:grid-cols-2">
        <Specimen label="标志">
          <div className="flex flex-wrap items-end gap-6">
            {MARK_SIZES.map(([px, cls]) => (
              <span key={px} className="flex flex-col items-center gap-2">
                <LogoMark title={null} className={cls} />
                <Meta>{px}px</Meta>
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-8 gap-y-4 border-t border-line-hairline pt-4">
            <Logo variant="inline" className="h-6 w-auto" title="知径（单行）" />
            <Logo variant="lockup" className="h-12 w-auto" title="知径 Zhijing（横版）" />
            <Logo
              variant="lockup"
              tone="mono"
              className="h-12 w-auto"
              title="知径 Zhijing（纯墨）"
            />
          </div>
          <div
            data-theme={theme === 'light' ? 'dark' : 'light'}
            className="flex items-center justify-between gap-4 rounded-control bg-surface-card p-4"
          >
            <Logo variant="lockup" className="h-12 w-auto" title="知径 Zhijing（反色底）" />
            <span className="text-small text-text-muted">
              {theme === 'light' ? '深色底' : '浅色底'}
            </span>
          </div>
          <p className="text-small text-text-muted">
            安全区不小于图形标高度的四分之一；图形标最小 16px，横版最小宽
            96px。不加渐变、描边、投影，不拉伸。
          </p>
        </Specimen>

        <Specimen label="品牌色">
          <ul className="flex flex-col gap-3">
            {BRAND.map((b) => (
              <Swatch key={b.key} k={b.key} name={b.name} use={b.use} theme={theme} />
            ))}
          </ul>
        </Specimen>

        <Specimen label="状态：成功石绿 · 警告藤黄 · 危险胭脂 · 信息石青">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">已发布</Badge>
            <Badge tone="warning">待发布</Badge>
            <Badge tone="danger">发布失败</Badge>
            <Badge tone="info">草稿</Badge>
            <Badge>已归档</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Status kind="online" />
            <Status kind="warning" />
            <Status kind="fault" />
            <Status kind="offline" />
          </div>
          <div className="flex flex-col gap-2">
            <Notice tone="info">终端会在下次同步时取到新内容，通常在一分钟内。</Notice>
            <Notice tone="warning">有 2 处改动还没发布。</Notice>
            <Notice tone="danger">删除空间会一并删除其中的点位，无法恢复。</Notice>
          </div>
          <p className="text-small text-text-secondary">
            正文里的跳转用石青链接，例如{' '}
            <a href="#brand" className={textLink}>
              查看品牌规范
            </a>
            。
          </p>
        </Specimen>

        <Specimen label="标签 8 色（色点 + 浅底同色字）">
          <div className="flex flex-wrap gap-2">
            {TAG_COLORS.map((t) => (
              <Tag key={t.value} color={t.value}>
                {t.label}
              </Tag>
            ))}
          </div>
          <p className="text-small text-text-muted">
            颜色只帮助区分，意思由文字承担；底是色点的 10%（深色 16%）。
          </p>
        </Specimen>

        <Specimen label="数据色 8 色（按顺序取用）">
          <ol className="grid grid-cols-4 gap-2 tablet:grid-cols-8">
            {DATAVIZ.map((name, i) => (
              <li key={name} className="flex flex-col gap-1">
                <span
                  aria-hidden
                  className="h-12 rounded-tag"
                  style={{ background: cssVar(`chart.series.${i + 1}`) }}
                />
                <span className="text-caption text-text-secondary">
                  <span className="font-mono tabular-nums">{i + 1}</span> {name}
                </span>
                <Meta>{hexOf(theme, `dataviz.${i + 1}`)}</Meta>
              </li>
            ))}
          </ol>
          <p className="text-small text-text-muted">
            浅色下藤黄、天青对白卡不到 3:1，只做带标签的面积填充，不做细线。
          </p>
        </Specimen>

        <Specimen label="地图标记">
          <div className="flex flex-wrap items-center gap-6 rounded-control bg-surface-raised p-4">
            {MARKERS.map((m) => (
              <span key={m.kind} className="flex items-center gap-2 text-small text-text-secondary">
                <MapMarker kind={m.kind} />
                {m.label}
              </span>
            ))}
            <span className="flex items-center gap-2 text-small text-text-secondary">
              <svg aria-hidden viewBox="0 0 32 24" className="h-6 w-8">
                <polyline
                  points="2,18 12,18 12,8 30,8"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className="fill-none stroke-(--zj-map-marker-route-stroke)"
                />
              </svg>
              路线
            </span>
          </div>
          <p className="text-small text-text-muted">
            朱砂在地图上只留给「您在这里」，每屏只有一个；选中用石青加藤黄光圈。
          </p>
        </Specimen>
      </div>
    </Section>
  )
}
