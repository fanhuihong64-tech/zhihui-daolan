import type {
  EventType,
  RouteEdgeInput,
  RouteNetwork,
  RouteNodeInput,
  RoutePlanResult,
  SlotRoutes,
  Space,
} from '@zhijing/contract'
import {
  applyDiff,
  basemapMaxLevel,
  checkGraph,
  DEFAULT_ACCESSIBLE_SPEED,
  DEFAULT_STAIRS_PENALTY,
  DEFAULT_WALK_SPEED,
  defaultMaxSnapPx,
  diffGraph,
  diffSize,
  type GraphDiff,
  indexNodes,
  pixelDeltaMeters,
  pixelToPseudo,
  planRoute,
  prepareOriginRouting,
  type RouteEndpoint,
  type RouteGraph,
  type RouteIssue,
  type RouteNode,
  type RouteScale,
  reattachDrifted,
  routesFromPrepared,
  uuidv7,
} from '@zhijing/core'
import {
  and,
  appendToOutbox,
  type Database,
  deviceSlots,
  eq,
  inArray,
  isNull,
  ne,
  pois,
  type RouteEdgeRow,
  type RouteNetworkRow,
  type RouteNodeRow,
  routeEdges,
  routeNetworks,
  routeNodes,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import type { SpaceActor, SpaceEditor } from './editor.pg.js'

type Settings = RouteNetwork['settings']

const DEFAULT_SETTINGS: Settings = {
  metersPerPixel: null,
  walkSpeed: DEFAULT_WALK_SPEED,
  accessibleSpeed: DEFAULT_ACCESSIBLE_SPEED,
  stairsPenalty: DEFAULT_STAIRS_PENALTY,
}

/** 「近乎重合」阈值：底图长边的 0.15%，至少 4 像素（3840 宽的韶山图约 6 像素） */
export function nearNodesPx(space: Space) {
  const w = space.basemap?.width ?? 0
  const h = space.basemap?.height ?? 0
  return Math.max(4, Math.round(Math.max(w, h) * 0.0015))
}

/**
 * 纯图 → patch 入参（契约里 poiId / slotId / openHours 都有默认值，这里补齐成必填）。
 * 自动重挂（B3-3）与手动 patch 共用同一份换算。
 */
export function graphInputs(graph: RouteGraph): {
  nodes: RouteNodeInput[]
  edges: RouteEdgeInput[]
} {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      x: n.x,
      y: n.y,
      poiId: n.poiId ?? null,
      slotId: n.slotId ?? null,
    })),
    edges: graph.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      kind: e.kind,
      accessible: e.accessible,
      oneway: e.oneway,
      openHours: e.openHours ?? null,
    })),
  }
}

/**
 * 按点位 / 设备位的当前坐标重挂漂移的入口（B3-3 A）：纯函数，入库与否由调用方决定。
 * 自动短连线会删掉并愈合；手工多段的入口只搬挂接（manual = true，留给用户检查）。
 */
export function planAnchorRepair(
  space: Space,
  graph: RouteGraph,
  poiRows: readonly { id: string; x: number; y: number }[],
  slotRows: readonly { id: string; x: number; y: number }[],
) {
  return reattachDrifted(
    graph,
    [
      ...poiRows.map((p) => ({ id: p.id, kind: 'poi' as const, x: p.x, y: p.y })),
      ...slotRows.map((s) => ({ id: s.id, kind: 'slot' as const, x: s.x, y: s.y })),
    ],
    {
      nearPx: nearNodesPx(space),
      maxDistancePx: defaultMaxSnapPx(space.basemap?.width ?? 0, space.basemap?.height ?? 0),
      newId: () => uuidv7(),
    },
  )
}

/**
 * 路网（M2 I3）：整张读；保存（整张或只交改动）都在同一事务里与库里的比出差、按 ID 增删改，按配准（或比例尺）重算米数，
 * 按生效底图算伪经纬度；检查与寻路调用 @zhijing/core 的同一套纯函数。
 */
export class RouteNetworkEditor {
  readonly #db: Database
  readonly #spaces: SpaceEditor
  /** 点位挂接缓存（B3-3 D②）：按空间 + 路网版本 + 点位改动标记各留一份，路线检查复用 */
  readonly #prepared = new Map<
    string,
    { stamp: string; prepared: ReturnType<typeof prepareOriginRouting> }
  >()

  constructor(deps: { db: Database; spaces: SpaceEditor }) {
    this.#db = deps.db
    this.#spaces = deps.spaces
  }

  #scale(space: Space, settings: Settings): { scale: RouteScale; kind: RouteNetwork['scale'] } {
    const georef = space.georef?.transform ?? null
    if (georef) return { scale: { georef }, kind: 'georef' }
    if (settings.metersPerPixel)
      return { scale: { metersPerPixel: settings.metersPerPixel }, kind: 'manual' }
    return { scale: {}, kind: 'none' }
  }

  async #load(tx: Transaction, spaceId: string) {
    const [network] = await tx
      .select()
      .from(routeNetworks)
      .where(eq(routeNetworks.spaceId, spaceId))
    if (!network) return { network: null, nodes: [] as RouteNodeRow[], edges: [] as RouteEdgeRow[] }
    const nodes = await tx.select().from(routeNodes).where(eq(routeNodes.networkId, network.id))
    const edges = await tx.select().from(routeEdges).where(eq(routeEdges.networkId, network.id))
    return { network, nodes, edges }
  }

  #settings(row: RouteNetworkRow | null): Settings {
    if (!row) return { ...DEFAULT_SETTINGS }
    return {
      metersPerPixel: row.metersPerPixel,
      walkSpeed: row.walkSpeed,
      accessibleSpeed: row.accessibleSpeed,
      stairsPenalty: row.stairsPenalty,
    }
  }

  #toNetwork(
    space: Space,
    loaded: { network: RouteNetworkRow | null; nodes: RouteNodeRow[]; edges: RouteEdgeRow[] },
  ): RouteNetwork {
    const settings = this.#settings(loaded.network)
    return {
      spaceId: space.id,
      projectId: space.projectId,
      version: loaded.network?.version ?? 0,
      settings,
      scale: this.#scale(space, settings).kind,
      nodes: loaded.nodes.map((n) => ({
        id: n.id,
        x: n.x,
        y: n.y,
        poiId: n.poiId,
        slotId: n.slotId,
      })),
      edges: loaded.edges.map((e) => ({
        id: e.id,
        from: e.fromNode,
        to: e.toNode,
        kind: e.kind as RouteEdgeInput['kind'],
        accessible: e.accessible,
        oneway: e.oneway,
        openHours: e.openFrom && e.openTo ? { from: e.openFrom, to: e.openTo } : null,
        lengthPx: e.lengthPx,
        lengthM: e.lengthM,
      })),
      updatedAt: loaded.network?.updatedAt.toISOString() ?? null,
    }
  }

  static graphOf(network: RouteNetwork): RouteGraph {
    return {
      nodes: network.nodes,
      edges: network.edges.map(({ lengthPx: _px, lengthM: _m, ...e }) => e),
    }
  }

  async get(actor: SpaceActor, spaceId: string): Promise<RouteNetwork> {
    const space = await this.#spaces.space(actor, spaceId)
    const loaded = await withTenant(this.#db, actor.tenantId, (tx) => this.#load(tx, space.id))
    return this.#toNetwork(space, loaded)
  }

  /** 寻路用：路网图 + 长度尺度 + 速度设置（知识库问答等只读调用方用） */
  async routing(
    actor: SpaceActor,
    spaceId: string,
  ): Promise<{ graph: RouteGraph; scale: RouteScale; settings: Settings }> {
    const space = await this.#spaces.space(actor, spaceId)
    const network = this.#toNetwork(
      space,
      await withTenant(this.#db, actor.tenantId, (tx) => this.#load(tx, space.id)),
    )
    return {
      graph: RouteNetworkEditor.graphOf(network),
      scale: this.#scale(space, network.settings).scale,
      settings: network.settings,
    }
  }

  /** 整张保存：与当前库里的比出差，只写改动（旧客户端仍走这条） */
  async save(
    actor: SpaceActor,
    input: {
      spaceId: string
      expectedVersion: number
      nodes: RouteNodeInput[]
      edges: RouteEdgeInput[]
      settings?: Partial<Settings> | undefined
    },
  ): Promise<RouteNetwork> {
    const next: RouteGraph = { nodes: input.nodes, edges: input.edges }
    return this.#commit(actor, input.spaceId, input.expectedVersion, input.settings, () => next)
  }

  /** 增量保存：只交改动（第三轮 route-engine） */
  async patch(
    actor: SpaceActor,
    input: {
      spaceId: string
      expectedVersion: number
      upsertNodes: RouteNodeInput[]
      upsertEdges: RouteEdgeInput[]
      deleteNodeIds: string[]
      deleteEdgeIds: string[]
      settings?: Partial<Settings> | undefined
      /** 审计里记一句为什么改（系统自动重挂用） */
      auditNote?: string | undefined
    },
  ): Promise<RouteNetwork> {
    const diff: GraphDiff = {
      upsertNodes: input.upsertNodes,
      upsertEdges: input.upsertEdges,
      deleteNodeIds: input.deleteNodeIds,
      deleteEdgeIds: input.deleteEdgeIds,
    }
    return this.#commit(
      actor,
      input.spaceId,
      input.expectedVersion,
      input.settings,
      (current) => applyDiff(current, diff),
      input.auditNote,
    )
  }

  async #commit(
    actor: SpaceActor,
    spaceId: string,
    expectedVersion: number,
    settingsPatch: Partial<Settings> | undefined,
    build: (current: RouteGraph) => RouteGraph,
    auditNote?: string,
  ): Promise<RouteNetwork> {
    const space = await this.#spaces.space(actor, spaceId)
    const frame = space.basemap
      ? {
          width: space.basemap.width,
          height: space.basemap.height,
          maxLevel:
            space.tiles?.maxLevel ?? basemapMaxLevel(space.basemap.width, space.basemap.height),
          ...(space.tiles ? { zoomOffset: space.tiles.zoomOffset } : {}),
        }
      : null

    const result = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const current = await this.#load(tx, space.id)
      const before = RouteNetworkEditor.graphOf(this.#toNetwork(space, current))
      const next = build(before)
      const { poiIds, slotIds } = validateGraph(next)
      // 挂接对象必须是本空间的点位与设备位（RLS 已挡住别的租户）
      if (poiIds.length) {
        const found = await tx
          .select({ id: pois.id })
          .from(pois)
          .where(and(inArray(pois.id, poiIds), eq(pois.spaceId, space.id), isNull(pois.deletedAt)))
        if (found.length !== poiIds.length) throw invalid('挂接的点位不在这个空间里')
      }
      if (slotIds.length) {
        const found = await tx
          .select({ id: deviceSlots.id })
          .from(deviceSlots)
          .where(and(inArray(deviceSlots.id, slotIds), eq(deviceSlots.spaceId, space.id)))
        if (found.length !== slotIds.length) throw invalid('挂接的设备位不在这个空间里')
      }
      const prevSettings = this.#settings(current.network)
      const settings = { ...prevSettings, ...(settingsPatch ?? {}) }
      const { scale } = this.#scale(space, settings)
      const scaleChanged = settings.metersPerPixel !== prevSettings.metersPerPixel
      let network = current.network
      if (!network) {
        if (expectedVersion !== 0)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: 0,
            updatedAt: new Date(0).toISOString(),
            updatedBy: null,
          })
        const [created] = await tx
          .insert(routeNetworks)
          .values({
            tenantId: actor.tenantId,
            projectId: space.projectId,
            spaceId: space.id,
            ...settings,
            nodeCount: next.nodes.length,
            edgeCount: next.edges.length,
            savedBy: actor.userId,
            version: 1,
          })
          .returning()
        network = created as RouteNetworkRow
      } else {
        const [updated] = await tx
          .update(routeNetworks)
          .set({
            ...settings,
            nodeCount: next.nodes.length,
            edgeCount: next.edges.length,
            savedBy: actor.userId,
            version: sql`${routeNetworks.version} + 1`,
          })
          .where(and(eq(routeNetworks.id, network.id), eq(routeNetworks.version, expectedVersion)))
          .returning()
        if (!updated)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: network.version,
            updatedAt: network.updatedAt.toISOString(),
            updatedBy: network.savedBy,
          })
        network = updated
      }
      const networkId = network.id
      const diff = diffGraph(before, next)
      // 节点动了，连着它的路段长度要重算；比例尺变了全部重算
      const moved = new Set(diff.upsertNodes.map((n) => n.id))
      const edgeIds = new Set(diff.upsertEdges.map((e) => e.id))
      const writeEdges = next.edges.filter(
        (e) => scaleChanged || edgeIds.has(e.id) || moved.has(e.from) || moved.has(e.to),
      )
      // 新 ID 不能是别的路网的（UUID 全局主键）
      const newIds = diff.upsertNodes.map((n) => n.id)
      if (newIds.length) {
        const foreign = await tx
          .select({ id: routeNodes.id })
          .from(routeNodes)
          .where(and(inArray(routeNodes.id, newIds), ne(routeNodes.networkId, networkId)))
        if (foreign.length) throw invalid('节点 ID 与别的路网冲突，刷新后重试')
      }
      const delE = diff.deleteEdgeIds
      const delN = diff.deleteNodeIds
      for (let i = 0; i < delE.length; i += 5000)
        await tx
          .delete(routeEdges)
          .where(
            and(
              eq(routeEdges.networkId, networkId),
              inArray(routeEdges.id, delE.slice(i, i + 5000)),
            ),
          )
      for (let i = 0; i < delN.length; i += 5000)
        await tx
          .delete(routeNodes)
          .where(
            and(
              eq(routeNodes.networkId, networkId),
              inArray(routeNodes.id, delN.slice(i, i + 5000)),
            ),
          )
      // 挂接可能从一个节点换到另一个：先清掉要改的节点上的挂接，避免唯一索引中途冲突
      for (let i = 0; i < newIds.length; i += 5000)
        await tx
          .update(routeNodes)
          .set({ poiId: null, slotId: null })
          .where(
            and(
              eq(routeNodes.networkId, networkId),
              inArray(routeNodes.id, newIds.slice(i, i + 5000)),
            ),
          )
      const nodeRows = diff.upsertNodes.map((n) => {
        const pseudo = frame ? pixelToPseudo(frame, n.x, n.y) : null
        return {
          id: n.id,
          tenantId: actor.tenantId,
          networkId,
          x: n.x,
          y: n.y,
          lng: pseudo?.lng ?? null,
          lat: pseudo?.lat ?? null,
          poiId: n.poiId ?? null,
          slotId: n.slotId ?? null,
        }
      })
      const byId = indexNodes(next)
      const edgeRows = writeEdges.map((e) => {
        const a = byId.get(e.from) as RouteNode
        const b = byId.get(e.to) as RouteNode
        return {
          id: e.id,
          tenantId: actor.tenantId,
          networkId,
          fromNode: e.from,
          toNode: e.to,
          kind: e.kind,
          accessible: e.kind === 'stairs' ? false : e.accessible,
          oneway: e.oneway,
          lengthPx: Math.hypot(b.x - a.x, b.y - a.y),
          lengthM: pixelDeltaMeters(b.x - a.x, b.y - a.y, scale),
          openFrom: e.openHours?.from ?? null,
          openTo: e.openHours?.to ?? null,
        }
      })
      // 分批插入，避免单条语句参数过多
      for (let i = 0; i < nodeRows.length; i += 2000)
        await tx
          .insert(routeNodes)
          .values(nodeRows.slice(i, i + 2000))
          .onConflictDoUpdate({
            target: routeNodes.id,
            set: {
              x: sql`excluded.x`,
              y: sql`excluded.y`,
              lng: sql`excluded.lng`,
              lat: sql`excluded.lat`,
              poiId: sql`excluded.poi_id`,
              slotId: sql`excluded.slot_id`,
            },
            setWhere: eq(routeNodes.networkId, networkId),
          })
      for (let i = 0; i < edgeRows.length; i += 2000)
        await tx
          .insert(routeEdges)
          .values(edgeRows.slice(i, i + 2000))
          .onConflictDoUpdate({
            target: routeEdges.id,
            set: {
              fromNode: sql`excluded.from_node`,
              toNode: sql`excluded.to_node`,
              kind: sql`excluded.kind`,
              accessible: sql`excluded.accessible`,
              oneway: sql`excluded.oneway`,
              lengthPx: sql`excluded.length_px`,
              lengthM: sql`excluded.length_m`,
              openFrom: sql`excluded.open_from`,
              openTo: sql`excluded.open_to`,
            },
            setWhere: eq(routeEdges.networkId, networkId),
          })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'route.network_saved',
        targetType: 'space',
        targetId: space.id,
        targetLabel: space.name.zh,
        before: current.network
          ? { nodes: current.network.nodeCount, edges: current.network.edgeCount }
          : { nodes: 0, edges: 0 },
        after: {
          nodes: next.nodes.length,
          edges: next.edges.length,
          version: network.version,
          changed: diffSize(diff),
          ...(auditNote ? { note: auditNote } : {}),
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [
        buildEvent('space.route.changed' as EventType & 'space.route.changed', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: {
            spaceId: space.id,
            projectId: space.projectId,
            version: network.version,
            nodeCount: next.nodes.length,
            edgeCount: next.edges.length,
            actorUserId: actor.userId,
          },
        }),
      ])
      return this.#load(tx, space.id)
    })
    return this.#toNetwork(space, result)
  }

  /** 设备位到全部（启用的）点位的路线：与发布写进设备层的是同一个函数 */
  async slotRoutes(actor: SpaceActor, spaceId: string, slotId: string): Promise<SlotRoutes> {
    const space = await this.#spaces.space(actor, spaceId)
    const { network, poiRows, slot } = await withTenant(this.#db, actor.tenantId, async (tx) => ({
      network: this.#toNetwork(space, await this.#load(tx, space.id)),
      poiRows: await tx
        .select({ id: pois.id, x: pois.x, y: pois.y, updatedAt: pois.updatedAt })
        .from(pois)
        .where(and(eq(pois.spaceId, space.id), isNull(pois.deletedAt), eq(pois.status, 'active')))
        .orderBy(pois.id),
      slot: (
        await tx
          .select({ id: deviceSlots.id, x: deviceSlots.x, y: deviceSlots.y })
          .from(deviceSlots)
          .where(
            and(
              eq(deviceSlots.id, slotId),
              eq(deviceSlots.spaceId, space.id),
              isNull(deviceSlots.deletedAt),
            ),
          )
      )[0],
    }))
    if (!slot || slot.x == null || slot.y == null)
      throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId })
    const { scale } = this.#scale(space, network.settings)
    // 点位挂接与设备位无关：按「路网版本 + 点位改动」缓存，一台设备只再挂自己（B3-3 D②）
    const maxUpdated = Math.max(0, ...poiRows.map((p) => p.updatedAt.getTime()))
    const stamp = `${network.version}:${poiRows.length}:${maxUpdated}`
    const hit = this.#prepared.get(space.id)
    let prepared = hit?.stamp === stamp ? hit.prepared : null
    if (!prepared) {
      prepared = prepareOriginRouting(
        RouteNetworkEditor.graphOf(network),
        poiRows.map((p) => ({ poiId: p.id, x: p.x, y: p.y })),
        scale,
        {
          walkSpeed: network.settings.walkSpeed,
          accessibleSpeed: network.settings.accessibleSpeed,
          stairsPenalty: network.settings.stairsPenalty,
          maxSnapPx: defaultMaxSnapPx(space.basemap?.width ?? 0, space.basemap?.height ?? 0),
        },
      )
      if (this.#prepared.size > 32) this.#prepared.clear()
      this.#prepared.set(space.id, { stamp, prepared })
    }
    const r = routesFromPrepared(prepared, { slotId: slot.id, x: slot.x, y: slot.y })
    return { slotId: slot.id, unit: r.unit, originOnNetwork: r.originOnNetwork, routes: r.routes }
  }

  async check(
    actor: SpaceActor,
    spaceId: string,
  ): Promise<{ issues: RouteIssue[]; nearPx: number }> {
    const space = await this.#spaces.space(actor, spaceId)
    const { network, poiRows, slotRows } = await withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => ({
        network: this.#toNetwork(space, await this.#load(tx, space.id)),
        poiRows: await tx
          .select({ id: pois.id, x: pois.x, y: pois.y })
          .from(pois)
          .where(
            and(eq(pois.spaceId, space.id), isNull(pois.deletedAt), eq(pois.status, 'active')),
          ),
        slotRows: await tx
          .select({ id: deviceSlots.id, x: deviceSlots.x, y: deviceSlots.y })
          .from(deviceSlots)
          .where(
            and(
              eq(deviceSlots.spaceId, space.id),
              isNull(deviceSlots.deletedAt),
              sql`${deviceSlots.status} <> 'retired'`,
              sql`${deviceSlots.x} is not null`,
            ),
          ),
      }),
    )
    const nearPx = nearNodesPx(space)
    return {
      nearPx,
      issues: checkGraph(RouteNetworkEditor.graphOf(network), {
        pois: poiRows,
        slots: slotRows.map((s) => ({ id: s.id, x: s.x as number, y: s.y as number })),
        nearPx,
      }),
    }
  }

  /**
   * 一键修复挂接漂移（B3-3 A）：按点位 / 设备位的当前坐标重挂入口，走正常保存（version+1、审计）。
   * 用户点「按新位置重新挂接」调它；自动重算任务走同一条 planAnchorRepair。
   */
  async repairAnchors(
    actor: SpaceActor,
    spaceId: string,
  ): Promise<{
    network: RouteNetwork
    reattached: { id: string; kind: 'poi' | 'slot'; manual: boolean }[]
    skipped: { id: string; kind: 'poi' | 'slot'; distancePx: number | null }[]
  }> {
    const space = await this.#spaces.space(actor, spaceId)
    const { network, poiRows, slotRows } = await withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => ({
        network: this.#toNetwork(space, await this.#load(tx, space.id)),
        poiRows: await tx
          .select({ id: pois.id, x: pois.x, y: pois.y })
          .from(pois)
          .where(
            and(eq(pois.spaceId, space.id), isNull(pois.deletedAt), eq(pois.status, 'active')),
          ),
        slotRows: await tx
          .select({ id: deviceSlots.id, x: deviceSlots.x, y: deviceSlots.y })
          .from(deviceSlots)
          .where(
            and(
              eq(deviceSlots.spaceId, space.id),
              isNull(deviceSlots.deletedAt),
              sql`${deviceSlots.status} <> 'retired'`,
              sql`${deviceSlots.x} is not null and ${deviceSlots.y} is not null`,
            ),
          ),
      }),
    )
    const before = RouteNetworkEditor.graphOf(network)
    const report = planAnchorRepair(
      space,
      before,
      poiRows,
      slotRows.map((s) => ({ id: s.id, x: s.x as number, y: s.y as number })),
    )
    const diff = diffGraph(before, report.graph)
    if (diffSize(diff) === 0) return { network, reattached: [], skipped: report.skipped }
    const changed = graphInputs(report.graph)
    const saved = await this.patch(actor, {
      spaceId: space.id,
      expectedVersion: network.version,
      upsertNodes: changed.nodes,
      upsertEdges: changed.edges,
      deleteNodeIds: diff.deleteNodeIds,
      deleteEdgeIds: diff.deleteEdgeIds,
      auditNote: `按新位置重新挂接（${report.reattached.length} 处）`,
    })
    return {
      network: saved,
      reattached: report.reattached.map((r) => ({ id: r.id, kind: r.kind, manual: r.manual })),
      skipped: report.skipped,
    }
  }

  async plan(
    actor: SpaceActor,
    input: {
      spaceId: string
      from: RouteEndpoint
      stops: RouteEndpoint[]
      accessible: boolean
      optimizeOrder: boolean
      at?: string | undefined
    },
  ): Promise<RoutePlanResult> {
    const space = await this.#spaces.space(actor, input.spaceId)
    const network = this.#toNetwork(
      space,
      await withTenant(this.#db, actor.tenantId, (tx) => this.#load(tx, space.id)),
    )
    const { scale } = this.#scale(space, network.settings)
    const plan = planRoute(RouteNetworkEditor.graphOf(network), input.from, input.stops, scale, {
      accessible: input.accessible,
      optimizeOrder: input.optimizeOrder,
      walkSpeed: network.settings.walkSpeed,
      accessibleSpeed: network.settings.accessibleSpeed,
      stairsPenalty: network.settings.stairsPenalty,
      ...(input.at ? { at: input.at } : {}),
    })
    if (!plan.reachable) return plan
    return {
      ...plan,
      legs: plan.legs.map((l) => ({
        from: l.from,
        to: l.to,
        nodeIds: l.nodeIds,
        edgeIds: l.edgeIds,
        points: l.points,
        meters: l.meters,
        seconds: l.seconds,
        hasStairs: l.hasStairs,
      })),
    }
  }
}

/** 结构校验：ID 不重复、路段两端存在且不同、一个点位 / 设备位只挂一个节点 */
function validateGraph(g: RouteGraph) {
  const nodeIds = new Set<string>()
  for (const n of g.nodes) {
    if (nodeIds.has(n.id)) throw invalid(`节点 ${n.id} 重复`)
    nodeIds.add(n.id)
  }
  const edgeIds = new Set<string>()
  for (const e of g.edges) {
    if (edgeIds.has(e.id)) throw invalid(`路段 ${e.id} 重复`)
    edgeIds.add(e.id)
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) throw invalid(`路段 ${e.id} 的端点不存在`)
    if (e.from === e.to) throw invalid(`路段 ${e.id} 首尾是同一个节点`)
  }
  const poiIds = [...new Set(g.nodes.map((n) => n.poiId).filter((x): x is string => !!x))]
  const slotIds = [...new Set(g.nodes.map((n) => n.slotId).filter((x): x is string => !!x))]
  if (poiIds.length !== g.nodes.filter((n) => n.poiId).length)
    throw invalid('同一个点位挂接了多个节点')
  if (slotIds.length !== g.nodes.filter((n) => n.slotId).length)
    throw invalid('同一个设备位挂接了多个节点')
  return { poiIds, slotIds }
}

function invalid(detail: string) {
  return contractError('ROUTE_NETWORK_INVALID', { detail })
}
