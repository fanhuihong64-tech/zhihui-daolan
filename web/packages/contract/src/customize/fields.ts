/**
 * 终端定制的字段表（终端体验设计 §12.2）。定制值按「叶子路径」存成扁平对象：每层只写和上层不同的叶子，
 * 合并时按路径逐个覆盖，所以每个值都能说清来自哪一层；数组（模块顺序、分类、音量时段、语言）整体是一个叶子。
 *
 * 「您在这里」不在表里：它始终是朱砂，任何一层都不能定制（未登记的键整条拒收）。
 * 设备位的「您在这里」位置、屏幕尺寸、下沿离地高度在设备位上设置，不走定制。
 */
import { contrastRatio, darkenToContrast, isHexColor } from '@zhijing/core'
import { z } from 'zod'

const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, '时刻写成 HH:MM（24 小时制）')

export const TERMINAL_MODULE_KEYS = [
  'search',
  'categories',
  'nearby',
  'routes',
  'time',
  'weather',
  'notices',
] as const
export type TerminalModuleKey = (typeof TERMINAL_MODULE_KEYS)[number]

/** 首页分类（与内容包默认分类同一组键，名称与图标见 @zhijing/pack 的 DEFAULT_CATEGORIES） */
export const TERMINAL_CATEGORY_KEYS = [
  'scenic',
  'venue',
  'service',
  'toilet',
  'food',
  'transport',
] as const
export type TerminalCategoryKey = (typeof TERMINAL_CATEGORY_KEYS)[number]

/** 主操作按钮上是白字：品牌色对白字至少 4.5:1（WCAG AA 正文） */
export const BRAND_MIN_CONTRAST = 4.5

/** 品牌色检查：合格返回 null；不合格返回原因与同色相加深后的替代色 */
export function checkBrandColor(
  color: string,
): { ratio: number; suggestion: string; message: string } | null {
  if (!isHexColor(color)) return null
  const ratio = contrastRatio(color, '#FFFFFF')
  if (ratio >= BRAND_MIN_CONTRAST) return null
  const suggestion = darkenToContrast(color, '#FFFFFF', BRAND_MIN_CONTRAST)
  return {
    ratio,
    suggestion,
    message: `白字对 ${color.toUpperCase()} 只有 ${ratio.toFixed(2)}:1，不到 ${BRAND_MIN_CONTRAST}:1；建议改用 ${suggestion}（${contrastRatio(suggestion, '#FFFFFF').toFixed(2)}:1）`,
  }
}

const brandColor = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, '品牌色写成 #RRGGBB')
  .superRefine((value, ctx) => {
    const problem = checkBrandColor(value)
    if (problem) ctx.addIssue({ code: 'custom', message: problem.message, params: problem })
  })
  .nullable()

const moduleList = z
  .array(z.object({ key: z.enum(TERMINAL_MODULE_KEYS), enabled: z.boolean() }))
  .superRefine((items, ctx) => {
    const keys = items.map((m) => m.key)
    if (new Set(keys).size !== keys.length || keys.length !== TERMINAL_MODULE_KEYS.length)
      ctx.addIssue({ code: 'custom', message: '首页模块要列全且不重复（只改顺序与开关）' })
  })

const categoryList = z
  .array(
    z.object({
      key: z.enum(TERMINAL_CATEGORY_KEYS),
      enabled: z.boolean(),
      /** 自定义中文名称；null = 用默认名称（其他语种照常用默认译名） */
      name: z.string().trim().min(1).max(8).nullable(),
    }),
  )
  .superRefine((items, ctx) => {
    const keys = items.map((m) => m.key)
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', message: '分类不能重复' })
    if (!items.some((c) => c.enabled))
      ctx.addIssue({ code: 'custom', message: '至少开一个分类（不要分类就关掉「分类筛选」模块）' })
  })

const volumePeriods = z
  .array(z.object({ from: hhmm, to: hhmm, percent: z.int().min(0).max(100) }))
  .max(8, '最多 8 个时段')

const langList = z
  .array(z.string().regex(/^(zh-Hans|zh-Hant|[a-z]{2,3})$/))
  .max(12)
  .superRefine((items, ctx) => {
    if (new Set(items).size !== items.length)
      ctx.addIssue({ code: 'custom', message: '语言不能重复' })
  })

/**
 * 每个可定制的叶子：分组、中文名、Zod 校验。顺序就是编辑器里的顺序。
 * group：theme 主题 / layout 布局 / modules 模块 / categories 分类与图标 / attract 屏保 / schedule 计划 / language 语言与无障碍 / guide AI 向导
 */
export const CUSTOMIZE_FIELDS = {
  'theme.mode': {
    group: 'theme',
    label: '主题',
    schema: z.enum(['dark', 'light', 'timed']),
  },
  'theme.lightFrom': { group: 'theme', label: '浅色开始', schema: hhmm },
  'theme.darkFrom': { group: 'theme', label: '深色开始', schema: hhmm },
  'theme.brandColor': { group: 'theme', label: '品牌色', schema: brandColor },
  'theme.fontScale': {
    group: 'theme',
    label: '字体档',
    schema: z.enum(['standard', 'large', 'xlarge']),
  },
  'layout.portrait': {
    group: 'layout',
    label: '竖屏布局',
    schema: z.enum(['map', 'large', 'list']),
  },
  'layout.landscape': {
    group: 'layout',
    label: '横屏布局',
    schema: z.enum(['map', 'large', 'list']),
  },
  modules: { group: 'modules', label: '首页模块', schema: moduleList },
  categories: { group: 'categories', label: '首页分类', schema: categoryList },
  'attract.mode': { group: 'attract', label: '屏保底图', schema: z.enum(['drift', 'still']) },
  'attract.highlights': { group: 'attract', label: '亮点轮播', schema: z.boolean() },
  'attract.driftSeconds': {
    group: 'attract',
    label: '漂移一个来回',
    schema: z.int().min(10).max(120),
  },
  'attract.carouselSeconds': {
    group: 'attract',
    label: '轮播每张',
    schema: z.int().min(3).max(60),
  },
  'idle.homeSeconds': {
    group: 'schedule',
    label: '无操作回首页',
    schema: z.int().min(15).max(3600),
  },
  'idle.attractSeconds': {
    group: 'schedule',
    label: '回首页后进屏保',
    schema: z.int().min(15).max(3600),
  },
  'sound.keySound': { group: 'schedule', label: '按键音', schema: z.boolean() },
  'sound.otherPercent': {
    group: 'schedule',
    label: '时段外音量',
    schema: z.int().min(0).max(100),
  },
  'sound.periods': { group: 'schedule', label: '时段音量', schema: volumePeriods },
  'power.enabled': { group: 'schedule', label: '开关机计划', schema: z.boolean() },
  'power.on': { group: 'schedule', label: '开机', schema: hhmm },
  'power.off': { group: 'schedule', label: '关机', schema: hhmm },
  'power.offWeekdays': {
    group: 'schedule',
    label: '全天关机',
    schema: z.array(z.int().min(1).max(7)).max(7),
  },
  'languages.enabled': { group: 'language', label: '可选语言', schema: langList },
  'languages.default': {
    group: 'language',
    label: '默认语言',
    schema: z
      .string()
      .regex(/^(zh-Hans|zh-Hant|[a-z]{2,3})$/)
      .nullable(),
  },
  'a11y.largeText': { group: 'language', label: '大字', schema: z.boolean() },
  'a11y.voice': { group: 'language', label: '语音播报', schema: z.boolean() },
  'a11y.highContrast': { group: 'language', label: '高对比', schema: z.boolean() },
  'a11y.reachBand': { group: 'language', label: '低位操作带', schema: z.boolean() },
  'guide.enabled': { group: 'guide', label: 'AI 向导', schema: z.boolean() },
  'guide.persona': {
    group: 'guide',
    label: '人设称呼',
    schema: z.string().trim().min(1).max(20),
  },
  'guide.tone': {
    group: 'guide',
    label: '语气',
    schema: z.enum(['warm', 'formal', 'lively']),
  },
  'guide.offline': {
    group: 'guide',
    label: '离线时',
    schema: z.enum(['local', 'hide']),
  },
} as const

export type CustomizeField = keyof typeof CUSTOMIZE_FIELDS
export const CUSTOMIZE_FIELD_KEYS = Object.keys(CUSTOMIZE_FIELDS) as CustomizeField[]
export type CustomizeGroup = (typeof CUSTOMIZE_FIELDS)[CustomizeField]['group']

export const CUSTOMIZE_GROUPS: ReadonlyArray<{ id: CustomizeGroup; label: string }> = [
  { id: 'theme', label: '主题' },
  { id: 'layout', label: '布局' },
  { id: 'modules', label: '首页模块' },
  { id: 'categories', label: '分类与图标' },
  { id: 'attract', label: '屏保' },
  { id: 'schedule', label: '计划' },
  { id: 'language', label: '语言与无障碍' },
  { id: 'guide', label: 'AI 向导' },
]

/** 完整（合并后）的定制值：每个叶子都有值 */
export type TerminalCustomization = {
  [K in CustomizeField]: z.output<(typeof CUSTOMIZE_FIELDS)[K]['schema']>
}
/** 一层的覆盖：只写和上层不同的叶子 */
export type CustomizePatch = Partial<TerminalCustomization>

const fieldShape = Object.fromEntries(
  CUSTOMIZE_FIELD_KEYS.map((k) => [k, CUSTOMIZE_FIELDS[k].schema.optional()]),
) as { [K in CustomizeField]: z.ZodOptional<(typeof CUSTOMIZE_FIELDS)[K]['schema']> }

/**
 * 一层的覆盖（严格：未登记的键拒收，例如想改「您在这里」颜色）。
 * 键是叶子路径（`theme.brandColor`），值按该叶子的校验。
 */
export const customizePatchSchema = z.strictObject(fieldShape).meta({
  id: 'CustomizePatch',
  title: '终端定制的一层覆盖',
  description:
    '键是叶子路径（theme.brandColor、layout.portrait、idle.homeSeconds…），只写和上层不同的项；未登记的键（如「您在这里」的颜色）整条拒收',
})

/** 完整定制值的校验（平台默认、合并结果都应通过） */
export const terminalCustomizationSchema = z.strictObject(
  Object.fromEntries(CUSTOMIZE_FIELD_KEYS.map((k) => [k, CUSTOMIZE_FIELDS[k].schema])) as {
    [K in CustomizeField]: (typeof CUSTOMIZE_FIELDS)[K]['schema']
  },
)
