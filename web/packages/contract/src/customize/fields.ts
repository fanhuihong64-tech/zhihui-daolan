/**
 * 终端定制的字段表（终端体验设计 §12.2）。定制值按「叶子路径」存成扁平对象：每层只写和上层不同的叶子，
 * 合并时按路径逐个覆盖，所以每个值都能说清来自哪一层；数组（模块顺序、分类、音量时段、语言）整体是一个叶子。
 *
 * 「您在这里」不在表里：它始终是朱砂，任何一层都不能定制（未登记的键整条拒收）。
 * 设备位的「您在这里」位置、屏幕尺寸、下沿离地高度在设备位上设置，不走定制。
 */
import { contrastRatio, darkenToContrast, isHexColor } from '@zhijing/core'
import { z } from 'zod'
import { idleRecenterSecondsSchema } from '../package/index.js'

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

/**
 * 跟随项目分类（t3g）：一个项目分类在首页分类里的键——「t」+ 分类 id 去掉连字符后的后 31 位
 * （内容包分类键的格式 ^[a-z][a-z0-9_]{0,31}$，旧的 6 组固定键照旧合法）。
 */
export function typeCategoryKey(typeId: string): string {
  return `t${typeId.replaceAll('-', '').toLowerCase().slice(1)}`
}

const categoryList = z
  .array(
    z.object({
      /** 旧的 6 组固定键（scenic…），或跟随项目分类时的 typeCategoryKey(typeId) */
      key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
      /** 跟随项目分类：这一项对应的项目分类；旧的固定 6 组没有 */
      typeId: z.uuid().optional(),
      enabled: z.boolean(),
      /** 自定义中文名称；null = 用默认名称（其他语种照常用默认译名） */
      name: z.string().trim().min(1).max(8).nullable(),
    }),
  )
  .superRefine((items, ctx) => {
    const keys = items.map((m) => m.key)
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', message: '分类不能重复' })
    if (items.length && !items.some((c) => c.enabled))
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

/** 待机播放的一项：素材库里的图片 / 视频，或一个点位亮点（终端用点位封面与名字） */
export const standbyItemSchema = z
  .object({
    /** 列表里的稳定标识（编辑器拖动排序用），8–36 位 */
    id: z.string().regex(/^[A-Za-z0-9_-]{4,36}$/),
    kind: z.enum(['image', 'video', 'poi']),
    /** 图片 / 视频：素材库的媒体 ID */
    mediaId: z.uuid().nullable(),
    /** 点位亮点：点位 ID */
    poiId: z.uuid().nullable(),
    /** 停留秒数；视频为 null = 播完为止 */
    seconds: z.int().min(3).max(600).nullable(),
    transition: z.enum(['fade', 'none']),
  })
  .superRefine((item, ctx) => {
    if (item.kind === 'poi' ? !item.poiId : !item.mediaId)
      ctx.addIssue({
        code: 'custom',
        message: item.kind === 'poi' ? '点位亮点要选一个点位' : '要从素材库选一张图或一段视频',
      })
    if (item.kind !== 'video' && item.seconds === null)
      ctx.addIssue({ code: 'custom', message: '图片和点位亮点要写停留几秒' })
  })
  .meta({ id: 'StandbyItem', title: '待机播放的一项' })

export type StandbyItem = z.infer<typeof standbyItemSchema>

const standbyItems = z.array(standbyItemSchema).max(60, '一个播放列表最多 60 项')

/**
 * 待机播放列表：默认一份，另可按时段（项目时区，可限星期）换一份。时段按顺序匹配，第一个命中的生效。
 * 和音量时段、开关机计划一样用 HH:MM；跨午夜的时段（from > to）表示过夜。
 */
export const standbyPlaylistSchema = z
  .object({
    items: standbyItems,
    periods: z
      .array(
        z.object({
          id: z.string().regex(/^[A-Za-z0-9_-]{4,36}$/),
          from: hhmm,
          to: hhmm,
          /** 只在这些星期生效（1 = 周一 … 7 = 周日）；空 = 每天 */
          weekdays: z.array(z.int().min(1).max(7)).max(7),
          items: standbyItems,
        }),
      )
      .max(8, '最多 8 个时段'),
  })
  .superRefine((p, ctx) => {
    p.periods.forEach((period, i) => {
      if (period.from === period.to)
        ctx.addIssue({ code: 'custom', message: `第 ${i + 1} 个时段的开始与结束不能相同` })
      if (!period.items.length)
        ctx.addIssue({ code: 'custom', message: `第 ${i + 1} 个时段还没有放内容` })
    })
  })
  .meta({ id: 'StandbyPlaylist', title: '待机播放列表（默认 + 按时段）' })

export type StandbyPlaylist = z.infer<typeof standbyPlaylistSchema>

/**
 * 每个可定制的叶子：分组、中文名、Zod 校验。顺序就是编辑器里的顺序。
 * group：theme 主题 / layout 布局 / modules 模块 / categories 分类与图标 / attract 屏保 / standby 待机播放 / schedule 计划 / language 语言与无障碍 / guide AI 向导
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
  'standby.enabled': { group: 'standby', label: '待机播放', schema: z.boolean() },
  'standby.idleSeconds': {
    group: 'standby',
    label: '无人操作多久开始播放',
    schema: z.int().min(10).max(3600),
  },
  'standby.playlist': { group: 'standby', label: '播放列表', schema: standbyPlaylistSchema },
  /** 在上层列表基础上追加（加在「平时」列表末尾）；整份替换时直接写 standby.playlist */
  'standby.add': { group: 'standby', label: '追加的项', schema: standbyItems },
  /** 在上层列表基础上去掉的项（按项 ID，对平时与各时段列表都生效） */
  'standby.remove': {
    group: 'standby',
    label: '去掉的项',
    schema: z.array(z.string().regex(/^[A-Za-z0-9_-]{4,36}$/)).max(60),
  },
  'standby.caption': {
    group: 'standby',
    label: '屏保与待机说明',
    schema: z.string().trim().max(60).nullable(),
  },
  'idle.homeSeconds': {
    group: 'schedule',
    label: '无操作回首页',
    schema: z.int().min(15).max(3600),
  },
  'idle.recenterSeconds': {
    group: 'schedule',
    label: '地图自动回中',
    schema: idleRecenterSecondsSchema,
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
  { id: 'standby', label: '待机播放' },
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
