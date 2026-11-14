import type { RouteNetwork, RouteRecomputeRun, Space } from '@zhijing/contract'
import {
  checkGraph,
  defaultMaxSnapPx,
  diffGraph,
  diffSize,
  type ReattachDriftedReport,
  type RouteScale,
} from '@zhijing/core'
import {
  and,
  type Database,
  desc,
  deviceSlots,
  eq,
  isNull,
  pois,
  routeRecomputeResults,
  routeRecomputeRuns,
  spaces,
  sql,
  withTenant,
} from '@zhijing/db'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'
import { type CachedSlotRoutes, computeRoutes } from './route-incremental.js'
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
  /** 同一空间串行跑：连续快速编辑时后一个任务等前一个落完，最后结果等于最后一次编辑后的全量 */
  readonly #running = new Map<string, Promise<void>>()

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

  /** 跑一次重算（同一空间串行）。失败写 failed 行并重抛，交给 pg-boss 重试。 */
  async run(job: RouteRecomputeJob): Promise<void> {
    const previous = this.#running.get(job.spaceId) ?? Promise.resolve()
    const next = previous.then(
      () => this.#run(job),
      () => this.#run(job),
    )
    const tracked = next.finally(() => {
      if (this.#running.get(job.spaceId) === tracked) this.#running.delete(job.spaceId)
    })
    this.#running.set(job.spaceId, tracked)
    return tracked
  }

  async #run(job: RouteRecomputeJob): Promise<void> {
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
      const previousResults = await this.#previousResults(job.tenantId, space.id)
      const compute = computeRoutes({
        graph,
        before,
        networkVersion: current.version,
        pois: poiRows.map((p) => ({ id: p.id, x: p.x, y: p.y })),
        slots: slotRows.map((s) => ({ id: s.id, x: s.x as number, y: s.y as number })),
        ...this.#routeOptions(space, current),
        previous: previousResults,
      })
      let reachable = 0
      let total = 0
      for (const row of compute.slots) {
        reachable += row.routes.filter((r) => r.reachable).length
        total += row.routes.length
      }
      // 结果只在事务里落库；落库时按版本复核，旧任务不会盖掉新结果
      await this.#saveResults(job.tenantId, space.id, current.version, compute.slots)
      const issues = checkGraph(graph, {
        pois: poiRows,
        slots: slotRows.map((s) => ({ id: s.id, x: s.x as number, y: s.y as number })),
        nearPx: nearNodesPx(space),
      })
      await this.#writeRun(job, {
        status: 'ok',
        networkVersion: current.version,
        mode: compute.mode,
        affectedPairs: compute.affectedPairs,
        totalPairs: compute.totalPairs,
        fallbackReason: compute.fallbackReason,
        changedNodes,
        changedEdges,
        reattached: report.reattached.length,
        issues: issues.length,
        reachable,
        total,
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
        .orderBy(pois.id)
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
        .orderBy(deviceSlots.id)
      return { poiRows, slotRows }
    })
  }

  /** 尺度与寻路参数：重算与路线检查共用同一份口径 */
  #routeOptions(space: Space, network: RouteNetwork) {
    const scale: RouteScale =
      network.scale === 'georef'
        ? { georef: space.georef?.transform ?? null }
        : network.scale === 'manual'
          ? { metersPerPixel: network.settings.metersPerPixel }
          : {}
    return {
      scale,
      options: {
        walkSpeed: network.settings.walkSpeed,
        accessibleSpeed: network.settings.accessibleSpeed,
        stairsPenalty: network.settings.stairsPenalty,
        maxSnapPx: defaultMaxSnapPx(space.basemap?.width ?? 0, space.basemap?.height ?? 0),
      },
    }
  }

  /** 上次落库的结果（增量复用的来源） */
  async #previousResults(tenantId: string, spaceId: string): Promise<CachedSlotRoutes[]> {
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx.select().from(routeRecomputeResults).where(eq(routeRecomputeResults.spaceId, spaceId)),
    )
    return rows.map((row) => ({
      slotId: row.slotId,
      networkVersion: row.networkVersion,
      graphHash: row.graphHash,
      unit: row.unit as 'm' | 'px',
      originOnNetwork: row.originOnNetwork,
      originNodeId: row.originNodeId,
      originX: row.originX ?? 0,
      originY: row.originY ?? 0,
      routes: row.routes as CachedSlotRoutes['routes'],
    }))
  }

  /**
   * 结果落库：按 (spaceId, slotId) upsert；只在新结果不比库里旧时覆盖（net_version 复核），
   * 同时删掉已经没有设备位的行。写在事务里，失败不影响本次 run 的其它记录。
   */
  async #saveResults(
    tenantId: string,
    spaceId: string,
    networkVersion: number,
    slots: CachedSlotRoutes[],
  ): Promise<void> {
    try {
      await withTenant(this.#db, tenantId, async (tx) => {
        const [space] = await tx
          .select({ projectId: spaces.projectId })
          .from(spaces)
          .where(eq(spaces.id, spaceId))
        if (!space) return
        const [network] = await tx
          .select({ version: routeRecomputeResults.networkVersion })
          .from(routeRecomputeResults)
          .where(eq(routeRecomputeResults.spaceId, spaceId))
          .limit(1)
        // 库里已有更新版本的结果（另一实例刚写完）：这次不覆盖
        if (network && network.version > networkVersion) return
        // 本次结果就是全量清单：删掉旧行（含已删除的设备位），再整批写入
        await tx.delete(routeRecomputeResults).where(eq(routeRecomputeResults.spaceId, spaceId))
        for (let i = 0; i < slots.length; i += 500) {
          const batch = slots.slice(i, i + 500)
          await tx
            .insert(routeRecomputeResults)
            .values(
              batch.map((row) => ({
                tenantId,
                projectId: space.projectId,
                spaceId,
                slotId: row.slotId,
                networkVersion,
                graphHash: row.graphHash,
                unit: row.unit,
                originOnNetwork: row.originOnNetwork,
                originNodeId: row.originNodeId,
                originX: row.originX,
                originY: row.originY,
                routes: row.routes as never,
                updatedAt: new Date(),
              })),
            )
            .onConflictDoUpdate({
              target: [routeRecomputeResults.spaceId, routeRecomputeResults.slotId],
              set: {
                networkVersion,
                graphHash: sql`excluded.graph_hash`,
                unit: sql`excluded.unit`,
                originOnNetwork: sql`excluded.origin_on_network`,
                originNodeId: sql`excluded.origin_node_id`,
                originX: sql`excluded.origin_x`,
                originY: sql`excluded.origin_y`,
                routes: sql`excluded.routes`,
                updatedAt: sql`excluded.updated_at`,
              },
            })
        }
      })
    } catch (error) {
      this.#log?.warn({ err: error, spaceId }, '路网增量结果落库失败')
    }
  }

  async #writeRun(
    job: RouteRecomputeJob,
    row: {
      status: 'ok' | 'deferred' | 'failed'
      networkVersion: number
      mode?: 'incremental' | 'full'
      affectedPairs?: number
      totalPairs?: number
      fallbackReason?: string | null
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
          mode: row.mode ?? 'full',
          affectedPairs: row.affectedPairs ?? 0,
          totalPairs: row.totalPairs ?? 0,
          fallbackReason: row.fallbackReason ?? null,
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
  async runs(actor: SpaceActor, spaceId: string, limit = 20): Promise<RouteRecomputeRun[]> {
    await this.#spaces.space(actor, spaceId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(routeRecomputeRuns)
        .where(eq(routeRecomputeRuns.spaceId, spaceId))
        .orderBy(desc(routeRecomputeRuns.createdAt), desc(routeRecomputeRuns.id))
        .limit(Math.max(1, Math.min(100, limit))),
    )
    return rows.map((row) => ({
      id: row.id,
      spaceId: row.spaceId,
      networkVersion: row.networkVersion,
      trigger: row.trigger as RouteRecomputeRun['trigger'],
      status: row.status as RouteRecomputeRun['status'],
      mode: row.mode as RouteRecomputeRun['mode'],
      affectedPairs: row.affectedPairs,
      totalPairs: row.totalPairs,
      fallbackReason: row.fallbackReason,
      changedNodes: row.changedNodes,
      changedEdges: row.changedEdges,
      reattached: row.reattached,
      issues: row.issues,
      reachable: row.reachable,
      total: row.total,
      durationMs: row.durationMs,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
    }))
  }

  /** 失败 / deferred 后手动重试：重新排一个 manual 任务 */
  async retry(actor: SpaceActor, spaceId: string): Promise<void> {
    const space = await this.#spaces.space(actor, spaceId)
    await this.enqueue({ tenantId: actor.tenantId, spaceId: space.id, trigger: 'retry' })
  }
}

export type { ReattachDriftedReport }
