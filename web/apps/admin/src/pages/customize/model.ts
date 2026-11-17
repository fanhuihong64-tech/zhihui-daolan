import {
  type CustomizeField,
  type CustomizeLayerKind,
  type CustomizeSource,
  type PoiIconKey,
  type PoiType,
  type TerminalCustomization,
  type TerminalModuleKey,
  typeCategoryKey,
} from '@zhijing/contract'
import { POI_CATEGORY_GROUPS } from '@zhijing/core'
import { guessBuiltinType } from '../space-editor/builtin-poi-types.ts'

/** 首页分类：默认中文名与图标（与 @zhijing/pack 的 DEFAULT_CATEGORIES 同一组） */
export const CATEGORY_META: Record<string, { name: string; icon: PoiIconKey }> = {
  scenic: { name: '景点', icon: 'ic_poi_scenic' },
  venue: { name: '场馆', icon: 'ic_poi_exhibition' },
  service: { name: '服务', icon: 'ic_poi_visitor_center' },
  toilet: { name: '厕所', icon: 'ic_poi_toilet' },
  food: { name: '餐饮购物', icon: 'ic_poi_food' },
  transport: { name: '出入口交通', icon: 'ic_poi_entrance' },
}

export const MODULE_LABELS: Record<TerminalModuleKey, string> = {
  search: '搜索与问路',
  categories: '分类筛选',
  nearby: '附近的景区景点',
  routes: '推荐路线',
  time: '时间',
  weather: '天气',
  notices: '公告',
}

export const LANG_LABELS: Record<string, { chip: string; name: string }> = {
  'zh-Hans': { chip: '中', name: '简体中文' },
  'zh-Hant': { chip: '繁', name: '繁体中文' },
  en: { chip: 'EN', name: 'English' },
  ja: { chip: '日', name: '日语' },
  ko: { chip: '한', name: '韩语' },
}

export const SCREEN_SIZES = [32, 43, 55, 65, 86] as const
export type ScreenSize = (typeof SCREEN_SIZES)[number]

/** 字号系数（终端体验设计 §2.2）：按物理尺寸，0.85–1.25 钳制 */
const SIZE_COEF: Record<ScreenSize, number> = { 32: 1.15, 43: 1, 55: 1, 65: 0.92, 86: 0.85 }

/** 16:9 屏幕每设计单位的物理尺寸（毫米）= 短边毫米 / 1080 */
export function unitMm(inches: number) {
  const shortMm = inches * 25.4 * (9 / Math.hypot(16, 9))
  return shortMm / 1080
}

/** 预览字号倍率：物理尺寸系数 × 字体档（大字模式在标准档上再 ×1.25） */
export function fontFactor(size: ScreenSize, v: TerminalCustomization) {
  const tier = v['theme.fontScale'] === 'xlarge' ? 1.5 : v['theme.fontScale'] === 'large' ? 1.25 : 1
  const large = v['a11y.largeText'] && tier === 1 ? 1.25 : 1
  return SIZE_COEF[size] * tier * large
}

export const sizeCoef = (size: ScreenSize) => SIZE_COEF[size]

export const nearestSize = (inches: number | null | undefined): ScreenSize =>
  inches
    ? SCREEN_SIZES.reduce((best, s) => (Math.abs(s - inches) < Math.abs(best - inches) ? s : best))
    : 55

/** 按时段主题时，此刻（浏览器时区）该用哪一套 */
export function themeNow(v: TerminalCustomization, now: Date): 'dark' | 'light' {
  if (v['theme.mode'] !== 'timed') return v['theme.mode']
  const hm = now.getHours() * 60 + now.getMinutes()
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
  const light = toMin(v['theme.lightFrom'])
  const dark = toMin(v['theme.darkFrom'])
  const inLight = light < dark ? hm >= light && hm < dark : hm >= light || hm < dark
  return inLight ? 'light' : 'dark'
}

export const LAYER_LABEL: Record<CustomizeLayerKind, string> = {
  platform: '平台默认',
  template: '模板',
  project: '项目',
  device_type: '设备类型',
  group: '设备组',
  device: '单台（按设备）',
  slot: '单台',
}

export interface SourceNames {
  templates: Map<string, string>
  groups: Map<string, string>
  devices: Map<string, string>
  deviceTypes: Map<string, string>
  slots: Map<string, string>
}

/** 「这个值来自哪一层」的说法：平台默认 / 模板「日间浅色」/ 项目 / 设备组「室内组」/ 单台 */
export function sourceText(s: CustomizeSource, names: SourceNames) {
  if (s.layer === 'template') return `模板「${names.templates.get(s.ref ?? '') ?? s.ref}」`
  if (s.layer === 'group') return `设备组「${names.groups.get(s.ref ?? '') ?? '—'}」`
  if (s.layer === 'device') return `单台「${names.devices.get(s.ref ?? '') ?? '—'}」`
  if (s.layer === 'slot') return `单台「${names.slots.get(s.ref ?? '') ?? '—'}」`
  if (s.layer === 'device_type') return `设备类型「${names.deviceTypes.get(s.ref ?? '') ?? '—'}」`
  return LAYER_LABEL[s.layer]
}

const ON_OFF = (v: unknown) => (v ? '开' : '关')

/** 值的人话（差异对比与来源标注用） */
export function valueText(field: CustomizeField, value: unknown): string {
  switch (field) {
    case 'theme.mode':
      return value === 'light' ? '墨白浅色' : value === 'dark' ? '黛蓝深色' : '按时段切换'
    case 'theme.brandColor':
      return value ? String(value).toUpperCase() : '朱砂（默认）'
    case 'theme.fontScale':
      return value === 'xlarge' ? '特大字' : value === 'large' ? '大字' : '标准字'
    case 'layout.portrait':
    case 'layout.landscape':
      return value === 'large' ? '大按钮' : value === 'list' ? '列表为主' : '地图为主'
    case 'modules': {
      const list = value as Array<{ key: TerminalModuleKey; enabled: boolean }>
      return list
        .filter((m) => m.enabled)
        .map((m) => MODULE_LABELS[m.key])
        .join('、')
    }
    case 'categories': {
      const list = value as Array<{
        key: string
        typeId?: string
        enabled: boolean
        name: string | null
      }>
      // 跟随项目分类时名字在项目分类里，这里只报开了几个
      if (list.some((c) => c.typeId)) return `开 ${list.filter((c) => c.enabled).length} 个分类`
      return list
        .filter((c) => c.enabled)
        .map((c) => c.name ?? CATEGORY_META[c.key]?.name ?? c.key)
        .join('、')
    }
    case 'attract.mode':
      return value === 'still' ? '静止' : '底图慢漂移'
    case 'attract.driftSeconds':
    case 'attract.carouselSeconds':
    case 'idle.homeSeconds':
    case 'idle.attractSeconds':
    case 'standby.idleSeconds':
      return `${value} 秒`
    case 'sound.otherPercent':
      return Number(value) === 0 ? '静音' : `${value}%`
    case 'sound.periods': {
      const list = value as Array<{ from: string; to: string; percent: number }>
      return list.length
        ? list.map((p) => `${p.from}–${p.to} ${p.percent}%`).join('；')
        : '不分时段'
    }
    case 'power.offWeekdays': {
      const list = value as number[]
      const W = ['', '一', '二', '三', '四', '五', '六', '日']
      return list.length ? list.map((d) => `周${W[d]}`).join('、') : '无'
    }
    case 'languages.enabled': {
      const list = value as string[]
      return list.length ? list.map((l) => LANG_LABELS[l]?.name ?? l).join('、') : '跟随项目语种'
    }
    case 'languages.default':
      return value ? (LANG_LABELS[String(value)]?.name ?? String(value)) : '跟随项目默认'
    case 'standby.playlist': {
      const p = value as { items: unknown[]; periods: unknown[] }
      return `${p.items.length} 项${p.periods.length ? `，另有 ${p.periods.length} 个时段` : ''}`
    }
    case 'guide.tone':
      return value === 'formal' ? '庄重' : value === 'lively' ? '活泼' : '亲切'
    case 'guide.offline':
      return value === 'hide' ? '隐藏入口' : '本地问答'
    default:
      if (typeof value === 'boolean') return ON_OFF(value)
      return String(value ?? '—')
  }
}

/* ── 首页分类跟随项目分类（t3g）──────────────────────────────────── */

type SavedCategories = TerminalCustomization['categories']

export interface ProjectCategoryRow {
  typeId: string
  name: string
  enabled: boolean
}

/** 老项目的固定 6 组：一个项目分类归到哪一组（按分类图标，其次按名字猜的内置分类的图标） */
export function legacyGroupOf(type: Pick<PoiType, 'iconKey' | 'name'>): string | null {
  const icon = type.iconKey ?? guessBuiltinType(type.name.zh)?.iconKey ?? null
  if (!icon) return null
  return POI_CATEGORY_GROUPS.find((g) => g.poiIconKeys.includes(icon))?.key ?? null
}

/**
 * 定制里的首页分类 → 这一页显示的行：一行一个项目分类，默认全开。
 * - 已经按项目分类存过（有 typeId 的项）：按存的顺序与开关，后来新建的分类打开接在后面，删掉的不显示；
 * - 老项目（只有固定 6 组）：每个分类归到它那一组，继承那一组的开关与先后，归不上的打开放最后。
 */
export function projectCategoryRows(
  saved: SavedCategories,
  types: readonly Pick<PoiType, 'id' | 'name' | 'iconKey' | 'sort'>[],
): ProjectCategoryRow[] {
  const sorted = [...types].sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id))
  const row = (t: (typeof sorted)[number], enabled: boolean) => ({
    typeId: t.id,
    name: t.name.zh,
    enabled,
  })
  if (saved.some((c) => c.typeId)) {
    const byId = new Map(sorted.map((t) => [t.id, t]))
    const listed = saved.flatMap((c) => {
      const t = c.typeId ? byId.get(c.typeId) : undefined
      return t ? [row(t, c.enabled)] : []
    })
    const rest = sorted
      .filter((t) => !listed.some((r) => r.typeId === t.id))
      .map((t) => row(t, true))
    return [...listed, ...rest]
  }
  const order = new Map(saved.map((c, i) => [c.key, { i, enabled: c.enabled }]))
  return sorted
    .map((t, j) => {
      const g = legacyGroupOf(t)
      const at = g ? order.get(g) : undefined
      return { r: row(t, at?.enabled ?? true), i: at?.i ?? Number.MAX_SAFE_INTEGER, j }
    })
    .sort((a, b) => a.i - b.i || a.j - b.j)
    .map((x) => x.r)
}

/** 行 → 存进定制的值（一律带 typeId；名称跟项目分类走，不另起名） */
export function categoryValuesOf(rows: readonly ProjectCategoryRow[]): SavedCategories {
  return rows.map((r) => ({
    key: typeCategoryKey(r.typeId),
    typeId: r.typeId,
    enabled: r.enabled,
    name: null,
  }))
}

/** 预览里首页分类格子：项目分类按开关与顺序，图标取分类图标或按名字猜的内置图标 */
export function previewCategoriesOf(
  saved: SavedCategories,
  types: readonly Pick<PoiType, 'id' | 'name' | 'iconKey' | 'sort'>[],
): { key: string; name: string; icon: PoiIconKey; enabled: boolean }[] {
  const byId = new Map(types.map((t) => [t.id, t]))
  return projectCategoryRows(saved, types).map((r) => {
    const t = byId.get(r.typeId)
    const icon = t?.iconKey ?? guessBuiltinType(r.name)?.iconKey ?? 'ic_poi_scenic'
    return { key: r.typeId, name: r.name, icon, enabled: r.enabled }
  })
}
