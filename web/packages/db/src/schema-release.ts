/**
 * 发布与下发（M3 I1，迁移 0009）：版本快照、产物（完整包 / 差分包）、下发、每台设备的同步状态、设备组。
 * 与 schema.ts 同样的约定（UUIDv7、tenant_id + RLS、timestamptz）；单独成文件，drizzle.config 同时读两份。
 */

import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { deviceSlots, devices, projects, tenants, users } from './schema.ts'

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

const tenantColumn = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' })
const projectColumn = () =>
  uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' })

/** 设备组：下发目标之一。成员直接存设备 ID 数组（一个项目几十到几百台，够用）。 */
export const deviceGroups = pgTable(
  'device_groups',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamptz('deleted_at'),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    name: text('name').notNull(),
    deviceIds: uuid('device_ids').array().notNull().default(sql`'{}'::uuid[]`),
  },
  (t) => [
    uniqueIndex('device_groups_name_key')
      .on(t.projectId, t.name)
      .where(sql`${t.deletedAt} is null`),
    index('device_groups_tenant_idx').on(t.tenantId, t.projectId),
    check('device_groups_name_check', sql`char_length(${t.name}) between 1 and 60`),
  ],
)

/**
 * 发布版本：不可变快照。生成完成（ready）后 content_hash / manifest / signature 不再改动；
 * status 只会 building → ready | failed。seq 项目内递增。
 */
export const releases = pgTable(
  'releases',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    seq: integer('seq').notNull(),
    status: text('status').notNull().default('building'),
    stage: text('stage'),
    contentHash: text('content_hash'),
    keyId: text('key_id'),
    signature: text('signature'),
    manifest: jsonb('manifest'),
    notes: text('notes').notNull().default(''),
    error: text('error'),
    stats: jsonb('stats'),
    changes: jsonb('changes'),
    warnings: jsonb('warnings').notNull().default(sql`'[]'::jsonb`),
    /** 生成好后自动下发（终端定制发布时带上，迁移 0012）：{ targetKind, targetGroupId?, targetDeviceId? } */
    autoRollout: jsonb('auto_rollout'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    builtAt: timestamptz('built_at'),
  },
  (t) => [
    uniqueIndex('releases_project_seq_key').on(t.projectId, t.seq),
    index('releases_tenant_idx').on(t.tenantId, t.projectId, t.seq.desc()),
    check('releases_status_check', sql`${t.status} in ('building', 'ready', 'failed')`),
    check(
      'releases_ready_check',
      sql`${t.status} <> 'ready' or (${t.contentHash} is not null and ${t.signature} is not null and ${t.manifest} is not null)`,
    ),
    check('releases_notes_check', sql`char_length(${t.notes}) <= 500`),
  ],
)

/** 版本产物：完整包（base_release_id 为空）与相对某个旧版本的差分包。本体在对象存储。 */
export const releaseArtifacts = pgTable(
  'release_artifacts',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    releaseId: uuid('release_id')
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    baseReleaseId: uuid('base_release_id').references(() => releases.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    size: bigint('size', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
  },
  (t) => [
    uniqueIndex('release_artifacts_full_key').on(t.releaseId).where(sql`${t.kind} = 'full'`),
    uniqueIndex('release_artifacts_delta_key')
      .on(t.releaseId, t.baseReleaseId)
      .where(sql`${t.kind} = 'delta'`),
    index('release_artifacts_tenant_idx').on(t.tenantId, t.releaseId),
    check('release_artifacts_kind_check', sql`${t.kind} in ('full', 'delta')`),
    check('release_artifacts_base_check', sql`(${t.kind} = 'full') = (${t.baseReleaseId} is null)`),
  ],
)

/** 下发：把一个版本推到一组设备。回滚 = kind rollback 的一次新下发。 */
export const rollouts = pgTable(
  'rollouts',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    releaseId: uuid('release_id')
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('deploy'),
    targetKind: text('target_kind').notNull(),
    targetGroupId: uuid('target_group_id').references(() => deviceGroups.id, {
      onDelete: 'set null',
    }),
    targetDeviceId: uuid('target_device_id').references(() => devices.id, { onDelete: 'set null' }),
    targetLabel: text('target_label').notNull(),
    strategy: text('strategy').notNull().default('immediate'),
    scheduledAt: timestamptz('scheduled_at'),
    batchPercent: integer('batch_percent'),
    failureThreshold: integer('failure_threshold').notNull().default(20),
    switchWhen: text('switch_when').notNull().default('immediate'),
    maxBytesPerSecond: integer('max_bytes_per_second'),
    status: text('status').notNull().default('running'),
    pausedReason: text('paused_reason'),
    currentBatch: integer('current_batch').notNull().default(0),
    batches: integer('batches').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    completedAt: timestamptz('completed_at'),
    /** B3-5：下发开始提示（rollout.notice）已发给全部目标的时刻；null = 还没发（定时未到点） */
    noticeSentAt: timestamptz('notice_sent_at'),
  },
  (t) => [
    index('rollouts_tenant_idx').on(t.tenantId, t.projectId, t.id.desc()),
    index('rollouts_open_idx')
      .on(t.status, t.scheduledAt)
      .where(sql`${t.status} in ('scheduled', 'running')`),
    check('rollouts_kind_check', sql`${t.kind} in ('deploy', 'rollback')`),
    check('rollouts_target_check', sql`${t.targetKind} in ('all', 'group', 'device')`),
    check('rollouts_strategy_check', sql`${t.strategy} in ('immediate', 'scheduled', 'staged')`),
    check(
      'rollouts_status_check',
      sql`${t.status} in ('scheduled', 'running', 'paused', 'completed', 'cancelled')`,
    ),
    check('rollouts_switch_check', sql`${t.switchWhen} in ('immediate', 'idle')`),
    check(
      'rollouts_batch_check',
      sql`${t.batchPercent} is null or ${t.batchPercent} between 1 and 100`,
    ),
    check('rollouts_threshold_check', sql`${t.failureThreshold} between 0 and 100`),
  ],
)

/** 每台设备在一次下发里的同步状态（终端回执驱动，只向前推进）。 */
export const rolloutTargets = pgTable(
  'rollout_targets',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: tenantColumn(),
    rolloutId: uuid('rollout_id')
      .notNull()
      .references(() => rollouts.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    batch: integer('batch').notNull().default(0),
    status: text('status').notNull().default('pending'),
    progress: integer('progress').notNull().default(0),
    bytes: bigint('bytes', { mode: 'number' }).notNull().default(0),
    total: bigint('total', { mode: 'number' }).notNull().default(0),
    via: text('via'),
    commandId: uuid('command_id'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    attempts: integer('attempts').notNull().default(0),
    /** 本次失败链已自动重发次数（I1，迁移 0031）：只记失败回执触发的重发，生效/改位重下/刷新重下清零 */
    retryCount: integer('retry_count').notNull().default(0),
    /** B3-5（迁移 0036）：指令送进网关会话的时刻；未送达（多为离线）为 null */
    deliveredAt: timestamptz('delivered_at'),
    /** B3-5：终端确认收到的时刻（received 回执或 rollout_notice_shown 事件） */
    notifiedAt: timestamptz('notified_at'),
    /** B3-5：新 App 回「更新提示已显示」的时刻；旧 App 一直为 null */
    noticeShownAt: timestamptz('notice_shown_at'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
  },
  (t) => [
    uniqueIndex('rollout_targets_device_key').on(t.rolloutId, t.deviceId),
    index('rollout_targets_command_idx').on(t.commandId),
    index('rollout_targets_device_idx').on(t.tenantId, t.deviceId),
    check(
      'rollout_targets_status_check',
      sql`${t.status} in ('pending', 'queued', 'downloading', 'verifying', 'waiting_idle', 'switching', 'active', 'failed', 'cancelled', 'superseded')`,
    ),
    check('rollout_targets_progress_check', sql`${t.progress} between 0 and 100`),
    check(
      'rollout_targets_via_check',
      sql`${t.via} is null or ${t.via} in ('delta', 'full', 'none')`,
    ),
  ],
)

export type DeviceGroupRow = typeof deviceGroups.$inferSelect
export type ReleaseRow = typeof releases.$inferSelect
export type ReleaseArtifactRow = typeof releaseArtifacts.$inferSelect
export type RolloutRow = typeof rollouts.$inferSelect
export type RolloutTargetRow = typeof rolloutTargets.$inferSelect

/**
 * 扫码带走（M3 I4，迁移 0011）：终端生成的一次性短链。token 只存 SHA-256 摘要；payload 是生成那一刻从已发布版本里取出的
 * 点位多语言文本、讲解音频（mp3）引用、路线几何与底图引用的快照（不含任何访客信息）。7 天后过期。
 */
export const takeaways = pgTable(
  'takeaways',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    releaseId: uuid('release_id')
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
    tokenHash: text('token_hash').notNull(),
    kind: text('kind').notNull(),
    lang: text('lang').notNull(),
    payload: jsonb('payload').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    uniqueIndex('takeaways_token_key').on(t.tokenHash),
    index('takeaways_tenant_idx').on(t.tenantId, t.projectId, t.createdAt.desc()),
    index('takeaways_expires_idx').on(t.expiresAt),
    check('takeaways_kind_check', sql`${t.kind} in ('poi', 'route')`),
  ],
)
export type TakeawayRow = typeof takeaways.$inferSelect

/**
 * 项目公告（迁移 0021）：闭园、线路封闭、活动等临时通知。多语言标题 / 正文（jsonb 语种 → 文字）、级别、
 * 生效窗口（timestamptz，UTC）、作用范围（全部 / 设备组 / 单个设备位）。软删；随内容包 v1.5 下发，
 * 发布时按范围预过滤进设备层，终端按本机时间显示与撤下。设备组改成员后要重新发布才生效（包里是发布时刻的过滤结果）。
 */
export const notices = pgTable(
  'notices',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    deletedAt: timestamptz('deleted_at'),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    title: jsonb('title').notNull(),
    body: jsonb('body').notNull().default(sql`'{}'::jsonb`),
    level: text('level').notNull().default('normal'),
    startsAt: timestamptz('starts_at').notNull(),
    endsAt: timestamptz('ends_at'),
    scopeKind: text('scope_kind').notNull().default('all'),
    scopeGroupId: uuid('scope_group_id').references(() => deviceGroups.id, {
      onDelete: 'set null',
    }),
    scopeSlotId: uuid('scope_slot_id').references(() => deviceSlots.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('notices_tenant_idx').on(t.tenantId, t.projectId, t.startsAt),
    check('notices_level_check', sql`${t.level} in ('normal', 'important')`),
    check('notices_scope_kind_check', sql`${t.scopeKind} in ('all', 'group', 'slot')`),
    check(
      'notices_scope_check',
      sql`(${t.scopeKind} = 'all' and ${t.scopeGroupId} is null and ${t.scopeSlotId} is null)
        or (${t.scopeKind} = 'group' and ${t.scopeGroupId} is not null and ${t.scopeSlotId} is null)
        or (${t.scopeKind} = 'slot' and ${t.scopeSlotId} is not null and ${t.scopeGroupId} is null)`,
    ),
    check('notices_window_check', sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
    check(
      'notices_json_check',
      sql`jsonb_typeof(${t.title}) = 'object' and jsonb_typeof(${t.body}) = 'object'`,
    ),
  ],
)

/**
 * 定时发布（迁移 0021）：约好时间生成一个版本（auto_rollout 非空时生成好自动下发，形状同 releases.auto_rollout，
 * 另带 switchWhen）。状态 pending → executing（条件更新抢占，防多实例重复执行）→ executed | failed；
 * 可取消（cancelled）。执行时重新核对创建人的权限与账号状态；失败不自动重试，原因落在 error。
 */
export const scheduledPublishes = pgTable(
  'scheduled_publishes',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    version: integer('version').notNull().default(0),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    scheduledAt: timestamptz('scheduled_at').notNull(),
    notes: text('notes').notNull().default(''),
    autoRollout: jsonb('auto_rollout'),
    status: text('status').notNull().default('pending'),
    releaseId: uuid('release_id').references(() => releases.id, { onDelete: 'set null' }),
    error: text('error'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    executedAt: timestamptz('executed_at'),
  },
  (t) => [
    index('scheduled_publishes_tenant_idx').on(t.tenantId, t.projectId, t.scheduledAt),
    index('scheduled_publishes_due_idx')
      .on(t.status, t.scheduledAt)
      .where(sql`${t.status} = 'pending'`),
    check(
      'scheduled_publishes_status_check',
      sql`${t.status} in ('pending', 'executing', 'executed', 'cancelled', 'failed')`,
    ),
    check('scheduled_publishes_notes_check', sql`char_length(${t.notes}) <= 500`),
  ],
)

/**
 * 发布记录（迁移 0042，B4-3）：一次发布把版本与下发串起来，并记下发布时的模块水位。
 * 第一步只用它记录「发布成功时的水位」（release.create 建行、构建完成置 done），
 * 后续统一发布引擎在同一张表上记录排队、勾选模块、范围与回滚。
 */
export const publishes = pgTable(
  'publishes',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    tenantId: tenantColumn(),
    projectId: projectColumn(),
    /** 项目内序号（内部号，界面不显示） */
    seq: integer('seq').notNull(),
    title: text('title').notNull().default(''),
    modules: text('modules').array().notNull().default(sql`'{}'::text[]`),
    moduleMarks: jsonb('module_marks').notNull().default(sql`'{}'::jsonb`),
    summary: jsonb('summary'),
    scope: jsonb('scope'),
    scheduledAt: timestamptz('scheduled_at'),
    status: text('status').notNull().default('queued'),
    releaseId: uuid('release_id').references(() => releases.id, { onDelete: 'set null' }),
    rolloutId: uuid('rollout_id').references(() => rollouts.id, { onDelete: 'set null' }),
    rollbackOf: uuid('rollback_of'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
  },
  (t) => [
    uniqueIndex('publishes_project_seq_key').on(t.projectId, t.seq),
    index('publishes_project_status_idx').on(t.projectId, t.status, t.createdAt),
    index('publishes_tenant_idx').on(t.tenantId, t.createdAt),
    check(
      'publishes_status_check',
      sql`${t.status} in ('queued', 'building', 'rolling_out', 'done', 'failed', 'cancelled', 'rolled_back')`,
    ),
    check(
      'publishes_modules_check',
      sql`${t.modules} <@ ARRAY['content', 'space', 'appearance', 'standby', 'brand', 'notice', 'phrase']::text[]`,
    ),
    check('publishes_seq_check', sql`${t.seq} > 0`),
  ],
)

export type NoticeRow = typeof notices.$inferSelect
export type PublishRow = typeof publishes.$inferSelect
export type ScheduledPublishRow = typeof scheduledPublishes.$inferSelect
