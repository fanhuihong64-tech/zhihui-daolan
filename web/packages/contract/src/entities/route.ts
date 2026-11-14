import { z } from 'zod'
import { auditFieldsSchema, idSchema, timestampSchema } from '../conventions/index.js'
import { i18nTextSchema } from './common.js'

/** 折线上的一个点：[x, y]，底图像素（原点左上角，y 向下）。 */
export const pixelVertexSchema = z
  .tuple([z.number(), z.number()])
  .meta({ description: '[x, y] 底图像素' })

/**
 * 路线：底图上的一条像素折线。
 * - road：路网里的一段道路（寻路引擎的输入）
 * - tour：推荐游线（按顺序串起讲解点，M2）
 */
export const routeKindSchema = z
  .enum(['road', 'tour'])
  .meta({ description: 'road 道路；tour 游线' })

export const routeSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema,
    kind: routeKindSchema,
    name: i18nTextSchema.nullable(),
    points: z.array(pixelVertexSchema).min(2).meta({ description: '折线顶点（至少 2 个）' }),
    lengthPx: z.number().nonnegative().meta({ description: '折线长度（像素）' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Route', title: '路线' })

export type Route = z.infer<typeof routeSchema>

// ───────────────────────── 路网（M2 I3）：节点 / 边图 ─────────────────────────

export const routeEdgeKindSchema = z
  .enum(['walkway', 'road', 'stairs', 'ramp'])
  .meta({ description: 'walkway 步道；road 车行道；stairs 台阶；ramp 坡道' })

const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, '时间格式为 HH:MM')

export const routeNodeSchema = z
  .object({
    id: idSchema.meta({ description: '节点 ID（UUID，编辑器本地生成，保存时原样入库）' }),
    x: z.number().meta({ description: '底图像素 x' }),
    y: z.number().meta({ description: '底图像素 y' }),
    poiId: idSchema.nullable().default(null).meta({ description: '挂接的点位（入口节点）' }),
    slotId: idSchema.nullable().default(null).meta({ description: '挂接的设备位（出发点）' }),
  })
  .meta({ id: 'RouteNode', title: '路网节点' })

export const routeEdgeSchema = z
  .object({
    id: idSchema,
    from: idSchema,
    to: idSchema,
    kind: routeEdgeKindSchema,
    accessible: z.boolean().meta({ description: '无障碍可通行；台阶一律为 false' }),
    oneway: z.boolean().meta({ description: '单向：只能从 from 走到 to' }),
    openHours: z
      .object({ from: hhmm, to: hhmm })
      .nullable()
      .default(null)
      .meta({ description: '通行时段（当地时间，可跨午夜）；为空表示全天' }),
  })
  .meta({ id: 'RouteEdge', title: '路网路段' })

export const routeNetworkSettingsSchema = z
  .object({
    metersPerPixel: z
      .number()
      .positive()
      .nullable()
      .meta({ description: '未配准时的比例尺（每像素米数）；已配准时以配准为准' }),
    walkSpeed: z.number().min(0.3).max(3).meta({ description: '步行速度（米 / 秒），默认 1.1' }),
    accessibleSpeed: z
      .number()
      .min(0.2)
      .max(3)
      .meta({ description: '无障碍步行速度（米 / 秒），默认 0.8' }),
    stairsPenalty: z.number().min(1).max(20).meta({ description: '台阶代价倍数，默认 3' }),
  })
  .meta({ id: 'RouteNetworkSettings', title: '路网设置' })

export const routeNetworkSchema = z
  .object({
    spaceId: idSchema,
    projectId: idSchema,
    version: z.int().nonnegative().meta({ description: '乐观锁版本；从未保存过为 0' }),
    settings: routeNetworkSettingsSchema,
    scale: z
      .enum(['georef', 'manual', 'none'])
      .meta({ description: '长度从哪来：配准 / 手填比例尺 / 没有（只有像素）' }),
    nodes: z.array(routeNodeSchema),
    edges: z.array(
      routeEdgeSchema.extend({
        lengthPx: z.number().nonnegative(),
        lengthM: z.number().nonnegative().nullable(),
      }),
    ),
    updatedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'RouteNetwork', title: '路网' })

export type RouteNetwork = z.infer<typeof routeNetworkSchema>
export type RouteNodeInput = z.infer<typeof routeNodeSchema>
export type RouteEdgeInput = z.infer<typeof routeEdgeSchema>

const pixelAt = z.object({ x: z.number(), y: z.number() })

export const routeIssueSchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('isolated'),
      nodeIds: z.array(idSchema),
      edgeIds: z.array(idSchema),
      at: pixelAt,
    }),
    z.object({ kind: z.literal('unattached_poi'), poiId: idSchema, at: pixelAt }),
    z.object({ kind: z.literal('unattached_slot'), slotId: idSchema, at: pixelAt }),
    z.object({ kind: z.literal('unreachable_poi'), poiId: idSchema, at: pixelAt }),
    z.object({ kind: z.literal('unreachable_slot'), slotId: idSchema, at: pixelAt }),
    z.object({
      kind: z.literal('poi_anchor_drift'),
      poiId: idSchema,
      nodeId: idSchema,
      at: pixelAt,
      distancePx: z.number(),
    }),
    z.object({
      kind: z.literal('slot_anchor_drift'),
      slotId: idSchema,
      nodeId: idSchema,
      at: pixelAt,
      distancePx: z.number(),
    }),
    z.object({
      kind: z.literal('near_nodes'),
      nodeIds: z.tuple([idSchema, idSchema]),
      at: pixelAt,
      distancePx: z.number(),
    }),
    z.object({ kind: z.literal('dead_end'), nodeId: idSchema, at: pixelAt }),
    z.object({ kind: z.literal('broken_edge'), edgeId: idSchema }),
  ])
  .meta({ id: 'RouteIssue', title: '路网检查问题' })

export const routeEndpointSchema = z
  .union([
    z.object({ poiId: idSchema }),
    z.object({ slotId: idSchema }),
    z.object({ nodeId: idSchema }),
  ])
  .meta({ id: 'RouteEndpoint', title: '路线端点（点位 / 设备位 / 节点）' })

export const routePlanSchema = z
  .discriminatedUnion('reachable', [
    z.object({
      reachable: z.literal(true),
      accessible: z.boolean(),
      order: z.array(z.int().nonnegative()).meta({ description: '目的地实际访问顺序（入参下标）' }),
      meters: z.number().nullable(),
      seconds: z.number().nullable(),
      lengthPx: z.number(),
      hasStairs: z.boolean(),
      legs: z.array(
        z.object({
          from: routeEndpointSchema,
          to: routeEndpointSchema,
          nodeIds: z.array(idSchema),
          edgeIds: z.array(idSchema),
          points: z.array(pixelVertexSchema),
          meters: z.number().nullable(),
          seconds: z.number().nullable(),
          hasStairs: z.boolean(),
        }),
      ),
    }),
    z.object({
      reachable: z.literal(false),
      accessible: z.boolean(),
      reason: z.enum(['start_not_on_network', 'stop_not_on_network', 'no_path']).meta({
        description: '起点没挂上路网 / 某个目的地没挂上 / 路不通（含无障碍下没有不走台阶的路）',
      }),
      stop: z.int().nonnegative().nullable(),
    }),
  ])
  .meta({ id: 'RoutePlan', title: '路线规划结果' })

export type RoutePlanResult = z.infer<typeof routePlanSchema>

// ───────────────────────── 设备位 → 全部点位（第三轮 route-engine） ─────────────────────────

export const precomputedRouteSchema = z
  .object({
    poiId: idSchema,
    reachable: z.boolean(),
    reason: z
      .enum(['origin_off_network', 'target_off_network', 'no_path'])
      .optional()
      .meta({ description: '到不了的原因：设备位离路太远 / 点位离路太远 / 路不通' }),
    path: z
      .array(z.number())
      .meta({ description: '折线 [x0, y0, x1, y1, …]（底图像素，含起终点）' }),
    meters: z.number().nullable(),
    minutes: z.int().nullable().meta({ description: '步行分钟（向上取整，至少 1）' }),
    lengthPx: z.number(),
    hasStairs: z.boolean(),
  })
  .meta({ id: 'PrecomputedRoute', title: '设备位到一个点位的路线' })

export const slotRoutesSchema = z
  .object({
    slotId: idSchema,
    unit: z.enum(['m', 'px']),
    originOnNetwork: z.boolean().meta({ description: '设备位是否接上了路网（挂接或垂足吸附）' }),
    routes: z.array(precomputedRouteSchema),
  })
  .meta({ id: 'SlotRoutes', title: '设备位到全部点位的路线' })

export type SlotRoutes = z.infer<typeof slotRoutesSchema>

// ───────────────────────── 路网自动重算记录（二期 2C 增量统计） ─────────────────────────

export const routeRecomputeRunSchema = z
  .object({
    id: idSchema,
    spaceId: idSchema,
    networkVersion: z.int().nonnegative(),
    trigger: z.enum(['slot_moved', 'poi_moved', 'route_saved', 'manual', 'retry']),
    status: z.enum(['queued', 'running', 'ok', 'deferred', 'failed']),
    mode: z
      .enum(['incremental', 'full'])
      .meta({ description: '本次只重算了受影响的配对（incremental）还是整张路网（full）' }),
    affectedPairs: z
      .int()
      .nonnegative()
      .meta({ description: '本次重算了多少「设备位 → 点位」配对' }),
    totalPairs: z.int().nonnegative().meta({ description: '全部配对数（受影响数量与它对比）' }),
    fallbackReason: z.string().nullable().meta({ description: '退回全量的原因；增量为 null' }),
    changedNodes: z.int().nonnegative(),
    changedEdges: z.int().nonnegative(),
    reattached: z.int().nonnegative(),
    issues: z.int().nonnegative(),
    reachable: z.int().nonnegative(),
    total: z.int().nonnegative(),
    durationMs: z.int().nullable(),
    error: z.string().nullable(),
    createdAt: timestampSchema,
  })
  .meta({ id: 'RouteRecomputeRun', title: '路网重算记录' })

export type RouteRecomputeRun = z.infer<typeof routeRecomputeRunSchema>
