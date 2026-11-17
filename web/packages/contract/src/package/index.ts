/**
 * 内容包格式 v1 命名空间 `package.*`（M3，docs/内容包格式.md）。
 *
 * 一个内容包 = 一个目录（或其 zip），根上 manifest.json + manifest.sig，其余文件都列在 manifest.files 里：
 *
 *   manifest.json        清单（本文件的 PackageManifest），签名覆盖它的原始字节
 *   manifest.sig         Ed25519 签名（base64，单行）
 *   spaces.json          PackageSpaces：空间与底图引用、配准、缩放范围
 *   pois.json            PackagePois：点位（多语言文本、类型、坐标、显示级别、底图已印标签）
 *   routes.json          PackageRoutes：路网（v1.2 起填写：节点、路段属性、米制长度、点位与设备位挂接、每个空间的寻路设置）
 *   phrases.json         PackagePhrasebook：v1.3 常用短语库（分类、短语、各语种文字与音频引用），没有短语时不出这个文件
 *   notices.json         PackageNotices：v1.5 公告（多语言标题正文、级别、带时区的生效/失效时间），没有公告时不出这个文件；
 *                        设备层里另有按设备位预过滤的 notices 字段，终端优先用设备层的
 *   device.json          PackageDevice：设备专属（您在这里、朝向、屏幕参数），单设备打包时用，可缺省
 *   devices/<slot>.json  v1.1 设备层：每个设备位一份 PackageDevice，清单 deviceLayers 列出，终端按下发指定的设备位选用
 *   blobs/<sha256>.<ext> 底图 PMTiles、图片、音频：按内容哈希寻址，两个槽共享
 *
 * 差分包（PackageDelta）= 目标版本的 manifest.json + manifest.sig + delta.json + 新增与变化的文件。
 *
 * packageSchemas 里的每一项由 tools/codegen 导出 JSON Schema，再生成 Kotlin（安卓 core/generated/pkg）。
 * 与设备协议一样只用生成器支持的子集：对象、string / number / integer / boolean、枚举、数组、可空、$ref。
 */

import { z } from 'zod'

export const PACKAGE_FORMAT = 'zhijing.package' as const
export const PACKAGE_DELTA_FORMAT = 'zhijing.package.delta' as const
export const PACKAGE_FORMAT_VERSION = 1 as const
/**
 * 格式修订号（v1.x 的 x）：只做向后兼容的增量（新增可选字段与文件），formatVersion 不变，旧终端照常读、忽略不认识的字段。
 * 1 = v1.1：多语言讲解稿、语种设置与逐语种回退、讲解音频（opus / mp3）、点位图片与视频、设备层（devices/<设备位>.json）。
 * 2 = v1.2：routes.json 填入路网（节点伪经纬度、点位 / 设备位挂接、路段类型 / 单向 / 通行时段、米制长度、每个空间的速度与台阶惩罚）。
 * 3 = v1.3：phrases.json 常用短语库（实时翻译的无模型降级）。files[].role 是 v1.0 定下的封闭枚举，旧终端遇到不认识的值会整包拒收，
 *     所以 phrases.json 登记为 role = pois（文本类 JSON，终端按路径识别），短语音频登记为 role = audio。
 * 4 = v1.4：点位图片视频播放编排（PackagePoi.playback：顺序、每张停留、视频播完下一项或循环、静音、每项说明、
 *     自动轮播 / 手动翻页、讲解与视频声音的关系）；pois.json 的 icons 项目自定义点位图标（原件 + 终端用位图，哈希寻址）。
 *     全部可选：旧终端忽略 playback 与 icons，照旧按 images / videos 显示、用内置图标。
 *     同一修订还有：设备层 devices/<设备位>.json 加 routes（发布时预计算的「这台设备到每个点位」的路线：折线、米数、步行分钟）。
 * 5 = v1.5：notices.json 公告（标题/正文多语言、级别 normal/important、生效与失效时间，均为带项目时区偏移的 ISO 8601）；
 *     设备层与 device.json 加可选字段 notices（按该设备位的作用范围预过滤：全部 / 它所在的设备组 / 单个设备位）。
 *     notices.json 装项目全部未删除公告（已过期超过 30 天的剔除，免得包越积越大）；没有公告时不出文件、设备层不带字段，
 *     旧项目的内容哈希不变。role 同 phrases 登记为 pois，终端按路径 notices.json 识别。旧终端忽略不认识的字段与文件，照常读包。
 * 6 = v1.6：现场求助（manifest.assist：急救电话 120 与景区救援电话）。可选：旧终端忽略；新终端缺省时只显示 120。
 * 7 = v1.7：点位简化——PackagePoi 加可选 tags（标签）、closed + closedReason（临时关闭：终端变灰显示原因）、
 *     blocks（内容积木块编排顺序，含 gallery 图集块：mediaIds 引用多项图片媒体）、openHours 开始按点位开放时间填写（此前恒为空数组）。
 *     全部可选/增量：旧终端忽略新字段，照常读包；关闭点位在旧终端上与正常点位无异（不变灰），不影响可用。
 * 8 = v1.8：pois.json 加可选 types（点位类型：id、iconKey、按语种的名字）与 PackagePoi.typeId，
 *     终端按当前语种显示类型名、缺译回退中文，再缺回落到分类名；旧终端忽略这两个字段，照常用分类名。
 */
export const PACKAGE_FORMAT_REVISION = 8 as const
/** 签名原文前缀（域分隔）：签名的是 `${PACKAGE_SIGNING_PREFIX}\n` + manifest.json 原始字节 */
export const PACKAGE_SIGNING_PREFIX = 'zhijing-package-v1'

const sha256Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .meta({ description: 'SHA-256（小写十六进制）' })

const pathSchema = z
  .string()
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]{1,200}$/)
  .meta({ description: '包内相对路径（不能以 / 开头、不能含 ..）' })

const langSchema = z
  .string()
  .regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
  .meta({ description: '语种（BCP 47，如 zh-Hans、en、ja、ko）' })

export const packageTextSchema = z
  .object({
    lang: langSchema,
    text: z.string(),
  })
  .meta({ id: 'PackageText', title: '一段多语言短文本' })

export const packageFileRoleSchema = z
  .enum(['spaces', 'pois', 'routes', 'device', 'basemap', 'image', 'audio', 'video'])
  .meta({ id: 'PackageFileRole', title: '包内文件用途' })

export const packageFileSchema = z
  .object({
    path: pathSchema,
    sha256: sha256Schema,
    size: z.int().nonnegative(),
    role: packageFileRoleSchema,
  })
  .meta({ id: 'PackageFile', title: '包内文件' })

export const packageThemeModeSchema = z
  .enum(['dark', 'light'])
  .meta({ id: 'PackageThemeMode', title: '主题' })

export const packageLayoutTemplateSchema = z
  .enum(['map', 'large', 'list'])
  .meta({ id: 'PackageLayoutTemplate', title: '布局模板：地图为主 / 大按钮 / 列表为主' })

export const packageAttractModeSchema = z
  .enum(['drift', 'still'])
  .meta({ id: 'PackageAttractMode', title: '屏保：底图慢漂移 / 静止' })

export const packageCategorySchema = z
  .object({
    /** 项目点位类型 ID（新）；老包是 scenic/venue/… 六个平台默认键 */
    key: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)
      .meta({ description: '分类键：项目点位类型 ID，老包为六个平台默认键' }),
    iconKey: z.string().regex(/^ic_poi_[a-z_]+$/),
    names: z.array(packageTextSchema),
    /** 归入这个分类的点位图标（老终端按图标匹配；新终端优先按 poiTypeIds） */
    poiIconKeys: z.array(z.string().regex(/^ic_poi_[a-z_]+$/)),
    /** 归入这个分类的点位类型 ID（v1.9；旧包没有这个字段，新终端回退到图标匹配） */
    poiTypeIds: z.array(z.string().min(1).max(64)).optional(),
  })
  .meta({ id: 'PackageCategory', title: '首页分类按钮' })

export const packageModulesSchema = z
  .object({
    search: z.boolean(),
    categories: z.boolean(),
    nearby: z.boolean(),
    routes: z.boolean(),
    time: z.boolean(),
    weather: z.boolean(),
    notices: z.boolean(),
  })
  .meta({ id: 'PackageModules', title: '首页模块开关' })

const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/)

export const packageModuleKeySchema = z
  .enum(['search', 'categories', 'nearby', 'routes', 'time', 'weather', 'notices'])
  .meta({ id: 'PackageModuleKey', title: '首页模块' })

export const packageThemeScheduleSchema = z
  .object({
    /** 每天从这个时刻起用浅色 */
    lightFrom: hhmm,
    /** 每天从这个时刻起用深色 */
    darkFrom: hhmm,
  })
  .meta({ id: 'PackageThemeSchedule', title: '按时段切换主题（项目时区）' })

export const packageAccessibilitySchema = z
  .object({
    largeText: z.boolean(),
    voice: z.boolean(),
    highContrast: z.boolean(),
    /** 低位操作带：主要交互压到离地 400–1200 mm（需要设备层的下沿离地高度） */
    reachBand: z.boolean(),
  })
  .meta({ id: 'PackageAccessibility', title: '无障碍默认' })

export const packageVolumePeriodSchema = z
  .object({ from: hhmm, to: hhmm, percent: z.int().min(0).max(100) })
  .meta({ id: 'PackageVolumePeriod', title: '时段音量' })

export const packageSoundSchema = z
  .object({
    keySound: z.boolean(),
    /** 时段之外的音量（0 = 静音） */
    otherPercent: z.int().min(0).max(100),
    periods: z.array(packageVolumePeriodSchema).max(8),
  })
  .meta({ id: 'PackageSound', title: '声音' })

export const packagePowerSchema = z
  .object({
    on: hhmm,
    off: hhmm,
    /** 整天不开机的星期（1 = 周一 … 7 = 周日） */
    offWeekdays: z.array(z.int().min(1).max(7)).max(7),
  })
  .meta({ id: 'PackagePower', title: '开关机计划（项目时区）' })

export const packageGuideSchema = z
  .object({
    enabled: z.boolean(),
    /** 向导自称 */
    persona: z.string().max(20),
    tone: z.enum(['warm', 'formal', 'lively']),
    /** 离线（无模型）时：local = 本地意图问答；hide = 隐藏入口 */
    offline: z.enum(['local', 'hide']),
  })
  .meta({ id: 'PackageGuide', title: '空间 AI 向导' })

export const packageStandbyItemSchema = z
  .object({
    kind: z.enum(['image', 'video', 'poi']),
    /** 素材库媒体 ID（图片 / 视频）；点位亮点为 null */
    mediaId: z.string().nullable(),
    /** 点位亮点：pois.json 里的点位 ID；图片 / 视频为 null */
    poiId: z.string().nullable(),
    /** 包内文件（图片 WebP / 视频 MP4）；打包时补上，点位亮点为 null。缺文件的媒体项终端跳过 */
    file: pathSchema.nullable().optional(),
    /** 视频封面帧（加载时先显示） */
    posterFile: pathSchema.nullable().optional(),
    /** 停留毫秒；null = 视频播完为止 */
    durationMs: z.int().min(3000).max(600_000).nullable(),
    transition: z.enum(['fade', 'none']),
  })
  .meta({ id: 'PackageStandbyItem', title: '待机播放的一项' })

export const packageStandbySchema = z
  .object({
    /** 无人操作多少秒后进入待机播放（从最后一次触摸算起） */
    idleSeconds: z.int().min(10).max(3600),
    /** 待机画面上的说明文字（缺省不显示） */
    caption: z.string().max(60).optional(),
    /** 默认播放列表 */
    items: z.array(packageStandbyItemSchema),
    /** 按时段换的播放列表（项目时区）；按顺序第一个命中的生效，from > to 表示跨午夜 */
    periods: z.array(
      z.object({
        from: hhmm,
        to: hhmm,
        weekdays: z.array(z.int().min(1).max(7)),
        items: z.array(packageStandbyItemSchema),
      }),
    ),
  })
  .meta({
    id: 'PackageStandby',
    title: '待机播放（无人时轮播图片 / 视频 / 点位亮点，触摸回首页）',
  })

export const packageLogoSchema = z
  .object({
    /** 原图（PNG / WebP / SVG 转出的 PNG） */
    file: pathSchema,
    width: z.int().positive(),
    height: z.int().positive(),
    /** 终端顶栏用（高 96 px，宽按比例） */
    topbarFile: pathSchema,
    /** 屏保 / 待机角标用（长边 640 px） */
    screensaverFile: pathSchema,
  })
  .meta({ id: 'PackageLogo', title: '项目 Logo 一种' })

export const packageBrandSchema = z
  .object({
    /** 横版 / 方版 × 浅底 / 深底；没传的为 null。终端按当前主题挑：深色主题用深底版，缺了退到另一种 */
    logos: z.object({
      horizontalLight: packageLogoSchema.nullable(),
      horizontalDark: packageLogoSchema.nullable(),
      squareLight: packageLogoSchema.nullable(),
      squareDark: packageLogoSchema.nullable(),
    }),
    /** 项目品牌色（终端定制没另设品牌色时用它） */
    brandColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .nullable(),
    /** 欢迎语（多语种；首页与待机播放的角标下方显示） */
    welcome: z.array(packageTextSchema),
  })
  .meta({ id: 'PackageBrand', title: '项目品牌（Logo、品牌色、欢迎语）' })

/** 地图自动回中秒数的取值：0（关闭）或 5–600。终端（core / 安卓 recenterSecondsOf）对其余值一律回落 15，所以后台与契约只收这两种 */
export const IDLE_RECENTER_SECONDS_HINT = '填 0 表示关闭，或填 5–600 之间的秒数'
export const idleRecenterSecondsSchema = z
  .int(IDLE_RECENTER_SECONDS_HINT)
  .min(0, IDLE_RECENTER_SECONDS_HINT)
  .max(600, IDLE_RECENTER_SECONDS_HINT)
  .refine((v) => v === 0 || v >= 5, IDLE_RECENTER_SECONDS_HINT)

export const packageTerminalConfigSchema = z
  .object({
    theme: packageThemeModeSchema,
    /** 品牌色（#RRGGBB），只替换主操作；null 用朱砂。「您在这里」始终朱砂 */
    brandColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .nullable(),
    layoutPortrait: packageLayoutTemplateSchema,
    layoutLandscape: packageLayoutTemplateSchema,
    modules: packageModulesSchema,
    categories: z.array(packageCategorySchema),
    attractMode: packageAttractModeSchema,
    /** 屏保底图漂移一个来回（毫秒，40000–60000） */
    attractDriftMs: z.int().min(10_000).max(120_000),
    /** 无操作回主界面（秒） */
    idleHomeSeconds: z.int().min(15).max(3600),
    /** 回主界面后再进屏保（秒） */
    idleAttractSeconds: z.int().min(15).max(3600),
    // ── 定制块扩展（M3 终端定制，全部可选：旧终端忽略，缺省按上面的基础字段运行） ──
    /** 按时段切换主题（项目时区的 HH:MM）；null / 缺省 = 固定用 theme */
    themeSchedule: packageThemeScheduleSchema.nullable().optional(),
    /** 字体档：standard ×1、large ×1.25、xlarge ×1.5（在物理尺寸字号系数之上再乘） */
    fontScale: z.enum(['standard', 'large', 'xlarge']).optional(),
    /** 首页模块显示顺序（modules 里开着的按这个顺序排；缺省 = 终端内置顺序） */
    moduleOrder: z.array(packageModuleKeySchema).optional(),
    /** 屏保亮点轮播：开时在漂移 / 静止底图上轮播亮点，每张停留毫秒数 */
    attractHighlights: z.boolean().optional(),
    attractCarouselMs: z.int().min(3000).max(60_000).optional(),
    /** 终端界面可选语言与默认语言（缺省 = 清单的 languages / defaultLanguage） */
    uiLanguages: z.array(langSchema).optional(),
    uiDefaultLanguage: langSchema.optional(),
    /** 无障碍默认值（游客仍可在终端上临时切换，闲置清理后回到这里） */
    accessibility: packageAccessibilitySchema.optional(),
    /** 声音：按键音与按时段音量 */
    sound: packageSoundSchema.optional(),
    /** 开关机计划；null / 缺省 = 常开 */
    power: packagePowerSchema.nullable().optional(),
    /** 空间 AI 向导 */
    guide: packageGuideSchema.optional(),
    /** 待机播放（0018）：开着时取代地图漂移屏保；缺省 = 旧的屏保 */
    standby: packageStandbySchema.optional(),
    /** 屏保 / 待机的说明文字（0018；缺省 = 项目名下的默认引导语） */
    attractCaption: z.string().max(60).optional(),
    /** 无人操作多少秒后地图自动回到「您在这里」（0 = 关闭，否则 5–600；缺省 15，与终端 recenterSecondsOf 一致） */
    idleRecenterSeconds: idleRecenterSecondsSchema.optional(),
  })
  .meta({ id: 'PackageTerminalConfig', title: '终端定制（主题、布局、模块、屏保、闲置）' })

export const packageLanguageSchema = z
  .object({
    lang: langSchema,
    /** 语种选择器上的自称（日本語、한국어） */
    displayName: z.string(),
    /** 这个语种缺内容时先回退到哪种语言；null = 直接走清单的 fallbackLanguages */
    fallbackLang: langSchema.nullable(),
  })
  .meta({ id: 'PackageLanguage', title: '语种设置（v1.1）' })

export const packageMediaTierSchema = z.enum(['compact', 'standard', 'full']).meta({
  id: 'PackageMediaTier',
  title: '媒体档位',
  description:
    'compact：只带 960 宽 WebP，不带视频；standard：1920 宽 WebP + 320 缩略图 + 视频；full：原图 + 320 缩略图 + 视频',
})

export const packageDeviceLayerSchema = z
  .object({
    slotId: z.string(),
    /** devices/<slotId>.json */
    file: pathSchema,
    /** 发布时绑定在这个设备位上的设备（离线 U 盘导入、还没收到过下发指令时据此认领） */
    deviceIds: z.array(z.string()),
    /** 设备位的设备类型键（guide / signage / kiosk / doorplate …）；终端暂不使用，预留 */
    deviceType: z.string().optional(),
  })
  .meta({ id: 'PackageDeviceLayer', title: '设备层引用（v1.1）' })

/** 全国急救电话：终端「身体不适」时与景区救援电话同屏显示 */
export const ASSIST_EMERGENCY_PHONE = '120' as const

export const packageAssistSchema = z
  .object({
    emergencyPhone: z.string().max(32).meta({ description: '急救电话，固定 120' }),
    rescuePhone: z
      .string()
      .max(32)
      .nullable()
      .meta({ description: '景区救援电话（后台项目设置）；没配为 null，终端只显示 120' }),
  })
  .meta({ id: 'PackageAssist', title: '现场求助（v1.6）' })

export type PackageAssist = z.infer<typeof packageAssistSchema>

/**
 * 终端屏上该显示哪些电话（Node 与 Kotlin 共用向量 android/core/src/test/resources/assist-v16.json）：
 * 身体不适 → 120 与救援电话；断网 → 救援电话（没配时 120）；其他原因联网时不显示电话。
 */
export function assistPhonesFor(
  assist: PackageAssist | null | undefined,
  input: { reason: 'unwell' | 'directions' | 'lost' | 'other'; online: boolean },
): string[] {
  const emergency = assist?.emergencyPhone || ASSIST_EMERGENCY_PHONE
  const rescue = assist?.rescuePhone?.trim() || null
  const out: string[] = []
  if (input.reason === 'unwell') out.push(emergency)
  if (rescue && (input.reason === 'unwell' || !input.online)) out.push(rescue)
  if (!input.online && !rescue && !out.includes(emergency)) out.push(emergency)
  return out
}

export const packageManifestSchema = z
  .object({
    format: z.literal(PACKAGE_FORMAT),
    formatVersion: z.int().min(PACKAGE_FORMAT_VERSION).max(PACKAGE_FORMAT_VERSION),
    projectId: z.string(),
    projectNames: z.array(packageTextSchema),
    /** 项目内递增的发布版本号 */
    releaseSeq: z.int().nonnegative(),
    /** 内容哈希：files 按 path 排序后逐行 `path\tsha256\tsize\n` 的 SHA-256 */
    contentHash: sha256Schema,
    generatedAt: z.string().meta({ description: 'ISO 8601 UTC' }),
    /** 签名密钥标识（公钥 SHA-256 前 16 位十六进制） */
    keyId: z.string().regex(/^[0-9a-f]{16}$/),
    languages: z.array(langSchema),
    defaultLanguage: langSchema,
    /** 回退链：游客选的语种缺内容时依次尝试 */
    fallbackLanguages: z.array(langSchema),
    timeZone: z.string(),
    terminal: packageTerminalConfigSchema,
    files: z.array(packageFileSchema),
    /** v1.1：格式修订号（缺省 = 0，即 v1.0） */
    formatRevision: z.int().nonnegative().optional(),
    /** v1.1：每种语种的显示名与它自己的回退语种（项目语言设置）；缺省时只用 fallbackLanguages */
    languageSettings: z.array(packageLanguageSchema).optional(),
    /** v1.1：图片与视频的档位（打包时按它挑缩略图尺寸、是否带原图与视频） */
    mediaTier: packageMediaTierSchema.optional(),
    /** v1.1：设备层。每个设备位一份 devices/<设备位 ID>.json（也列在 files 里，签名覆盖），终端按下发时指定的设备位选用 */
    deviceLayers: z.array(packageDeviceLayerSchema).optional(),
    /** 0018：项目品牌（Logo 与派生尺寸、品牌色、欢迎语）；缺省 = 没设品牌，终端用项目名 */
    brand: packageBrandSchema.optional(),
    /** v1.6：现场求助的急救与景区救援电话 */
    assist: packageAssistSchema.optional(),
  })
  .meta({ id: 'PackageManifest', title: '内容包清单' })

export const packageBasemapSchema = z
  .object({
    /** 底图 PMTiles 在包内的路径（blobs/<sha256>.pmtiles） */
    file: pathSchema,
    sha256: sha256Schema,
    width: z.int().positive(),
    height: z.int().positive(),
    maxLevel: z.int().nonnegative(),
    zoomOffset: z.int().nonnegative(),
    tileSize: z.int().positive(),
    /** MapLibre 缩放范围：minZoom = zoomOffset，maxZoom = zoomOffset + maxLevel + 1（原图 ×2） */
    minZoom: z.number(),
    maxZoom: z.number(),
  })
  .meta({ id: 'PackageBasemap', title: '底图引用与缩放范围' })

export const packageGeorefSchema = z
  .object({
    /** 像素 → 局部平面米：E = a·x + b·y + c，N = d·x + e·y + f；原点为 originLng / originLat */
    a: z.number(),
    b: z.number(),
    c: z.number(),
    d: z.number(),
    e: z.number(),
    f: z.number(),
    originLng: z.number(),
    originLat: z.number(),
    /** 每像素米数（取变换的平均尺度），算距离用 */
    metersPerPixel: z.number().positive(),
  })
  .meta({ id: 'PackageGeoref', title: '配准' })

export const packageSpaceSchema = z
  .object({
    id: z.string(),
    names: z.array(packageTextSchema),
    basemap: packageBasemapSchema,
    georef: packageGeorefSchema.nullable(),
  })
  .meta({ id: 'PackageSpace', title: '空间' })

export const packageSpacesSchema = z
  .object({ spaces: z.array(packageSpaceSchema) })
  .meta({ id: 'PackageSpaces', title: 'spaces.json' })

export const packageDisplayLevelSchema = z
  .enum(['far', 'mid', 'near'])
  .meta({ id: 'PackageDisplayLevel', title: '最远可见档' })

export const packagePoiTextSchema = z
  .object({
    lang: langSchema,
    title: z.string(),
    summary: z.string().nullable(),
    body: z.string().nullable(),
    /** v1.1：讲解稿（朗读用；为空时音频按正文生成） */
    script: z.string().nullable().optional(),
  })
  .meta({ id: 'PackagePoiText', title: '点位在一种语言下的文本' })

export const packageMediaRefSchema = z
  .object({
    lang: langSchema.nullable(),
    file: pathSchema,
    sha256: sha256Schema,
    durationMs: z.int().nonnegative().nullable(),
    /** v1.1：文件格式（opus / mp3 / webp / avif / jpeg / png / mp4 …） */
    format: z
      .string()
      .regex(/^[a-z0-9]{2,8}$/)
      .optional(),
    /** v1.1：文件字节数 */
    size: z.int().nonnegative().optional(),
    width: z.int().positive().nullable().optional(),
    height: z.int().positive().nullable().optional(),
    /** v1.1：图片与视频的用途 */
    role: z.enum(['cover', 'gallery', 'video']).nullable().optional(),
    /** v1.1：列表用的小图（320 宽 WebP）；视频为封面帧 */
    thumbFile: pathSchema.nullable().optional(),
    /** v1.1：视频封面帧（WebP） */
    posterFile: pathSchema.nullable().optional(),
    /**
     * v1.7（R25）：媒体资产 id（media_assets.id），只对点位图片/视频给出——blocks 的
     * mediaId / mediaIds 引用的就是这个 id，终端据此把图集块/媒体块对到具体文件；
     * 讲解音频不给（音频块不引用单项）。旧包没有此字段，终端按默认编排显示。
     */
    id: z.string().optional(),
  })
  .meta({ id: 'PackageMediaRef', title: '音频 / 图片 / 视频引用（哈希寻址）' })

export const packagePlaybackItemSchema = z
  .object({
    kind: z.enum(['image', 'video']),
    /** 指向本点位 images[].file 或 videos[].file（同一个包内路径） */
    file: pathSchema,
    /** 图片停留毫秒（已按点位默认值填好）；视频为片长（可能未知） */
    durationMs: z.int().nonnegative().nullable(),
    /** 视频播完：next = 下一项；loop = 循环这一段（自动轮播时也不往下走）。图片为 null */
    videoEnd: z.enum(['next', 'loop']).nullable().optional(),
    /** 视频静音播放（narration = mute_video 时终端在讲解进行中也会静音） */
    muted: z.boolean().optional(),
    /** 每项说明（按启用语种，可为空数组） */
    captions: z.array(packageTextSchema).optional(),
  })
  .meta({ id: 'PackagePlaybackItem', title: '点位播放顺序中的一项（v1.4）' })

export const packagePoiPlaybackSchema = z
  .object({
    /** auto = 自动轮播；manual = 游客自己翻页 */
    advance: z.enum(['auto', 'manual']),
    /** 图片默认停留毫秒（items 里已逐项填好，这里留作终端新加图片时的缺省） */
    imageMs: z.int().min(1000).max(120_000),
    /** pause_narration = 播视频（有声）时暂停讲解；mute_video = 讲解照常、视频静音 */
    narration: z.enum(['pause_narration', 'mute_video']),
    /** 按播放顺序排好；compact 档不带视频时视频项也会被去掉 */
    items: z.array(packagePlaybackItemSchema),
  })
  .meta({ id: 'PackagePoiPlayback', title: '点位图片视频播放编排（v1.4）' })

/**
 * 点位类型（v1.8）：图例与详情页、列表行的类型名。names 按语种给（zh-Hans / en / ja……），
 * 终端沿语种回退链取，缺译回退中文；旧包没有 types 时终端照旧用分类名。
 */
export const packagePoiTypeSchema = z
  .object({
    id: z.string(),
    /** 类型图标位；没配时为 null（终端按点位自己的 iconKey 画） */
    iconKey: z
      .string()
      .regex(/^ic_poi_[a-z_]+$/)
      .nullable(),
    names: z.array(packageTextSchema),
  })
  .meta({ id: 'PackagePoiType', title: '点位类型（v1.8）' })

export const packagePoiSchema = z
  .object({
    id: z.string(),
    spaceId: z.string(),
    code: z.string().nullable(),
    iconKey: z.string().regex(/^ic_poi_[a-z_]+$/),
    /** 底图像素坐标 */
    x: z.number(),
    y: z.number(),
    displayLevel: packageDisplayLevelSchema,
    /** 底图上已印有这个点位的名称：终端中档不再贴名称牌，避免和底图打架 */
    labelPrinted: z.boolean(),
    texts: z.array(packagePoiTextSchema),
    aliases: z.array(z.string()),
    /** 检索键：名称与别名的全拼、首字母（小写、无空格），由打包时生成 */
    searchKeys: z.array(z.string()),
    openHours: z.array(packageTextSchema),
    /** v1.7：自由标签（主题、线路等）；旧包没有此字段 */
    tags: z.array(z.string()).optional(),
    /** v1.7：临时关闭（终端变灰并显示 closedReason）；缺省 = 正常开放 */
    closed: z.boolean().optional(),
    /** v1.7：关闭原因（按语种）；closed 为 true 时给出 */
    closedReason: z.array(packageTextSchema).optional(),
    /** v1.7：内容积木块编排；缺省时终端按文字→媒体→音频默认顺序显示。gallery = 图集块，mediaIds 为 poi_media 关联 id 列表 */
    blocks: z
      .array(
        z.object({
          kind: z.enum(['text', 'media', 'audio', 'gallery']),
          mediaId: z.string().optional(),
          mediaIds: z.array(z.string()).optional(),
        }),
      )
      .optional(),
    images: z.array(packageMediaRefSchema),
    /** 讲解音频：每个（语种 × 格式）一条；终端取 opus，H5 取 mp3 */
    audio: z.array(packageMediaRefSchema),
    /** v1.1：视频（mediaTier = compact 时不带） */
    videos: z.array(packageMediaRefSchema).optional(),
    /** v1.4：图片视频播放编排；点位没有图片视频时不出这个字段 */
    playback: packagePoiPlaybackSchema.optional(),
    /** v1.8：点位类型 id（pois.json 的 types 里引用）；旧包没有此字段 */
    typeId: z.string().nullable().optional(),
  })
  .meta({ id: 'PackagePoi', title: '点位' })

/**
 * 项目自定义点位图标（迁移 0016 的 project_poi_icons）：后台按图标位上传了 SVG / PNG 的，打包时放进 blobs/，
 * 按内容哈希去重（同一张图给多个图标位只存一份）。终端读 rasterFile（PNG，按单色剪影着墨白色），
 * 网页读 file（原件）；缺省或解析失败一律回到内置图标。字段全部可选：旧终端忽略 icons，照常用内置图标。
 */
export const packagePoiIconSchema = z
  .object({
    iconKey: z.string().regex(/^ic_poi_[a-z_]+$/),
    /** 原件（svg / png） */
    file: pathSchema,
    sha256: sha256Schema,
    /** 原件格式（svg / png；用字符串而不是枚举：以后加格式时旧终端不会因为不认识的值整包解析失败） */
    format: z.string().regex(/^[a-z0-9]{2,8}$/),
    size: z.int().nonnegative(),
    /** 终端用的位图（PNG，长边 128）；原件就是 PNG 时与 file 相同；打包环境不能转 SVG 时为 null */
    rasterFile: pathSchema.nullable().optional(),
    rasterSha256: sha256Schema.nullable().optional(),
  })
  .meta({ id: 'PackagePoiIcon', title: '项目自定义点位图标（v1.4）' })

export const packagePoisSchema = z
  .object({
    pois: z.array(packagePoiSchema),
    /** v1.4：项目自定义点位图标（可选；没有上传任何图标时不出这个字段，老项目内容哈希不变） */
    icons: z.array(packagePoiIconSchema).optional(),
    /** v1.8：点位类型（未删除的；可选，旧包没有这个字段） */
    types: z.array(packagePoiTypeSchema).optional(),
  })
  .meta({ id: 'PackagePois', title: 'pois.json' })

export const packageRouteNodeSchema = z
  .object({
    id: z.string(),
    spaceId: z.string(),
    /** 底图像素（左上原点） */
    x: z.number(),
    y: z.number(),
    /** v1.2：伪经纬度（与底图同一投影，MapLibre 直接用）；缺省时终端按底图尺寸自己换算 */
    lng: z.number().nullable().optional(),
    lat: z.number().nullable().optional(),
    /** v1.2：挂接的点位（该点位在路网上的入口；一张网里一个点位只挂一个节点） */
    poiId: z.string().nullable().optional(),
    /** v1.2：挂接的设备位（「您在这里」的出发点） */
    slotId: z.string().nullable().optional(),
  })
  .meta({ id: 'PackageRouteNode', title: '路网节点' })

export const packageRouteEdgeKindSchema = z
  .enum(['walkway', 'road', 'stairs', 'ramp'])
  .meta({ id: 'PackageRouteEdgeKind', title: '路段类型：步道 / 车行道 / 台阶 / 坡道' })

export const packageRouteHoursSchema = z
  .object({
    from: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
    to: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  })
  .meta({ id: 'PackageRouteHours', title: '通行时段（项目时区 HH:MM，可跨午夜）' })

export const packageRouteEdgeSchema = z
  .object({
    id: z.string(),
    from: z.string(),
    to: z.string(),
    /** 沿线像素折线（含两端）：[x0, y0, x1, y1, …]；v1.2 的路段是两节点间直线，就是两端 */
    path: z.array(z.number()),
    /** 米（保存路网时按配准或手填比例尺算好）；为空表示这张网没有尺度，终端不显示米数与用时 */
    lengthMeters: z.number().nullable(),
    /** 无障碍可通行；台阶一律为 false */
    accessible: z.boolean(),
    /** v1.2：路段类型（缺省按 walkway） */
    kind: packageRouteEdgeKindSchema.optional(),
    /** v1.2：单向（只能 from → to） */
    oneway: z.boolean().optional(),
    /** v1.2：通行时段，为空表示全天 */
    openHours: packageRouteHoursSchema.nullable().optional(),
  })
  .meta({ id: 'PackageRouteEdge', title: '路网路段' })

export const packageRouteNetworkSchema = z
  .object({
    spaceId: z.string(),
    /** 步行速度（米 / 秒），普通 1.1、无障碍 0.8 */
    walkSpeed: z.number().positive(),
    accessibleSpeed: z.number().positive(),
    /** 普通模式下台阶的代价倍数（≥ 1） */
    stairsPenalty: z.number().min(1),
    /** 长度单位：m = 每条路段都有 lengthMeters；px = 没有尺度（只给路线与相对长短，不报米数与时间） */
    unit: z.enum(['m', 'px']),
  })
  .meta({ id: 'PackageRouteNetwork', title: '一个空间的路网设置（v1.2）' })

export const packageRoutesSchema = z
  .object({
    nodes: z.array(packageRouteNodeSchema),
    edges: z.array(packageRouteEdgeSchema),
    /** v1.2：每个有路网的空间一条；缺省（v1.0 / v1.1 包）表示没有路网 */
    networks: z.array(packageRouteNetworkSchema).optional(),
  })
  .meta({ id: 'PackageRoutes', title: 'routes.json（路网，v1.2 起填写）' })

export const packageNoticeSchema = z
  .object({
    id: z.string(),
    /** 各语种标题（只含项目启用语种，至少有项目默认语言） */
    titles: z.array(packageTextSchema),
    /** 各语种正文（只含项目启用语种） */
    bodies: z.array(packageTextSchema),
    /** 级别：普通 / 重要（重要公告在首页排前、屏保也显示最新一条） */
    level: z.enum(['normal', 'important']),
    /** 生效时间：带项目时区偏移的 ISO 8601（如 2026-11-09T08:00:00+08:00） */
    startsAt: z.string(),
    /** 失效时间：同上；为 null 表示一直有效（不到期） */
    endsAt: z.string().nullable(),
  })
  .meta({ id: 'PackageNotice', title: '公告（v1.5）' })

export const packageNoticesSchema = z
  .object({
    /** 项目全部未删除公告（已过期超过 30 天的已剔除）；作用范围不在这里，设备层已按设备位预过滤 */
    notices: z.array(packageNoticeSchema),
  })
  .meta({ id: 'PackageNotices', title: 'notices.json（公告，v1.5）' })

export const packageDeviceRouteSchema = z
  .object({
    poiId: z.string(),
    reachable: z.boolean(),
    /** 折线（底图像素，含起点与终点）：[x0, y0, x1, y1, …]；到不了时为空 */
    path: z.array(z.number()),
    /** 米；这张网没有尺度时为空 */
    meters: z.number().nullable(),
    /** 步行分钟（向上取整，至少 1）；没有尺度时为空 */
    minutes: z.int().nullable(),
    hasStairs: z.boolean(),
  })
  .meta({ id: 'PackageDeviceRoute', title: '设备到一个点位的预计算路线（v1.4）' })

export const packageDeviceSchema = z
  .object({
    deviceId: z.string().nullable(),
    slotName: z.string().nullable(),
    /** 「您在这里」：所在空间与底图像素；null 表示未设定（不显示朱砂标记） */
    hereSpaceId: z.string().nullable(),
    hereX: z.number().nullable(),
    hereY: z.number().nullable(),
    /** 屏幕朝向（度，顺时针，0 = 底图上方）；只用于导航文案，不旋转地图 */
    headingDeg: z.number().nullable(),
    diagonalInches: z.number().nullable(),
    bottomHeightMm: z.int().nullable(),
    /** v1.1：设备位 ID（设备层文件里有） */
    slotId: z.string().nullable().optional(),
    /** v1.1：屏幕方向（auto = 跟随传感器 / 系统设置） */
    orientation: z.enum(['portrait', 'landscape', 'auto']).nullable().optional(),
    /**
     * v1.4：发布时预计算的「从这台设备到每个点位」的最短路线（A*，没挂上路网的按垂足吸附）。终端直接画；
     * 缺省（旧包）或路网改过时终端用本地寻路。path 为底图像素折线 [x0, y0, x1, y1, …]。
     */
    routes: z.array(packageDeviceRouteSchema).optional(),
    /**
     * B3-3：这台设备本地寻路的起点（设备层现算时写入）。x / y 是设备位当前坐标；
     * anchorNodeId 是它在 routes.json 里的入口节点，null 表示没有入口（终端按 x, y 垂足临时挂接）。
     * 旧终端忽略本字段；新终端优先用它，routes.json 里与之冲突的 slotId 节点忽略。
     */
    routeOrigin: z
      .object({
        x: z.number(),
        y: z.number(),
        anchorNodeId: z.string().nullable(),
      })
      .optional(),
    /**
     * v1.5：作用到这台设备的公告（发布时按设备位预过滤，含「全部」与它所在设备组的公告），
     * 与 notices.json 同形状；终端优先用这里的，没有才回退 notices.json。没有适用公告时不带这个字段。
     */
    notices: z.array(packageNoticeSchema).optional(),
    /** 终端定制的设备层覆盖：这台设备（设备组 / 单台层合并后）与清单 terminal 不同时才有，是完整配置，整体替换清单的 */
    terminal: packageTerminalConfigSchema.optional(),
  })
  .meta({ id: 'PackageDevice', title: 'device.json（设备专属）' })

export const packagePhraseCategorySchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    names: z.array(packageTextSchema),
  })
  .meta({ id: 'PackagePhraseCategory', title: '短语分类（v1.3，数组顺序即显示顺序）' })

export const packagePhraseSchema = z
  .object({
    id: z.string(),
    categoryKey: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    /** 意图键（toilet、exit、lost_child……） */
    intent: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    /** 各语种文字（只含项目启用语种） */
    texts: z.array(packageTextSchema),
    /** 预生成音频：每个（语种 × 格式）一条，终端取 opus、手机取 mp3；音频跟着实际显示的那条文字的语种走 */
    audio: z.array(packageMediaRefSchema),
  })
  .meta({ id: 'PackagePhrase', title: '常用短语（v1.3）' })

export const packagePhrasebookSchema = z
  .object({
    categories: z.array(packagePhraseCategorySchema),
    /** 按分类顺序、分类内排序排好；只含启用的短语 */
    phrases: z.array(packagePhraseSchema),
  })
  .meta({ id: 'PackagePhrasebook', title: 'phrases.json（常用短语库，v1.3）' })

export const packageDeltaSchema = z
  .object({
    format: z.literal(PACKAGE_DELTA_FORMAT),
    formatVersion: z.int().min(PACKAGE_FORMAT_VERSION).max(PACKAGE_FORMAT_VERSION),
    projectId: z.string(),
    baseContentHash: sha256Schema,
    targetContentHash: sha256Schema,
    /** 本包里随附的文件（新增与内容变化的） */
    added: z.array(packageFileSchema),
    /** 目标版本不再引用的路径 */
    removed: z.array(pathSchema),
  })
  .meta({ id: 'PackageDelta', title: 'delta.json（差分包）' })

/**
 * 下发要约（M3 I1 同步引擎）：随设备指令 updateContent 下发，终端据此选差分或完整包下载、校验、切换。
 * 下载地址是限时签名链接（GET，支持 Range 断点续传），不需要额外的认证头。
 */
export const packageDownloadSchema = z
  .object({
    url: z.string().min(1).max(2048).meta({ description: '限时签名下载地址（GET，支持 Range）' }),
    size: z.int().nonnegative().meta({ description: '文件字节数' }),
    sha256: sha256Schema.meta({ description: '整个 zip 文件的 SHA-256，下载完先比对' }),
  })
  .meta({ id: 'PackageDownload', title: '包下载地址' })

export const packageDeltaOfferSchema = z
  .object({
    url: z.string().min(1).max(2048),
    size: z.int().nonnegative(),
    sha256: sha256Schema,
    baseContentHash: sha256Schema.meta({
      description: '差分基线：终端当前槽的内容哈希等于它才能用这个差分包',
    }),
  })
  .meta({ id: 'PackageDeltaOffer', title: '差分包下载地址' })

export const packageSwitchWhenSchema = z.enum(['immediate', 'idle']).meta({
  id: 'PackageSwitchWhen',
  title: '切换时机',
  description: 'immediate 校验后立即切换；idle 等无人操作（回到主界面或屏保）时再切换',
})

/** 「有新内容正在更新」提示的种类（B3-5，可选字段；缺省时终端按 content、非 quiet 处理） */
export const updateContentNoticeKindSchema = z
  .enum(['content', 'customize', 'standby', 'settings', 'device_layer'])
  .meta({ id: 'UpdateContentNoticeKind', title: '更新提示种类' })

/** updateContent 的可选提示（B3-5）：终端收到指令时先在任意页面显示，不必等下载进度页 */
export const updateContentNoticeSchema = z
  .object({
    kind: updateContentNoticeKindSchema,
    versionLabel: z.string().min(1).max(32).meta({ description: '给人看的内容版本号（如 ZJ1.1）' }),
    estimatedBytes: z
      .int()
      .nonnegative()
      .meta({ description: '这台设备预计要下载的字节数（差分匹配时用差分大小，否则整包）' }),
    title: z.string().min(1).max(20).meta({ description: '提示条标题，默认「有新内容正在更新」' }),
    quiet: z
      .boolean()
      .meta({ description: 'true 时终端不打扰游客，只在维护页显示（设备层小差分默认 quiet）' }),
  })
  .meta({ id: 'UpdateContentNotice', title: '更新提示' })

export const updateContentParamsSchema = z
  .object({
    releaseId: z.string().min(1).max(64),
    rolloutId: z.string().min(1).max(64),
    releaseSeq: z.int().positive(),
    contentHash: sha256Schema.meta({
      description: '目标版本内容哈希；终端当前已是它则直接回执成功',
    }),
    full: packageDownloadSchema,
    deltas: z
      .array(packageDeltaOfferSchema)
      .max(8)
      .meta({ description: '相对仍在用的旧版本的差分包，按基线挑一个；都不匹配时下载完整包' }),
    switchWhen: packageSwitchWhenSchema,
    maxBytesPerSecond: z
      .int()
      .positive()
      .nullable()
      .meta({ description: '下载限速（字节/秒）；null 不限' }),
    slotId: z.string().max(64).nullable().optional().meta({
      description:
        '内容包 v1.1 设备层：这台设备当前绑定的设备位（终端据此选用 devices/<slotId>.json）；null = 未绑定',
    }),
    notice: updateContentNoticeSchema.optional().meta({
      description:
        'B3-5 可选：新 App 收到指令即显示「有新内容正在更新」；旧 App 忽略此字段，行为不变。缺失按 content、非 quiet 处理',
    }),
  })
  .meta({ id: 'UpdateContentParams', title: '更新内容' })

export const packageSyncStageSchema = z
  .enum(['downloading', 'verifying', 'waiting_idle', 'switching'])
  .meta({ id: 'PackageSyncStage', title: '同步阶段' })

/** 指令回执 phase = progress 时 result 的结构（终端每 5% 或每 2 秒最多报一次） */
export const updateContentProgressSchema = z
  .object({
    stage: packageSyncStageSchema,
    via: z.enum(['delta', 'full']),
    bytes: z.int().nonnegative(),
    total: z.int().nonnegative(),
  })
  .meta({ id: 'UpdateContentProgress', title: '更新进度' })

/** 指令回执 phase = succeeded 时 result 的结构 */
export const updateContentResultSchema = z
  .object({
    contentHash: sha256Schema,
    releaseSeq: z.int().positive(),
    via: z.enum(['delta', 'full', 'none']).meta({ description: 'none：本来就是这个版本' }),
  })
  .meta({ id: 'UpdateContentResult', title: '更新结果' })

export type UpdateContentNoticeKind = z.infer<typeof updateContentNoticeKindSchema>
export type UpdateContentNotice = z.infer<typeof updateContentNoticeSchema>
export type UpdateContentParams = z.infer<typeof updateContentParamsSchema>
export type UpdateContentProgress = z.infer<typeof updateContentProgressSchema>
export type UpdateContentResult = z.infer<typeof updateContentResultSchema>

export type PackageManifest = z.infer<typeof packageManifestSchema>
export type PackageFile = z.infer<typeof packageFileSchema>
export type PackageSpaces = z.infer<typeof packageSpacesSchema>
export type PackagePois = z.infer<typeof packagePoisSchema>
export type PackagePoiType = z.infer<typeof packagePoiTypeSchema>
export type PackagePoiIcon = z.infer<typeof packagePoiIconSchema>
export type PackagePoi = z.infer<typeof packagePoiSchema>
export type PackageRoutes = z.infer<typeof packageRoutesSchema>
export type PackageRouteNode = z.infer<typeof packageRouteNodeSchema>
export type PackageRouteEdge = z.infer<typeof packageRouteEdgeSchema>
export type PackageRouteNetwork = z.infer<typeof packageRouteNetworkSchema>
export type PackageDevice = z.infer<typeof packageDeviceSchema>
export type PackageDeviceRoute = z.infer<typeof packageDeviceRouteSchema>
export type PackageDelta = z.infer<typeof packageDeltaSchema>
export type PackageTerminalConfig = z.infer<typeof packageTerminalConfigSchema>
export type PackageCategory = z.infer<typeof packageCategorySchema>
export type PackageStandby = z.infer<typeof packageStandbySchema>
export type PackageStandbyItem = z.infer<typeof packageStandbyItemSchema>
export type PackageBrand = z.infer<typeof packageBrandSchema>
export type PackageLogo = z.infer<typeof packageLogoSchema>
export type PackageLanguage = z.infer<typeof packageLanguageSchema>
export type PackageMediaRef = z.infer<typeof packageMediaRefSchema>
export type PackagePoiPlayback = z.infer<typeof packagePoiPlaybackSchema>
export type PackagePlaybackItem = z.infer<typeof packagePlaybackItemSchema>
export type PackageMediaTier = z.infer<typeof packageMediaTierSchema>
export type PackageDeviceLayer = z.infer<typeof packageDeviceLayerSchema>
export type PackagePoiText = z.infer<typeof packagePoiTextSchema>
export type PackageText = z.infer<typeof packageTextSchema>
export type PackagePhrasebook = z.infer<typeof packagePhrasebookSchema>
export type PackagePhrase = z.infer<typeof packagePhraseSchema>
export type PackagePhraseCategory = z.infer<typeof packagePhraseCategorySchema>
export type PackageNotice = z.infer<typeof packageNoticeSchema>
export type PackageNotices = z.infer<typeof packageNoticesSchema>

export const packageSchemas = {
  Manifest: packageManifestSchema,
  Spaces: packageSpacesSchema,
  Pois: packagePoisSchema,
  Routes: packageRoutesSchema,
  Device: packageDeviceSchema,
  Phrasebook: packagePhrasebookSchema,
  Notices: packageNoticesSchema,
  Standby: packageStandbySchema,
  Brand: packageBrandSchema,
  Assist: packageAssistSchema,
  Delta: packageDeltaSchema,
  Download: packageDownloadSchema,
  DeltaOffer: packageDeltaOfferSchema,
  SwitchWhen: packageSwitchWhenSchema,
  UpdateContentNoticeKind: updateContentNoticeKindSchema,
  UpdateContentNotice: updateContentNoticeSchema,
  UpdateContentParams: updateContentParamsSchema,
  SyncStage: packageSyncStageSchema,
  UpdateContentProgress: updateContentProgressSchema,
  UpdateContentResult: updateContentResultSchema,
} as const
