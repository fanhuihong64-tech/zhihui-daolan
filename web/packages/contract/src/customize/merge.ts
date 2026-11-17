/**
 * 终端定制的合并规则（终端体验设计 §12.1、§14）：`平台默认 → 平台模板 → 项目 → 设备类型 → 设备组 → 单台（设备位）`，
 * 下层只写和上层不同的叶子，按叶子路径逐个覆盖；每个叶子记下最后写它的是哪一层（「这个值来自哪一层」）。
 * 纯函数：后台预览、发布打包、测试向量都用它，结果只取决于输入。
 */
import { recenterSecondsOf } from '@zhijing/core'
import type {
  PackageCategory,
  PackageStandby,
  PackageStandbyItem,
  PackageTerminalConfig,
} from '../package/index.js'
import {
  CUSTOMIZE_FIELD_KEYS,
  CUSTOMIZE_FIELDS,
  type CustomizeField,
  type CustomizePatch,
  checkBrandColor,
  type StandbyItem,
  type StandbyPlaylist,
  TERMINAL_CATEGORY_KEYS,
  type TERMINAL_MODULE_KEYS,
  type TerminalCustomization,
} from './fields.js'

export type CustomizeLayerKind =
  | 'platform'
  | 'template'
  | 'project'
  | 'device_type'
  | 'group'
  | 'device'
  | 'slot'

export const CUSTOMIZE_LAYER_LABELS: Record<CustomizeLayerKind, string> = {
  platform: '平台默认',
  template: '模板',
  project: '项目',
  device_type: '设备类型',
  group: '设备组',
  /** 0012 的旧写法（按设备）；0018 起单台按设备位 */
  device: '单台（按设备）',
  slot: '单台',
}

/** 平台默认（终端体验设计 §10.6 / §12；与 @zhijing/pack 的 DEFAULT_TERMINAL 基础字段一致） */
export const PLATFORM_CUSTOMIZATION: TerminalCustomization = {
  'theme.mode': 'dark',
  'theme.lightFrom': '07:00',
  'theme.darkFrom': '18:30',
  'theme.brandColor': null,
  'theme.fontScale': 'standard',
  'layout.portrait': 'map',
  'layout.landscape': 'map',
  modules: [
    { key: 'search', enabled: true },
    { key: 'categories', enabled: true },
    { key: 'nearby', enabled: true },
    { key: 'routes', enabled: false },
    { key: 'time', enabled: true },
    { key: 'weather', enabled: false },
    { key: 'notices', enabled: false },
  ],
  categories: TERMINAL_CATEGORY_KEYS.map((key) => ({ key, enabled: true, name: null })),
  'attract.mode': 'drift',
  'attract.highlights': false,
  'attract.driftSeconds': 50,
  'attract.carouselSeconds': 8,
  'standby.enabled': false,
  'standby.idleSeconds': 90,
  'standby.playlist': { items: [], periods: [] },
  'standby.add': [],
  'standby.remove': [],
  'standby.caption': null,
  'idle.recenterSeconds': 15,
  'idle.homeSeconds': 60,
  'idle.attractSeconds': 180,
  'sound.keySound': true,
  'sound.otherPercent': 60,
  'sound.periods': [],
  'power.enabled': false,
  'power.on': '07:30',
  'power.off': '22:00',
  'power.offWeekdays': [],
  'languages.enabled': [],
  'languages.default': null,
  'a11y.largeText': false,
  'a11y.voice': false,
  'a11y.highContrast': false,
  'a11y.reachBand': true,
  'guide.enabled': false,
  'guide.persona': '导览员',
  'guide.tone': 'warm',
  'guide.offline': 'local',
}

export interface CustomizeTemplate {
  id: string
  name: string
  description: string
  /** 模板覆盖：竖屏与横屏布局都给，所以每个模板同时是一个竖屏模板和一个横屏模板 */
  patch: CustomizePatch
}

/** 平台内置模板（终端体验设计 §10.1、§12.2，效果图 term-08 的 A / B / C 与「列表为主」） */
export const CUSTOMIZE_TEMPLATES: readonly CustomizeTemplate[] = [
  {
    id: 'map-dark',
    name: '地图优先 · 黛蓝深色',
    description: '户外与长时间显示；地图占满，操作压在低位',
    patch: { 'theme.mode': 'dark', 'layout.portrait': 'map', 'layout.landscape': 'map' },
  },
  {
    id: 'day-light',
    name: '日间浅色 · 室内',
    description: '光线充足的游客中心；墨白浅色，布局同地图优先',
    patch: { 'theme.mode': 'light', 'layout.portrait': 'map', 'layout.landscape': 'map' },
  },
  {
    id: 'large-access',
    name: '大按钮 · 无障碍优先',
    description: '老人与轮椅使用者优先：四个大按钮、大字与语音播报默认开',
    patch: {
      'layout.portrait': 'large',
      'layout.landscape': 'large',
      'theme.fontScale': 'large',
      'a11y.largeText': true,
      'a11y.voice': true,
      'a11y.reachBand': true,
    },
  },
  {
    id: 'list-park',
    name: '列表为主 · 点位多的园区',
    description: '点位多、地图密的园区：地图缩小，附近列表放大',
    patch: { 'layout.portrait': 'list', 'layout.landscape': 'list' },
  },
]

export const templateById = (id: string | null | undefined) =>
  id ? CUSTOMIZE_TEMPLATES.find((t) => t.id === id) : undefined

export interface CustomizeLayerInput {
  layer: Exclude<CustomizeLayerKind, 'platform'>
  /** 模板 ID / 设备类型 ID / 设备组 ID / 设备 ID / 设备位 ID；项目层可空 */
  ref?: string | null | undefined
  patch: CustomizePatch
}

export interface CustomizeSource {
  layer: CustomizeLayerKind
  ref: string | null
}

export interface ResolvedCustomization {
  values: TerminalCustomization
  sources: Record<CustomizeField, CustomizeSource>
}

/**
 * 把各层方案排成合并顺序：模板 → 项目 → 设备类型 → 设备组（按 ID 升序，也就是创建先后，后建的组覆盖先建的）
 * → 单台（旧的按设备）→ 单台（设备位）。没有的层省略。
 */
export function customizeLayers(input: {
  templateId?: string | null | undefined
  /**
   * 已解析的模板（平台自建模板由服务端按「基底内置模板 + 自建覆盖」合成后传入）；
   * 给了就用它，不再按 templateId 查内置表。
   */
  template?: { id: string; patch: CustomizePatch } | null | undefined
  project?: CustomizePatch | null | undefined
  deviceType?: { id: string; patch: CustomizePatch | null | undefined } | null | undefined
  groups?: ReadonlyArray<{ id: string; patch: CustomizePatch | null | undefined }> | undefined
  device?: { id: string; patch: CustomizePatch | null | undefined } | null | undefined
  slot?: { id: string; patch: CustomizePatch | null | undefined } | null | undefined
}): CustomizeLayerInput[] {
  const out: CustomizeLayerInput[] = []
  const template = input.template ?? templateById(input.templateId)
  if (template) out.push({ layer: 'template', ref: template.id, patch: template.patch })
  if (input.project) out.push({ layer: 'project', ref: null, patch: input.project })
  if (input.deviceType?.patch)
    out.push({ layer: 'device_type', ref: input.deviceType.id, patch: input.deviceType.patch })
  for (const g of [...(input.groups ?? [])].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  ))
    if (g.patch) out.push({ layer: 'group', ref: g.id, patch: g.patch })
  if (input.device?.patch)
    out.push({ layer: 'device', ref: input.device.id, patch: input.device.patch })
  if (input.slot?.patch) out.push({ layer: 'slot', ref: input.slot.id, patch: input.slot.patch })
  return out
}

/**
 * 按顺序合并。layers 应按 模板 → 项目 → 设备组（多个时按 ID 升序，后建的组覆盖先建的）→ 单台 排好；
 * 本函数不重排，只逐层覆盖（同一层出现多次时后者覆盖前者）。
 */
export function resolveCustomization(
  layers: readonly CustomizeLayerInput[],
  platform: TerminalCustomization = PLATFORM_CUSTOMIZATION,
): ResolvedCustomization {
  const values = { ...platform } as Record<CustomizeField, unknown>
  const sources = Object.fromEntries(
    CUSTOMIZE_FIELD_KEYS.map((k) => [k, { layer: 'platform', ref: null }]),
  ) as Record<CustomizeField, CustomizeSource>
  for (const l of layers) {
    for (const key of CUSTOMIZE_FIELD_KEYS) {
      if (!Object.hasOwn(l.patch, key) || l.patch[key] === undefined) continue
      values[key] = structuredClone(l.patch[key])
      sources[key] = { layer: l.layer, ref: l.ref ?? null }
    }
  }
  return { values: values as TerminalCustomization, sources }
}

/** 字段顺序无关的稳定序列化（比较两个值是否相同） */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(value ?? null)
}

export const sameValue = (a: unknown, b: unknown) => stableStringify(a) === stableStringify(b)

export interface CustomizeChange {
  field: CustomizeField
  before: unknown
  after: unknown
}

/** 两份完整值的差异（编辑器「差异对比」、发布说明） */
export function diffCustomization(
  before: TerminalCustomization,
  after: TerminalCustomization,
): CustomizeChange[] {
  return CUSTOMIZE_FIELD_KEYS.filter((k) => !sameValue(before[k], after[k])).map((field) => ({
    field,
    before: before[field],
    after: after[field],
  }))
}

export interface CustomizeIssue {
  field: string
  message: string
  /** 品牌色不达标时的替代色 */
  suggestion?: string | undefined
}

const HERE_KEYS = /here|youarehere|you_are_here|您在这里/i

/** 逐个叶子校验一层覆盖；未登记的键给出能看懂的原因 */
export function validatePatch(input: Record<string, unknown>): {
  patch: CustomizePatch
  issues: CustomizeIssue[]
} {
  const issues: CustomizeIssue[] = []
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    if (!Object.hasOwn(CUSTOMIZE_FIELDS, key)) {
      issues.push({
        field: key,
        message: HERE_KEYS.test(key)
          ? '「您在这里」始终是朱砂，不能定制（导视的通用认知优先于品牌）'
          : `没有「${key}」这个定制项`,
      })
      continue
    }
    const field = CUSTOMIZE_FIELDS[key as CustomizeField]
    const parsed = field.schema.safeParse(value)
    if (parsed.success) {
      patch[key] = parsed.data
      continue
    }
    const first = parsed.error.issues[0]
    const params = (first as { params?: { suggestion?: string } } | undefined)?.params
    issues.push({
      field: key,
      message: `${field.label}：${first?.message ?? '值不合法'}`,
      ...(params?.suggestion ? { suggestion: params.suggestion } : {}),
    })
  }
  return { patch: patch as CustomizePatch, issues }
}

/** 合并结果的跨字段检查（单个叶子都合法但组合起来不行的） */
export function checkResolved(
  values: TerminalCustomization,
  projectLanguages: readonly string[],
): CustomizeIssue[] {
  const issues: CustomizeIssue[] = []
  if (values['theme.mode'] === 'timed' && values['theme.lightFrom'] === values['theme.darkFrom'])
    issues.push({ field: 'theme.darkFrom', message: '浅色与深色的开始时刻不能相同' })
  if (values['power.enabled'] && values['power.on'] === values['power.off'])
    issues.push({ field: 'power.off', message: '开机与关机时刻不能相同' })
  const enabled = values['languages.enabled']
  const outside = enabled.filter((l) => !projectLanguages.includes(l))
  if (outside.length)
    issues.push({
      field: 'languages.enabled',
      message: `项目还没启用 ${outside.join('、')}，先在「内容 → 语种」里启用`,
    })
  const def = values['languages.default']
  if (def && !(enabled.length ? enabled : projectLanguages).includes(def))
    issues.push({ field: 'languages.default', message: '默认语言要在可选语言里' })
  if (values['standby.enabled']) {
    const pl = effectiveStandby(values)
    if (!pl.items.length && !pl.periods.length)
      issues.push({
        field: 'standby.playlist',
        message: '待机播放开着，但播放列表是空的：从素材库加几张图片或视频',
      })
  }
  if (values['theme.brandColor']) {
    const problem = checkBrandColor(values['theme.brandColor'])
    if (problem)
      issues.push({
        field: 'theme.brandColor',
        message: problem.message,
        suggestion: problem.suggestion,
      })
  }
  return issues
}

/**
 * 合并后的定制 → 内容包清单的 terminal 块。
 * categories：默认分类定义（图标、四语名称、归入的点位图标），按定制的顺序、开关与中文名改写。
 * languages / defaultLanguage：项目语种（定制的可选语言为空时用它们，并且不写 uiLanguages）。
 */
export function toPackageTerminal(
  values: TerminalCustomization,
  ctx: {
    categories: readonly PackageCategory[]
    /** 项目分类转成的首页分类（按 typeId）；定制里有跟随项目分类的项时用它 */
    projectCategories?: ReadonlyMap<string, PackageCategory> | undefined
    languages: readonly string[]
    defaultLanguage: string
  },
): PackageTerminalConfig {
  const mods = Object.fromEntries(values.modules.map((m) => [m.key, m.enabled])) as Record<
    (typeof TERMINAL_MODULE_KEYS)[number],
    boolean
  >
  const byKey = new Map(ctx.categories.map((c) => [c.key, c]))
  const categories: PackageCategory[] = []
  // 跟随项目分类（t3g）：项目建了分类，首页分类就是项目的全部分类，默认全开。
  // - 定制里存过新口径（有 typeId 的项）：按存的顺序与开关，后来新建的打开接在后面，删掉的不出现；
  // - 老项目只存了固定 6 组：每个分类按图标归到它那一组，继承那一组的开关与先后，归不上的打开放最后。
  // 项目还没有分类时照旧走固定 6 组（内容包不变）。
  const pc = ctx.projectCategories
  const follow = Boolean(pc && pc.size > 0)
  type Entry = { key: string; typeId?: string | undefined; enabled: boolean; name: string | null }
  let entries: Entry[] = values.categories
  if (pc && follow) {
    const ids = [...pc.keys()]
    if (values.categories.some((c) => c.typeId)) {
      const listed = values.categories.filter((c) => c.typeId && pc.has(c.typeId))
      entries = [
        ...listed,
        ...ids
          .filter((id) => !listed.some((c) => c.typeId === id))
          .map((typeId) => ({ key: typeId, typeId, enabled: true, name: null })),
      ]
    } else {
      const order = new Map(values.categories.map((c, i) => [c.key, { i, enabled: c.enabled }]))
      entries = ids
        .map((typeId, j) => {
          const icon = pc.get(typeId)?.iconKey ?? ''
          const group = ctx.categories.find((g) => g.poiIconKeys.includes(icon))?.key
          const at = group ? order.get(group) : undefined
          return {
            e: { key: typeId, typeId, enabled: at?.enabled ?? true, name: null },
            i: at?.i ?? Number.MAX_SAFE_INTEGER,
            j,
          }
        })
        .sort((x, y) => x.i - y.i || x.j - y.j)
        .map((x) => x.e)
    }
  }
  for (const c of entries) {
    const def = c.typeId ? pc?.get(c.typeId) : byKey.get(c.key)
    if (!def || !c.enabled) continue
    categories.push(
      c.name
        ? {
            ...def,
            names: def.names.some((n) => n.lang === 'zh-Hans')
              ? def.names.map((n) =>
                  n.lang === 'zh-Hans' ? { lang: n.lang, text: c.name as string } : n,
                )
              : [{ lang: 'zh-Hans', text: c.name }, ...def.names],
          }
        : def,
    )
  }
  const uiLanguages = values['languages.enabled'].filter((l) => ctx.languages.includes(l))
  const pool = uiLanguages.length ? uiLanguages : [...ctx.languages]
  const uiDefault = values['languages.default']
  // 默认语言：定制给了且在可选里就用它；没给时项目默认语种不在可选里就取第一个
  const uiDefaultLanguage =
    uiDefault && pool.includes(uiDefault)
      ? uiDefault
      : pool.includes(ctx.defaultLanguage)
        ? null
        : (pool[0] ?? null)
  const mode = values['theme.mode']
  return {
    theme: mode === 'light' ? 'light' : 'dark',
    brandColor: values['theme.brandColor'] ? values['theme.brandColor'].toUpperCase() : null,
    layoutPortrait: values['layout.portrait'],
    layoutLandscape: values['layout.landscape'],
    modules: {
      search: mods.search ?? true,
      categories: mods.categories ?? true,
      nearby: mods.nearby ?? true,
      routes: mods.routes ?? false,
      time: mods.time ?? true,
      weather: mods.weather ?? false,
      notices: mods.notices ?? false,
    },
    categories,
    attractMode: values['attract.mode'],
    attractDriftMs: values['attract.driftSeconds'] * 1000,
    idleHomeSeconds: values['idle.homeSeconds'],
    idleAttractSeconds: values['idle.attractSeconds'],
    themeSchedule:
      mode === 'timed'
        ? { lightFrom: values['theme.lightFrom'], darkFrom: values['theme.darkFrom'] }
        : null,
    fontScale: values['theme.fontScale'],
    moduleOrder: values.modules.map((m) => m.key),
    attractHighlights: values['attract.highlights'],
    ...(values['standby.enabled']
      ? {
          standby: toPackageStandby(
            values['standby.idleSeconds'],
            effectiveStandby(values),
            values['standby.caption'],
          ),
        }
      : {}),
    ...(values['standby.caption'] ? { attractCaption: values['standby.caption'] } : {}),
    // 旧数据里可能存着 0–3600 的任意值：按终端同一规则规整（0 关闭，5–600 照用，其余 15），包始终合法
    idleRecenterSeconds: recenterSecondsOf(values['idle.recenterSeconds']),
    attractCarouselMs: values['attract.carouselSeconds'] * 1000,
    ...(uiLanguages.length ? { uiLanguages } : {}),
    ...(uiDefaultLanguage ? { uiDefaultLanguage } : {}),
    accessibility: {
      largeText: values['a11y.largeText'],
      voice: values['a11y.voice'],
      highContrast: values['a11y.highContrast'],
      reachBand: values['a11y.reachBand'],
    },
    sound: {
      keySound: values['sound.keySound'],
      otherPercent: values['sound.otherPercent'],
      periods: values['sound.periods'],
    },
    power: values['power.enabled']
      ? {
          on: values['power.on'],
          off: values['power.off'],
          offWeekdays: values['power.offWeekdays'],
        }
      : null,
    guide: {
      enabled: values['guide.enabled'],
      persona: values['guide.persona'],
      tone: values['guide.tone'],
      offline: values['guide.offline'],
    },
  }
}

const toPackageStandbyItems = (items: StandbyItem[]): PackageStandbyItem[] =>
  items.map((i) => ({
    kind: i.kind,
    mediaId: i.kind === 'poi' ? null : i.mediaId,
    poiId: i.kind === 'poi' ? i.poiId : null,
    durationMs: i.seconds === null ? null : i.seconds * 1000,
    transition: i.transition,
  }))

/**
 * 定制的待机播放 → 内容包 terminal.standby。媒体只写 mediaId，发布打包时（@zhijing/pack）补上包内文件路径；
 * 终端只播放有 file 的媒体项与包里有的点位，缺的跳过。
 */
export function toPackageStandby(
  idleSeconds: number,
  playlist: StandbyPlaylist,
  caption: string | null = null,
): PackageStandby {
  return {
    idleSeconds,
    ...(caption ? { caption } : {}),
    items: toPackageStandbyItems(playlist.items),
    periods: playlist.periods.map((p) => ({
      from: p.from,
      to: p.to,
      weekdays: p.weekdays,
      items: toPackageStandbyItems(p.items),
    })),
  }
}

/**
 * 这一台最终生效的待机播放列表：上层合并来的 standby.playlist，去掉 standby.remove 里的项，再在「平时」列表末尾追加 standby.add。
 * 单台要整份换一套时直接在本层写 standby.playlist（并清空 add / remove）。
 */
export function effectiveStandby(values: TerminalCustomization): StandbyPlaylist {
  const removed = new Set(values['standby.remove'])
  const keep = (items: StandbyItem[]) => items.filter((i) => !removed.has(i.id))
  const pl = values['standby.playlist']
  return {
    items: [...keep(pl.items), ...values['standby.add'].filter((i) => !removed.has(i.id))],
    periods: pl.periods.map((p) => ({ ...p, items: keep(p.items) })),
  }
}
