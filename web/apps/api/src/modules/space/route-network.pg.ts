import type {
  EventType,
  RouteEdgeInput,
  RouteNetwork,
  RouteNodeInput,
  RoutePlanResult,
  Space,
} from '@zhijing/contract'
import {
  basemapMaxLevel,
  checkGraph,
  DEFAULT_ACCESSIBLE_SPEED,
  DEFAULT_STAIRS_PENALTY,
  DEFAULT_WALK_SPEED,
  pixelDeltaMeters,
  pixelToPseudo,
  planRoute,
  type RouteEndpoint,
  type RouteGraph,
  type RouteIssue,
  type RouteScale,
} from '@zhijing/core'
import {
  and,
  appendToOutbox,
  type Database,
  deviceSlots,
  eq,
  inArray,
  isNull,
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
 * 路网（M2 I3）：整张读、整张存。保存时同一事务里删旧插新，按配准（或比例尺）重算米数，
 * 按生效底图算伪经纬度；检查与寻路调用 @zhijing/core 的同一套纯函数。
 */
export class RouteNetworkEditor {
  readonly #db: Database
  readonly #spaces: SpaceEditor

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
    const space = await this.#spaces.space(actor, input.spaceId)
    // 结构校验：ID 不重复、路段两端存在且不同、台阶不得标无障碍
    const nodeIds = new Set<string>()
    for (const n of input.nodes) {
      if (nodeIds.has(n.id)) throw invalid(`节点 ${n.id} 重复`)
      nodeIds.add(n.id)
    }
    const edgeIds = new Set<string>()
    for (const e of input.edges) {
      if (edgeIds.has(e.id)) throw invalid(`路段 ${e.id} 重复`)
      edgeIds.add(e.id)
      if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) throw invalid(`路段 ${e.id} 的端点不存在`)
      if (e.from === e.to) throw invalid(`路段 ${e.id} 首尾是同一个节点`)
    }
    const poiIds = [...new Set(input.nodes.map((n) => n.poiId).filter((x): x is string => !!x))]
    const slotIds = [...new Set(input.nodes.map((n) => n.slotId).filter((x): x is string => !!x))]
    if (poiIds.length !== input.nodes.filter((n) => n.poiId).length)
      throw invalid('同一个点位挂接了多个节点')
    if (slotIds.length !== input.nodes.filter((n) => n.slotId).length)
      throw invalid('同一个设备位挂接了多个节点')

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
      const current = await this.#load(tx, space.id)
      const settings = { ...this.#settings(current.network), ...(input.settings ?? {}) }
      const { scale } = this.#scale(space, settings)
      let network = current.network
      if (!network) {
        if (input.expectedVersion !== 0)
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
            nodeCount: input.nodes.length,
            edgeCount: input.edges.length,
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
            nodeCount: input.nodes.length,
            edgeCount: input.edges.length,
            savedBy: actor.userId,
            version: sql`${routeNetworks.version} + 1`,
          })
          .where(
            and(eq(routeNetworks.id, network.id), eq(routeNetworks.version, input.expectedVersion)),
          )
          .returning()
        if (!updated)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: network.version,
            updatedAt: network.updatedAt.toISOString(),
            updatedBy: network.savedBy,
          })
        network = updated
        await tx.delete(routeEdges).where(eq(routeEdges.networkId, network.id))
        await tx.delete(routeNodes).where(eq(routeNodes.networkId, network.id))
      }
      const byId = new Map(input.nodes.map((n) => [n.id, n] as const))
      const nodeRows = input.nodes.map((n) => {
        const pseudo = frame ? pixelToPseudo(frame, n.x, n.y) : null
        return {
          id: n.id,
          tenantId: actor.tenantId,
          networkId: (network as RouteNetworkRow).id,
          x: n.x,
          y: n.y,
          lng: pseudo?.lng ?? null,
          lat: pseudo?.lat ?? null,
          poiId: n.poiId ?? null,
          slotId: n.slotId ?? null,
        }
      })
      const edgeRows = input.edges.map((e) => {
        const a = byId.get(e.from) as RouteNodeInput
        const b = byId.get(e.to) as RouteNodeInput
        return {
          id: e.id,
          tenantId: actor.tenantId,
          networkId: (network as RouteNetworkRow).id,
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
        await tx.insert(routeNodes).values(nodeRows.slice(i, i + 2000))
      for (let i = 0; i < edgeRows.length; i += 2000)
        await tx.insert(routeEdges).values(edgeRows.slice(i, i + 2000))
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
        after: { nodes: nodeRows.length, edges: edgeRows.length, version: network.version },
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
            nodeCount: nodeRows.length,
            edgeCount: edgeRows.length,
            actorUserId: actor.userId,
          },
        }),
      ])
      return this.#load(tx, space.id)
    })
    return this.#toNetwork(space, result)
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

function invalid(detail: string) {
  return contractError('ROUTE_NETWORK_INVALID', { detail })
}
