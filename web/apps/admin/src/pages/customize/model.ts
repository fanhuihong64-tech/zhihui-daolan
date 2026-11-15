import type {
  CustomizeField,
  CustomizeLayerKind,
  CustomizeSource,
  PoiIconKey,
  TerminalCustomization,
  TerminalModuleKey,
} from '@zhijing/contract'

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
      const list = value as Array<{ key: string; enabled: boolean; name: string | null }>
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
