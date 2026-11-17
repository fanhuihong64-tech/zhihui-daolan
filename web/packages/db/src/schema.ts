/**
 * 数据库 schema（Drizzle）。表约定（ADR-005）：
 * - 主键 UUIDv7（库内默认 PG 18 原生 uuidv7()，应用也可自带）
 * - 业务表带 tenant_id，并启用 RLS（策略写在迁移 SQL 里，drizzle-kit 不负责）
 * - created_at / updated_at：timestamptz，连接会话固定 UTC；updated_at 由触发器维护
 * - version：乐观并发，每次修改 +1（由仓储在 WHERE version = 期望值 时递增）
 * - deleted_at：软删除，查询默认过滤
 *
 * outbox 与 idempotency_keys 是基础设施表：有 tenant_id 与 RLS，但不需要 version / deleted_at。
 */

import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/** WGS-84 经纬度点（与契约 GeoPoint 同形） */
export interface LngLatValue {
  lng: number
  lat: number
}

/** 读 PostGIS 返回的 EWKB 十六进制点（小端或大端，带或不带 SRID） */
export function parseEwkbPoint(hex: string): LngLatValue {
  const bytes = Buffer.from(hex, 'hex')
  const little = bytes[0] === 1
  const type = little ? bytes.readUInt32LE(1) : bytes.readUInt32BE(1)
  if ((type & 0xffff) !== 1) throw new Error('不是点（Point）几何')
  const offset = type & 0x2000_0000 ? 9 : 5
  const read = (at: number) => (little ? bytes.readDoubleLE(at) : bytes.readDoubleBE(at))
  return { lng: read(offset), lat: read(offset + 8) }
}

/**
 * PostGIS 点（EPSG:4326，WGS-84）。写入用 EWKT（`SRID=4326;POINT(lng lat)`），读出解析 EWKB。
 * 不用 drizzle 自带的 geometry()：它的列类型不带 SRID，写入的 WKT 也不带 SRID。
 */
export const geoPoint = customType<{ data: LngLatValue; driverData: string }>({
  dataType: () => 'geometry(Point,4326)',
  toDriver: ({ lng, lat }) => `SRID=4326;POINT(${lng} ${lat})`,
  fromDriver: (value) => parseEwkbPoint(value),
})

/** 所有可编辑实体共有的列。 */
function entityColumns() {
  return {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamptz('deleted_at'),
  }
}

/** 租户（客户）。租户自身的行也受 RLS 约束：只能看到 app.tenant_id 对应的那一行。 */
export const tenants = pgTable(
  'tenants',
  {
    ...entityColumns(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    status: text('status').notNull().default('active'),
    /** 平台方 / 代理商 / 客户：决定可用的内置角色模板 */
    kind: text('kind').notNull().default('customer'),
    /** 已开通的套餐功能包（core 恒开通，不必写） */
    features: text('features').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    uniqueIndex('tenants_slug_key').on(t.slug),
    check('tenants_status_check', sql`${t.status} in ('active', 'suspended')`),
    check('tenants_kind_check', sql`${t.kind} in ('platform', 'agent', 'customer')`),
  ],
)

/** 项目：一个场所的全部空间、内容与设备的容器。 */
export const projects = pgTable(
  'projects',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    timeZone: text('time_zone').notNull().default('Asia/Shanghai'),
    status: text('status').notNull().default('draft'),
    kind: text('kind').notNull().default('other'),
    address: text('address'),
    center: geoPoint('center'),
    languages: text('languages').array().notNull().default(sql`'{zh-Hans}'::text[]`),
    /** 所属区域（行政区划代码或自定义区域名），数据范围"指定区域"按它过滤 */
    region: text('region'),
    /** 创建人，数据范围"仅自己创建的"按它过滤 */
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    /** 项目简称（设备自动命名用，0015）；没填时命名用项目短码 */
    shortName: text('short_name'),
    /** 本项目隐藏不用的设备类型（平台类型 ID，0015） */
    hiddenDeviceTypes: uuid('hidden_device_types').array().notNull().default(sql`'{}'::uuid[]`),
  },
  (t) => [
    // 同一租户内项目短码唯一（软删除的不占用）
    uniqueIndex('projects_tenant_code_key')
      .on(t.tenantId, t.code)
      .where(sql`${t.deletedAt} is null`),
    // 游标分页：租户内按 ID 倒序做索引范围扫描
    index('projects_tenant_id_idx').on(t.tenantId, t.id.desc()).where(sql`${t.deletedAt} is null`),
    check('projects_status_check', sql`${t.status} in ('draft', 'active', 'archived')`),
    check('projects_name_check', sql`char_length(${t.name}) between 1 and 100`),
    check(
      'projects_kind_check',
      sql`${t.kind} in ('scenic', 'park', 'hospital', 'government', 'transport', 'commercial', 'school', 'museum', 'other')`,
    ),
    check('projects_languages_check', sql`cardinality(${t.languages}) >= 1`),
  ],
)

/** 项目内对象共有的列：租户、项目、数据集导入键（同一项目内唯一，重复导入据此更新）。 */
function projectScopedColumns() {
  return {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    importKey: text('import_key'),
  }
}

/**
 * 资源文件（底图、图标……）：本体在对象存储，这里只记元数据。
 * 按内容寻址：同一租户内同一 SHA-256 只存一份（storage_key = t/<租户>/sha256/<前两位>/<哈希>）。
 */
export const assets = pgTable(
  'assets',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    originalName: text('original_name'),
  },
  (t) => [
    uniqueIndex('assets_tenant_sha256_key').on(t.tenantId, t.sha256),
    check('assets_sha256_check', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('assets_byte_size_check', sql`${t.byteSize} >= 0`),
  ],
)

/** 空间（区域 / 楼栋 / 楼层）：一张底图 + 地理配准。 */
export const spaces = pgTable(
  'spaces',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    parentId: uuid('parent_id').references((): AnyPgColumn => spaces.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('area'),
    name: jsonb('name').$type<{ zh: string; en?: string }>().notNull(),
    floor: integer('floor').notNull().default(0),
    sort: integer('sort').notNull().default(0),
    basemapAssetId: uuid('basemap_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    basemapWidth: integer('basemap_width'),
    basemapHeight: integer('basemap_height'),
    compassAssetId: uuid('compass_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    georefTopLeft: geoPoint('georef_top_left'),
    georefBottomRight: geoPoint('georef_bottom_right'),
    northBearing: doublePrecision('north_bearing').notNull().default(0),
    entranceGeo: geoPoint('entrance_geo'),
    entranceX: doublePrecision('entrance_x'),
    entranceY: doublePrecision('entrance_y'),
    // M2（0006）：当前生效的底图版本（瓦片）与控制点配准
    basemapVersionId: uuid('basemap_version_id').references((): AnyPgColumn => basemapVersions.id, {
      onDelete: 'set null',
    }),
    georef: jsonb('georef').$type<SpaceGeorefValue>(),
  },
  (t) => [
    uniqueIndex('spaces_project_import_key')
      .on(t.tenantId, t.projectId, t.importKey)
      .where(sql`${t.importKey} is not null`),
    index('spaces_project_idx')
      .on(t.tenantId, t.projectId, t.sort)
      .where(sql`${t.deletedAt} is null`),
    check('spaces_kind_check', sql`${t.kind} in ('area', 'building', 'floor')`),
    check('spaces_north_bearing_check', sql`${t.northBearing} >= 0 and ${t.northBearing} < 360`),
    check(
      'spaces_basemap_size_check',
      sql`(${t.basemapAssetId} is null) or (${t.basemapWidth} > 0 and ${t.basemapHeight} > 0)`,
    ),
    check(
      'spaces_georef_pair_check',
      sql`(${t.georefTopLeft} is null) = (${t.georefBottomRight} is null)`,
    ),
  ],
)

/** 控制点配准（spaces.georef）：像素 → 局部平面米的 2×3 矩阵，原点为控制点的经纬度质心。 */
export interface SpaceGeorefValue {
  method: 'similarity' | 'affine' | 'corners'
  controlPoints: { pixel: { x: number; y: number }; geo: { lng: number; lat: number } }[]
  transform: {
    origin: { lng: number; lat: number }
    matrix: [number, number, number, number, number, number]
  }
  residualsMeters: number[]
  rmsMeters: number
}

/**
 * 底图版本（M2）：每次上传一张底图生成一个版本，后台任务切成 512 瓦片金字塔并打包成单文件 PMTiles。
 * 空间通过 basemap_version_id 指向当前生效的版本；旧版本保留，可切回。
 */
export const basemapVersions = pgTable(
  'basemap_versions',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    sourceAssetId: uuid('source_asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'restrict' }),
    archiveAssetId: uuid('archive_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    maxLevel: integer('max_level').notNull(),
    zoomOffset: integer('zoom_offset').notNull(),
    tileSize: integer('tile_size').notNull().default(512),
    tileCount: integer('tile_count').notNull().default(0),
    status: text('status').notNull().default('queued'),
    stage: text('stage'),
    progress: doublePrecision('progress').notNull().default(0),
    error: text('error'),
    activateOnReady: boolean('activate_on_ready').notNull().default(true),
    createdBy: uuid('created_by'),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
  },
  (t) => [
    uniqueIndex('basemap_versions_space_seq_key').on(t.spaceId, t.seq),
    index('basemap_versions_space_idx').on(t.tenantId, t.spaceId, t.seq),
    check(
      'basemap_versions_status_check',
      sql`${t.status} in ('queued', 'processing', 'ready', 'failed')`,
    ),
    check('basemap_versions_progress_check', sql`${t.progress} >= 0 and ${t.progress} <= 1`),
    check('basemap_versions_size_check', sql`${t.width} > 0 and ${t.height} > 0`),
  ],
)

/** 点位类型（图例）。 */
export const poiTypes = pgTable(
  'poi_types',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    // 类型名称按语种存：zh 必填；en、ja、ko……与 zh-Hant 可选，值是该语种名称或 null
    name: jsonb('name')
      .$type<{ zh: string; [lang: string]: string | null | undefined }>()
      .notNull(),
    iconAssetId: uuid('icon_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    sort: integer('sort').notNull().default(0),
    // M2（0006）：图标集里的图标（ic_poi_*），终端与后台同一套 SVG
    iconKey: text('icon_key'),
  },
  (t) => [
    uniqueIndex('poi_types_project_import_key')
      .on(t.tenantId, t.projectId, t.importKey)
      .where(sql`${t.importKey} is not null`),
    index('poi_types_project_idx').on(t.tenantId, t.projectId, t.sort),
  ],
)

/**
 * 点位与分类的多对多（迁移 0050）：一个点位可以属于多个分类（游客既能按「景点」也能按「亲子」找到它）。
 * pois.type_id 保留为第一个分类（终端内容包与旧接口读它，向下兼容）。
 */
export const poiTypeLinks = pgTable(
  'poi_type_links',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    poiId: uuid('poi_id')
      .notNull()
      .references(() => pois.id, { onDelete: 'cascade' }),
    typeId: uuid('type_id')
      .notNull()
      .references(() => poiTypes.id, { onDelete: 'cascade' }),
    sort: integer('sort').notNull().default(0),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('poi_type_links_key').on(t.poiId, t.typeId),
    index('poi_type_links_type_idx').on(t.tenantId, t.typeId),
    index('poi_type_links_project_idx').on(t.tenantId, t.projectId),
  ],
)

/** 点位（POI）：底图像素坐标必有；WGS-84 位置可实测或按配准推算（geo_source）。 */
export const pois = pgTable(
  'pois',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    typeId: uuid('type_id').references(() => poiTypes.id, { onDelete: 'set null' }),
    name: jsonb('name').$type<{ zh: string; en?: string }>().notNull(),
    intro: jsonb('intro').$type<{ zh: string; en?: string }>(),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    floor: integer('floor').notNull().default(0),
    location: geoPoint('location'),
    geoSource: text('geo_source'),
    iconAssetId: uuid('icon_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    // M2（0006）：编号、检索别名、图标集图标、最远可见档、状态
    code: text('code'),
    aliases: text('aliases').array().notNull().default(sql`'{}'::text[]`),
    iconKey: text('icon_key'),
    displayLevel: text('display_level').notNull().default('far'),
    status: text('status').notNull().default('active'),
    // M2 I3（0007）：底图上已印着名字时设为 false，地图上不再叠文字标签（图标照常显示）
    labelVisible: boolean('label_visible').notNull().default(true),
    // M2 I4（0008）：false = 导入时一键新建的「待落位」点位（x / y 暂为 0，不进地图层，内容可编辑与搜索）
    placed: boolean('placed').notNull().default(true),
    // v0.6（0025）：自由标签（主题/线路）、类型待确认（自动猜的未确认）、临时关闭原因、
    // 开放时间规则、内容积木块编排——点位简化一组字段
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    typeUnconfirmed: boolean('type_unconfirmed').notNull().default(false),
    closedReason: jsonb('closed_reason').$type<{ zh: string; en?: string }>(),
    openHours: jsonb('open_hours').$type<{ days: number[]; open: string; close: string }[]>(),
    blocks: jsonb('blocks').$type<{ kind: string; mediaId?: string; mediaIds?: string[] }[]>(),
  },
  (t) => [
    uniqueIndex('pois_project_import_key')
      .on(t.tenantId, t.projectId, t.importKey)
      .where(sql`${t.importKey} is not null`),
    index('pois_project_idx').on(t.tenantId, t.projectId, t.id).where(sql`${t.deletedAt} is null`),
    index('pois_space_idx').on(t.spaceId),
    index('pois_location_gist').using('gist', t.location),
    check(
      'pois_geo_source_check',
      sql`${t.geoSource} is null or ${t.geoSource} in ('surveyed', 'georef')`,
    ),
    check('pois_geo_pair_check', sql`(${t.location} is null) = (${t.geoSource} is null)`),
    check('pois_display_level_check', sql`${t.displayLevel} in ('far', 'mid', 'near')`),
    check('pois_status_check', sql`${t.status} in ('active', 'hidden', 'closed')`),
    check('pois_icon_key_check', sql`${t.iconKey} is null or ${t.iconKey} ~ '^ic_poi_[a-z_]+$'`),
    uniqueIndex('pois_space_code_key')
      .on(t.spaceId, t.code)
      .where(sql`${t.code} is not null and ${t.deletedAt} is null`),
  ],
)

/** 一条操作快照（撤回用）：只留能还原与判冲突的字段 */
export interface SpaceOperationSnapshot {
  id: string
  version: number
  x?: number | null
  y?: number | null
  floor?: number
  heading?: number | null
  spaceId?: string | null
  name?: string | { zh: string; en?: string }
  status?: string
  typeId?: string | null
  iconKey?: string | null
  displayLevel?: string
  deletedAt?: string | null
}

/**
 * 空间编辑操作记录（二期 2C，0044）：点位 / 设备位的移动（单个与批量）、增删与关键字段修改各记一行。
 * 批量移动 = 一行，一条批次 id；before / after 是对象快照数组，撤回按它还原。
 * 撤回本身也记一行（kind = undo，undo_of 指向被撤回的那条），为以后「重做」留位置。
 */
export const spaceEditOperations = pgTable(
  'space_edit_operations',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    /** 一次用户操作（批量移动 / 批量改）共用一个批次 id；单条操作也有一条 */
    batchId: uuid('batch_id').notNull(),
    /** poi_move / poi_batch_move / poi_update / poi_create / poi_delete / slot_move / slot_update / undo */
    kind: text('kind').notNull(),
    /** poi / slot */
    targetType: text('target_type').notNull(),
    targetIds: uuid('target_ids').array().notNull(),
    before: jsonb('before').$type<SpaceOperationSnapshot[]>().notNull().default(sql`'[]'::jsonb`),
    after: jsonb('after').$type<SpaceOperationSnapshot[]>().notNull().default(sql`'[]'::jsonb`),
    actorUserId: uuid('actor_user_id'),
    undoneAt: timestamptz('undone_at'),
    undoneBy: uuid('undone_by'),
    /** 撤回记录指回被撤回的那条；普通操作为空 */
    undoOf: uuid('undo_of'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('space_edit_operations_space_idx').on(t.spaceId, t.createdAt.desc()),
    index('space_edit_operations_actor_idx').on(t.spaceId, t.actorUserId, t.createdAt.desc()),
    index('space_edit_operations_tenant_idx').on(t.tenantId, t.createdAt.desc()),
    index('space_edit_operations_batch_idx').on(t.batchId),
    check(
      'space_edit_operations_kind_check',
      sql`${t.kind} in ('poi_move', 'poi_batch_move', 'poi_update', 'poi_create', 'poi_delete', 'slot_move', 'slot_update', 'undo')`,
    ),
    check('space_edit_operations_target_check', sql`${t.targetType} in ('poi', 'slot')`),
  ],
)

/**
 * 路网（M2 I3，0007）：每个空间一张节点 / 边图。整图保存（编辑器本地撤销重做，保存时整张替换，version 乐观锁）。
 * 像素坐标为准；lng / lat 是保存时按生效底图算的伪经纬度（终端 MapLibre 直接用，换底图版本时重算）。
 */
export const routeNetworks = pgTable(
  'route_networks',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    /** 未配准时的比例尺（每像素米数）；已配准时以配准为准 */
    metersPerPixel: doublePrecision('meters_per_pixel'),
    walkSpeed: doublePrecision('walk_speed').notNull().default(1.1),
    accessibleSpeed: doublePrecision('accessible_speed').notNull().default(0.8),
    stairsPenalty: doublePrecision('stairs_penalty').notNull().default(3),
    nodeCount: integer('node_count').notNull().default(0),
    edgeCount: integer('edge_count').notNull().default(0),
    savedBy: uuid('saved_by'),
  },
  (t) => [
    uniqueIndex('route_networks_space_key').on(t.spaceId),
    index('route_networks_tenant_idx').on(t.tenantId, t.projectId),
    check('route_networks_mpp_check', sql`${t.metersPerPixel} is null or ${t.metersPerPixel} > 0`),
    check(
      'route_networks_speed_check',
      sql`${t.walkSpeed} > 0 and ${t.accessibleSpeed} > 0 and ${t.stairsPenalty} >= 1`,
    ),
  ],
)

export const routeNodes = pgTable(
  'route_nodes',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    networkId: uuid('network_id')
      .notNull()
      .references(() => routeNetworks.id, { onDelete: 'cascade' }),
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    lng: doublePrecision('lng'),
    lat: doublePrecision('lat'),
    poiId: uuid('poi_id').references(() => pois.id, { onDelete: 'set null' }),
    slotId: uuid('slot_id'),
  },
  (t) => [
    index('route_nodes_network_idx').on(t.networkId),
    uniqueIndex('route_nodes_poi_key').on(t.networkId, t.poiId).where(sql`${t.poiId} is not null`),
    uniqueIndex('route_nodes_slot_key')
      .on(t.networkId, t.slotId)
      .where(sql`${t.slotId} is not null`),
  ],
)

export const routeEdges = pgTable(
  'route_edges',
  {
    id: uuid('id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    networkId: uuid('network_id')
      .notNull()
      .references(() => routeNetworks.id, { onDelete: 'cascade' }),
    fromNode: uuid('from_node')
      .notNull()
      .references(() => routeNodes.id, { onDelete: 'cascade' }),
    toNode: uuid('to_node')
      .notNull()
      .references(() => routeNodes.id, { onDelete: 'cascade' }),
    /** walkway 步道 / road 车行道 / stairs 台阶 / ramp 坡道 */
    kind: text('kind').notNull().default('walkway'),
    accessible: boolean('accessible').notNull().default(true),
    oneway: boolean('oneway').notNull().default(false),
    lengthPx: doublePrecision('length_px').notNull(),
    /** 按配准（或比例尺）算出的米数；都没有时为空 */
    lengthM: doublePrecision('length_m'),
    openFrom: text('open_from'),
    openTo: text('open_to'),
  },
  (t) => [
    index('route_edges_network_idx').on(t.networkId),
    check('route_edges_kind_check', sql`${t.kind} in ('walkway', 'road', 'stairs', 'ramp')`),
    check('route_edges_distinct_check', sql`${t.fromNode} <> ${t.toNode}`),
    check('route_edges_stairs_check', sql`${t.kind} <> 'stairs' or not ${t.accessible}`),
    check(
      'route_edges_hours_check',
      sql`(${t.openFrom} is null) = (${t.openTo} is null) and (${t.openFrom} is null or (${t.openFrom} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.openTo} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))`,
    ),
  ],
)

/** 路线：底图上的像素折线（道路 / 游线）。points = [[x, y], …] */
export const routes = pgTable(
  'routes',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('road'),
    name: jsonb('name').$type<{ zh: string; en?: string }>(),
    points: jsonb('points').$type<Array<[number, number]>>().notNull(),
    lengthPx: doublePrecision('length_px').notNull().default(0),
  },
  (t) => [
    uniqueIndex('routes_project_import_key')
      .on(t.tenantId, t.projectId, t.importKey)
      .where(sql`${t.importKey} is not null`),
    index('routes_space_idx').on(t.tenantId, t.spaceId, t.id).where(sql`${t.deletedAt} is null`),
    check('routes_kind_check', sql`${t.kind} in ('road', 'tour')`),
    check(
      'routes_points_check',
      sql`jsonb_typeof(${t.points}) = 'array' and jsonb_array_length(${t.points}) >= 2`,
    ),
  ],
)

/**
 * 路网自动重算运行记录（B3-3，0034）：设备位 / 点位挪动或路网保存后，一个空间一次任务，
 * 跑完写一行摘要（重挂了几处、剩多少问题、多少台设备算出了路线）。每空间只留最近 100 条。
 */
export const routeRecomputeRuns = pgTable(
  'route_recompute_runs',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    networkVersion: integer('network_version').notNull().default(0),
    /** slot_moved / poi_moved / route_saved / manual / retry */
    trigger: text('trigger').notNull(),
    /** queued / running / ok / deferred / failed */
    status: text('status').notNull().default('running'),
    /** 本次是增量还是全量（0046）；旧记录按全量看 */
    mode: text('mode').notNull().default('full'),
    /** 本次重算的「设备位 → 点位」配对数，totalPairs 是全部配对数 */
    affectedPairs: integer('affected_pairs').notNull().default(0),
    totalPairs: integer('total_pairs').notNull().default(0),
    /** 退回全量的原因（受影响范围过大、缓存指纹对不上等） */
    fallbackReason: text('fallback_reason'),
    changedNodes: integer('changed_nodes').notNull().default(0),
    changedEdges: integer('changed_edges').notNull().default(0),
    reattached: integer('reattached').notNull().default(0),
    issues: integer('issues').notNull().default(0),
    reachable: integer('reachable').notNull().default(0),
    total: integer('total').notNull().default(0),
    durationMs: integer('duration_ms'),
    error: text('error'),
    details: jsonb('details'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('route_recompute_runs_space_idx').on(t.spaceId, t.createdAt),
    index('route_recompute_runs_tenant_idx').on(t.tenantId, t.createdAt),
    check(
      'route_recompute_runs_status_check',
      sql`${t.status} in ('queued', 'running', 'ok', 'deferred', 'failed')`,
    ),
    check('route_recompute_runs_mode_check', sql`${t.mode} in ('incremental', 'full')`),
  ],
)

/**
 * 路网重算结果缓存（二期 2C，0046）：每台设备位一行，存「到全部点位」的路线 JSON。
 * 增量重算复用未受影响的配对；graphHash 是算这一行时的整图指纹，对不上就退回全量。
 */
export const routeRecomputeResults = pgTable(
  'route_recompute_results',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => deviceSlots.id, { onDelete: 'cascade' }),
    networkVersion: integer('network_version').notNull().default(0),
    /** 算这一行时的整图指纹（节点/边/设置规范化后 SHA-256） */
    graphHash: text('graph_hash').notNull(),
    /** m / px */
    unit: text('unit').notNull().default('px'),
    originOnNetwork: boolean('origin_on_network').notNull().default(false),
    originNodeId: text('origin_node_id'),
    originX: doublePrecision('origin_x'),
    originY: doublePrecision('origin_y'),
    /** PrecomputedRoute[]（契约外的内部缓存） */
    routes: jsonb('routes').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('route_recompute_results_slot_key').on(t.spaceId, t.slotId),
    index('route_recompute_results_tenant_idx').on(t.tenantId, t.updatedAt.desc()),
    check('route_recompute_results_unit_check', sql`${t.unit} in ('m', 'px')`),
  ],
)

/**
 * 巡检结果（B3-4，0035）：知径智慧导览大脑每 5 分钟写一行，后台画最近 24 小时状态条。
 * 只存平台级结果；租户自己的下发卡住、路网重算失败由租户会话按 RLS 现算。
 * 每项只保留最近 288 条，由巡检任务顺带清理。
 */
export const systemHealthChecks = pgTable(
  'system_health_checks',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    checkKey: text('check_key').notNull(),
    /** ok / warn / error */
    status: text('status').notNull(),
    message: text('message').notNull(),
    details: jsonb('details'),
    checkedAt: timestamptz('checked_at').notNull().defaultNow(),
  },
  (t) => [
    index('system_health_checks_key_idx').on(t.checkKey, t.checkedAt),
    check('system_health_checks_status_check', sql`${t.status} in ('ok', 'warn', 'error')`),
  ],
)

/** 设备：现场终端。在线状态不落库，按 last_seen_at 实时计算。 */
export const devices = pgTable(
  'devices',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    spaceId: uuid('space_id').references(() => spaces.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    model: text('model'),
    serialNumber: text('serial_number'),
    assetTag: text('asset_tag'),
    x: doublePrecision('x'),
    y: doublePrecision('y'),
    floor: integer('floor').notNull().default(0),
    location: geoPoint('location'),
    lastSeenAt: timestamptz('last_seen_at'),
    softwareVersion: text('software_version'),
    contentVersion: text('content_version'),
    ipAddress: text('ip_address'),
    os: text('os'),
    // M1（0005）：设备位绑定、激活、生命周期、健康
    slotId: uuid('slot_id').references((): AnyPgColumn => deviceSlots.id, { onDelete: 'set null' }),
    registrationId: uuid('registration_id'),
    hardwareFingerprint: text('hardware_fingerprint'),
    macAddress: text('mac_address'),
    lifecycle: text('lifecycle').notNull().default('active'),
    activatedAt: timestamptz('activated_at'),
    retiredAt: timestamptz('retired_at'),
    lastDisconnectedAt: timestamptz('last_disconnected_at'),
    health: text('health').notNull().default('unknown'),
    healthIssues: jsonb('health_issues').notNull().default(sql`'[]'::jsonb`),
    telemetry: jsonb('telemetry'),
    // 0022：设备能力（摄像头、麦克风、扬声器、板卡），心跳或注册时上报
    capabilities: jsonb('capabilities'),
    // 0029：期望配置的设备侧副本（无设备位时用；有设备位时以设备位为准，读时合并）
    desiredConfig: jsonb('desired_config').notNull().default(sql`'{}'::jsonb`),
    // 0029：最近已知实际配置（指令回执回写 + 心跳折入：volume/brightness/powerSchedule）
    appliedConfig: jsonb('applied_config').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    uniqueIndex('devices_slot_active_key')
      .on(t.slotId)
      .where(sql`${t.lifecycle} = 'active' and ${t.slotId} is not null and ${t.deletedAt} is null`),
    check('devices_lifecycle_check', sql`${t.lifecycle} in ('active', 'retired')`),
    check('devices_health_check', sql`${t.health} in ('unknown', 'ok', 'warning', 'critical')`),
    uniqueIndex('devices_project_import_key')
      .on(t.tenantId, t.projectId, t.importKey)
      .where(sql`${t.importKey} is not null`),
    index('devices_tenant_idx').on(t.tenantId, t.id).where(sql`${t.deletedAt} is null`),
    index('devices_project_idx').on(t.tenantId, t.projectId),
    // 0030：项目内设备列表（按 id 游标翻页）与项目设备计数专用——与 pois / device_slots 的
    // (tenant_id, project_id, id) 部分索引同构；缺它时规划器在项目设备较多时改走主键全序
    // 扫描再过滤，代价随租户设备总量涨而不是随页大小涨。
    index('devices_project_list_idx')
      .on(t.tenantId, t.projectId, t.id)
      .where(sql`${t.deletedAt} is null`),
    check('devices_name_check', sql`char_length(${t.name}) between 1 and 100`),
    check('devices_position_pair_check', sql`(${t.x} is null) = (${t.y} is null)`),
  ],
)

/**
 * 终端注册（匿名期，M1）：还没属于任何租户的终端。全局表，不启用 RLS，只有 api 读写。
 * 设备码与 pollToken 只存 SHA-256 摘要；激活后 activation 存给终端的激活结果（DeviceActivation）。
 */
export const deviceRegistrations = pgTable(
  'device_registrations',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    fingerprint: text('fingerprint').notNull(),
    hardware: jsonb('hardware').notNull(),
    publicKey: text('public_key').notNull(),
    keyAlgorithm: text('key_algorithm').notNull().default('ES256'),
    deviceCodeHash: text('device_code_hash').notNull(),
    pollTokenHash: text('poll_token_hash').notNull(),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamptz('expires_at').notNull(),
    ipAddress: text('ip_address'),
    activatedAt: timestamptz('activated_at'),
    /** 激活到哪个租户（不叫 tenant_id：这张表是全局表，不受 RLS 约束） */
    activatedTenantId: uuid('activated_tenant_id').references(() => tenants.id, {
      onDelete: 'cascade',
    }),
    deviceId: uuid('device_id'),
    activation: jsonb('activation'),
  },
  (t) => [
    uniqueIndex('device_registrations_code_key')
      .on(t.deviceCodeHash)
      .where(sql`${t.status} = 'pending'`),
    index('device_registrations_fingerprint_idx').on(t.fingerprint, t.createdAt),
    check(
      'device_registrations_status_check',
      sql`${t.status} in ('pending', 'activated', 'expired', 'superseded')`,
    ),
  ],
)

/** 设备位：项目里一个要装终端的位置，配置的主人（换机不换配置）。在役设备由 devices.slot_id 反查。 */
export const deviceSlots = pgTable(
  'device_slots',
  {
    ...entityColumns(),
    ...projectScopedColumns(),
    spaceId: uuid('space_id').references(() => spaces.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    x: doublePrecision('x'),
    y: doublePrecision('y'),
    floor: integer('floor').notNull().default(0),
    heading: doublePrecision('heading'),
    orientation: text('orientation').notNull().default('auto'),
    screen: jsonb('screen'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    status: text('status').notNull().default('pending'),
    createdBy: uuid('created_by'),
    /** 设备类型（平台目录 device_types，0015）；插入时不给由触发器补成「导览屏」 */
    deviceTypeId: uuid('device_type_id'),
    // 0029：期望配置（音量/亮度/定时开关机）的主人；换机不换配置，新设备激活即继承
    desiredConfig: jsonb('desired_config').notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    index('device_slots_project_idx')
      .on(t.tenantId, t.projectId, t.id)
      .where(sql`${t.deletedAt} is null`),
    check('device_slots_name_check', sql`char_length(${t.name}) between 1 and 100`),
    check('device_slots_position_pair_check', sql`(${t.x} is null) = (${t.y} is null)`),
    check(
      'device_slots_orientation_check',
      sql`${t.orientation} in ('landscape', 'portrait', 'auto')`,
    ),
    check('device_slots_status_check', sql`${t.status} in ('pending', 'active', 'retired')`),
  ],
)

/** 激活码：只存摘要（全局唯一）与末 4 位提示；一次性、有到期、可作废。 */
export const activationCodes = pgTable(
  'activation_codes',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    slotId: uuid('slot_id')
      .notNull()
      .references(() => deviceSlots.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    hint: text('hint').notNull(),
    /** 短码（6 位，后台当场念给终端）或长码（12 位，印在标签上）；两种码可并存 */
    format: text('format').notNull().default('long'),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    usedByDeviceId: uuid('used_by_device_id'),
    voidedAt: timestamptz('voided_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (t) => [
    uniqueIndex('activation_codes_hash_key').on(t.codeHash),
    check('activation_codes_format_check', sql`${t.format} in ('long', 'short')`),
    index('activation_codes_slot_live_idx')
      .on(t.tenantId, t.slotId)
      .where(sql`${t.usedAt} is null and ${t.voidedAt} is null`),
  ],
)

/** 设备凭据：设备公钥（ES256，SPKI base64）。吊销或轮换后不能再换令牌。 */
export const deviceCredentials = pgTable(
  'device_credentials',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    algorithm: text('algorithm').notNull().default('ES256'),
    publicKey: text('public_key').notNull(),
    status: text('status').notNull().default('active'),
    issuedAt: timestamptz('issued_at').notNull().defaultNow(),
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [
    index('device_credentials_device_idx').on(t.tenantId, t.deviceId),
    check('device_credentials_status_check', sql`${t.status} in ('active', 'rotated', 'revoked')`),
  ],
)

/** 设备凭据墓碑（0032）：删设备时同事务把全部凭据写入；无外键（设备行已删是常态）。 */
export const deviceCredentialTombstones = pgTable(
  'device_credential_tombstones',
  {
    credentialId: uuid('credential_id').primaryKey(),
    deviceId: uuid('device_id').notNull(),
    tenantId: uuid('tenant_id').notNull(),
    algorithm: text('algorithm').notNull(),
    publicKey: text('public_key').notNull(),
    deletedAt: timestamptz('deleted_at').notNull(),
  },
  (t) => [index('device_credential_tombstones_deleted_idx').on(t.deletedAt)],
)

/** 设备指令：状态只向前推进（见契约 deviceCommandStatusSchema）。 */
export const deviceCommands = pgTable(
  'device_commands',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    params: jsonb('params').notNull().default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('queued'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    expiresAt: timestamptz('expires_at').notNull(),
    deliveredAt: timestamptz('delivered_at'),
    acknowledgedAt: timestamptz('acknowledged_at'),
    completedAt: timestamptz('completed_at'),
    attempts: integer('attempts').notNull().default(0),
    result: jsonb('result'),
    error: jsonb('error'),
  },
  (t) => [
    index('device_commands_device_idx').on(t.tenantId, t.deviceId, t.id),
    index('device_commands_open_idx')
      .on(t.deviceId, t.id)
      .where(sql`${t.status} in ('queued', 'delivered', 'acknowledged')`),
    index('device_commands_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} in ('queued', 'delivered', 'acknowledged')`),
    check(
      'device_commands_status_check',
      sql`${t.status} in ('queued', 'delivered', 'acknowledged', 'succeeded', 'failed', 'rejected', 'expired', 'cancelled')`,
    ),
  ],
)

/** 心跳快照：每台每 5 分钟最多一行，按时间 BRIN，定时清理 30 天前（M5 改写 ClickHouse）。 */
export const deviceHeartbeats = pgTable(
  'device_heartbeats',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [
    index('device_heartbeats_device_idx').on(t.tenantId, t.deviceId, t.receivedAt),
    index('device_heartbeats_time_brin').using('brin', t.receivedAt),
  ],
)

/**
 * 事务外盒：业务写入时在同一事务里插入一行；投递器（zhijing_relay 角色）至少一次投递后标记 published_at。
 * id 即事件 ID（UUIDv7），消费端据此去重。
 */
export const outbox = pgTable(
  'outbox',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    traceId: text('trace_id'),
    occurredAt: timestamptz('occurred_at').notNull().defaultNow(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    availableAt: timestamptz('available_at').notNull().defaultNow(),
    publishedAt: timestamptz('published_at'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    index('outbox_pending_idx').on(t.availableAt, t.id).where(sql`${t.publishedAt} is null`),
    index('outbox_published_at_idx').on(t.publishedAt).where(sql`${t.publishedAt} is not null`),
  ],
)

/**
 * 幂等键：scope = idempotencyScope({ tenantId, operation, key })，24 小时后过期。
 * fingerprint = fingerprintRequest(operation, body)，同键不同内容视为误用。
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    fingerprint: text('fingerprint').notNull(),
    status: text('status').notNull().default('in_progress'),
    response: jsonb('response'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    completedAt: timestamptz('completed_at'),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    uniqueIndex('idempotency_keys_scope_key').on(t.scope),
    index('idempotency_keys_expires_at_idx').on(t.expiresAt),
    check('idempotency_keys_status_check', sql`${t.status} in ('in_progress', 'completed')`),
  ],
)

/**
 * 账号（全局，不属于任何租户）：同一个人可以是多个租户的成员。
 * 只有认证服务读写；不带 tenant_id，所以不启用 RLS，详见 ADR-005 补充。
 */
export const users = pgTable(
  'users',
  {
    ...entityColumns(),
    email: text('email'),
    phone: text('phone'),
    displayName: text('display_name').notNull(),
    /** Better Auth scrypt 哈希；被邀请但还没设密码的账号为空 */
    passwordHash: text('password_hash'),
    status: text('status').notNull().default('active'),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamptz('locked_until'),
    lastLoginAt: timestamptz('last_login_at'),
    /** 上次使用的单位（登录落地用，0015） */
    lastTenantId: uuid('last_tenant_id').references((): AnyPgColumn => tenants.id, {
      onDelete: 'set null',
    }),
    /** 上次进入的项目（登录落地用，0043）：只有项目级权限的账号下次登录直接落到这里 */
    lastProjectId: uuid('last_project_id').references((): AnyPgColumn => projects.id, {
      onDelete: 'set null',
    }),
    /** TOTP 密钥（对称加密后存储） */
    totpSecret: text('totp_secret'),
    /** 正在绑定、尚未验证的 TOTP 密钥（对称加密） */
    totpPendingSecret: text('totp_pending_secret'),
    totpEnabledAt: timestamptz('totp_enabled_at'),
    /** 恢复码的 SHA-256，用掉一个删一个 */
    recoveryCodes: text('recovery_codes').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    uniqueIndex('users_email_key').on(t.email).where(sql`${t.email} is not null`),
    uniqueIndex('users_phone_key').on(t.phone).where(sql`${t.phone} is not null`),
    check('users_identifier_check', sql`${t.email} is not null or ${t.phone} is not null`),
    check('users_email_lower_check', sql`${t.email} = lower(${t.email})`),
    check('users_status_check', sql`${t.status} in ('active', 'disabled')`),
    check('users_display_name_check', sql`char_length(${t.displayName}) between 1 and 50`),
  ],
)

/**
 * 会话（全局）：库里只存令牌的 SHA-256。stage = two_factor 表示密码已过、等动态验证码。
 * active_tenant_id 是当前租户，切换租户改这一列；接口里的租户一律取自这里，不信任入参。
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    stage: text('stage').notNull().default('active'),
    /** 当前租户（会话不属于任何租户，所以不叫 tenant_id、不受 RLS 约束） */
    activeTenantId: uuid('active_tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    /**
     * 当前所在的项目（0043）：null = 在系统层；项目级账号进入项目后写这里。
     * 项目被物理删除时置空（set null），会话保留，人回到系统层重新落地。
     */
    activeProjectId: uuid('active_project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    previewRoleKey: text('preview_role_key'),
    stepUpAt: timestamptz('step_up_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    absoluteExpiresAt: timestamptz('absolute_expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
    check('sessions_stage_check', sql`${t.stage} in ('two_factor', 'active')`),
  ],
)

/** 找回密码令牌（全局）：只存 SHA-256，一次性。 */
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
  },
  (t) => [uniqueIndex('password_reset_tokens_token_hash_key').on(t.tokenHash)],
)

/**
 * 成员资格（租户级，RLS）：一个账号在一个租户里的角色与数据范围。
 * role_key 是内置模板键（tenant.admin……）或自定义角色的 UUID。
 */
export const memberships = pgTable(
  'memberships',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleKey: text('role_key').notNull(),
    dataScope: jsonb('data_scope')
      .notNull()
      .default(sql`'{"kind":"all","projectIds":[],"regions":[]}'::jsonb`),
    status: text('status').notNull().default('active'),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('memberships_tenant_user_key').on(t.tenantId, t.userId),
    index('memberships_tenant_id_idx').on(t.tenantId, t.id.desc()),
    index('memberships_user_idx').on(t.userId),
    check('memberships_status_check', sql`${t.status} in ('active', 'invited', 'disabled')`),
  ],
)

/** 自定义角色（租户级，RLS）。内置角色模板写在契约里，不进库。 */
export const roles = pgTable(
  'roles',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    permissions: text('permissions').array().notNull(),
    defaultScope: text('default_scope').notNull().default('all'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('roles_tenant_name_key').on(t.tenantId, t.name).where(sql`${t.deletedAt} is null`),
    check('roles_name_check', sql`char_length(${t.name}) between 1 and 30`),
    check(
      'roles_default_scope_check',
      sql`${t.defaultScope} in ('all', 'projects', 'regions', 'own')`,
    ),
  ],
)

/**
 * 审计事件（RLS，只追加）：应用账号只有 INSERT 与 SELECT，触发器再拦一道 UPDATE / DELETE。
 * tenant_id 为空表示账号级事件（如未识别账号的登录失败），租户内查询看不到。
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    occurredAt: timestamptz('occurred_at').notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    targetLabel: text('target_label'),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    onBehalf: boolean('on_behalf').notNull().default(false),
    traceId: text('trace_id'),
  },
  (t) => [
    index('audit_events_tenant_id_idx').on(t.tenantId, t.id.desc()),
    index('audit_events_actor_idx').on(t.tenantId, t.actorUserId),
  ],
)

/**
 * 站内通知（租户级，RLS）：由领域事件生成，每个收件人一行。
 * (event_id, user_id) 唯一：事件至少一次投递，重复处理不会重复发通知。
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: text('category').notNull(),
    eventId: uuid('event_id').notNull(),
    eventType: text('event_type').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    link: text('link'),
    readAt: timestamptz('read_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('notifications_event_user_key').on(t.eventId, t.userId),
    index('notifications_inbox_idx').on(t.tenantId, t.userId, t.id.desc()),
    index('notifications_unread_idx')
      .on(t.tenantId, t.userId, t.category)
      .where(sql`${t.readAt} is null`),
    check(
      'notifications_category_check',
      sql`${t.category} in ('device', 'release', 'system', 'audit')`,
    ),
  ],
)

// ═══════════════════════ M2 I4（0008）：多语言内容、媒体库、介绍表导入、TTS ═══════════════════════

const hashCheck = (col: unknown) => sql`${col} ~ '^[0-9a-f]{64}$'`

/** 租户 + 项目两列（多语言、媒体、导入、语音表共用；不带 import_key） */
function contentScopedColumns() {
  return {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
  }
}

/** 项目语言设置（多语言与语音 §2.4）：一行 = 项目的一种语言；projects.languages 由它派生 */
export const projectLanguages = pgTable(
  'project_languages',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    lang: text('lang').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    sort: integer('sort').notNull().default(0),
    fallbackLang: text('fallback_lang'),
    displayName: text('display_name').notNull(),
    voiceProvider: text('voice_provider'),
    voice: text('voice'),
    voiceLocale: text('voice_locale'),
    rate: doublePrecision('rate').notNull().default(1),
    pitch: doublePrecision('pitch').notNull().default(0),
    style: text('style'),
    formats: text('formats').array().notNull().default(sql`'{opus,mp3}'::text[]`),
    loudnessTarget: doublePrecision('loudness_target').notNull().default(-16),
  },
  (t) => [
    uniqueIndex('project_languages_lang_key').on(t.projectId, t.lang),
    uniqueIndex('project_languages_default_key').on(t.projectId).where(sql`${t.isDefault}`),
    index('project_languages_tenant_idx').on(t.tenantId, t.projectId, t.sort),
    check('project_languages_rate_check', sql`${t.rate} between 0.5 and 2`),
    check(
      'project_languages_fallback_check',
      sql`${t.fallbackLang} is null or ${t.fallbackLang} <> ${t.lang}`,
    ),
  ],
)

/** 点位多语言内容（§2.2）：一行 = 一个点位的一种语言 */
export const poiTexts = pgTable(
  'poi_texts',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    poiId: uuid('poi_id')
      .notNull()
      .references(() => pois.id, { onDelete: 'cascade' }),
    lang: text('lang').notNull(),
    title: text('title').notNull().default(''),
    summary: text('summary').notNull().default(''),
    body: text('body').notNull().default(''),
    script: text('script').notNull().default(''),
    status: text('status').notNull().default('draft'),
    source: text('source').notNull().default('manual'),
    sourceRef: text('source_ref'),
    detectedLang: text('detected_lang'),
    detectConfidence: doublePrecision('detect_confidence'),
    contentHash: text('content_hash').notNull(),
    scriptHash: text('script_hash').notNull(),
    revision: integer('revision').notNull().default(1),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
  },
  (t) => [
    uniqueIndex('poi_texts_poi_lang_key').on(t.poiId, t.lang).where(sql`${t.deletedAt} is null`),
    index('poi_texts_project_idx').on(t.tenantId, t.projectId, t.lang),
    check(
      'poi_texts_status_check',
      sql`${t.status} in ('draft', 'machine', 'review', 'approved', 'locked')`,
    ),
    check(
      'poi_texts_source_check',
      sql`${t.source} in ('manual', 'import', 'mt', 'rewrite', 'migrated')`,
    ),
    check('poi_texts_content_hash_check', hashCheck(t.contentHash)),
    check('poi_texts_script_hash_check', hashCheck(t.scriptHash)),
  ],
)

export interface PoiTextSnapshot {
  title: string
  summary: string
  body: string
  script: string
  status: string
  source: string
  /** 这次修订写入后的内容哈希（撤销导入时判断之后有没有被人改过） */
  afterHash?: string
  /** 修订前这条内容不存在（导入新增） */
  created?: boolean
}

/** 修订历史（只追加）：每次 revision +1 都把改前的内容写一份快照 */
export const poiTextRevisions = pgTable(
  'poi_text_revisions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    poiTextId: uuid('poi_text_id')
      .notNull()
      .references(() => poiTexts.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    snapshot: jsonb('snapshot').$type<PoiTextSnapshot>().notNull(),
    importBatchId: uuid('import_batch_id'),
    createdBy: uuid('created_by'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('poi_text_revisions_text_idx').on(t.poiTextId, t.revision)],
)

/** 点位别名（分语种），供导入匹配与终端搜索 */
export const poiAliases = pgTable(
  'poi_aliases',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    poiId: uuid('poi_id')
      .notNull()
      .references(() => pois.id, { onDelete: 'cascade' }),
    lang: text('lang'),
    alias: text('alias').notNull(),
    aliasNorm: text('alias_norm').notNull(),
  },
  (t) => [
    uniqueIndex('poi_aliases_norm_key')
      .on(t.projectId, t.aliasNorm)
      .where(sql`${t.deletedAt} is null`),
    index('poi_aliases_poi_idx').on(t.poiId),
  ],
)

export interface MediaVariantValue {
  format: 'webp' | 'avif'
  width: number
  height: number
  assetId: string
  byteSize: number
}

/**
 * 媒体库：图片 / 视频 / 音频。本体是 assets（按 SHA-256 去重），这里记媒体元数据、缩略图、标签与引用计数。
 * 「替换」只换 asset_id，媒体 ID 不变，所以引用处（点位图片、视频）不用改。
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    kind: text('kind').notNull(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'restrict' }),
    sha256: text('sha256').notNull(),
    title: text('title').notNull(),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    videoCodec: text('video_codec'),
    audioCodec: text('audio_codec'),
    /** 视频封面帧（WebP） */
    posterAssetId: uuid('poster_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    /** 多尺寸缩略图（WebP、AVIF） */
    variants: jsonb('variants').$type<MediaVariantValue[]>().notNull().default(sql`'[]'::jsonb`),
    /** 视频是 H.265 编码（终端按硬件档案确认能否硬解） */
    needsHevc: boolean('needs_hevc').notNull().default(false),
    refCount: integer('ref_count').notNull().default(0),
    createdBy: uuid('created_by'),
    /**
     * 视频转码（迁移 0017）：终端只保证硬解 H.264 ≤ 1080p。不是这个规格（H.265、4K、webm）的视频在后台转成
     * H.264 1080p MP4 存到 playback_asset_id；none = 原文件就能直接播，不用转。
     */
    transcodeStatus: text('transcode_status').notNull().default('none'),
    /** 转码进度 0–100 */
    transcodeProgress: integer('transcode_progress').notNull().default(0),
    transcodeError: text('transcode_error'),
    /** 转好的 H.264 1080p MP4；为空时终端用原文件 */
    playbackAssetId: uuid('playback_asset_id').references(() => assets.id, {
      onDelete: 'set null',
    }),
    /**
     * 图片缩略图派生（迁移 0041）：上传完成立即返回，media-derive 队列在后台出三档 WebP。
     * none = 音频，没有要派的；pending / running = 队列里排队 / 正在出图；ready = 出好了；
     * failed = 失败（derive_error 是给人看的原因），后台卡片显示原因与「重试」。
     */
    deriveStatus: text('derive_status').notNull().default('ready'),
    deriveError: text('derive_error'),
  },
  (t) => [
    check(
      'media_assets_derive_check',
      sql`${t.deriveStatus} in ('none', 'pending', 'running', 'ready', 'failed')`,
    ),
    check(
      'media_assets_transcode_check',
      sql`${t.transcodeStatus} in ('none', 'pending', 'running', 'ready', 'failed')`,
    ),
    uniqueIndex('media_assets_project_sha_key')
      .on(t.projectId, t.sha256)
      .where(sql`${t.deletedAt} is null`),
    index('media_assets_derive_pending_idx')
      .on(t.projectId)
      .where(sql`${t.deriveStatus} in ('pending', 'running')`),
    index('media_assets_project_idx').on(t.tenantId, t.projectId, t.id),
    check('media_assets_kind_check', sql`${t.kind} in ('image', 'video', 'audio')`),
    check('media_assets_sha_check', hashCheck(t.sha256)),
  ],
)

/**
 * 分片上传会话（迁移 0040）：浏览器按 8MB 一片直传，这里只记「收到多少字节」与分片对象前缀。
 * 断线、刷新后同一文件（同 sha256）从 received 续传；过期 24 小时的行与分片由定时清理删除。
 */
export const mediaUploadSessions = pgTable(
  'media_upload_sessions',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** 原始文件名 */
    name: text('name').notNull(),
    /** 总字节数 */
    size: bigint('size', { mode: 'number' }).notNull(),
    contentType: text('content_type').notNull(),
    /** 前端算好的整体哈希（压缩后的文件），完成时再核一遍；>200MB 的视频浏览器算不动，为空时以服务端算的为准 */
    sha256: text('sha256'),
    /** 已落盘字节数（必须按 chunkSize 对齐，最后一片除外） */
    received: bigint('received', { mode: 'number' }).notNull().default(0),
    chunkSize: integer('chunk_size').notNull(),
    title: text('title'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    status: text('status').notNull().default('uploading'),
    createdBy: uuid('created_by'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    check(
      'media_upload_sessions_status_check',
      sql`${t.status} in ('uploading', 'done', 'expired')`,
    ),
    check('media_upload_sessions_size_check', sql`${t.size} >= 0`),
    check(
      'media_upload_sessions_received_check',
      sql`${t.received} >= 0 and ${t.received} <= ${t.size}`,
    ),
    check('media_upload_sessions_sha_check', hashCheck(t.sha256)),
    index('media_upload_sessions_project_idx').on(t.tenantId, t.projectId, t.status),
    // 同一项目同一人传同一个文件时复用没传完的那条：刷新页面点重试就是续传
    // （带文件名：批量传多张同样的图时它们是不同任务，不共用会话）
    uniqueIndex('media_upload_sessions_pending_key')
      .on(t.projectId, t.sha256, t.createdBy, t.name)
      .where(sql`${t.status} = 'uploading'`),
    index('media_upload_sessions_expires_idx').on(t.expiresAt),
  ],
)

/** 点位关联的媒体（封面、图集、视频）：引用的是媒体 ID，替换媒体文件不用改这里 */
export const poiMedia = pgTable(
  'poi_media',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    ...contentScopedColumns(),
    poiId: uuid('poi_id')
      .notNull()
      .references(() => pois.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('gallery'),
    /** 播放顺序（迁移 0017 起所有角色共用一个序列：封面、图集、视频按这个排） */
    sort: integer('sort').notNull().default(0),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** 最后改动时间（迁移 0042：发布水位要能发现说明、停留、排序的改动） */
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    /** 每项说明：语种 → 文字（迁移 0017；可留空） */
    caption: jsonb('caption').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    /** 图片停留毫秒；null = 用点位的默认停留 */
    dwellMs: integer('dwell_ms'),
    /** 视频播完：next = 下一项，loop = 循环这一段 */
    videoEnd: text('video_end').notNull().default('next'),
    /** 视频静音播放 */
    muted: boolean('muted').notNull().default(false),
  },
  (t) => [
    uniqueIndex('poi_media_key').on(t.poiId, t.mediaId),
    index('poi_media_media_idx').on(t.mediaId),
    check('poi_media_role_check', sql`${t.role} in ('cover', 'gallery', 'video')`),
    check(
      'poi_media_dwell_check',
      sql`${t.dwellMs} is null or ${t.dwellMs} between 1000 and 120000`,
    ),
    check('poi_media_video_end_check', sql`${t.videoEnd} in ('next', 'loop')`),
  ],
)

/** 介绍表导入批次（§2.5） */
export const importBatches = pgTable(
  'import_batches',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    fileAssetId: uuid('file_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    fileName: text('file_name').notNull(),
    encoding: text('encoding'),
    layout: text('layout'),
    /** 解析结果：工作表、列映射、语种投票、样例行（向导「对列」步用） */
    mapping: jsonb('mapping').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    stats: jsonb('stats').$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('parsing'),
    error: text('error'),
    /** 未匹配点位一键新建时落在哪个空间 */
    spaceId: uuid('space_id').references(() => spaces.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by'),
    appliedAt: timestamptz('applied_at'),
    appliedBy: uuid('applied_by'),
    undoneAt: timestamptz('undone_at'),
  },
  (t) => [
    index('import_batches_project_idx').on(t.tenantId, t.projectId, t.id),
    check(
      'import_batches_status_check',
      sql`${t.status} in ('parsing', 'ready', 'applied', 'undone', 'failed')`,
    ),
    check(
      'import_batches_layout_check',
      sql`${t.layout} is null or ${t.layout} in ('wide', 'long', 'sheets')`,
    ),
  ],
)

/** 解析后的每个「点位 × 语种」单元 */
export const importRows = pgTable(
  'import_rows',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => importBatches.id, { onDelete: 'cascade' }),
    sheet: text('sheet').notNull(),
    rowNo: integer('row_no').notNull(),
    /** 点位键（code / name / alias）与字段值（title / summary / body / script） */
    raw: jsonb('raw').$type<Record<string, string>>().notNull(),
    lang: text('lang'),
    langConfidence: doublePrecision('lang_confidence'),
    langDecidedBy: text('lang_decided_by').notNull().default('auto'),
    matchPoiId: uuid('match_poi_id'),
    matchMethod: text('match_method'),
    matchScore: doublePrecision('match_score'),
    candidates: jsonb('candidates').$type<{ poiId: string; title: string; score: number }[]>(),
    diff: text('diff'),
    resolution: text('resolution'),
    /** 应用时实际写入的点位与内容（新建的待落位点位也记在这里） */
    appliedPoiId: uuid('applied_poi_id'),
    appliedTextId: uuid('applied_text_id'),
  },
  (t) => [
    index('import_rows_batch_idx').on(t.batchId, t.rowNo),
    check(
      'import_rows_match_check',
      sql`${t.matchMethod} is null or ${t.matchMethod} in ('code', 'import_key', 'name', 'alias', 'fuzzy', 'new', 'user')`,
    ),
    check(
      'import_rows_diff_check',
      sql`${t.diff} is null or ${t.diff} in ('new', 'update', 'unchanged', 'conflict', 'unmatched')`,
    ),
    check(
      'import_rows_resolution_check',
      sql`${t.resolution} is null or ${t.resolution} in ('apply', 'skip', 'create', 'overwrite', 'keep', 'merge')`,
    ),
  ],
)

/** 项目记住的列映射（按表头签名） */
export const importTemplates = pgTable(
  'import_templates',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    signature: text('signature').notNull(),
    mapping: jsonb('mapping').$type<Record<string, unknown>>().notNull(),
    usedCount: integer('used_count').notNull().default(1),
  },
  (t) => [uniqueIndex('import_templates_sig_key').on(t.projectId, t.signature)],
)

/** 术语表（§7.2）：不译 / 固定译法 / 禁用写法 */
export const glossaryTerms = pgTable(
  'glossary_terms',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    term: text('term').notNull(),
    sourceLang: text('source_lang').notNull(),
    targetLang: text('target_lang'),
    mode: text('mode').notNull(),
    translation: text('translation'),
    caseSensitive: boolean('case_sensitive').notNull().default(false),
    note: text('note'),
  },
  (t) => [
    index('glossary_terms_project_idx').on(t.tenantId, t.projectId),
    check('glossary_terms_mode_check', sql`${t.mode} in ('keep', 'fixed', 'forbid')`),
    check(
      'glossary_terms_fixed_check',
      sql`${t.mode} <> 'fixed' or (${t.translation} is not null and ${t.targetLang} is not null)`,
    ),
  ],
)

/** 读音词典（§4.3） */
export const lexiconEntries = pgTable(
  'lexicon_entries',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    lang: text('lang').notNull(),
    grapheme: text('grapheme').notNull(),
    kind: text('kind').notNull().default('alias'),
    value: text('value').notNull(),
    alphabet: text('alphabet'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('lexicon_entries_key')
      .on(t.projectId, t.lang, t.grapheme)
      .where(sql`${t.deletedAt} is null`),
    check('lexicon_entries_kind_check', sql`${t.kind} in ('alias', 'phoneme')`),
  ],
)

/** 租户密钥（AES-256-GCM 密文；接口永不返回明文，只显示末 4 位） */
export const tenantSecrets = pgTable(
  'tenant_secrets',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    ciphertext: text('ciphertext').notNull(),
    last4: text('last4').notNull(),
    createdBy: uuid('created_by'),
    rotatedAt: timestamptz('rotated_at'),
  },
  (t) => [index('tenant_secrets_tenant_idx').on(t.tenantId, t.kind)],
)

/** 语音 / 翻译提供方配置（租户级） */
export const speechProviderConfigs = pgTable(
  'speech_provider_configs',
  {
    ...entityColumns(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    cloud: text('cloud').notNull().default('global'),
    region: text('region'),
    endpoint: text('endpoint'),
    secretId: uuid('secret_id').references(() => tenantSecrets.id, { onDelete: 'set null' }),
    /** speech-translate 行：选用的实现（api 里登记的语音翻译提供方 id）；其他种类为空 */
    provider: text('provider'),
    /** speech-translate 行：提供方声明的非密设置（密钥只进 tenant_secrets） */
    options: jsonb('options').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    enabled: boolean('enabled').notNull().default(true),
    monthlyFreeChars: integer('monthly_free_chars').notNull().default(500_000),
    alertRatio: doublePrecision('alert_ratio').notNull().default(0.8),
    rateLimit: jsonb('rate_limit')
      .$type<{ rps: number; concurrency: number }>()
      .notNull()
      .default(sql`'{"rps": 5, "concurrency": 2}'::jsonb`),
    circuit: jsonb('circuit')
      .$type<{ failures: number; openUntil: string | null }>()
      .notNull()
      .default(sql`'{"failures": 0, "openUntil": null}'::jsonb`),
  },
  (t) => [
    uniqueIndex('speech_provider_configs_kind_key')
      .on(t.tenantId, t.kind)
      .where(sql`${t.deletedAt} is null`),
    check(
      'speech_provider_configs_kind_check',
      sql`${t.kind} in ('azure-speech', 'edge-readaloud', 'mt', 'speech-translate')`,
    ),
    check(
      'speech_provider_configs_provider_check',
      sql`${t.kind} <> 'speech-translate' or ${t.provider} ~ '^[a-z][a-z0-9-]{1,39}$'`,
    ),
    check('speech_provider_configs_cloud_check', sql`${t.cloud} in ('global', 'china')`),
    check('speech_provider_configs_alert_check', sql`${t.alertRatio} > 0 and ${t.alertRatio} <= 1`),
  ],
)

/** 讲解音频（§2.3） */
export const audioAssets = pgTable(
  'audio_assets',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    poiTextId: uuid('poi_text_id')
      .notNull()
      .references(() => poiTexts.id, { onDelete: 'cascade' }),
    lang: text('lang').notNull(),
    origin: text('origin').notNull().default('tts'),
    provider: text('provider').notNull(),
    voice: text('voice').notNull(),
    voiceLocale: text('voice_locale').notNull(),
    rate: doublePrecision('rate').notNull().default(1),
    pitch: doublePrecision('pitch').notNull().default(0),
    style: text('style'),
    lexiconHash: text('lexicon_hash').notNull(),
    ssmlHash: text('ssml_hash').notNull(),
    synthHash: text('synth_hash').notNull(),
    format: text('format').notNull(),
    assetId: uuid('asset_id').references(() => assets.id, { onDelete: 'set null' }),
    durationMs: integer('duration_ms'),
    loudnessLufs: doublePrecision('loudness_lufs'),
    truePeakDb: doublePrecision('true_peak_db'),
    peaks: jsonb('peaks').$type<number[]>(),
    status: text('status').notNull().default('pending'),
    isCurrent: boolean('is_current').notNull().default(false),
    locked: boolean('locked').notNull().default(false),
    jobId: uuid('job_id'),
    errorKey: text('error_key'),
  },
  (t) => [
    uniqueIndex('audio_assets_synth_key').on(t.tenantId, t.poiTextId, t.synthHash, t.format),
    uniqueIndex('audio_assets_current_key').on(t.poiTextId, t.format).where(sql`${t.isCurrent}`),
    index('audio_assets_project_idx').on(t.tenantId, t.projectId, t.lang),
    index('audio_assets_synth_idx').on(t.tenantId, t.synthHash, t.format),
    check('audio_assets_origin_check', sql`${t.origin} in ('tts', 'human')`),
    check('audio_assets_format_check', sql`${t.format} in ('opus', 'mp3')`),
    check(
      'audio_assets_status_check',
      sql`${t.status} in ('pending', 'generating', 'ready', 'failed', 'stale')`,
    ),
    check('audio_assets_synth_check', hashCheck(t.synthHash)),
  ],
)

/** 一次批量生成 */
export const ttsJobs = pgTable(
  'tts_jobs',
  {
    ...entityColumns(),
    ...contentScopedColumns(),
    scope: jsonb('scope').$type<Record<string, unknown>>().notNull(),
    requestedBy: uuid('requested_by'),
    provider: text('provider').notNull(),
    total: integer('total').notNull().default(0),
    done: integer('done').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    charsEstimated: integer('chars_estimated').notNull().default(0),
    charsBilled: integer('chars_billed').notNull().default(0),
    status: text('status').notNull().default('queued'),
    /** 提交方带的幂等键（0045）：同键重复提交返回同一个批次，不再排队 */
    idempotencyKey: text('idempotency_key'),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
    /** 取消时间（0045）；取消时未开始的条目一并作废 */
    cancelledAt: timestamptz('cancelled_at'),
    /** 最近一次「只重试失败项」的时间（0045） */
    lastRetriedAt: timestamptz('last_retried_at'),
  },
  (t) => [
    index('tts_jobs_project_idx').on(t.tenantId, t.projectId, t.id),
    uniqueIndex('tts_jobs_idempotency_key')
      .on(t.tenantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check(
      'tts_jobs_status_check',
      sql`${t.status} in ('queued', 'running', 'paused_quota', 'done', 'cancelled')`,
    ),
  ],
)

export const ttsJobItems = pgTable(
  'tts_job_items',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    jobId: uuid('job_id')
      .notNull()
      .references(() => ttsJobs.id, { onDelete: 'cascade' }),
    poiTextId: uuid('poi_text_id')
      .notNull()
      .references(() => poiTexts.id, { onDelete: 'cascade' }),
    format: text('format').notNull(),
    synthHash: text('synth_hash').notNull(),
    status: text('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    errorKey: text('error_key'),
    audioAssetId: uuid('audio_asset_id'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('tts_job_items_job_idx').on(t.jobId, t.status),
    check(
      'tts_job_items_status_check',
      sql`${t.status} in ('queued', 'running', 'done', 'skipped', 'failed')`,
    ),
  ],
)

/** 按自然月 × 提供方累计的用量（额度预警读它） */
export const ttsUsage = pgTable(
  'tts_usage',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    period: text('period').notNull(),
    provider: text('provider').notNull(),
    chars: integer('chars').notNull().default(0),
    requests: integer('requests').notNull().default(0),
    audioSeconds: integer('audio_seconds').notNull().default(0),
    alertedAt: timestamptz('alerted_at'),
  },
  (t) => [
    uniqueIndex('tts_usage_key').on(t.tenantId, t.period, t.provider),
    check('tts_usage_period_check', sql`${t.period} ~ '^[0-9]{4}-[0-9]{2}$'`),
  ],
)

export type ProjectLanguageRow = typeof projectLanguages.$inferSelect
export type PoiTextRow = typeof poiTexts.$inferSelect
export type MediaAssetRow = typeof mediaAssets.$inferSelect
export type MediaUploadSessionRow = typeof mediaUploadSessions.$inferSelect
export type ImportBatchRow = typeof importBatches.$inferSelect
export type ImportRowRow = typeof importRows.$inferSelect
export type AudioAssetRow = typeof audioAssets.$inferSelect
export type TtsJobRow = typeof ttsJobs.$inferSelect
export type SpeechProviderConfigRow = typeof speechProviderConfigs.$inferSelect

export type SystemHealthCheckRow = typeof systemHealthChecks.$inferSelect
export type NotificationRow = typeof notifications.$inferSelect
export type DeviceRegistrationRow = typeof deviceRegistrations.$inferSelect
export type DeviceSlotRow = typeof deviceSlots.$inferSelect
export type ActivationCodeRow = typeof activationCodes.$inferSelect
export type DeviceCredentialRow = typeof deviceCredentials.$inferSelect
export type DeviceCommandRow = typeof deviceCommands.$inferSelect
export type DeviceHeartbeatRow = typeof deviceHeartbeats.$inferSelect
export type TenantRow = typeof tenants.$inferSelect
export type UserRow = typeof users.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type MembershipRow = typeof memberships.$inferSelect
export type RoleRow = typeof roles.$inferSelect
export type AuditEventRow = typeof auditEvents.$inferSelect
export type AssetRow = typeof assets.$inferSelect
export type SpaceRow = typeof spaces.$inferSelect
export type BasemapVersionRow = typeof basemapVersions.$inferSelect
export type PoiTypeRow = typeof poiTypes.$inferSelect
export type PoiRow = typeof pois.$inferSelect
export type RouteRow = typeof routes.$inferSelect
export type RouteNetworkRow = typeof routeNetworks.$inferSelect
export type RouteNodeRow = typeof routeNodes.$inferSelect
export type RouteEdgeRow = typeof routeEdges.$inferSelect
export type DeviceRow = typeof devices.$inferSelect
export type ProjectRow = typeof projects.$inferSelect
export type NewProjectRow = typeof projects.$inferInsert
export type OutboxRow = typeof outbox.$inferSelect
export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect
