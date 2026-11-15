import {
  DEVICE_ONLINE_WINDOW_SECONDS,
  HEALTH_CHECK_KINDS,
  HEALTH_PREVIEW_LIMIT,
  type HealthCheck,
  type HealthCheckKind,
  type HealthCheckPage,
  type HealthIssue,
  type ProjectHealth,
} from '@zhijing/contract'
import { buildCursorPage, decodeCursor, isUuidV7 } from '@zhijing/core'
import {
  and,
  type Database,
  eq,
  isNull,
  projects,
  type SQL,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { projectScopeCondition } from '../project/repository.pg.js'

export interface HealthActor {
  tenantId: string
  scope?: ProjectScope | undefined
}

export interface HealthServiceOptions {
  db: Database
  now?: (() => Date) | undefined
}

interface RawIssueRow {
  [key: string]: unknown
  id: string
  label: string
  detail: string
  space_id: string | null
  space_name: string | null
}

interface CheckContext {
  projectId: string
  /** 项目默认语种：点位 / 空间名称优先读它 */
  lang: string
  hasEnglish: boolean
  timeZone: string
  now: Date
}

/**
 * 项目健康检查（只读）。所有口径都与现有页面一致：
 * - 点位资料只算未删除且在役的；缺照片 / 没英文与 progress 一致，隐藏与临时关闭也算；
 * - 缺照片与 progress 的 missing_photo 同口径：只认未删除的图片，视频不算照片；
 * - 没英文与 progress 的 missing_en 同口径（B10）：默认语种正文非空、所有 en* 语种没正文也没标题；
 * - 路网取 route_recompute_runs 每个空间最近一次结果，与概览运行提醒同一数据源；
 * - 设备离线沿用 DEVICE_ONLINE_WINDOW_SECONDS；
 * - 内容版本与设备详情同一口径：拿该设备最新一张下发单上未被取消的目标。
 */
export class HealthService {
  readonly #db: Database
  readonly #now: () => Date

  constructor(options: HealthServiceOptions) {
    this.#db = options.db
    this.#now = options.now ?? (() => new Date())
  }

  async overview(actor: HealthActor, projectId: string): Promise<ProjectHealth> {
    const now = this.#now()
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor.scope, projectId)
      const context: CheckContext = {
        projectId,
        lang: project.languages[0] ?? 'zh',
        hasEnglish: project.languages.some((lang) => lang.toLowerCase().startsWith('en')),
        timeZone: project.timeZone,
        now,
      }
      const checks: HealthCheck[] = []
      for (const kind of HEALTH_CHECK_KINDS)
        checks.push(await this.#check(tx, context, kind, undefined, HEALTH_PREVIEW_LIMIT))
      const total = checks.reduce((sum, check) => sum + check.count, 0)
      return {
        projectId,
        status: total === 0 ? 'ready' : 'issues',
        total,
        checks,
        checkedAt: now.toISOString(),
      }
    })
  }

  async check(
    actor: HealthActor,
    input: { projectId: string; kind: HealthCheckKind; cursor?: string | undefined; limit: number },
  ): Promise<HealthCheckPage> {
    const cursor = parseCursor(input.cursor)
    if (cursor === null) throw contractError('INVALID_CURSOR')
    const now = this.#now()
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor.scope, input.projectId)
      const context: CheckContext = {
        projectId: input.projectId,
        lang: project.languages[0] ?? 'zh',
        hasEnglish: project.languages.some((lang) => lang.toLowerCase().startsWith('en')),
        timeZone: project.timeZone,
        now,
      }
      const page = await this.#check(tx, context, input.kind, cursor, input.limit)
      return { kind: page.kind, count: page.count, items: page.items, nextCursor: page.nextCursor }
    })
  }

  async #project(tx: Transaction, scope: ProjectScope | undefined, projectId: string) {
    const [project] = await tx
      .select({ id: projects.id, languages: projects.languages, timeZone: projects.timeZone })
      .from(projects)
      .where(
        and(eq(projects.id, projectId), isNull(projects.deletedAt), projectScopeCondition(scope)),
      )
    if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return project
  }

  async #check(
    tx: Transaction,
    context: CheckContext,
    kind: HealthCheckKind,
    cursor: string | undefined,
    limit: number,
  ): Promise<HealthCheck> {
    if (kind === 'poi_english' && !context.hasEnglish)
      return { kind, count: 0, items: [], nextCursor: null }
    const count = await this.#count(tx, context, kind)
    if (count === 0) return { kind, count, items: [], nextCursor: null }
    const rows = await this.#rows(tx, context, kind, cursor, limit + 1)
    const page = buildCursorPage(rows, limit, (last) => ({ id: last.id }))
    return { kind, count, items: page.items.map(toIssue), nextCursor: page.nextCursor }
  }

  async #count(tx: Transaction, context: CheckContext, kind: HealthCheckKind): Promise<number> {
    const result = await tx.execute<{ count: number }>(countSql(kind, context))
    return Number(result.rows[0]?.count ?? 0)
  }

  async #rows(
    tx: Transaction,
    context: CheckContext,
    kind: HealthCheckKind,
    cursor: string | undefined,
    limit: number,
  ): Promise<RawIssueRow[]> {
    const result = await tx.execute<RawIssueRow>(rowsSql(kind, context, cursor, limit))
    return result.rows
  }
}

function parseCursor(cursor: string | undefined): string | undefined | null {
  if (cursor === undefined) return undefined
  const decoded = decodeCursor<{ id: string }>(cursor)
  if (!decoded.ok || !isUuidV7(decoded.value?.id)) return null
  return decoded.value.id
}

function toIssue(row: RawIssueRow): HealthIssue {
  return {
    id: row.id,
    label: row.label,
    detail: row.detail,
    spaceId: row.space_id,
    spaceName: row.space_name,
  }
}

const nameOf = (column: 'p' | 's', lang: string) => sql`
  coalesce(
    nullif(btrim(${sql.raw(column)}.name->>${lang}), ''),
    nullif(btrim(${sql.raw(column)}.name->>'zh'), ''),
    nullif(btrim(${sql.raw(column)}.name->>'zh-Hans'), '')
  )`

/** 点位公共列：名称、空间、一句话原因由各检查自己给。 */
const poiColumns = (context: CheckContext) => sql`
  p.id,
  coalesce(${nameOf('p', context.lang)}, '未命名点位') as label,
  p.space_id,
  ${nameOf('s', context.lang)} as space_name`

const poiJoin = sql`
  from pois p
  left join spaces s on s.id = p.space_id and s.deleted_at is null`

const poiBaseAll = (projectId: string) => sql`
  p.project_id = ${projectId} and p.deleted_at is null`

/** 点位资料只报在役点位；缺照片 / 没英文与 progress 同口径，包含隐藏与临时关闭的点位 */
const poiBase = (kind: 'poi_info' | 'poi_media' | 'poi_english', projectId: string) =>
  kind === 'poi_info'
    ? sql`${poiBaseAll(projectId)} and p.status = 'active'`
    : poiBaseAll(projectId)

const poiFilters: Record<'poi_info' | 'poi_media' | 'poi_english', (context: CheckContext) => SQL> =
  {
    poi_info: (context) => sql`
    (${nameOf('p', context.lang)} is null or p.placed = false or p.location is null)`,
    // 与概览待办条 / progress 的 missing_photo 同口径：只认图片，视频不算照片
    poi_media: () => sql`
    not exists (
      select 1 from poi_media m
      join media_assets a on a.id = m.media_id
      where m.poi_id = p.id and a.deleted_at is null and a.kind = 'image'
    )`,
    // B10 统一口径，逐条照抄 platform.service.progress 的 missing_en：
    // 默认语种正文非空，且所有 en* 语种既没有正文也没有标题
    poi_english: (context) => sql`
    exists (
      select 1 from poi_texts t
      where t.poi_id = p.id and t.lang = ${context.lang}
        and char_length(trim(t.body)) > 0
    )
    and not exists (
      select 1 from poi_texts t
      where t.poi_id = p.id and t.lang like 'en%'
        and (char_length(trim(t.body)) > 0 or char_length(trim(t.title)) > 0)
    )`,
  }

const poiDetails: Record<'poi_info' | 'poi_media' | 'poi_english', (context: CheckContext) => SQL> =
  {
    poi_info: (context: CheckContext) => sql`
    case
      when ${nameOf('p', context.lang)} is null and p.placed = false then '缺名称，未落位'
      when ${nameOf('p', context.lang)} is null then '缺名称'
      when p.placed = false then '未落位'
      else '缺经纬度'
    end`,
    poi_media: () => sql`'缺照片'`,
    poi_english: () => sql`'没英文正文或标题'`,
  }

function countSql(kind: HealthCheckKind, context: CheckContext) {
  if (kind.startsWith('poi_')) {
    const key = kind as keyof typeof poiFilters
    return sql`
      select count(*)::int as count
      ${poiJoin}
      where ${poiBase(key, context.projectId)} and (${poiFilters[key](context)})
    `
  }
  if (kind === 'route') return routeCountSql(context)
  if (kind === 'device_offline') return deviceOfflineCountSql(context)
  return deviceVersionCountSql(context)
}

function rowsSql(
  kind: HealthCheckKind,
  context: CheckContext,
  cursor: string | undefined,
  limit: number,
) {
  if (kind.startsWith('poi_')) {
    const key = kind as keyof typeof poiFilters
    const after = cursor === undefined ? sql`` : sql`and p.id > ${cursor}`
    return sql`
      select ${poiColumns(context)}, ${poiDetails[key](context)} as detail
      ${poiJoin}
      where ${poiBase(key, context.projectId)} and (${poiFilters[key](context)}) ${after}
      order by p.id
      limit ${limit}
    `
  }
  if (kind === 'route') return routeRowsSql(context, cursor, limit)
  if (kind === 'device_offline') return deviceOfflineRowsSql(context, cursor, limit)
  return deviceVersionRowsSql(context, cursor, limit)
}

/**
 * 路网：取每个空间最近一次重算记录，失败或检查有问题都算。
 * 与概览运行提醒（brain.tenantHealth）完全同一张表、同一个 latest 口径；本接口只看当前项目。
 */
const latestRouteRuns = (projectId: string) => sql`
  latest as (
    select distinct on (rc.space_id) rc.space_id, rc.status, rc.issues
    from route_recompute_runs rc
    join spaces sp on sp.id = rc.space_id
    where sp.project_id = ${projectId} and sp.deleted_at is null
    order by rc.space_id, rc.created_at desc
  )`

const routeProblem = (latest = sql`latest`) => sql`
  ${latest}.status = 'failed' or (${latest}.status = 'ok' and ${latest}.issues > 0)`

function routeCountSql(context: CheckContext) {
  return sql`
    with ${latestRouteRuns(context.projectId)}
    select count(*)::int as count
    from latest
    where ${routeProblem()}
  `
}

function routeRowsSql(context: CheckContext, cursor: string | undefined, limit: number) {
  const after = cursor === undefined ? sql`` : sql`and s.id > ${cursor}`
  return sql`
    with ${latestRouteRuns(context.projectId)}
    select
      s.id,
      ${nameOf('s', context.lang)} as label,
      case
        when latest.status = 'failed' then '路网重算失败'
        else '路网检查有 ' || latest.issues || ' 处问题'
      end as detail,
      s.id as space_id,
      ${nameOf('s', context.lang)} as space_name
    from latest
    join spaces s on s.id = latest.space_id and s.deleted_at is null
    where ${routeProblem()} ${after}
    order by s.id
    limit ${limit}
  `
}

const offlineCondition = (now: Date, d = sql`d`) => sql`
  (
    ${d}.last_seen_at is null
    or ${d}.last_seen_at < ${now.toISOString()}::timestamptz - interval '${sql.raw(String(DEVICE_ONLINE_WINDOW_SECONDS))} seconds'
    or (
      ${d}.last_disconnected_at is not null
      and ${d}.last_disconnected_at >= ${d}.last_seen_at
    )
  )`

function deviceOfflineCountSql(context: CheckContext) {
  return sql`
    select count(*)::int as count
    from devices d
    where d.project_id = ${context.projectId} and d.deleted_at is null and d.lifecycle = 'active'
      and ${offlineCondition(context.now)}
  `
}

function deviceOfflineRowsSql(context: CheckContext, cursor: string | undefined, limit: number) {
  const after = cursor === undefined ? sql`` : sql`and d.id > ${cursor}`
  return sql`
    select
      d.id,
      d.name as label,
      case
        when d.last_seen_at is null then '从未上线'
        else '最后在线 ' || to_char(
          d.last_seen_at at time zone ${context.timeZone},
          'MM-DD HH24:MI'
        )
      end as detail,
      d.space_id,
      ${nameOf('s', context.lang)} as space_name
    from devices d
    left join spaces s on s.id = d.space_id and s.deleted_at is null
    where d.project_id = ${context.projectId} and d.deleted_at is null and d.lifecycle = 'active'
      and ${offlineCondition(context.now)} ${after}
    order by d.id
    limit ${limit}
  `
}

/**
 * 设备内容版本：取每台设备最新一张下发单上未被取消/替换的目标（与设备详情同一口径），
 * 再比较终端上报的版本；认不出的版本不算落后（后台显示「版本未知」，不能猜）。
 */
const desiredVersionCte = (projectId: string) => sql`
  latest as (
    select distinct on (rt.device_id)
      rt.device_id,
      rl.seq as desired_seq,
      rl.content_hash as desired_hash
    from rollout_targets rt
    join rollouts ro on ro.id = rt.rollout_id
    join releases rl on rl.id = ro.release_id
    where ro.project_id = ${projectId}
      and ro.status in ('running', 'paused', 'completed')
      and rt.status not in ('cancelled', 'superseded')
    order by rt.device_id, ro.created_at desc
  ),
  current as (
    select
      d.id,
      d.name,
      d.space_id,
      d.content_version,
      substring(d.content_version from '^[vV]?([0-9]+)')::int as cur_seq,
      substring(
        d.content_version
        from '^[vV]?[0-9]+[[:space:]+-]+([0-9a-fA-F]{6,64})$'
      ) as cur_hash
    from devices d
    where d.project_id = ${projectId} and d.deleted_at is null and d.lifecycle = 'active'
  )`

const versionBehind = (cur = sql`current`, latest = sql`latest`) => sql`
  ${cur}.cur_seq is not null
  and (
    ${cur}.cur_seq < ${latest}.desired_seq
    or (
      ${cur}.cur_seq = ${latest}.desired_seq
      and ${cur}.cur_hash is not null
      and ${latest}.desired_hash is not null
      and left(lower(${latest}.desired_hash), char_length(lower(${cur}.cur_hash)))
        <> lower(${cur}.cur_hash)
    )
  )`

function deviceVersionCountSql(context: CheckContext) {
  return sql`
    with ${desiredVersionCte(context.projectId)}
    select count(*)::int as count
    from current join latest on latest.device_id = current.id
    where ${versionBehind()}
  `
}

function deviceVersionRowsSql(context: CheckContext, cursor: string | undefined, limit: number) {
  const after = cursor === undefined ? sql`` : sql`and current.id > ${cursor}`
  return sql`
    with ${desiredVersionCte(context.projectId)}
    select
      current.id,
      current.name as label,
      '当前 v' || current.cur_seq || '，最新 v' || latest.desired_seq as detail,
      current.space_id,
      ${nameOf('s', context.lang)} as space_name
    from current
    join latest on latest.device_id = current.id
    left join spaces s on s.id = current.space_id and s.deleted_at is null
    where ${versionBehind()} ${after}
    order by current.id
    limit ${limit}
  `
}
