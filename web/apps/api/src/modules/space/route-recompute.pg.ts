import type { RouteNetwork, Space } from '@zhijing/contract'
import {
  checkGraph,
  defaultMaxSnapPx,
  diffGraph,
  diffSize,
  prepareOriginRouting,
  type ReattachDriftedReport,
  type RouteGraph,
  routesFromPrepared,
} from '@zhijing/core'
import {
  and,
  type Database,
  deviceSlots,
  eq,
  isNull,
  pois,
  routeRecomputeRuns,
  spaces,
  sql,
  withTenant,
} from '@zhijing/db'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'
import {
  graphInputs,
  nearNodesPx,
  planAnchorRepair,
  RouteNetworkEditor,
} from './route-network.pg.js'

export type RouteRecomputeTrigger = 'slot_moved' | 'poi_moved' | 'route_saved' | 'manual' | 'retry'

export interface RouteRecomputeJob {
  tenantId: string
  spaceId: string
  trigger: RouteRecomputeTrigger
}

/** 编辑器「正在改路网」心跳的最小接口（Redis；没有时退化为不防抖，照常自动重挂） */
export interface EditingMarker {
  exists(key: string): Promise<number>
}

export interface RouteRecomputeDeps {
  db: Database
  spaces: SpaceEditor
  network: RouteNetworkEditor
  redis?: EditingMarker | undefined
  log?: { warn(obj: unknown, msg: string): void } | undefined
  now?: (() => Date) | undefined
  /** 入队（server 里接 pg-boss；测试里直接跑 run） */
  enqueue?: ((job: RouteRecomputeJob) => Promise<void>) | undefined
}

/** 编辑器心跳键：dirty 时每 20 秒续一次，60 秒过期 */
export const routeEditingKey = (spaceId: string) => `route:editing:${spaceId}`

const SYSTEM_ACTOR = (tenantId: string): SpaceActor => ({
  tenantId,
  userId: null,
  scope: undefined,
})

/**
 * 路网自动重算（B3-3 B）：设备位 / 点位挪动、路网保存后按空间去抖排一个任务。
 * 任务里按当前坐标重挂漂移的入口，图有变化就以系统身份 patch 路网（version+1，审计记明），
 * 再算一遍全部设备位到点位的路线，把摘要写进 route_recompute_runs。
 * 有人在编辑器里改这张网时不动库，只记 deferred（保存时由编辑器自己重挂）。
 */
export class RouteRecomputeService {
  readonly #db: Database
  readonly #spaces: SpaceEditor
  readonly #network: RouteNetworkEditor
  readonly #redis: EditingMarker | undefined
  readonly #log: RouteRecomputeDeps['log']
  readonly #now: () => Date
  #enqueue: ((job: RouteRecomputeJob) => Promise<void>) | undefined

  constructor(deps: RouteRecomputeDeps) {
    this.#db = deps.db
    this.#spaces = deps.spaces
    this.#network = deps.network
    this.#redis = deps.redis
    this.#log = deps.log
    this.#now = deps.now ?? (() => new Date())
    this.#enqueue = deps.enqueue
  }

  setEnqueuer(enqueue: (job: RouteRecomputeJob) => Promise<void>): void {
    this.#enqueue = enqueue
  }

  /** 入队：同一空间 2 秒内只跑一次（singletonKey = spaceId） */
  async enqueue(job: RouteRecomputeJob): Promise<void> {
    if (!this.#enqueue) return
    try {
      await this.#enqueue(job)
    } catch (error) {
      this.#log?.warn({ err: error, spaceId: job.spaceId }, '路网重算入队失败')
    }
  }

  /** 编辑器心跳：正在改这张网时，后台不要去 patch（省得保存冲突） */
  async isEditing(spaceId: string): Promise<boolean> {
    if (!this.#redis) return false
    try {
      return (await this.#redis.exists(routeEditingKey(spaceId))) > 0
    } catch {
      return false
    }
  }

  /** 跑一次重算。失败写 failed 行但不重抛以外的副作用；重抛交给 pg-boss 重试。 */
  async run(job: RouteRecomputeJob): Promise<void> {
    const started = Date.now()
    const actor = SYSTEM_ACTOR(job.tenantId)
    let network: RouteNetwork
    let space: Space
    try {
      space = await this.#spaces.space(actor, job.spaceId)
      network = await this.#network.get(actor, job.spaceId)
    } catch (error) {
      // 空间被删了：不留失败记录，任务静默结束
      this.#log?.warn({ err: error, spaceId: job.spaceId }, '路网重算读空间失败')
      return
    }
    if (await this.isEditing(job.spaceId)) {
      await this.#writeRun(job, {
        status: 'deferred',
        networkVersion: network.version,
        durationMs: Date.now() - started,
      })
      return
    }
    try {
      const before = RouteNetworkEditor.graphOf(network)
      const { poiRows, slotRows } = await this.#targets(job.tenantId, space.id)
      const report = planAnchorRepair(
        space,
        before,
        poiRows,
        slotRows.map((s) => ({ id: s.id, x: s.x as number, y: s.y as number })),
      )
      let current = network
      let changedNodes = 0
      let changedEdges = 0
      const diff = diffGraph(before, report.graph)
      if (diffSize(diff) > 0) {
        changedNodes = diff.upsertNodes.length + diff.deleteNodeIds.length
        changedEdges = diff.upsertEdges.length + diff.deleteEdgeIds.length
        const changed = graphInputs(report.graph)
        current = await this.#network.patch(actor, {
          spaceId: space.id,
          expectedVersion: network.version,
          upsertNodes: changed.nodes,
          upsertEdges: changed.edges,
          deleteNodeIds: diff.deleteNodeIds,
          deleteEdgeIds: diff.deleteEdgeIds,
          auditNote:
            report.reattached.length > 0
              ? `系统：位置变更自动重挂接（${report.reattached.length} 处）`
              : '系统：位置变更自动重挂接',
        })
      }
      const graph = RouteNetworkEditor.graphOf(current)
      const summary = this.#routesSummary(space, graph, current, poiRows, slotRows)
      const issues = checkGraph(graph, {
        pois: poiRows,
        slots: slotRows.map((s) => ({ id: s.id, x: s.x as number, y: s.y as number })),
        nearPx: nearNodesPx(space),
      })
      await this.#writeRun(job, {
        status: 'ok',
        networkVersion: current.version,
        changedNodes,
        changedEdges,
        reattached: report.reattached.length,
        issues: issues.length,
        reachable: summary.reachable,
        total: summary.total,
        durationMs: Date.now() - started,
        details: {
          reattached: report.reattached.map((r) => ({
            id: r.id,
            kind: r.kind,
            manual: r.manual,
            distancePx: r.distancePx,
          })),
          skipped: report.skipped,
          manual: report.reattached.filter((r) => r.manual).map((r) => r.id),
        },
      })
    } catch (error) {
      await this.#writeRun(job, {
        status: 'failed',
        networkVersion: network.version,
        durationMs: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  /** 本空间的路网点位与已落位的设备位（RLS 已挡住别的租户） */
  async #targets(tenantId: string, spaceId: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const poiRows = await tx
        .select({ id: pois.id, x: pois.x, y: pois.y })
        .from(pois)
        .where(and(eq(pois.spaceId, spaceId), isNull(pois.deletedAt), eq(pois.status, 'active')))
      const slotRows = await tx
        .select({ id: deviceSlots.id, x: deviceSlots.x, y: deviceSlots.y })
        .from(deviceSlots)
        .where(
          and(
            eq(deviceSlots.spaceId, spaceId),
            isNull(deviceSlots.deletedAt),
            sql`${deviceSlots.status} <> 'retired'`,
            sql`${deviceSlots.x} is not null and ${deviceSlots.y} is not null`,
          ),
        )
      return { poiRows, slotRows }
    })
  }

  #routesSummary(
    space: Space,
    graph: RouteGraph,
    network: RouteNetwork,
    poiRows: { id: string; x: number; y: number }[],
    slotRows: { id: string; x: number | null; y: number | null }[],
  ) {
    if (!graph.edges.length || !poiRows.length || !slotRows.length)
      return { reachable: 0, total: 0 }
    const { scale } =
      network.scale === 'georef'
        ? { scale: { georef: space.georef?.transform ?? null } }
        : network.scale === 'manual'
          ? { scale: { metersPerPixel: network.settings.metersPerPixel } }
          : { scale: {} }
    const options = {
      walkSpeed: network.settings.walkSpeed,
      accessibleSpeed: network.settings.accessibleSpeed,
      stairsPenalty: network.settings.stairsPenalty,
      maxSnapPx: defaultMaxSnapPx(space.basemap?.width ?? 0, space.basemap?.height ?? 0),
    }
    const prepared = prepareOriginRouting(
      graph,
      poiRows.map((p) => ({ poiId: p.id, x: p.x, y: p.y })),
      scale,
      options,
    )
    let reachable = 0
    let total = 0
    for (const s of slotRows) {
      if (s.x == null || s.y == null) continue
      const r = routesFromPrepared(prepared, { slotId: s.id, x: s.x, y: s.y })
      reachable += r.routes.filter((x) => x.reachable).length
      total += r.routes.length
    }
    return { reachable, total }
  }

  async #writeRun(
    job: RouteRecomputeJob,
    row: {
      status: 'ok' | 'deferred' | 'failed'
      networkVersion: number
      changedNodes?: number
      changedEdges?: number
      reattached?: number
      issues?: number
      reachable?: number
      total?: number
      durationMs?: number
      error?: string
      details?: unknown
    },
  ): Promise<void> {
    try {
      await withTenant(this.#db, job.tenantId, async (tx) => {
        const [space] = await tx
          .select({ projectId: spaces.projectId })
          .from(spaces)
          .where(eq(spaces.id, job.spaceId))
        if (!space) return
        await tx.insert(routeRecomputeRuns).values({
          tenantId: job.tenantId,
          projectId: space.projectId,
          spaceId: job.spaceId,
          networkVersion: row.networkVersion,
          trigger: job.trigger,
          status: row.status,
          changedNodes: row.changedNodes ?? 0,
          changedEdges: row.changedEdges ?? 0,
          reattached: row.reattached ?? 0,
          issues: row.issues ?? 0,
          reachable: row.reachable ?? 0,
          total: row.total ?? 0,
          durationMs: row.durationMs ?? null,
          error: row.error ?? null,
          details: (row.details ?? null) as never,
        })
        // 每空间只留最近 100 条
        await tx.execute(sql`
          delete from route_recompute_runs
           where space_id = ${job.spaceId}
             and id not in (
               select id from route_recompute_runs
                where space_id = ${job.spaceId}
                order by created_at desc
                limit 100
             )`)
      })
    } catch (error) {
      this.#log?.warn({ err: error, spaceId: job.spaceId }, '路网重算记录写入失败')
    }
  }

  /** 后台看板：某空间最近的重算记录（默认 20 条） */
  async runs(actor: SpaceActor, spaceId: string, limit = 20) {
    await this.#spaces.space(actor, spaceId)
    return withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(routeRecomputeRuns)
        .where(eq(routeRecomputeRuns.spaceId, spaceId))
        .orderBy(sql`${routeRecomputeRuns.createdAt} desc`)
        .limit(Math.max(1, Math.min(100, limit))),
    )
  }

  /** 失败 / deferred 后手动重试：重新排一个 manual 任务 */
  async retry(actor: SpaceActor, spaceId: string): Promise<void> {
    const space = await this.#spaces.space(actor, spaceId)
    await this.enqueue({ tenantId: actor.tenantId, spaceId: space.id, trigger: 'retry' })
  }
}

export type { ReattachDriftedReport }
