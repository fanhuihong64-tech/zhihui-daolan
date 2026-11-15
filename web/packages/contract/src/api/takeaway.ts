import { z } from 'zod'
import { API_PREFIX } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/**
 * 扫码带走（M3 I4，docs/终端体验设计.md §6.5）：终端用设备访问令牌换一个一次性短链，手机扫码打开 H5，无需登录。
 * 短链内容 = 项目 + 点位 / 路线 + 语种，7 天有效；返回给手机的只有已发布版本里的公开内容（点位文本、讲解音频、路线几何、底图），
 * 不含设备、租户之外的任何标识，也不收集访客信息。
 */

const langSchema = z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
const fileNameSchema = z
  .string()
  .regex(/^[0-9a-f]{64}\.(mp3|webp|jpg|png|pmtiles)$/)
  .meta({
    description: '内容寻址文件名：<sha256>.<扩展名>，经 /v1/takeaways/{token}/files/{name} 读取',
  })

export const takeawayCreateInputSchema = z
  .object({
    /** 设备访问令牌（与连网关用的同一个，EdDSA JWS） */
    accessToken: z.string().min(16).max(4096),
    /** 终端当前内容的发布序号（manifest.releaseSeq）；不给时取项目最新的已生成版本 */
    releaseSeq: z.int().positive().optional(),
    /** 目的地点位（1–8 个，顺序即游客勾选顺序） */
    poiIds: z.array(z.string().min(1).max(64)).min(1).max(8),
    /** 带路线（导航中扫码）；false 时只带点位详情 */
    route: z.boolean(),
    /** 路线起点的路网节点（终端算好的「您在这里」入口）；route 为真时必填 */
    startNodeId: z.string().min(1).max(64).optional(),
    accessible: z.boolean().default(false),
    /** 顺游：按路网重排目的地顺序 */
    optimizeOrder: z.boolean().default(false),
    /** 打开 H5 时的初始语种（游客在终端上选的） */
    lang: langSchema,
  })
  .meta({ id: 'TakeawayCreateInput', title: '生成扫码带走短链' })

export const takeawayLinkSchema = z
  .object({
    /** 一次性短链 ID（22 位 base64url，库里只存摘要） */
    token: z.string(),
    /** 手机打开的完整地址（H5_PUBLIC_URL/t/{token}） */
    url: z.string(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'TakeawayLink', title: '扫码带走短链' })

export const takeawayTextSchema = z
  .object({
    lang: langSchema,
    title: z.string(),
    summary: z.string().nullable(),
    body: z.string().nullable(),
  })
  .meta({ id: 'TakeawayText', title: '点位一种语言的文本' })

export const takeawayAudioSchema = z
  .object({
    lang: langSchema,
    file: fileNameSchema,
    durationMs: z.int().nonnegative().nullable(),
    size: z.int().nonnegative().nullable(),
  })
  .meta({ id: 'TakeawayAudio', title: '讲解音频（mp3）' })

export const takeawayStopSchema = z
  .object({
    poiId: z.string(),
    /** 底图像素 */
    x: z.number(),
    y: z.number(),
    texts: z.array(takeawayTextSchema),
    audio: z.array(takeawayAudioSchema),
    /** 封面小图（320 宽 WebP；没有图片时为 null） */
    image: fileNameSchema.nullable(),
    /**
     * 点位图片（按后台排好的播放顺序，最多 8 张；内容包 v1.4 起有说明）。视频不进 H5（手机流量）。
     * 旧快照没有这个字段。
     */
    gallery: z
      .array(
        z.object({
          file: fileNameSchema,
          captions: z.array(z.object({ lang: z.string(), text: z.string() })),
        }),
      )
      .optional(),
  })
  .meta({ id: 'TakeawayStop', title: '一个目的地' })

export const takeawayLegSchema = z
  .object({
    /** 沿线底图像素点：[x0, y0, x1, y1, …] */
    points: z.array(z.number()),
    meters: z.number().nullable(),
    seconds: z.number().nullable(),
  })
  .meta({ id: 'TakeawayLeg', title: '一段路线' })

export const takeawayRouteSchema = z
  .object({
    /** m：有尺度，显示米数与步行时间；px：只显示路线（不编距离） */
    unit: z.enum(['m', 'px']),
    meters: z.number().nullable(),
    seconds: z.number().nullable(),
    accessible: z.boolean(),
    hasStairs: z.boolean(),
    /** 目的地实际访问顺序（stops 的下标） */
    order: z.array(z.int().nonnegative()),
    legs: z.array(takeawayLegSchema),
  })
  .meta({ id: 'TakeawayRoute', title: '路线' })

export const takeawayBasemapSchema = z
  .object({
    file: fileNameSchema,
    width: z.int().positive(),
    height: z.int().positive(),
    maxLevel: z.int().nonnegative(),
    zoomOffset: z.int().nonnegative(),
    tileSize: z.int().positive(),
    minZoom: z.number(),
    maxZoom: z.number(),
  })
  .meta({ id: 'TakeawayBasemap', title: '底图（PMTiles，按需加载）' })

export const takeawayViewSchema = z
  .object({
    kind: z.enum(['poi', 'route']),
    /** 初始语种 */
    lang: langSchema,
    defaultLanguage: langSchema,
    fallbackLanguages: z.array(langSchema),
    languages: z.array(
      z.object({ lang: langSchema, displayName: z.string(), fallbackLang: langSchema.nullable() }),
    ),
    projectNames: z.array(z.object({ lang: langSchema, text: z.string() })),
    /** 出发点（终端「您在这里」，底图像素）；没有设定时为 null */
    here: z.object({ x: z.number(), y: z.number() }).nullable(),
    stops: z.array(takeawayStopSchema),
    route: takeawayRouteSchema.nullable(),
    basemap: takeawayBasemapSchema,
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'TakeawayView', title: '扫码带走的 H5 内容' })

export type TakeawayCreateInput = z.infer<typeof takeawayCreateInputSchema>
export type TakeawayLink = z.infer<typeof takeawayLinkSchema>
export type TakeawayView = z.infer<typeof takeawayViewSchema>
export type TakeawayStop = z.infer<typeof takeawayStopSchema>
export type TakeawayRoute = z.infer<typeof takeawayRouteSchema>

export const takeaway = {
  create: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/takeaways`,
      summary: '终端生成扫码带走短链（设备令牌鉴权）',
      description:
        '按设备访问令牌鉴权（不走后台会话），每台设备限流；内容取自终端当前的已发布版本，7 天有效。',
      tags: ['takeaway'],
    })
    .errors(errorsFor('DEVICE_AUTH_FAILED', 'TAKEAWAY_UNAVAILABLE'))
    .input(takeawayCreateInputSchema)
    .output(takeawayLinkSchema),

  get: base
    .meta({ public: true })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/takeaways/{token}`,
      summary: '手机打开扫码带走（公开，按 token 鉴权、限流）',
      tags: ['takeaway'],
    })
    .errors(errorsFor('TAKEAWAY_NOT_FOUND', 'TAKEAWAY_EXPIRED'))
    .input(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }))
    .output(takeawayViewSchema),
}
