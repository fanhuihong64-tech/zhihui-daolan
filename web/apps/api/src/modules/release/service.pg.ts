import { createHash, type KeyObject } from 'node:crypto'
import { crc32 } from 'node:zlib'
import {
  DEVICE_PROTOCOL_VERSION,
  type DeviceGroup,
  type EventType,
  type PackageManifest,
  type PackagePoi,
  type PackageRoutes,
  type Release,
  type ReleaseChanges,
  type ReleaseCheckIssue,
  type ReleaseCheckReport,
  ROLLOUT_IN_FLIGHT,
  type Rollout,
  type RolloutDetail,
  type RolloutTargetStatus,
  type ScheduledPublish,
  type UpdateContentParams,
  updateContentProgressSchema,
  updateContentResultSchema,
} from '@zhijing/contract'
import { contentVersionMatches, parseContentVersion, uuidv7 } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  type Database,
  type DeviceGroupRow,
  desc,
  deviceCommands,
  deviceGroups,
  devices,
  eq,
  inArray,
  isNull,
  lt,
  lte,
  memberships,
  type OutboxEvent,
  projects,
  type ReleaseArtifactRow,
  type ReleaseRow,
  type RolloutRow,
  type RolloutTargetRow,
  releaseArtifacts,
  releases,
  rollouts,
  rolloutTargets,
  type ScheduledPublishRow,
  scheduledPublishes,
  sql,
  type Transaction,
  users,
  withTenant,
} from '@zhijing/db'
import {
  collectPackage,
  contentHash,
  deviceLayerPath,
  makeDelta,
  parseCentralDirectory,
  readZip,
  sha256Hex,
  signManifest,
  writeZip,
  writeZipStream,
  type ZipStreamEntry,
} from '@zhijing/pack'
import type { ObjectStorage } from '@zhijing/storage'
import {
  appendAudit,
  effectivePermissions,
  parseDataScope,
  readTenant,
  resolveRole,
} from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { buildEvent } from '../../events.js'
import { loadPublishedTerminal } from '../customize/resolve.js'
import type { DeviceFleetService } from '../device/fleet.pg.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import { rasterizePoiIcon } from '../space/poi-icons.pg.js'
import { checkProject } from './checks.js'
import {
  type DownloadSigner,
  layerOverlayFullKey,
  layerOverlayFullMetaKey,
  layerOverlayGen,
  layerOverlayIndexKey,
  layerOverlayKey,
  layerOverlayLegacyKeys,
} from './downloads.js'
import {
  contentVersionLabel,
  currentContentHash,
  estimatedBytesFor,
  NOTICE_TITLE,
  noticeKindOf,
} from './notice.js'
import { finishPublish, recordPublishStart } from './publish-marks.pg.js'

export interface ReleaseActor {
  tenantId: string
  userId: string | null
  scope: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface ReleaseServiceOptions {
  db: Database
  storage: ObjectStorage
  fleet: DeviceFleetService
  downloads: DownloadSigner
  /** 平台发布私钥；null 时发布接口返回 SERVICE_UNAVAILABLE */
  signingKey: KeyObject | null
  /** 把生成任务交给 worker（pg-boss）；不给时在请求之后就地生成（单测与无 worker 的开发进程） */
  enqueueBuild?: (job: { tenantId: string; releaseId: string }) => Promise<void>
  /**
   * 把定时发布交给 worker（pg-boss 延时任务，到点唤醒执行）；不给时只靠 maintain 循环兜底。
   * 同一条待发布改期后会以新的计划时间再投一次，旧任务到点发现未到期或已处理会自己收尾。
   */
  enqueueSchedule?: (job: {
    tenantId: string
    scheduleId: string
    scheduledAt: Date
  }) => Promise<void>
  /**
   * 下发开始提示（rollout.notice，B3-5）开关：网关下行原样转发，默认开；
   * 部署时 ZJ_ROLLOUT_NOTICE=0 可只保留 updateContent.notice（旧通道）不发新消息。
   */
  rolloutNotice?: boolean | undefined
  /**
   * 指令已送进网关但迟迟没有回执时，隔多久重投一次同一条指令（默认 20 秒；测试可设 0）。
   * 终端按指令 ID 去重，重投不会重复执行；离线未送达的目标不在这里重投，由上线对账补发。
   */
  staleDeliveryMs?: number | undefined
  log?: { warn(obj: object, msg?: string): void; info(obj: object, msg?: string): void }
  now?: () => Date
}

type Tx = Transaction
export interface AutoRollout {
  targetKind: 'all' | 'group' | 'device'
  targetGroupId?: string | null
  targetDeviceId?: string | null
  /** 切换时机（定时发布可指定）；缺省 idle（等设备空闲再切换） */
  switchWhen?: 'immediate' | 'idle' | undefined
  /** B3-5：这版改的是什么（终端定制发布带；只改屏保素材 → standby），决定提示条文案分类 */
  noticeKind?: 'customize' | 'standby' | undefined
}

/** 定时发布的下发设置（落库形状）：为空 = 到点只生成版本、不下发 */
export interface ScheduledRolloutSpec {
  targetKind: 'all' | 'group' | 'device'
  targetGroupId: string | null
  targetDeviceId: string | null
  switchWhen: 'immediate' | 'idle'
}

/** 定时发布的下发设置（接口入参形状，契约解析后） */
export interface ScheduleRolloutInput {
  targetKind: 'all' | 'group' | 'device'
  targetGroupId?: string | null | undefined
  targetDeviceId?: string | null | undefined
  switchWhen: 'immediate' | 'idle'
}

/** 定时发布执行失败时给人看的原因：契约错误按码翻译，其余取原文。 */
function scheduleFailureReason(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string') {
    const byCode: Record<string, string> = {
      RELEASE_CHECK_FAILED: '发布前检查没通过',
      RELEASE_IN_PROGRESS: '到点时已有版本正在生成',
      PROJECT_NOT_FOUND: '项目不存在，或执行人已无权访问这个项目',
      SERVICE_UNAVAILABLE: '发布服务未就绪（签名密钥未配置）',
      DEVICE_GROUP_NOT_FOUND: '下发目标设备组已不存在',
      DEVICE_NOT_FOUND: '下发目标设备已不存在',
      ROLLOUT_NO_TARGETS: '下发范围里没有在役设备',
    }
    if (byCode[code]) return byCode[code] as string
  }
  return error instanceof Error ? error.message : String(error)
}
type PoiDigest = Record<string, [name: string, hash: string]>
/** 键 `点位|语种`（文本）或 `点位|语种|格式`（音频）→ [哈希, 字节数] */
type SizedDigest = Record<string, [hash: string, bytes: number]>
interface StoredStats {
  spaces: number
  pois: number
  files: number
  bytes: number
  languages: string[]
  poiDigest?: PoiDigest
  /** 内容包 v1.1 起记录：变更摘要按它算文本与音频的增删改与大小 */
  textDigest?: SizedDigest
  audioDigest?: SizedDigest
  devices?: number
}

const FINAL_TARGET: readonly RolloutTargetStatus[] = ['active', 'failed', 'cancelled', 'superseded']
/** 覆盖旧代保留宽限（H3）：被新代取代后至少再留这么久，且有未完结指令引用时不删 */
const OVERLAY_RETAIN_MS = 30 * 60 * 1000
/** 自动重发上限（I1）：一条失败链最多自动重发这么多次，超限标失败可见 */
const MAX_RESENDS = 5
/** 自动重发标记：目标 error_code 记它 + updated_at 记上次失败时刻，退避到点前 advance 不派发 */
const AUTO_RESEND_CODE = 'AUTO_RESEND'
/** 指令送进网关后始终没有回执的重投上限；超过后判失败，后台能看到「一直没送到」而不是永远转圈 */
const MAX_DELIVERY_ATTEMPTS = 30
/** 自动重发退避：5s 起、翻倍、封顶 60s（按本次失败链已重发次数算） */
const resendBackoffMs = (retryCount: number) =>
  Math.min(5_000 * 2 ** Math.max(0, retryCount - 1), 60_000)
const STAGE_STATUS = {
  downloading: 'downloading',
  verifying: 'verifying',
  waiting_idle: 'waiting_idle',
  switching: 'switching',
} as const
const STAGE_FLOOR = { downloading: 0, verifying: 92, waiting_idle: 95, switching: 97 } as const
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/**
 * 发布与下发服务（docs/历史/M3-实施计划.md §2 I1–I2、§3.1）。
 * 版本：发布前检查 → building 行 → worker 生成签名完整包与差分包 → ready（不可变）。
 * 下发：解析目标设备 → 分批 → 每台一条 updateContent 指令（离线上线补发）→ 回执推进每台状态 → 本批结束后按失败率决定下一批或暂停。
 */
export class ReleaseService {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #fleet: DeviceFleetService
  readonly #downloads: DownloadSigner
  readonly #key: KeyObject | null
  readonly #enqueue: ((job: { tenantId: string; releaseId: string }) => Promise<void>) | undefined
  readonly #enqueueSchedule:
    | ((job: { tenantId: string; scheduleId: string; scheduledAt: Date }) => Promise<void>)
    | undefined
  readonly #log: NonNullable<ReleaseServiceOptions['log']>
  readonly #now: () => Date
  readonly #rolloutNotice: boolean
  readonly #staleDeliveryMs: number
  /** 覆盖重建串行化（H6）：同租户同项目一把锁，改位刷新与下发时补建不交错写同一批对象 */
  readonly #overlayLocks = new Map<string, Promise<unknown>>()
  /** 现算设备层短缓存：一次下发批量派发共用一份；改位刷新回填最新，3 秒过期。按版本分开（B3-3：各版本用自己已发布的路网） */
  readonly #freshLayersCache = new Map<
    string,
    {
      at: number
      fresh: Map<string, Uint8Array>
      freshLayers: PackageManifest['deviceLayers']
    }
  >()
  /**
   * 版本包里已发布的路网 / 点位（B3-3 C）：设备层覆盖只认这个版本里那份 routes.json / pois.json，
   * 不把在编的草稿路网、点位改动带进大屏。内存 LRU，最多留 3 个版本。
   */
  readonly #routeSourceCache = new Map<
    string,
    { routes: PackageRoutes; pois: { id: string; spaceId: string; x: number; y: number }[] }
  >()

  /** 按 key 串行执行：后到者排在前者之后；失败不堵队 */
  async #serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#overlayLocks.get(key) ?? Promise.resolve()
    const run = prev.then(fn, fn)
    const stored = run.then(
      () => undefined,
      () => undefined,
    )
    this.#overlayLocks.set(key, stored)
    try {
      return await run
    } finally {
      if (this.#overlayLocks.get(key) === stored) this.#overlayLocks.delete(key)
    }
  }

  constructor(options: ReleaseServiceOptions) {
    this.#db = options.db
    this.#storage = options.storage
    this.#fleet = options.fleet
    this.#downloads = options.downloads
    this.#key = options.signingKey
    this.#enqueue = options.enqueueBuild
    this.#enqueueSchedule = options.enqueueSchedule
    this.#log = options.log ?? { warn() {}, info() {} }
    this.#now = options.now ?? (() => new Date())
    this.#rolloutNotice = options.rolloutNotice ?? true
    this.#staleDeliveryMs = options.staleDeliveryMs ?? 20_000
  }

  // ── 下发即通知（B3-5）──────────────────────────────────────

  /**
   * 把「有新内容正在更新」发给这次下发的全部目标（含还没轮到的后批）。
   * 只在下发第一次进入 running 时发一次：rollouts.notice_sent_at 由条件更新抢占，
   * tick、维护循环、重试同时调用也只会有一个发出。离线设备 send 返回 false，上线时补发。
   */
  async notifyRolloutStart(tenantId: string, rolloutId: string): Promise<void> {
    if (!this.#rolloutNotice) return
    const now = this.#now()
    const ready = await withTenant(this.#db, tenantId, async (tx) => {
      const [r] = await tx
        .update(rollouts)
        .set({ noticeSentAt: now })
        .where(
          and(
            eq(rollouts.id, rolloutId),
            eq(rollouts.status, 'running'),
            isNull(rollouts.noticeSentAt),
          ),
        )
        .returning()
      if (!r) return null
      const [release] = await tx.select().from(releases).where(eq(releases.id, r.releaseId))
      if (!release) return null
      const targets = await tx
        .select({ deviceId: rolloutTargets.deviceId, batch: rolloutTargets.batch })
        .from(rolloutTargets)
        .where(eq(rolloutTargets.rolloutId, r.id))
      return { rollout: r as RolloutRow, release: release as ReleaseRow, targets }
    })
    if (!ready) return
    await this.#sendNotice(tenantId, ready.rollout, ready.release, ready.targets)
  }

  /**
   * 设备刚上线：若有进行中的下发本机还没确认收到，补发一次开始提示。
   * 只补「还没送达 / 还没确认」的目标；已经 active 或失败的不管。
   */
  async notifyDeviceOnline(tenantId: string, deviceId: string): Promise<void> {
    if (!this.#rolloutNotice) return
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({
          rollout: rollouts,
          batch: rolloutTargets.batch,
        })
        .from(rolloutTargets)
        .innerJoin(rollouts, eq(rollouts.id, rolloutTargets.rolloutId))
        .where(
          and(
            eq(rolloutTargets.deviceId, deviceId),
            eq(rollouts.status, 'running'),
            inArray(rolloutTargets.status, ['pending', 'queued']),
            sql`(${rolloutTargets.deliveredAt} is null or ${rolloutTargets.notifiedAt} is null)`,
          ),
        ),
    )
    for (const row of rows) {
      const rollout = row.rollout as RolloutRow
      const [release] = await withTenant(this.#db, tenantId, (tx) =>
        tx.select().from(releases).where(eq(releases.id, rollout.releaseId)),
      )
      if (!release) continue
      await this.#sendNotice(tenantId, rollout, release as ReleaseRow, [
        { deviceId, batch: row.batch },
      ])
    }
  }

  /** 终端回「更新提示已显示」（新 App 才有；旧 App 不回） */
  async onNoticeShown(tenantId: string, deviceId: string, rolloutId: string): Promise<boolean> {
    const now = this.#now()
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .update(rolloutTargets)
        .set({
          noticeShownAt: sql`coalesce(${rolloutTargets.noticeShownAt}, ${now})`,
          notifiedAt: sql`coalesce(${rolloutTargets.notifiedAt}, ${now})`,
          updatedAt: now,
        })
        .where(and(eq(rolloutTargets.rolloutId, rolloutId), eq(rolloutTargets.deviceId, deviceId)))
        .returning({ id: rolloutTargets.id }),
    )
    return !!row
  }

  async #sendNotice(
    tenantId: string,
    rollout: RolloutRow,
    release: ReleaseRow,
    targets: ReadonlyArray<{ deviceId: string; batch: number }>,
  ): Promise<void> {
    if (targets.length === 0) return
    // 提示里的预计大小按整包算：这是还没建指令时给游客看的量级，
    // 精确的差分大小在每条 updateContent.notice 里按该设备的基线算。
    const fullSize = await withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ size: releaseArtifacts.size })
        .from(releaseArtifacts)
        .where(
          and(
            eq(releaseArtifacts.releaseId, release.id),
            eq(releaseArtifacts.kind, 'full'),
            isNull(releaseArtifacts.baseReleaseId),
          ),
        )
      return row?.size ?? 0
    })
    const payloadBase = {
      rolloutId: rollout.id,
      releaseSeq: release.seq,
      versionLabel: contentVersionLabel(release.seq),
      kind: noticeKindOf(release.autoRollout),
      estimatedBytes: fullSize,
      expectedStartAt:
        rollout.strategy === 'scheduled' && rollout.scheduledAt
          ? rollout.scheduledAt.toISOString()
          : null,
      title: '有新内容正在更新',
      quiet: false,
    }
    let sent = 0
    for (const t of targets) {
      const envelope = {
        v: DEVICE_PROTOCOL_VERSION,
        id: uuidv7(),
        type: 'rollout.notice',
        ts: this.#now().toISOString(),
        payload: { ...payloadBase, batch: t.batch },
      }
      try {
        if (
          await this.#fleet.bus.send(t.deviceId, {
            op: 'command',
            deviceId: t.deviceId,
            envelope,
          })
        )
          sent += 1
      } catch {
        // 单台发送失败不影响其它设备；上线时会补发
      }
    }
    this.#log.info({ rolloutId: rollout.id, targets: targets.length, sent }, '下发开始提示已发送')
  }

  #event<T extends EventType>(
    type: T,
    tenantId: string,
    traceId: string | undefined,
    payload: unknown,
  ) {
    return buildEvent(type, { tenantId, traceId, payload: payload as never }) as OutboxEvent
  }

  async #project(tx: Tx, actor: ReleaseActor, projectId: string) {
    const [row] = await tx
      .select({ id: projects.id, name: projects.name, languages: projects.languages })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return row
  }

  // ── 版本 ────────────────────────────────────────────

  async check(actor: ReleaseActor, projectId: string): Promise<ReleaseCheckReport> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, projectId)
      return checkProject(tx, this.#storage, project)
    })
  }

  async #activeCounts(tx: Tx, releaseIds: string[]) {
    if (releaseIds.length === 0) return new Map<string, number>()
    const rows = (
      await tx.execute(sql`
        select release_id, count(*)::int as n from (
          select distinct on (t.device_id) t.device_id, r.release_id
            from rollout_targets t join rollouts r on r.id = t.rollout_id
            join devices d on d.id = t.device_id and d.lifecycle = 'active' and d.deleted_at is null
           where t.status = 'active'
           order by t.device_id, t.finished_at desc nulls last
        ) cur where release_id in ${sql`(${sql.join(
          releaseIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`}
        group by release_id`)
    ).rows as Array<{ release_id: string; n: number }>
    return new Map(rows.map((r) => [r.release_id, r.n]))
  }

  async #toReleases(tx: Tx, rows: ReleaseRow[]): Promise<Release[]> {
    if (rows.length === 0) return []
    const ids = rows.map((r) => r.id)
    const artifacts = await tx
      .select()
      .from(releaseArtifacts)
      .where(inArray(releaseArtifacts.releaseId, ids))
    const seqOf = new Map<string, number>()
    const baseIds = [
      ...new Set(artifacts.map((a) => a.baseReleaseId).filter((x): x is string => !!x)),
    ]
    if (baseIds.length)
      for (const b of await tx
        .select({ id: releases.id, seq: releases.seq })
        .from(releases)
        .where(inArray(releases.id, baseIds)))
        seqOf.set(b.id, b.seq)
    const userIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))]
    const names = new Map<string, string>()
    if (userIds.length)
      for (const u of await tx
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(inArray(users.id, userIds)))
        names.set(u.id, u.name)
    const active = await this.#activeCounts(tx, ids)
    return rows.map((r) => {
      const stats = r.stats as StoredStats | null
      return {
        id: r.id,
        projectId: r.projectId,
        seq: r.seq,
        status: r.status as Release['status'],
        stage: r.stage,
        contentHash: r.contentHash,
        keyId: r.keyId,
        notes: r.notes,
        error: r.error,
        createdAt: r.createdAt.toISOString(),
        createdBy: r.createdBy,
        createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
        builtAt: iso(r.builtAt),
        stats: stats
          ? {
              spaces: stats.spaces,
              pois: stats.pois,
              files: stats.files,
              bytes: stats.bytes,
              languages: stats.languages,
            }
          : null,
        changes: r.changes
          ? { texts: null, audio: null, ...(r.changes as Omit<ReleaseChanges, 'texts' | 'audio'>) }
          : null,
        warnings: (r.warnings as ReleaseCheckIssue[]) ?? [],
        artifacts: artifacts
          .filter((a) => a.releaseId === r.id)
          .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'full' ? -1 : 1))
          .map((a) => ({
            id: a.id,
            kind: a.kind as 'full' | 'delta',
            baseReleaseId: a.baseReleaseId,
            baseSeq: a.baseReleaseId ? (seqOf.get(a.baseReleaseId) ?? null) : null,
            size: a.size,
            sha256: a.sha256,
          })),
        activeDevices: active.get(r.id) ?? 0,
      }
    })
  }

  async list(actor: ReleaseActor, projectId: string, limit: number) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, projectId)
      const rows = await tx
        .select()
        .from(releases)
        .where(eq(releases.projectId, projectId))
        .orderBy(desc(releases.seq))
        .limit(limit)
      return { items: await this.#toReleases(tx, rows) }
    })
  }

  async #releaseRow(tx: Tx, actor: ReleaseActor, id: string) {
    const [row] = await tx.select().from(releases).where(eq(releases.id, id))
    if (!row) throw contractError('RELEASE_NOT_FOUND', { releaseId: id })
    try {
      await this.#project(tx, actor, row.projectId)
    } catch {
      throw contractError('RELEASE_NOT_FOUND', { releaseId: id })
    }
    return row
  }

  async get(actor: ReleaseActor, id: string): Promise<Release> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [release] = await this.#toReleases(tx, [await this.#releaseRow(tx, actor, id)])
      return release as Release
    })
  }

  async create(
    actor: ReleaseActor,
    input: {
      projectId: string
      notes: string
      /** 生成好后自动下发（终端定制发布用）；生成失败则不下发 */
      autoRollout?: AutoRollout | undefined
    },
  ): Promise<Release> {
    if (!this.#key) throw contractError('SERVICE_UNAVAILABLE')
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      // 同一项目的发布串行：锁项目行，避免两个人同时点发布拿到同一个序号
      await tx.execute(sql`select id from projects where id = ${project.id} for update`)
      const report = await checkProject(tx, this.#storage, project)
      if (report.blocking)
        throw contractError('RELEASE_CHECK_FAILED', {
          issues: report.issues
            .filter((i) => i.severity === 'blocker')
            .map((i) => ({ code: i.code, message: i.message })),
        })
      const [building] = await tx
        .select({ id: releases.id })
        .from(releases)
        .where(and(eq(releases.projectId, project.id), eq(releases.status, 'building')))
      if (building) throw contractError('RELEASE_IN_PROGRESS')
      const [{ next } = { next: 1 }] = (
        await tx.execute(
          sql`select coalesce(max(seq), 0) + 1 as next from releases where project_id = ${project.id}`,
        )
      ).rows as Array<{ next: number }>
      const [created] = await tx
        .insert(releases)
        .values({
          id: uuidv7(this.#now().getTime()),
          tenantId: actor.tenantId,
          projectId: project.id,
          seq: Number(next),
          status: 'building',
          stage: 'collect',
          notes: input.notes,
          autoRollout: input.autoRollout ?? null,
          warnings: report.issues.filter((i) => i.severity === 'warning'),
          createdBy: actor.userId,
          createdAt: this.#now(),
        })
        .returning()
      const release = created as ReleaseRow
      // 发布成功路径：同一事务记一条发布并写下当前模块水位（构建完成才置 done，见 build）
      const publish = await recordPublishStart(tx, {
        tenantId: actor.tenantId,
        projectId: project.id,
        releaseId: release.id,
        createdBy: actor.userId,
      })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.version.created',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} v${release.seq}`,
        after: {
          releaseId: release.id,
          seq: release.seq,
          notes: input.notes,
          publishId: publish.id,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [this.#versionEvent(release, actor.traceId)])
      return release
    })
    if (this.#enqueue) await this.#enqueue({ tenantId: actor.tenantId, releaseId: row.id })
    else
      queueMicrotask(() => {
        this.build(actor.tenantId, row.id).catch((error: unknown) =>
          this.#log.warn({ err: error, releaseId: row.id }, '版本生成失败'),
        )
      })
    return this.get(actor, row.id)
  }

  #versionEvent(r: ReleaseRow, traceId?: string) {
    return this.#event('release.version.updated', r.tenantId, traceId, {
      releaseId: r.id,
      projectId: r.projectId,
      seq: r.seq,
      status: r.status,
      stage: r.stage,
    })
  }

  async #stage(tenantId: string, release: ReleaseRow, stage: string) {
    await withTenant(this.#db, tenantId, async (tx) => {
      await tx.update(releases).set({ stage }).where(eq(releases.id, release.id))
      await appendToOutbox(tx, [
        this.#event('release.version.updated', tenantId, undefined, {
          releaseId: release.id,
          projectId: release.projectId,
          seq: release.seq,
          status: 'building',
          stage,
        }),
      ])
    })
  }

  /**
   * 生成（worker）：收集 → 签名 → 完整包进对象存储 → 对每个仍在用的旧版本生成差分包 → ready。
   * generatedAt 取版本创建时间：同样的数据重跑得到逐字节相同的包（内容哈希与签名都不变）。
   */
  async build(tenantId: string, releaseId: string) {
    const [release] = await withTenant(this.#db, tenantId, (tx) =>
      tx.select().from(releases).where(eq(releases.id, releaseId)),
    )
    if (release?.status !== 'building') return
    if (!this.#key) throw new Error('未配置平台发布私钥')
    try {
      const client = await this.#db.$client.connect()
      let pkg: Awaited<ReturnType<typeof collectPackage>>
      try {
        await client.query('begin')
        await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
        const terminal = await loadPublishedTerminal(client, release.projectId)
        pkg = await collectPackage(client, this.#storage, {
          terminal,
          projectId: release.projectId,
          privateKey: this.#key,
          releaseSeq: release.seq,
          labelPrinted: 'all',
          deviceLayers: true,
          generatedAt: release.createdAt.toISOString(),
          rasterizeIcon: rasterizePoiIcon,
        })
        await client.query('commit')
      } catch (error) {
        await client.query('rollback').catch(() => {})
        throw error
      } finally {
        client.release()
      }
      await this.#stage(tenantId, release, 'full')
      const fullZip = writeZip(pkg.entries)
      const prefix = `t/${tenantId}/releases/${release.id}`
      await this.#storage.put(`${prefix}/full.zip`, fullZip, { contentType: 'application/zip' })
      const artifacts: Array<Omit<ReleaseArtifactRow, 'id' | 'createdAt'>> = [
        {
          tenantId,
          releaseId: release.id,
          kind: 'full',
          baseReleaseId: null,
          storageKey: `${prefix}/full.zip`,
          size: fullZip.length,
          sha256: sha256Hex(fullZip),
        },
      ]

      const poiDigest: PoiDigest = {}
      const lang = pkg.manifest.defaultLanguage
      for (const p of pkg.pois)
        poiDigest[p.id] = [
          (p.texts.find((t) => t.lang === lang) ?? p.texts[0])?.title ?? p.id,
          sha256Hex(JSON.stringify(p)).slice(0, 16),
        ]
      const textDigest: SizedDigest = {}
      const audioDigest: SizedDigest = {}
      for (const p of pkg.pois) {
        for (const t of p.texts) {
          const raw = JSON.stringify(t)
          textDigest[`${p.id}|${t.lang}`] = [
            sha256Hex(raw).slice(0, 16),
            Buffer.byteLength(
              [t.title, t.summary ?? '', t.body ?? '', t.script ?? ''].join(''),
              'utf8',
            ),
          ]
        }
        for (const a of p.audio)
          audioDigest[`${p.id}|${a.lang}|${a.format ?? 'audio'}`] = [a.sha256, a.size ?? 0]
      }
      const stats: StoredStats = {
        spaces: pkg.spaces,
        pois: pkg.pois.length,
        files: pkg.manifest.files.length,
        bytes: pkg.manifest.files.reduce((n, f) => n + f.size, 0),
        languages: pkg.manifest.languages,
        poiDigest,
        textDigest,
        audioDigest,
        devices: pkg.devices,
      }

      // 差分基线：上一版 + 当前有设备在跑的版本（最多 4 个，新的优先）
      await this.#stage(tenantId, release, 'delta')
      const bases = await withTenant(this.#db, tenantId, async (tx) => {
        const inUse = (
          await tx.execute(sql`
            select distinct cur.release_id from (
              select distinct on (t.device_id) r.release_id
                from rollout_targets t join rollouts r on r.id = t.rollout_id
               where t.status = 'active' and r.project_id = ${release.projectId}
               order by t.device_id, t.finished_at desc nulls last
            ) cur`)
        ).rows.map((r) => (r as { release_id: string }).release_id)
        const rows = await tx
          .select()
          .from(releases)
          .where(
            and(
              eq(releases.projectId, release.projectId),
              eq(releases.status, 'ready'),
              lt(releases.seq, release.seq),
            ),
          )
          .orderBy(desc(releases.seq))
        const previous = rows[0]
        const picked = rows.filter((r) => r === previous || inUse.includes(r.id)).slice(0, 4)
        return { previous, picked }
      })
      const files = new Map(pkg.entries.map((e) => [e.path, e.data]))
      for (const base of bases.picked) {
        const baseManifest = base.manifest as Parameters<typeof makeDelta>[0]
        if (!baseManifest || baseManifest.contentHash === pkg.manifest.contentHash) continue
        const { entries } = makeDelta(baseManifest, pkg.manifest, files)
        const zip = writeZip(entries)
        const key = `${prefix}/delta-from-${base.id}.zip`
        await this.#storage.put(key, zip, { contentType: 'application/zip' })
        artifacts.push({
          tenantId,
          releaseId: release.id,
          kind: 'delta',
          baseReleaseId: base.id,
          storageKey: key,
          size: zip.length,
          sha256: sha256Hex(zip),
        })
      }

      const changes = summarizeChanges(bases.previous, pkg.manifest, stats)
      await withTenant(this.#db, tenantId, async (tx) => {
        await tx.insert(releaseArtifacts).values(artifacts)
        const [done] = await tx
          .update(releases)
          .set({
            status: 'ready',
            stage: null,
            contentHash: pkg.manifest.contentHash,
            keyId: pkg.manifest.keyId,
            signature: pkg.signature.trim(),
            manifest: pkg.manifest,
            stats,
            changes,
            builtAt: this.#now(),
          })
          .where(and(eq(releases.id, release.id), eq(releases.status, 'building')))
          .returning()
        if (done) {
          await finishPublish(tx, release.id, 'done')
          await appendToOutbox(tx, [this.#versionEvent(done)])
        }
      })
      this.#log.info({ releaseId, seq: release.seq, artifacts: artifacts.length }, '版本生成完成')
      await this.#autoRollout(release)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await withTenant(this.#db, tenantId, async (tx) => {
        const [failed] = await tx
          .update(releases)
          .set({ status: 'failed', stage: null, error: message.slice(0, 500) })
          .where(and(eq(releases.id, release.id), eq(releases.status, 'building')))
          .returning()
        if (failed) {
          await finishPublish(tx, release.id, 'failed')
          await appendToOutbox(tx, [this.#versionEvent(failed)])
        }
      })
      throw error
    }
  }

  /** 生成好后按版本上记的目标自动下发（终端定制发布）；失败只记日志，版本照样可以手动下发 */
  async #autoRollout(release: ReleaseRow) {
    const target = release.autoRollout as AutoRollout | null
    if (!target) return
    try {
      await this.createRollout(
        { tenantId: release.tenantId, userId: release.createdBy, scope: undefined },
        {
          releaseId: release.id,
          targetKind: target.targetKind,
          targetGroupId: target.targetGroupId ?? null,
          targetDeviceId: target.targetDeviceId ?? null,
          strategy: 'immediate',
          failureThreshold: 20,
          switchWhen: target.switchWhen ?? 'idle',
        },
      )
    } catch (error) {
      this.#log.warn(
        { err: error, releaseId: release.id },
        '自动下发没有成功，版本可在发布页手动下发',
      )
    }
  }

  // ── 设备组 ──────────────────────────────────────────

  #toGroup(r: DeviceGroupRow): DeviceGroup {
    return {
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      deviceIds: r.deviceIds,
      createdAt: r.createdAt.toISOString(),
      version: r.version,
    }
  }

  async #assertDevices(tx: Tx, projectId: string, ids: string[]) {
    if (ids.length === 0) return
    const found = await tx
      .select({ id: devices.id })
      .from(devices)
      .where(
        and(inArray(devices.id, ids), eq(devices.projectId, projectId), isNull(devices.deletedAt)),
      )
    const ok = new Set(found.map((f) => f.id))
    const missing = ids.find((id) => !ok.has(id))
    if (missing) throw contractError('DEVICE_NOT_FOUND', { deviceId: missing })
  }

  async listGroups(actor: ReleaseActor, projectId: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, projectId)
      const rows = await tx
        .select()
        .from(deviceGroups)
        .where(and(eq(deviceGroups.projectId, projectId), isNull(deviceGroups.deletedAt)))
        .orderBy(deviceGroups.name)
      return { items: rows.map((r) => this.#toGroup(r)) }
    })
  }

  async createGroup(
    actor: ReleaseActor,
    input: { projectId: string; name: string; deviceIds: string[] },
  ) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, input.projectId)
      const ids = [...new Set(input.deviceIds)]
      await this.#assertDevices(tx, input.projectId, ids)
      const [row] = await tx
        .insert(deviceGroups)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          name: input.name,
          deviceIds: ids,
        })
        .returning()
      const group = row as DeviceGroupRow
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.group.created',
        targetType: 'project',
        targetId: input.projectId,
        targetLabel: input.name,
        after: { groupId: group.id, deviceCount: ids.length },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#toGroup(group)
    })
  }

  async #groupRow(tx: Tx, actor: ReleaseActor, id: string) {
    const [row] = await tx
      .select()
      .from(deviceGroups)
      .where(and(eq(deviceGroups.id, id), isNull(deviceGroups.deletedAt)))
    if (!row) throw contractError('DEVICE_GROUP_NOT_FOUND')
    await this.#project(tx, actor, row.projectId).catch(() => {
      throw contractError('DEVICE_GROUP_NOT_FOUND')
    })
    return row
  }

  async updateGroup(
    actor: ReleaseActor,
    input: {
      id: string
      expectedVersion: number
      name?: string | undefined
      deviceIds?: string[] | undefined
    },
  ) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#groupRow(tx, actor, input.id)
      const ids = input.deviceIds ? [...new Set(input.deviceIds)] : undefined
      if (ids) await this.#assertDevices(tx, row.projectId, ids)
      const [updated] = await tx
        .update(deviceGroups)
        .set({
          ...(input.name ? { name: input.name } : {}),
          ...(ids ? { deviceIds: ids } : {}),
          version: sql`${deviceGroups.version} + 1`,
        })
        .where(and(eq(deviceGroups.id, row.id), eq(deviceGroups.version, input.expectedVersion)))
        .returning()
      if (!updated)
        throw contractError('VERSION_CONFLICT', { currentVersion: row.version } as never)
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.group.updated',
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: updated.name,
        before: { name: row.name, deviceCount: row.deviceIds.length },
        after: { groupId: row.id, name: updated.name, deviceCount: updated.deviceIds.length },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#toGroup(updated)
    })
  }

  async deleteGroup(actor: ReleaseActor, id: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#groupRow(tx, actor, id)
      await tx
        .update(deviceGroups)
        .set({ deletedAt: this.#now() })
        .where(eq(deviceGroups.id, row.id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.group.deleted',
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: row.name,
        before: { groupId: row.id, deviceCount: row.deviceIds.length },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return { id }
    })
  }

  // ── 下发 ────────────────────────────────────────────

  async #rolloutRow(tx: Tx, actor: ReleaseActor, id: string) {
    const [row] = await tx.select().from(rollouts).where(eq(rollouts.id, id))
    if (!row) throw contractError('ROLLOUT_NOT_FOUND', { rolloutId: id })
    await this.#project(tx, actor, row.projectId).catch(() => {
      throw contractError('ROLLOUT_NOT_FOUND', { rolloutId: id })
    })
    return row
  }

  async #toRollouts(tx: Tx, rows: RolloutRow[]): Promise<Rollout[]> {
    if (rows.length === 0) return []
    const ids = rows.map((r) => r.id)
    const counts = (
      await tx.execute(sql`
        select rollout_id, status, count(*)::int as n,
               count(*) filter (
                 where status = 'queued' and (delivered_at is not null or notified_at is not null)
               )::int as notified,
               count(*) filter (where status in ('downloading', 'verifying'))::int as downloading,
               count(*) filter (where status in ('waiting_idle', 'switching'))::int as waiting
          from rollout_targets
         where rollout_id in ${sql`(${sql.join(
           ids.map((id) => sql`${id}::uuid`),
           sql`, `,
         )})`}
         group by rollout_id, status`)
    ).rows as Array<{
      rollout_id: string
      status: RolloutTargetStatus
      n: number
      notified: number
      downloading: number
      waiting: number
    }>
    const seqs = new Map(
      (
        await tx
          .select({ id: releases.id, seq: releases.seq })
          .from(releases)
          .where(inArray(releases.id, [...new Set(rows.map((r) => r.releaseId))]))
      ).map((r) => [r.id, r.seq]),
    )
    const userIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))]
    const names = new Map<string, string>()
    if (userIds.length)
      for (const u of await tx
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(inArray(users.id, userIds)))
        names.set(u.id, u.name)
    return rows.map((r) => {
      const mine = counts.filter((c) => c.rollout_id === r.id)
      const sum = (pred: (s: RolloutTargetStatus) => boolean) =>
        mine.filter((c) => pred(c.status)).reduce((n, c) => n + c.n, 0)
      return {
        id: r.id,
        projectId: r.projectId,
        releaseId: r.releaseId,
        releaseSeq: seqs.get(r.releaseId) ?? 0,
        kind: r.kind as Rollout['kind'],
        targetKind: r.targetKind as Rollout['targetKind'],
        targetGroupId: r.targetGroupId,
        targetDeviceId: r.targetDeviceId,
        targetLabel: r.targetLabel,
        strategy: r.strategy as Rollout['strategy'],
        scheduledAt: iso(r.scheduledAt),
        batchPercent: r.batchPercent,
        failureThreshold: r.failureThreshold,
        switchWhen: r.switchWhen as Rollout['switchWhen'],
        maxBytesPerSecond: r.maxBytesPerSecond,
        status: r.status as Rollout['status'],
        pausedReason: r.pausedReason,
        currentBatch: r.currentBatch,
        batches: r.batches,
        createdAt: r.createdAt.toISOString(),
        createdBy: r.createdBy,
        createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
        completedAt: iso(r.completedAt),
        counts: {
          total: sum((s) => s !== 'superseded'),
          pending: sum((s) => s === 'pending'),
          inFlight: sum((s) => ROLLOUT_IN_FLIGHT.includes(s)),
          active: sum((s) => s === 'active'),
          failed: sum((s) => s === 'failed'),
          cancelled: sum((s) => s === 'cancelled' || s === 'superseded'),
          notified: mine.reduce((n, c) => n + c.notified, 0),
          downloading: mine.reduce((n, c) => n + c.downloading, 0),
          waiting: mine.reduce((n, c) => n + c.waiting, 0),
        },
      }
    })
  }

  async #detail(tx: Tx, row: RolloutRow): Promise<RolloutDetail> {
    const [rollout] = await this.#toRollouts(tx, [row])
    const targets = await tx
      .select({
        t: rolloutTargets,
        name: devices.name,
        lastSeenAt: devices.lastSeenAt,
        lastDisconnectedAt: devices.lastDisconnectedAt,
      })
      .from(rolloutTargets)
      .innerJoin(devices, eq(devices.id, rolloutTargets.deviceId))
      .where(eq(rolloutTargets.rolloutId, row.id))
      .orderBy(rolloutTargets.batch, devices.name)
    const now = this.#now().getTime()
    return {
      ...(rollout as Rollout),
      targets: targets.map(({ t, name, lastSeenAt, lastDisconnectedAt }) => ({
        deviceId: t.deviceId,
        deviceName: name,
        online:
          !!lastSeenAt &&
          now - lastSeenAt.getTime() < 300_000 &&
          (!lastDisconnectedAt || lastDisconnectedAt < lastSeenAt),
        batch: t.batch,
        status: t.status as RolloutTargetStatus,
        progress: t.progress,
        bytes: t.bytes,
        total: t.total,
        via: t.via as 'delta' | 'full' | 'none' | null,
        errorCode: t.errorCode,
        errorMessage: t.errorMessage,
        attempts: t.attempts,
        retryCount: t.retryCount,
        deliveredAt: iso(t.deliveredAt),
        notifiedAt: iso(t.notifiedAt),
        noticeShownAt: iso(t.noticeShownAt),
        updatedAt: t.updatedAt.toISOString(),
      })),
    }
  }

  async listRollouts(
    actor: ReleaseActor,
    input: { projectId: string; releaseId?: string | undefined; limit: number },
  ) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, input.projectId)
      const rows = await tx
        .select()
        .from(rollouts)
        .where(
          and(
            eq(rollouts.projectId, input.projectId),
            input.releaseId ? eq(rollouts.releaseId, input.releaseId) : undefined,
          ),
        )
        .orderBy(desc(rollouts.id))
        .limit(input.limit)
      return { items: await this.#toRollouts(tx, rows) }
    })
  }

  async getRollout(actor: ReleaseActor, id: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) =>
      this.#detail(tx, await this.#rolloutRow(tx, actor, id)),
    )
  }

  async createRollout(
    actor: ReleaseActor,
    input: {
      releaseId: string
      targetKind: 'all' | 'group' | 'device'
      targetGroupId?: string | null | undefined
      targetDeviceId?: string | null | undefined
      strategy: 'immediate' | 'scheduled' | 'staged'
      scheduledAt?: string | null | undefined
      batchPercent?: number | null | undefined
      failureThreshold: number
      switchWhen: 'immediate' | 'idle'
      maxBytesPerSecond?: number | null | undefined
    },
    kind: 'deploy' | 'rollback' = 'deploy',
  ): Promise<RolloutDetail> {
    const now = this.#now()
    const created = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const release = await this.#releaseRow(tx, actor, input.releaseId)
      if (release.status !== 'ready') throw contractError('RELEASE_NOT_READY')
      const project = await this.#project(tx, actor, release.projectId)
      let deviceIds: string[]
      let label: string
      const activeDevices = and(
        eq(devices.projectId, project.id),
        eq(devices.lifecycle, 'active'),
        isNull(devices.deletedAt),
      )
      if (input.targetKind === 'group') {
        if (!input.targetGroupId) throw contractError('DEVICE_GROUP_NOT_FOUND')
        const group = await this.#groupRow(tx, actor, input.targetGroupId)
        const rows = group.deviceIds.length
          ? await tx
              .select({ id: devices.id })
              .from(devices)
              .where(and(activeDevices, inArray(devices.id, group.deviceIds)))
          : []
        deviceIds = rows.map((r) => r.id)
        label = `设备组「${group.name}」`
      } else if (input.targetKind === 'device') {
        if (!input.targetDeviceId) throw contractError('DEVICE_NOT_FOUND', { deviceId: '' })
        const [row] = await tx
          .select({ id: devices.id, name: devices.name })
          .from(devices)
          .where(and(activeDevices, eq(devices.id, input.targetDeviceId)))
        if (!row) throw contractError('DEVICE_NOT_FOUND', { deviceId: input.targetDeviceId })
        deviceIds = [row.id]
        label = row.name
      } else {
        deviceIds = (
          await tx
            .select({ id: devices.id })
            .from(devices)
            .where(activeDevices)
            .orderBy(devices.name)
        ).map((r) => r.id)
        label = '全部设备'
      }
      if (deviceIds.length === 0) throw contractError('ROLLOUT_NO_TARGETS')

      const staged = input.strategy === 'staged' && input.batchPercent && input.batchPercent < 100
      const batchSize = staged
        ? Math.max(1, Math.ceil((deviceIds.length * (input.batchPercent as number)) / 100))
        : deviceIds.length
      const batches = Math.ceil(deviceIds.length / batchSize)
      const scheduledAt =
        input.strategy === 'scheduled' && input.scheduledAt ? new Date(input.scheduledAt) : null
      const status = scheduledAt && scheduledAt > now ? 'scheduled' : 'running'
      const [rollout] = await tx
        .insert(rollouts)
        .values({
          id: uuidv7(now.getTime()),
          tenantId: actor.tenantId,
          projectId: project.id,
          releaseId: release.id,
          kind,
          targetKind: input.targetKind,
          targetGroupId: input.targetKind === 'group' ? (input.targetGroupId ?? null) : null,
          targetDeviceId: input.targetKind === 'device' ? (input.targetDeviceId ?? null) : null,
          targetLabel: label,
          strategy: input.strategy,
          scheduledAt,
          batchPercent: staged ? (input.batchPercent ?? null) : null,
          failureThreshold: input.failureThreshold,
          switchWhen: input.switchWhen,
          maxBytesPerSecond: input.maxBytesPerSecond ?? null,
          status,
          batches,
          createdBy: actor.userId,
          createdAt: now,
        })
        .returning()
      const r = rollout as RolloutRow
      // 同一台设备上还没完结的旧下发：让位给新下发（排队中的旧指令一并撤回）
      const old = await tx
        .update(rolloutTargets)
        .set({ status: 'superseded', updatedAt: now, finishedAt: now })
        .where(
          and(
            inArray(rolloutTargets.deviceId, deviceIds),
            inArray(rolloutTargets.status, ['pending', ...ROLLOUT_IN_FLIGHT]),
          ),
        )
        .returning({ commandId: rolloutTargets.commandId, rolloutId: rolloutTargets.rolloutId })
      const oldCommands = old.map((o) => o.commandId).filter((x): x is string => !!x)
      if (oldCommands.length)
        await tx
          .update(deviceCommands)
          .set({ status: 'cancelled', completedAt: now })
          .where(and(inArray(deviceCommands.id, oldCommands), eq(deviceCommands.status, 'queued')))
      await tx.insert(rolloutTargets).values(
        deviceIds.map((deviceId, i) => ({
          tenantId: actor.tenantId,
          rolloutId: r.id,
          deviceId,
          batch: Math.floor(i / batchSize),
          updatedAt: now,
        })),
      )
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: kind === 'rollback' ? 'release.rollout.rollback' : 'release.rollout.created',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} v${release.seq} → ${label}`,
        after: {
          rolloutId: r.id,
          releaseId: release.id,
          seq: release.seq,
          devices: deviceIds.length,
          strategy: input.strategy,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [this.#rolloutEvent(r, null, null, null, actor.traceId)])
      return { r, touched: [...new Set(old.map((o) => o.rolloutId))] }
    })
    for (const other of created.touched) await this.advance(actor.tenantId, other)
    await this.advance(actor.tenantId, created.r.id)
    return this.getRollout(actor, created.r.id)
  }

  #rolloutEvent(
    r: RolloutRow,
    deviceId: string | null,
    targetStatus: string | null,
    progress: number | null,
    traceId?: string,
  ) {
    return this.#event('release.rollout.updated', r.tenantId, traceId, {
      rolloutId: r.id,
      projectId: r.projectId,
      releaseId: r.releaseId,
      status: r.status,
      deviceId,
      targetStatus,
      progress,
    })
  }

  /**
   * 目标被重新置为 pending 时，把已经 completed 的下发单翻回 running（J1）。
   * 单台下发派完即 completed；之后改位/刷新/重试经 desiredFor 重下、或失败回执触发自动重发，
   * 只有让下发单回到 running，tick/advance 才会把 pending 目标重新派出去。幂等。
   */
  async #reopenCompletedRollout(tx: Tx, rolloutId: string): Promise<void> {
    const [row] = await tx
      .update(rollouts)
      .set({ status: 'running', completedAt: null, updatedAt: this.#now() })
      .where(and(eq(rollouts.id, rolloutId), eq(rollouts.status, 'completed')))
      .returning()
    // 下发列表靠这个事件实时刷新；不补事件后台会一直停在「已完成」（J1 收口）
    if (row) await appendToOutbox(tx, [this.#rolloutEvent(row, null, null, null)])
  }

  /**
   * R4 返工：换机（同一设备位重新激活）时，把旧机的「当前生效」下发过户给新机。
   * 只继承一个目标，口径与 #latestTarget 完全一致（最新一张下发单上、状态不是
   * cancelled/superseded 的目标）；历史上更早的下发单一律不动——旧实现把旧机所有
   * 单台下发都过户并翻回 running，新机会被 #latestTarget 带回旧版本。
   * - 旧机在这张单上没完成的目标（pending/在途）置 superseded，排队指令一并撤回，
   *   不再往退役设备派；
   * - 单台下发：下发单改指新机（target_device_id，下发列表显示随之说得通），给新机
   *   补一条 pending；组下发：同样给新机补 pending（组名单过户由 fleet 在同一事务
   *   里完成）；已完成的单翻回 running（#reopenCompletedRollout，带事件）；
   * - 全部下发：不补目标——新机首次 desiredFor 时 #joinProjectWide 会自动加入
   *   项目最新全部下发。
   * 由 fleet 的激活事务经钩子调用（同一事务，见 server.ts 接线）。
   */
  async inheritOnReplace(tx: Tx, oldDeviceId: string, newDeviceId: string): Promise<void> {
    const latest = await this.#latestTarget(tx, oldDeviceId)
    if (!latest) return
    const { rollout } = latest
    const now = this.#now()
    const old = await tx
      .update(rolloutTargets)
      .set({ status: 'superseded', updatedAt: now, finishedAt: now })
      .where(
        and(
          eq(rolloutTargets.rolloutId, rollout.id),
          eq(rolloutTargets.deviceId, oldDeviceId),
          inArray(rolloutTargets.status, ['pending', ...ROLLOUT_IN_FLIGHT]),
        ),
      )
      .returning({ commandId: rolloutTargets.commandId })
    const oldCommands = old.map((o) => o.commandId).filter((x): x is string => !!x)
    if (oldCommands.length)
      await tx
        .update(deviceCommands)
        .set({ status: 'cancelled', completedAt: now })
        .where(and(inArray(deviceCommands.id, oldCommands), eq(deviceCommands.status, 'queued')))
    if (rollout.targetKind === 'all') return
    if (rollout.targetKind === 'device') {
      await tx
        .update(rollouts)
        .set({ targetDeviceId: newDeviceId, updatedAt: now })
        .where(eq(rollouts.id, rollout.id))
    }
    await tx
      .insert(rolloutTargets)
      .values({
        tenantId: rollout.tenantId,
        rolloutId: rollout.id,
        deviceId: newDeviceId,
        batch: rollout.currentBatch,
        status: 'pending',
      })
      .onConflictDoNothing()
    await this.#reopenCompletedRollout(tx, rollout.id)
  }

  /** 推进一次下发：派发本批未发的设备；本批全部完结后按失败率进入下一批、暂停或完成。幂等，可随时调用。 */
  async advance(tenantId: string, rolloutId: string): Promise<void> {
    // 第一次进入 running 时先发「有新内容正在更新」，再派指令；后批设备也在这一刻收到
    await this.notifyRolloutStart(tenantId, rolloutId).catch((error: unknown) =>
      this.#log.warn({ err: error, rolloutId }, '下发开始提示发送失败'),
    )
    const toDispatch = await withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx.select().from(rollouts).where(eq(rollouts.id, rolloutId)).for('update')
      if (row?.status !== 'running') return []
      const targets = await tx
        .select({
          id: rolloutTargets.id,
          deviceId: rolloutTargets.deviceId,
          batch: rolloutTargets.batch,
          status: rolloutTargets.status,
          errorCode: rolloutTargets.errorCode,
          attempts: rolloutTargets.attempts,
          retryCount: rolloutTargets.retryCount,
          updatedAt: rolloutTargets.updatedAt,
        })
        .from(rolloutTargets)
        .where(eq(rolloutTargets.rolloutId, row.id))
      let batch = row.currentBatch
      const events: OutboxEvent[] = []
      for (;;) {
        const current = targets.filter((t) => t.batch === batch && t.status !== 'superseded')
        const pendingAll = current.filter((t) => t.status === 'pending')
        // 自动重发退避未到的先不派（H4）：整批只有待重发的目标时本批仍算未完结，
        // 等 tick 到点再推进，不提前结批、也不提前判失败。退避按失败链重发次数算（I1）。
        const pending = pendingAll.filter(
          (t) =>
            t.errorCode !== AUTO_RESEND_CODE ||
            t.updatedAt.getTime() + resendBackoffMs(t.retryCount) <= this.#now().getTime(),
        )
        if (pendingAll.length > 0 && pending.length === 0) return []
        if (pending.length > 0) {
          if (batch !== row.currentBatch)
            await tx.update(rollouts).set({ currentBatch: batch }).where(eq(rollouts.id, row.id))
          return pending.map((t) => ({
            targetId: t.id,
            deviceId: t.deviceId,
            rollout: { ...row, currentBatch: batch },
          }))
        }
        const open = current.some((t) => !FINAL_TARGET.includes(t.status as RolloutTargetStatus))
        if (open) return []
        const counted = current.filter((t) => t.status === 'active' || t.status === 'failed')
        const failed = counted.filter((t) => t.status === 'failed').length
        const more = targets.some((t) => t.batch > batch && t.status !== 'superseded')
        if (more && counted.length > 0 && (failed * 100) / counted.length > row.failureThreshold) {
          const [paused] = await tx
            .update(rollouts)
            .set({
              status: 'paused',
              currentBatch: batch,
              pausedReason: `第 ${batch + 1} 批 ${counted.length} 台里有 ${failed} 台失败（${Math.round((failed * 100) / counted.length)}%），超过 ${row.failureThreshold}% 的阈值，已自动暂停`,
            })
            .where(eq(rollouts.id, row.id))
            .returning()
          if (paused) events.push(this.#rolloutEvent(paused, null, null, null))
          await appendToOutbox(tx, events)
          return []
        }
        if (more) {
          batch += 1
          continue
        }
        const [done] = await tx
          .update(rollouts)
          .set({ status: 'completed', currentBatch: batch, completedAt: this.#now() })
          .where(eq(rollouts.id, row.id))
          .returning()
        if (done) await appendToOutbox(tx, [this.#rolloutEvent(done, null, null, null)])
        return []
      }
    })
    for (const item of toDispatch)
      await this.#dispatch(tenantId, item.rollout, item.targetId, item.deviceId)
  }

  /**
   * 已派出的目标迟迟没有回执 → 重投同一条指令。
   *
   * 网关/长连接这一跳是「尽力送达」：api 把指令 publish 到节点频道就算成功，帧没送到终端时
   * 后台不会收到任何回执，旧实现只等终端自己重连对账，设备一直在线就会永远停在「有新内容正在更新」。
   * 这里按状态间隔重投（终端按指令 ID 去重，重投不会重复执行）：
   * - queued：已送进网关却迟迟没收到 received 回执，隔 staleDeliveryMs 再发；
   * - downloading / verifying / switching：进度长时间不动，隔 90–120 秒再发；
   * - waiting_idle：终端在等空闲，5 分钟没变化才重发；
   * - 离线未送达（deliveredAt 为空）不在这里重投，上线对账会补发，避免对离线设备空转。
   */
  async #redeliverStale(tenantId: string, now: Date): Promise<void> {
    const base = this.#staleDeliveryMs
    const staleMs = (status: string) =>
      status === 'waiting_idle'
        ? 300_000
        : status === 'downloading'
          ? 90_000
          : status === 'verifying' || status === 'switching'
            ? 120_000
            : base
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ target: rolloutTargets, command: deviceCommands })
        .from(rolloutTargets)
        .innerJoin(rollouts, eq(rollouts.id, rolloutTargets.rolloutId))
        .innerJoin(deviceCommands, eq(deviceCommands.id, rolloutTargets.commandId))
        .where(
          and(
            eq(rollouts.status, 'running'),
            inArray(rolloutTargets.status, [...ROLLOUT_IN_FLIGHT]),
            lt(rolloutTargets.updatedAt, new Date(now.getTime() - base)),
          ),
        )
        .limit(100),
    )
    for (const { target, command } of rows) {
      const status = target.status as RolloutTargetStatus
      if (now.getTime() - target.updatedAt.getTime() < staleMs(status)) continue
      if (command.expiresAt <= now) {
        await this.#finishTarget(tenantId, target.id, 'failed', {
          errorCode: 'EXPIRED',
          errorMessage: '设备长时间没有响应，指令已过期',
        })
        continue
      }
      // 离线未送达：上线对账会补发，不在这里空转
      if (status === 'queued' && !target.deliveredAt) continue
      if (status === 'queued' && !target.notifiedAt && target.attempts >= MAX_DELIVERY_ATTEMPTS) {
        await this.#finishTarget(tenantId, target.id, 'failed', {
          errorCode: 'NOT_DELIVERED',
          errorMessage: `指令送进网关 ${target.attempts} 次都没有收到终端回执，请检查终端网络后重试`,
        })
        continue
      }
      await this.#fleet.dispatch(tenantId, command).catch(() => null)
      await withTenant(this.#db, tenantId, (tx) =>
        tx
          .update(rolloutTargets)
          .set({
            deliveredAt: sql`coalesce(${rolloutTargets.deliveredAt}, ${now})`,
            updatedAt: now,
            ...(status === 'queued' ? { attempts: sql`${rolloutTargets.attempts} + 1` } : {}),
          })
          .where(
            and(
              eq(rolloutTargets.id, target.id),
              inArray(rolloutTargets.status, [...ROLLOUT_IN_FLIGHT]),
            ),
          ),
      )
      this.#log.info(
        { rolloutId: target.rolloutId, targetId: target.id, status, commandId: command.id },
        '指令长时间没有回执，已重投',
      )
    }
  }

  /** 按某次下发给某台设备生成 updateContent 参数（签名下载地址绑定这台设备）；缺完整包时为 null */
  async #paramsFor(
    tenantId: string,
    rollout: RolloutRow,
    deviceId: string,
    expiresAt: Date,
  ): Promise<{ release: ReleaseRow; params: UpdateContentParams } | null> {
    const [release] = await withTenant(this.#db, tenantId, async (tx) => {
      const [release] = await tx.select().from(releases).where(eq(releases.id, rollout.releaseId))
      return [release as ReleaseRow]
    })
    if (!release?.contentHash) return null
    // 设备层（内容包 v1.1）：按此刻的绑定选设备位，终端据此读 devices/<slotId>.json；
    // 同时读本机内容版本，给 updateContent.notice 算这台设备实际要下多少（差分还是整包）
    const deviceRow = await withTenant(this.#db, tenantId, async (tx) => {
      const [d] = await tx
        .select({ slotId: devices.slotId, contentVersion: devices.contentVersion })
        .from(devices)
        .where(eq(devices.id, deviceId))
      return d
    })
    const slotId = deviceRow?.slotId ?? null
    const currentHash = currentContentHash(deviceRow?.contentVersion)
    // 改位后挂了设备层覆盖时，期望哈希是覆盖目标的哈希（终端下覆盖差分即更新）。
    // 先过覆盖口（缺失/过期会在里面补建，H1），再读产物行——补建刚切过差分行指针，
    // 先读行再补建会把旧代的大小/哈希配给新代链接（H3 的配对必须同代）。
    const overlay = await this.#layerOverlay(tenantId, release, deviceId)
    const artifacts = await withTenant(this.#db, tenantId, async (tx) =>
      tx.select().from(releaseArtifacts).where(eq(releaseArtifacts.releaseId, rollout.releaseId)),
    )
    const full = artifacts.find((a) => a.kind === 'full' && !a.baseReleaseId)
    if (!full) return null
    const baseHashes = await withTenant(this.#db, tenantId, async (tx) => {
      const ids = artifacts.map((a) => a.baseReleaseId).filter((x): x is string => !!x)
      if (!ids.length) return new Map<string, string>()
      const rows = await tx
        .select({ id: releases.id, hash: releases.contentHash })
        .from(releases)
        .where(inArray(releases.id, ids))
      return new Map(rows.map((r) => [r.id, r.hash ?? '']))
    })
    // 有覆盖时整包回退必须给「合并整包」（清单已是覆盖目标），否则终端不在版本基线上
    // （已在上一次覆盖哈希上、或新激活还没机会走差分）装完版本整包必然 HASH_MISMATCH（F2）。
    // 合并整包借覆盖差分产物的签名链接以变体 v=full 给出（见 downloads.ts 的说明）。
    const fullRef =
      overlay?.full != null
        ? {
            // 下载链接绑定这一代（H3）：终端分段下载期间又改位，本次仍按本代读完，
            // 不会前半旧坐标、后半新坐标拼出一个校验不过的包
            url: this.#downloads.url(
              tenantId,
              overlay.artifactId,
              deviceId,
              expiresAt,
              'full',
              layerOverlayGen(overlay.targetHash),
            ),
            size: overlay.full.size,
            sha256: overlay.full.sha256,
          }
        : {
            url: this.#downloads.url(tenantId, full.id, deviceId, expiresAt),
            size: full.size,
            sha256: full.sha256,
          }
    // 有覆盖时只给覆盖自差分：普通版本的差分目标是「版本自身哈希」，不是覆盖目标；
    // 终端当前内容若刚好是普通差分的基线，会优先选它，装完报 HASH_MISMATCH（N1/F2 补洞）。
    // 不在覆盖基线上的终端走合并整包（fullRef 已指向覆盖目标）。
    const deltas = overlay
      ? artifacts.filter((a) => a.kind === 'delta' && a.id === overlay.artifactId)
      : artifacts.filter(
          (a) => a.kind === 'delta' && a.baseReleaseId && baseHashes.get(a.baseReleaseId),
        )
    const params: UpdateContentParams = {
      releaseId: release.id,
      rolloutId: rollout.id,
      releaseSeq: release.seq,
      contentHash: overlay?.targetHash ?? release.contentHash,
      full: fullRef,
      deltas: deltas.map((a) => ({
        url: this.#downloads.url(
          tenantId,
          a.id,
          deviceId,
          expiresAt,
          undefined,
          // 覆盖自差分同样绑定代号（H3）：行指针切走后按代取旧差分本体
          overlay && a.id === overlay.artifactId ? layerOverlayGen(overlay.targetHash) : undefined,
        ),
        size: a.size,
        sha256: a.sha256,
        baseContentHash: baseHashes.get(a.baseReleaseId as string) as string,
      })),
      switchWhen: rollout.switchWhen as 'immediate' | 'idle',
      maxBytesPerSecond: rollout.maxBytesPerSecond,
      slotId,
      // B3-5：新 App 收到指令立刻显示「有新内容正在更新」，不必等下载进度页。
      // 改位触发的设备层覆盖只是小差分，默认 quiet（只在维护页显示），不打扰游客。
      notice: {
        kind: overlay ? 'device_layer' : noticeKindOf(release.autoRollout),
        versionLabel: contentVersionLabel(release.seq),
        estimatedBytes: 0,
        title: NOTICE_TITLE,
        quiet: overlay != null,
      },
    }
    // 差分里带这台设备当前基线的就用差分大小，否则按整包（覆盖时 fullRef 已是合并整包）
    params.notice = {
      ...(params.notice as NonNullable<typeof params.notice>),
      estimatedBytes: estimatedBytesFor(params, currentHash),
    }
    return { release, params }
  }

  // ── 设备层覆盖（R2）：改位不重发版，也让受影响设备的「您在这里」更新 ──

  readonly #overlayCache = new Map<
    string,
    {
      sha256: string
      targetHash: string
      paths: ReadonlySet<string>
      /** 合并整包元信息（侧车与差分同代才有效）；缺失/对不上代时为 null，整包回退降级用版本整包 */
      full: { size: number; sha256: string } | null
    }
  >()

  /**
   * 本设备在本版本上的设备层覆盖（自差分）：发布后设备位的位置/朝向变了，
   * refreshDeviceLayers 把新设备层做成「以本版本为基线、只换设备层文件」的差分挂在版本上，
   * 本设备的期望哈希随之变成覆盖目标的哈希——终端只下这一份小差分就能更新
   * devices/<设备位>.json，不必重发整版。没有覆盖、或覆盖不含本设备位的层时返回 null。
   * 同时带出合并整包的元信息（full）：终端不在差分基线上时靠它整包收敛（F2）。
   */
  async #layerOverlay(
    tenantId: string,
    release: ReleaseRow,
    deviceId: string,
  ): Promise<{
    targetHash: string
    artifactId: string
    full: { size: number; sha256: string } | null
  } | null> {
    // 读期望前先补建（H1）：发布后改位、下发前覆盖被跳过/清掉的版本，在这里按当前
    // 设备层补齐——建下发（普通/回滚/排程）、对账、回执判收敛都经这一口，期望哈希
    // 永远是含当前坐标的合并目标，不会再把旧坐标的版本哈希当期望发出去。
    let rebuilt = false
    let reconcileScheduled = false
    try {
      rebuilt = await this.#ensureLayerOverlay(tenantId, release)
    } catch (error) {
      this.#log.warn({ err: error, releaseId: release.id }, '设备层覆盖补建失败')
    }
    let overlay = await this.#peekLayerOverlay(tenantId, release, deviceId)
    if (overlay) {
      if (rebuilt) {
        this.#reconcileAfterOverlayRebuild(tenantId, release.projectId)
        reconcileScheduled = true
      }
      return overlay
    }
    // 覆盖里没有本机层，绝大多数是正常情况：本机层与版本一致（没挪过位），或版本根本
    // 没有覆盖——期望就是版本自身哈希，直接回 null，不再现算（R1）。
    // 只有一种要现算：上面补建用的设备层缓存（3 秒）是在本设备位出现/本机绑定之前算的，
    // 里面根本没有这台的层（P3：刚建位、刚激活就下发）。用缓存条目本身判断，不额外读整包。
    // 只对在役设备现算：退役/已删设备的历史 slot_id 可能指向已退役的位（不出层），
    // 后台翻看它们的详情不该每次都整包现算。
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ slotId: devices.slotId })
        .from(devices)
        .where(
          and(eq(devices.id, deviceId), eq(devices.lifecycle, 'active'), isNull(devices.deletedAt)),
        ),
    )
    if (!row?.slotId) return null
    if (!this.#freshLayersMissing(tenantId, release.projectId, release.id, row.slotId, deviceId))
      return null
    try {
      rebuilt = (await this.#ensureLayerOverlay(tenantId, release, true)) || rebuilt
    } catch (error) {
      this.#log.warn({ err: error, releaseId: release.id }, '设备层覆盖强制补建失败')
      return null
    }
    overlay = await this.#peekLayerOverlay(tenantId, release, deviceId)
    if (rebuilt && !reconcileScheduled)
      this.#reconcileAfterOverlayRebuild(tenantId, release.projectId)
    return overlay
  }

  /**
   * 设备层缓存是否缺这台设备（R1）：没有缓存条目、条目里没有这个设备位的层、或这个位的层
   * 还没记上这台设备（缓存算在绑定之前）。只读内存，不查库、不读对象存储。
   */
  #freshLayersMissing(
    tenantId: string,
    projectId: string,
    releaseId: string,
    slotId: string,
    deviceId: string,
  ) {
    const hit = this.#freshLayersCache.get(`${tenantId}:${projectId}:${releaseId}`)
    if (!hit?.fresh.has(deviceLayerPath(slotId))) return true
    const layer = hit.freshLayers?.find((l) => l.slotId === slotId)
    return !layer?.deviceIds.includes(deviceId)
  }

  /** 覆盖因本机期望变化而重建后，后台读/对账路径也要把其他受影响设备重下（P2 兜底），锁外推进 */
  #reconcileAfterOverlayRebuild(tenantId: string, projectId: string): void {
    setTimeout(() => {
      void (async () => {
        try {
          const rearmed = await this.#reconcileLayerCommands(tenantId, projectId)
          for (const rolloutId of rearmed) await this.advance(tenantId, rolloutId)
        } catch (error) {
          this.#log.warn({ err: error, projectId }, '覆盖重建后对账失败')
        }
      })()
    }, 0)
  }

  /**
   * 补建单个版本的设备层覆盖：现算目标与已存覆盖不一致（缺失、或目标哈希对不上）
   * 才重建；一致什么都不做。与改位刷新共用项目锁串行（H6）。
   */
  async #ensureLayerOverlay(
    tenantId: string,
    release: ReleaseRow,
    forceFresh = false,
  ): Promise<boolean> {
    if (!this.#key || !release.contentHash || !release.manifest) return false
    // 版本包里可能没有 devices/（发布时还没有设备位）：新建设备位后仍要按现算设备层
    // 补建覆盖，不能因为基线没有设备层就直接返回（N2）。
    return await this.#serialized(`overlay:${tenantId}:${release.projectId}`, async () => {
      // forceFresh：新设备位刚建、缓存可能还是不含它的那版，必须现算（P3）。
      const collected = await this.#collectFreshLayers(
        tenantId,
        release.projectId,
        release,
        !forceFresh,
      )
      if (!collected) return false
      const { fresh, freshLayers } = collected
      const { target } = this.#overlayTarget(release, fresh, freshLayers)
      const [existing] = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ storageKey: releaseArtifacts.storageKey })
          .from(releaseArtifacts)
          .where(
            and(
              eq(releaseArtifacts.releaseId, release.id),
              eq(releaseArtifacts.baseReleaseId, release.id),
              eq(releaseArtifacts.kind, 'delta'),
            ),
          ),
      )
      if (existing) {
        const generation = await this.#overlayGeneration(existing.storageKey)
        if (generation?.targetHash === target.contentHash) return false
      } else if (target.contentHash === release.contentHash) {
        return false // 设备层与版本一致且从没挂过覆盖：期望就是版本本身
      }
      await this.#rebuildLayerOverlay(tenantId, release, fresh, freshLayers)
      return true
    })
  }

  /** 只读已存覆盖（不触发补建）：改位刷新刚重建完、对账在途指令时用 */
  async #peekLayerOverlay(
    tenantId: string,
    release: ReleaseRow,
    deviceId: string,
  ): Promise<{
    targetHash: string
    artifactId: string
    full: { size: number; sha256: string } | null
  } | null> {
    if (!release.contentHash) return null
    const slotId = await withTenant(this.#db, tenantId, async (tx) => {
      const [d] = await tx
        .select({ slotId: devices.slotId })
        .from(devices)
        .where(eq(devices.id, deviceId))
      return d?.slotId ?? null
    })
    if (!slotId) return null
    const [artifact] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(releaseArtifacts)
        .where(
          and(
            eq(releaseArtifacts.releaseId, release.id),
            eq(releaseArtifacts.baseReleaseId, release.id),
            eq(releaseArtifacts.kind, 'delta'),
          ),
        ),
    )
    if (!artifact) return null
    let parsed = this.#overlayCache.get(artifact.id)
    if (!parsed || parsed.sha256 !== artifact.sha256) {
      try {
        const stored = await this.#storage.get(artifact.storageKey)
        if (!stored) return null
        const entry = readZip(Buffer.from(stored.body)).find((e) => e.path === 'delta.json')
        if (!entry) return null
        const delta = JSON.parse(new TextDecoder().decode(entry.data)) as {
          targetContentHash: string
          added: { path: string }[]
        }
        // 合并整包侧车：按差分的目标哈希推出代号取同代侧车，再按目标哈希对一次代——
        // 对不上（旧数据、构建失败降级）就不用它，整包回退退回版本整包（不给错包）
        let full: { size: number; sha256: string } | null = null
        try {
          const metaStored = await this.#storage.get(
            layerOverlayFullMetaKey(tenantId, release.id, layerOverlayGen(delta.targetContentHash)),
          )
          if (metaStored) {
            const meta = JSON.parse(new TextDecoder().decode(metaStored.body)) as {
              targetContentHash: string
              size: number
              sha256: string
            }
            if (meta.targetContentHash === delta.targetContentHash)
              full = { size: meta.size, sha256: meta.sha256 }
          }
        } catch {
          full = null
        }
        parsed = {
          sha256: artifact.sha256,
          targetHash: delta.targetContentHash,
          paths: new Set(delta.added.map((f) => f.path)),
          full,
        }
        if (this.#overlayCache.size > 64) this.#overlayCache.clear()
        this.#overlayCache.set(artifact.id, parsed)
      } catch {
        return null
      }
    }
    return parsed.paths.has(deviceLayerPath(slotId))
      ? { targetHash: parsed.targetHash, artifactId: artifact.id, full: parsed.full }
      : null
  }

  /**
   * 现算项目全部设备层（发布管线同款收集）；短缓存供一次下发的批量派发共用。
   * release 给出时，路线只用该版本包里已发布的 routes.json / pois.json（B3-3 C）；
   * 读不到版本包时返回 null（调用方跳过该版本的覆盖重建，绝不用草稿数据顶替）。
   */
  async #collectFreshLayers(
    tenantId: string,
    projectId: string,
    release: ReleaseRow | null = null,
    useCache = true,
  ) {
    const cacheKey = `${tenantId}:${projectId}:${release?.id ?? 'live'}`
    const hit = this.#freshLayersCache.get(cacheKey)
    if (useCache && hit && this.#now().getTime() - hit.at < 3_000) return hit
    const routeSource = release ? await this.#publishedRouteSource(tenantId, release) : null
    if (release && !routeSource) return null
    const client = await this.#db.$client.connect()
    try {
      await client.query('begin')
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
      const terminal = await loadPublishedTerminal(client, projectId)
      const pkg = await collectPackage(client, this.#storage, {
        terminal,
        projectId,
        privateKey: this.#key as KeyObject,
        releaseSeq: 0,
        labelPrinted: 'all',
        deviceLayers: true,
        ...(routeSource ? { routeSource } : {}),
        generatedAt: this.#now().toISOString(),
        rasterizeIcon: rasterizePoiIcon,
      })
      await client.query('commit')
      const entry = {
        at: this.#now().getTime(),
        fresh: new Map(
          pkg.entries
            .filter((e) => e.path.startsWith('devices/'))
            .map((e) => [e.path, e.data] as const),
        ),
        freshLayers: pkg.manifest.deviceLayers,
      }
      this.#freshLayersCache.set(cacheKey, entry)
      return entry
    } catch (error) {
      await client.query('rollback').catch(() => {})
      throw error
    } finally {
      client.release()
    }
  }

  /** 从版本整包里读已发布的 routes.json / pois.json（按版本缓存，LRU 3） */
  async #publishedRouteSource(
    tenantId: string,
    release: ReleaseRow,
  ): Promise<{
    routes: PackageRoutes
    pois: { id: string; spaceId: string; x: number; y: number }[]
  } | null> {
    const cached = this.#routeSourceCache.get(release.id)
    if (cached) {
      // 命中即挪到队尾（Map 的插入顺序当 LRU）
      this.#routeSourceCache.delete(release.id)
      this.#routeSourceCache.set(release.id, cached)
      return cached
    }
    try {
      const [full] = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ storageKey: releaseArtifacts.storageKey, size: releaseArtifacts.size })
          .from(releaseArtifacts)
          .where(
            and(
              eq(releaseArtifacts.releaseId, release.id),
              eq(releaseArtifacts.kind, 'full'),
              isNull(releaseArtifacts.baseReleaseId),
            ),
          ),
      )
      if (!full) return null
      const routes = await this.#readZipJson<PackageRoutes>(
        full.storageKey,
        full.size,
        'routes.json',
      )
      const pois = await this.#readZipJson<{ pois: PackagePoi[] }>(
        full.storageKey,
        full.size,
        'pois.json',
      )
      if (!routes || !pois?.pois) return null
      const source = {
        routes,
        pois: pois.pois.flatMap((p) =>
          p.spaceId && typeof p.x === 'number' && typeof p.y === 'number'
            ? [{ id: p.id, spaceId: p.spaceId, x: p.x, y: p.y }]
            : [],
        ),
      }
      this.#routeSourceCache.set(release.id, source)
      while (this.#routeSourceCache.size > 3) {
        const oldest = this.#routeSourceCache.keys().next().value
        if (oldest === undefined) break
        this.#routeSourceCache.delete(oldest)
      }
      return source
    } catch (error) {
      this.#log.warn({ err: error, releaseId: release.id }, '读版本包路网失败')
      return null
    }
  }

  /** 按段读版本包里的一个 JSON 文件（不整包进内存） */
  async #readZipJson<T>(key: string, size: number, path: string): Promise<T | null> {
    const directory = await this.#zipDirectory(key, size)
    const entry = directory.get(path)
    if (!entry) return null
    const parts: Buffer[] = []
    for await (const chunk of this.#zipEntryChunks(key, entry.dataOffset, entry.size))
      parts.push(chunk)
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as T
  }

  /**
   * 设备位位置/朝向保存后由 fleet 的改位钩子调用：现算项目全部设备层，再逐个 ready
   * 版本重建/清除设备层覆盖；最后把因改位而过期的在途指令在服务端直接作废重下（H4）。
   * 失败只记日志——改位本身已落库，覆盖缺口由下发时补建（H1）兜底。
   * 同项目的刷新与补建串行（H6），不交错写同一批覆盖对象。
   */
  async refreshDeviceLayers(tenantId: string, projectId: string): Promise<void> {
    if (!this.#key) return
    const rearmed = await this.#serialized(`overlay:${tenantId}:${projectId}`, async () => {
      try {
        // B3-3 C：现算缓存按版本分开；这次刷新只重算「在用」版本，其余版本的旧条目
        // （按旧坐标算的）必须丢掉，否则回滚 / 补建时读到的是上一次的坐标。
        for (const key of this.#freshLayersCache.keys())
          if (key.startsWith(`${tenantId}:${projectId}:`)) this.#freshLayersCache.delete(key)
        const ready = await withTenant(this.#db, tenantId, (tx) =>
          tx
            .select()
            .from(releases)
            .where(and(eq(releases.projectId, projectId), eq(releases.status, 'ready'))),
        )
        // 「在用」只算两类（H2）：还有未完结下发目标指向的版本；有设备当前装着的版本
        // （最新目标已生效，或心跳自报的版本序号就是它）。走完的目标不算——设备换版后
        // 旧版还按「目标未取消」留着，每次改位重建 7~9 个版本正是这么攒出来的。
        // 三路都只认在役设备：已删除/已退役设备的目标与自报版本不算数（退役机不会再装）。
        const inUse = await withTenant(this.#db, tenantId, async (tx) => {
          const result = await tx.execute(sql`
            select distinct release_id from (
              select r.release_id as release_id
                from rollout_targets t
                join rollouts r on r.id = t.rollout_id
                join devices d on d.id = t.device_id
                 and d.lifecycle = 'active' and d.deleted_at is null
               where r.project_id = ${projectId}
                 and t.status in ('pending', 'queued', 'downloading', 'verifying', 'waiting_idle', 'switching')
              union
              select r.release_id as release_id
                from (
                  select distinct on (t.device_id) t.status as target_status, t.rollout_id
                    from rollout_targets t
                    join rollouts r on r.id = t.rollout_id
                    join devices d on d.id = t.device_id
                     and d.lifecycle = 'active' and d.deleted_at is null
                   where r.project_id = ${projectId}
                     and t.status not in ('cancelled', 'superseded')
                   order by t.device_id, r.created_at desc
                ) latest
                join rollouts r on r.id = latest.rollout_id
               where latest.target_status = 'active'
              union
              select rel.id as release_id
                from devices d
                join releases rel
                  on rel.project_id = d.project_id
                 and rel.seq = substring(d.content_version from '^v([0-9]+) ')::int
               where d.project_id = ${projectId}
                 and d.deleted_at is null
                 and d.lifecycle = 'active'
                 and d.content_version is not null
            ) in_use`)
          const rows = (result as unknown as { rows: Array<{ release_id: string }> }).rows
          return new Set(rows.map((r) => r.release_id))
        })
        for (const release of ready) {
          await this.#sweepOverlayGenerations(tenantId, release.id).catch((error) => {
            this.#log.warn({ err: error, releaseId: release.id }, '设备层覆盖旧代回收失败')
          })
          if (!inUse.has(release.id)) {
            try {
              await this.#clearLayerOverlay(tenantId, release.id)
            } catch (error) {
              this.#log.warn({ err: error, releaseId: release.id }, '设备层覆盖清理失败')
            }
            continue
          }
          if (!release.manifest || !release.contentHash) continue
          try {
            // B3-3 C：这个版本的设备层只用它自己包里已发布的路网 / 点位算（读不到就跳过该版本）
            const collected = await this.#collectFreshLayers(tenantId, projectId, release, false)
            if (!collected) continue
            await this.#rebuildLayerOverlay(
              tenantId,
              release,
              collected.fresh,
              collected.freshLayers,
            )
          } catch (error) {
            this.#log.warn({ err: error, releaseId: release.id }, '设备层覆盖重建失败')
          }
        }
        return await this.#reconcileLayerCommands(tenantId, projectId)
      } catch (error) {
        this.#log.warn({ err: error, projectId }, '设备层刷新失败')
        return []
      }
    })
    // 作废重下在锁外推进：advance 派发时会经补建口再核一次期望（H1），不与刷新抢锁
    for (const rolloutId of rearmed) await this.advance(tenantId, rolloutId)
  }

  /**
   * 改位后服务端直接对账在途指令（H4）：本项目进行中的 updateContent 指令，参数哈希
   * 与现算期望（刚重建完的覆盖）不一致的——作废旧指令、目标回 pending 待重下，
   * 不等终端下次来查 /content。下载中的终端不会来查，旧指令不作废就会把旧坐标装到底。
   * 返回被回滚到 pending 的下发 id 列表，由调用方在锁外 advance 推进重下。
   */
  async #reconcileLayerCommands(tenantId: string, projectId: string): Promise<string[]> {
    // 与 #latestTarget 完全同口径（N-a）：每台在役设备取最近一次 running/paused/completed
    // 下发上、非 cancelled/superseded 的那条目标——先取「最新」，再看它是不是在途/已生效。
    // 最新那条是 failed（或还在 pending 排队）就整台跳过，不会退回更早下发单上的 active
    // 目标重下旧版本（迟到成功回执复活目标的窗口里，设备可能其实已在新版本上）。
    const rows = await withTenant(this.#db, tenantId, async (tx) => {
      const result = await tx.execute(sql`
        select distinct on (t.device_id) t.id as target_id, t.status as status
          from rollout_targets t
          join rollouts r on r.id = t.rollout_id
          join devices d on d.id = t.device_id
           and d.lifecycle = 'active' and d.deleted_at is null
         where r.project_id = ${projectId}
           and r.status in ('running', 'paused', 'completed')
           and t.status not in ('cancelled', 'superseded')
         order by t.device_id, r.created_at desc, r.id desc`)
      const latest = (result as unknown as { rows: Array<{ target_id: string; status: string }> })
        .rows
      const ids = latest
        .filter((row) =>
          [...ROLLOUT_IN_FLIGHT, 'active'].includes(row.status as RolloutTargetStatus),
        )
        .map((row) => row.target_id)
      if (ids.length === 0) return []
      return tx
        .select({ target: rolloutTargets, rollout: rollouts })
        .from(rolloutTargets)
        .innerJoin(rollouts, eq(rollouts.id, rolloutTargets.rolloutId))
        .where(inArray(rolloutTargets.id, ids))
        .orderBy(desc(rollouts.createdAt), desc(rollouts.id))
    })
    // release/command 批量取，避免按目标逐条查（N+1）
    const releaseIds = [...new Set(rows.map((row) => row.rollout.releaseId))]
    const commandIds = rows
      .map((row) => row.target.commandId)
      .filter((id): id is string => id !== null)
    // 同一事务连接上顺序查：并发 query 会触发 pg 的「同一连接上重叠查询」弃用告警
    const [releaseRows, commandRows] = await withTenant(this.#db, tenantId, async (tx) => {
      const releaseRows = releaseIds.length
        ? await tx.select().from(releases).where(inArray(releases.id, releaseIds))
        : []
      const commandRows = commandIds.length
        ? await tx.select().from(deviceCommands).where(inArray(deviceCommands.id, commandIds))
        : []
      return [releaseRows, commandRows] as const
    })
    const releaseById = new Map(releaseRows.map((row) => [row.id, row]))
    const commandById = new Map(commandRows.map((row) => [row.id, row]))
    const rearmed: string[] = []
    for (const { target, rollout } of rows) {
      if (!target.commandId) continue
      try {
        const release = releaseById.get(rollout.releaseId)
        if (!release?.contentHash) continue
        const overlay = await this.#peekLayerOverlay(tenantId, release, target.deviceId)
        const desiredHash = overlay?.targetHash ?? release.contentHash
        const command = commandById.get(target.commandId)
        if (command?.kind !== 'updateContent') continue
        const wasActive = target.status === 'active'
        const commandOpen = ['queued', 'delivered', 'acknowledged'].includes(command.status)
        // 在途目标按旧参数发出去的要作废重下；已生效目标只在命令确实成功过时重下（N1），
        // 否则交给在途分支按原状态处理。
        if (!commandOpen && !(wasActive && command.status === 'succeeded')) continue
        const params = command.params as UpdateContentParams | null
        if (typeof params?.contentHash !== 'string' || params.contentHash === desiredHash) continue
        const cancelled = await withTenant(this.#db, tenantId, async (tx) => {
          const [t] = await tx
            .update(rolloutTargets)
            .set({
              status: 'pending',
              progress: 0,
              errorCode: null,
              errorMessage: null,
              // 改位作废重下是新目标的新链，不是失败重发（I1）：失败链计数清零
              retryCount: 0,
              finishedAt: null,
              updatedAt: this.#now(),
            })
            // 乐观锁同时比状态与指令号（N-b）：锁外对账拿的可能是旧快照 queued(A)，
            // 而目标此时已被别的路径重派成 queued(B)——只比状态会命中 B 却作废 A，
            // 接着再派一条 C，B 成了没人管的孤儿指令。
            .where(
              and(
                eq(rolloutTargets.id, target.id),
                eq(rolloutTargets.status, target.status as RolloutTargetStatus),
                eq(rolloutTargets.commandId, target.commandId as string),
              ),
            )
            .returning({ id: rolloutTargets.id })
          if (!t) return false
          await tx
            .update(deviceCommands)
            .set({ status: 'cancelled', completedAt: this.#now() })
            .where(
              and(
                eq(deviceCommands.id, command.id),
                inArray(deviceCommands.status, ['queued', 'delivered', 'acknowledged']),
              ),
            )
          // 单台下发派完即 completed：目标被退回 pending 后，把下发单翻回 running，
          // 锁外 advance 才肯重新派发（目标生效后 ack 链会再把它推进到 completed）
          await this.#reopenCompletedRollout(tx, rollout.id)
          return true
        })
        if (cancelled) rearmed.push(rollout.id)
      } catch (error) {
        this.#log.warn({ err: error, targetId: target.id }, '改位后指令对账失败')
      }
    }
    return rearmed
  }

  /** 覆盖代际登记：读（不存在返回空登记） */
  async #readOverlayIndex(
    tenantId: string,
    releaseId: string,
  ): Promise<import('./downloads.js').LayerOverlayIndex> {
    try {
      const stored = await this.#storage.get(layerOverlayIndexKey(tenantId, releaseId))
      if (!stored) return { current: null, generations: {} }
      const parsed = JSON.parse(new TextDecoder().decode(stored.body)) as {
        current?: string | null
        generations?: Record<string, import('./downloads.js').LayerOverlayGeneration>
      }
      return { current: parsed.current ?? null, generations: parsed.generations ?? {} }
    } catch {
      return { current: null, generations: {} }
    }
  }

  async #writeOverlayIndex(
    tenantId: string,
    releaseId: string,
    index: import('./downloads.js').LayerOverlayIndex,
  ): Promise<void> {
    await this.#storage.put(
      layerOverlayIndexKey(tenantId, releaseId),
      Buffer.from(`${JSON.stringify(index)}\n`),
      { contentType: 'application/json' },
    )
  }

  /** 未完结指令（已创建未完结）的参数里是否还引用着这一代（按代下载链接带 g=代号） */
  async #generationReferenced(tenantId: string, artifactId: string, gen: string) {
    const rows = await withTenant(this.#db, tenantId, async (tx) => {
      const result = await tx.execute(sql`
        select count(*)::int as n from device_commands
         where kind = 'updateContent'
           and status in ('queued', 'delivered', 'acknowledged')
           and params::text like ${`%${artifactId}%`}
           and params::text like ${`%g=${gen}%`}`)
      return (result as unknown as { rows: Array<{ n: number }> }).rows
    })
    return (rows[0]?.n ?? 0) > 0
  }

  /**
   * 回收已过保留期、且没有未完结指令引用的旧代三件（H3）：当前代不动；
   * 还在宽限内或仍被引用的留着，下一轮再看。
   */
  async #sweepOverlayGenerations(tenantId: string, releaseId: string): Promise<void> {
    const index = await this.#readOverlayIndex(tenantId, releaseId)
    const gens = Object.entries(index.generations)
    if (gens.length === 0) return
    const [artifact] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ id: releaseArtifacts.id })
        .from(releaseArtifacts)
        .where(
          and(
            eq(releaseArtifacts.releaseId, releaseId),
            eq(releaseArtifacts.baseReleaseId, releaseId),
            eq(releaseArtifacts.kind, 'delta'),
          ),
        ),
    )
    const now = this.#now().getTime()
    let dirty = false
    for (const [gen, entry] of gens) {
      if (gen === index.current) continue
      if (!entry.retainUntil || Date.parse(entry.retainUntil) > now) continue
      if (artifact && (await this.#generationReferenced(tenantId, artifact.id, gen))) continue
      await this.#storage.delete(layerOverlayKey(tenantId, releaseId, gen)).catch(() => undefined)
      await this.#storage
        .delete(layerOverlayFullKey(tenantId, releaseId, gen))
        .catch(() => undefined)
      await this.#storage
        .delete(layerOverlayFullMetaKey(tenantId, releaseId, gen))
        .catch(() => undefined)
      delete index.generations[gen]
      dirty = true
    }
    if (dirty) await this.#writeOverlayIndex(tenantId, releaseId, index)
  }

  /** 只读一个已存 zip 的中央目录（分段读尾巴，不整包进内存）：path → 条目落点 */
  async #zipDirectory(
    key: string,
    size: number,
  ): Promise<Map<string, { crc32: number; size: number; dataOffset: number }>> {
    const tail = await this.#storage.getRange(key, size - 22, 22)
    if (!tail || tail.length < 22) throw new Error('版本完整包尾部读不到')
    const eocd = Buffer.from(tail)
    const dirSize = eocd.readUInt32LE(12)
    const dirOffset = eocd.readUInt32LE(16)
    const region = await this.#storage.getRange(key, dirOffset, dirSize + 22)
    if (!region) throw new Error('版本完整包目录读不到')
    const entries = parseCentralDirectory(Buffer.from(region))
    const out = new Map<string, { crc32: number; size: number; dataOffset: number }>()
    for (const entry of entries) {
      const head = await this.#storage.getRange(key, entry.localHeaderOffset, 30)
      if (!head || head.length < 30) throw new Error(`版本完整包条目头读不到：${entry.path}`)
      const header = Buffer.from(head)
      const dataOffset =
        entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
      out.set(entry.path, { crc32: entry.crc32, size: entry.size, dataOffset })
    }
    return out
  }

  /** 按段读一个 zip 条目的本体：每段至多 2MB，读一段给一段 */
  async *#zipEntryChunks(key: string, dataOffset: number, size: number): AsyncGenerator<Buffer> {
    const CHUNK = 2 * 1024 * 1024
    let at = 0
    while (at < size) {
      const length = Math.min(CHUNK, size - at)
      const part = await this.#storage.getRange(key, dataOffset + at, length)
      if (!part || part.length === 0) throw new Error('版本完整包条目读不到')
      yield Buffer.from(part)
      at += part.length
    }
  }

  /** 纯计算：版本清单换入现算设备层后的目标清单与变化集（重建与补建判新旧共用） */
  #overlayTarget(
    release: ReleaseRow,
    fresh: Map<string, Uint8Array>,
    freshLayers: PackageManifest['deviceLayers'],
  ) {
    const base = release.manifest as unknown as PackageManifest
    const changed = new Map<string, Uint8Array>()
    const files: PackageManifest['files'] = []
    for (const f of base.files) {
      if (!f.path.startsWith('devices/')) {
        files.push(f)
        continue
      }
      const data = fresh.get(f.path)
      if (!data) continue // 设备位已删除/退役：目标清单里去掉这一层
      if (sha256Hex(data) !== f.sha256) changed.set(f.path, data)
      files.push({ path: f.path, sha256: sha256Hex(data), size: data.length, role: f.role })
    }
    for (const [path, data] of fresh) {
      if (base.files.some((f) => f.path === path)) continue
      changed.set(path, data)
      files.push({ path, sha256: sha256Hex(data), size: data.length, role: 'device' })
    }
    const removed = base.files.some((f) => f.path.startsWith('devices/') && !fresh.has(f.path))
    const target: PackageManifest = {
      ...base,
      files: [...files].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path))),
      contentHash: contentHash(files),
    }
    if (freshLayers?.length) target.deviceLayers = freshLayers
    else delete target.deviceLayers
    return { base, changed, removed, target }
  }

  /** 单个版本：清单里的设备层与现算结果不一致才重建覆盖；完全一致则清掉旧覆盖 */
  async #rebuildLayerOverlay(
    tenantId: string,
    release: ReleaseRow,
    fresh: Map<string, Uint8Array>,
    freshLayers: PackageManifest['deviceLayers'],
  ): Promise<void> {
    const { base, changed, removed, target } = this.#overlayTarget(release, fresh, freshLayers)
    const [existing] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({
          id: releaseArtifacts.id,
          storageKey: releaseArtifacts.storageKey,
          sha256: releaseArtifacts.sha256,
          size: releaseArtifacts.size,
        })
        .from(releaseArtifacts)
        .where(
          and(
            eq(releaseArtifacts.releaseId, release.id),
            eq(releaseArtifacts.baseReleaseId, release.id),
            eq(releaseArtifacts.kind, 'delta'),
          ),
        ),
    )
    // 与现算结果完全一致：从没挂过覆盖就什么都不做；挂过则在下面把覆盖改写成
    // 「目标 == 版本本身」的空差分（产物行不可删，见表权限；空差分不含设备层文件，
    // #layerOverlay 自然回落到版本哈希，等效于覆盖已清除）
    if (changed.size === 0 && !removed && !existing) return
    const manifestBytes = Buffer.from(`${JSON.stringify(target, null, 2)}\n`)
    const signature = signManifest(manifestBytes, this.#key as KeyObject)
    const targetFiles = new Map<string, Uint8Array>([
      ['manifest.json', manifestBytes],
      ['manifest.sig', Buffer.from(signature)],
      ...changed,
    ])
    const { entries } = makeDelta(base, target, targetFiles)
    const zip = writeZip(entries)
    // ── 按代写新键、最后切指针（G3b）：新一代三件（合并整包 → 侧车 → 差分）先全写完，
    // 产物行（差分的指针）最后才在一次 upsert 里切到新键。写一半时读端仍指向完整旧代。
    const gen = layerOverlayGen(target.contentHash)
    const fullKey = layerOverlayFullKey(tenantId, release.id, gen)
    // 合并整包（F2）：版本文件集换入现算设备层 + 同一份已签名目标清单。终端不在差分
    // 基线上（已在上一次覆盖哈希上、或有覆盖后新激活）走整包回退时，只有它能收敛到
    // 覆盖目标哈希。构建失败只降级（记日志、新代没有侧车 → 读端当作没有整包），
    // 不拖累差分主路径。
    // 流式拼装（H2）：基线整包只取中央目录（分段读尾巴），条目本体按段读、逐块写，
    // 布局与 writeZip 逐字节一致、哈希边写边算——峰值内存只与块大小同阶，
    // 不再把基线包与合并包两份整包同时攒在内存里。
    try {
      const [fullRow] = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ storageKey: releaseArtifacts.storageKey, size: releaseArtifacts.size })
          .from(releaseArtifacts)
          .where(
            and(
              eq(releaseArtifacts.releaseId, release.id),
              eq(releaseArtifacts.kind, 'full'),
              isNull(releaseArtifacts.baseReleaseId),
            ),
          ),
      )
      if (!fullRow) throw new Error('版本完整包不在存储里')
      const directory = await this.#zipDirectory(fullRow.storageKey, fullRow.size)
      const memEntry = (path: string, data: Uint8Array): ZipStreamEntry => ({
        path,
        size: data.length,
        crc32: crc32(data),
        data: (async function* () {
          yield data
        })(),
      })
      const streamEntries: ZipStreamEntry[] = [
        memEntry('manifest.json', manifestBytes),
        memEntry('manifest.sig', Buffer.from(signature)),
        ...target.files.map((f): ZipStreamEntry => {
          const data = changed.get(f.path) ?? fresh.get(f.path)
          if (data) return memEntry(f.path, data)
          const baseEntry = directory.get(f.path)
          if (!baseEntry) throw new Error(`合并整包缺文件 ${f.path}`)
          return {
            path: f.path,
            size: baseEntry.size,
            crc32: baseEntry.crc32,
            data: this.#zipEntryChunks(fullRow.storageKey, baseEntry.dataOffset, baseEntry.size),
          }
        }),
      ]
      const hash = createHash('sha256')
      let total = 0
      const source = (async function* () {
        for await (const chunk of writeZipStream(streamEntries)) {
          hash.update(chunk)
          total += chunk.length
          yield chunk
        }
      })()
      if (this.#storage.putStream) {
        await this.#storage.putStream(fullKey, source, { contentType: 'application/zip' })
      } else {
        const parts: Buffer[] = []
        for await (const chunk of source) parts.push(chunk)
        await this.#storage.put(fullKey, Buffer.concat(parts), {
          contentType: 'application/zip',
        })
      }
      const meta = Buffer.from(
        `${JSON.stringify({
          targetContentHash: target.contentHash,
          key: fullKey,
          size: total,
          sha256: hash.digest('hex'),
        })}\n`,
      )
      await this.#storage.put(layerOverlayFullMetaKey(tenantId, release.id, gen), meta, {
        contentType: 'application/json',
      })
    } catch (error) {
      this.#log.warn({ err: error, releaseId: release.id }, '设备层覆盖合并整包构建失败')
    }
    const storageKey = layerOverlayKey(tenantId, release.id, gen)
    await this.#storage.put(storageKey, zip, { contentType: 'application/zip' })
    await withTenant(this.#db, tenantId, async (tx) => {
      await tx
        .insert(releaseArtifacts)
        .values({
          tenantId,
          releaseId: release.id,
          kind: 'delta',
          baseReleaseId: release.id,
          storageKey,
          size: zip.length,
          sha256: sha256Hex(zip),
        })
        .onConflictDoUpdate({
          target: [releaseArtifacts.releaseId, releaseArtifacts.baseReleaseId],
          targetWhere: eq(releaseArtifacts.kind, 'delta'),
          set: { storageKey, size: zip.length, sha256: sha256Hex(zip) },
        })
    })
    if (existing) this.#overlayCache.delete(existing.id)
    // 代际登记（H3）：被取代的当前代不立即删——打上保留到期时间，宽限期内继续按代
    // 供正在下载的终端读完（下载链接绑定代号）；到期且无未完结指令引用时由回收步删除。
    const index = await this.#readOverlayIndex(tenantId, release.id)
    if (!index.current && existing) {
      // 本登记上线前的数据没有登记：按产物行现读一代补登，免得它永远没人回收
      const seeded = await this.#overlayGeneration(existing.storageKey)
      if (seeded && seeded.gen !== gen) {
        index.generations[seeded.gen] = {
          targetContentHash: seeded.targetHash,
          deltaSize: existing.size ?? 0,
          deltaSha256: existing.sha256,
          retainUntil: null,
        }
        index.current = seeded.gen
      }
    }
    const retainUntil = new Date(this.#now().getTime() + OVERLAY_RETAIN_MS).toISOString()
    const previousEntry = index.current ? index.generations[index.current] : undefined
    if (index.current && index.current !== gen && previousEntry) {
      previousEntry.retainUntil = retainUntil
    }
    index.generations[gen] = {
      targetContentHash: target.contentHash,
      deltaSize: zip.length,
      deltaSha256: sha256Hex(zip),
      retainUntil: null,
    }
    index.current = gen
    await this.#writeOverlayIndex(tenantId, release.id, index)
    // F2 时期的固定键对象是不可达的历史残留，立即回收
    for (const key of layerOverlayLegacyKeys(tenantId, release.id)) {
      await this.#storage.delete(key).catch(() => undefined)
    }
    await this.#sweepOverlayGenerations(tenantId, release.id)
  }

  /** 读一个已存覆盖差分的目标哈希与代号（清理上一代时用）；读不到返回 null */
  async #overlayGeneration(
    storageKey: string,
  ): Promise<{ targetHash: string; gen: string } | null> {
    try {
      const stored = await this.#storage.get(storageKey)
      if (!stored) return null
      const entry = readZip(Buffer.from(stored.body)).find((e) => e.path === 'delta.json')
      if (!entry) return null
      const delta = JSON.parse(new TextDecoder().decode(entry.data)) as {
        targetContentHash: string
      }
      return { targetHash: delta.targetContentHash, gen: layerOverlayGen(delta.targetContentHash) }
    } catch {
      return null
    }
  }

  /**
   * 版本不再被任何设备使用时停建覆盖（H2 的「在用」口径）：对象转入保留期（H3），
   * 不立即删——可能还有终端正按旧链接分段下载这一代。
   */
  async #clearLayerOverlay(tenantId: string, releaseId: string): Promise<void> {
    const [artifact] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({
          id: releaseArtifacts.id,
          storageKey: releaseArtifacts.storageKey,
          sha256: releaseArtifacts.sha256,
          size: releaseArtifacts.size,
        })
        .from(releaseArtifacts)
        .where(
          and(
            eq(releaseArtifacts.releaseId, releaseId),
            eq(releaseArtifacts.baseReleaseId, releaseId),
            eq(releaseArtifacts.kind, 'delta'),
          ),
        ),
    )
    // 版本不再被使用：覆盖不再重建，但对象不立即删（H3）——全部代际打上保留到期
    // 时间，宽限期后由回收步删除；期间若又被下发（回滚），下发时补建会重新生成当前代。
    // 产物行受表权限约束删不掉：回收后 #layerOverlay 读不到差分自然回落到版本哈希。
    const index = await this.#readOverlayIndex(tenantId, releaseId)
    if (artifact && !index.current) {
      const seeded = await this.#overlayGeneration(artifact.storageKey)
      if (seeded) {
        index.generations[seeded.gen] = {
          targetContentHash: seeded.targetHash,
          deltaSize: artifact.size,
          deltaSha256: artifact.sha256,
          retainUntil: null,
        }
        index.current = seeded.gen
      }
    }
    if (index.current || Object.keys(index.generations).length > 0) {
      const retainUntil = new Date(this.#now().getTime() + OVERLAY_RETAIN_MS).toISOString()
      for (const entry of Object.values(index.generations)) entry.retainUntil = retainUntil
      index.current = null
      await this.#writeOverlayIndex(tenantId, releaseId, index)
    }
    for (const key of layerOverlayLegacyKeys(tenantId, releaseId)) {
      await this.#storage.delete(key).catch(() => undefined)
    }
    await this.#sweepOverlayGenerations(tenantId, releaseId)
    if (artifact) this.#overlayCache.delete(artifact.id)
  }

  /**
   * 面向这台设备的最新一次下发（进行中、已暂停或已完成；回滚也是一次下发）。计划中的还没开始、已取消的不算；
   * 被后来的下发接替的目标（superseded）自然排在后面。
   */
  async #latestTarget(tx: Tx, deviceId: string) {
    const [row] = await tx
      .select({ rollout: rollouts, target: rolloutTargets })
      .from(rolloutTargets)
      .innerJoin(rollouts, eq(rollouts.id, rolloutTargets.rolloutId))
      .where(
        and(
          eq(rolloutTargets.deviceId, deviceId),
          inArray(rollouts.status, ['running', 'paused', 'completed']),
          sql`${rolloutTargets.status} not in ('cancelled', 'superseded')`,
        ),
      )
      .orderBy(desc(rollouts.createdAt))
      .limit(1)
    return row ?? null
  }

  /**
   * 0018：新激活（或从没收到过下发）的设备，自动加入项目最近一次「全部设备」下发，拿到最新内容与定制。
   * 这样未激活时先定好的设备位定制，激活后对一次账就生效，不用再手动下发。
   */
  async #joinProjectWide(tx: Tx, deviceId: string) {
    const [device] = await tx
      .select({ projectId: devices.projectId, tenantId: devices.tenantId })
      .from(devices)
      .where(
        and(eq(devices.id, deviceId), eq(devices.lifecycle, 'active'), isNull(devices.deletedAt)),
      )
    if (!device) return null
    const [rollout] = await tx
      .select()
      .from(rollouts)
      .where(
        and(
          eq(rollouts.projectId, device.projectId),
          eq(rollouts.targetKind, 'all'),
          inArray(rollouts.status, ['running', 'completed']),
        ),
      )
      .orderBy(desc(rollouts.createdAt))
      .limit(1)
    if (!rollout) return null
    const [target] = await tx
      .insert(rolloutTargets)
      .values({
        tenantId: device.tenantId,
        rolloutId: rollout.id,
        deviceId,
        batch: rollout.currentBatch,
        status: 'pending',
      })
      .onConflictDoNothing()
      .returning()
    if (!target) {
      // 并发/重连时目标已经在：若是老代码留下的 pending，也要把 completed 翻回 running
      const existing = await this.#latestTarget(tx, deviceId)
      if (existing?.target.status === 'pending') {
        await this.#reopenCompletedRollout(tx, existing.rollout.id)
        return { ...existing, joined: true as const }
      }
      return existing
    }
    // 下发单可能已经 completed（0018 起的老问题）：新加入的 pending 目标必须让下发单
    // 回 running，desiredFor 才能在锁外 advance 把它立刻派出去（P4）。
    await this.#reopenCompletedRollout(tx, rollout.id)
    return { rollout, target, joined: true as const }
  }

  /**
   * 终端查自己应有的内容版本（「刷新内容」、开机、重连后对一次），并按期望版本触发下发：
   * - 与当前哈希一致 → current；目标还没完结（回执丢了、失败后自己补上）就按「无需下载」记为生效。
   * - 不一致且目标的 updateContent 指令还活着 → 重推这条指令，回 update + 它的 ID 与参数。
   * - 不一致且指令已失效（过期、失败）、或目标早已生效但本机内容漂移（重装、本地被换）→ 目标重新进 pending 并立即下发一条新指令。
   *   上次失败的目标只在 trigger = command（后台「刷新内容」）时重下，开机与重连的例行对账不越过后台的失败处理。
   * - 目标还在排队（未轮到的批次、下发已暂停）→ waiting，不越过批次与暂停。
   */
  async desiredFor(
    tenantId: string,
    deviceId: string,
    currentHash: string | null,
    trigger: 'command' | 'boot' | 'reconnect' = 'reconnect',
  ) {
    const none = {
      state: 'none' as const,
      releaseId: null,
      releaseSeq: null,
      contentHash: null,
      rolloutId: null,
      commandId: null,
      params: null,
    }
    let latest = await withTenant(
      this.#db,
      tenantId,
      async (tx) => (await this.#latestTarget(tx, deviceId)) ?? this.#joinProjectWide(tx, deviceId),
    )
    if (!latest) return none
    // 新加入「全部设备」下发的目标：completed 已被翻回 running，这里在锁外立刻推进派发；
    // 再读一次最新目标，把刚发出的指令与参数一并回给终端（P4）。
    if ('joined' in latest && latest.joined) {
      await this.advance(tenantId, latest.rollout.id)
      latest = await withTenant(this.#db, tenantId, (tx) => this.#latestTarget(tx, deviceId))
      if (!latest) return none
    }
    const [release] = await withTenant(this.#db, tenantId, (tx) =>
      tx.select().from(releases).where(eq(releases.id, latest.rollout.releaseId)),
    )
    if (!release?.contentHash) return none
    const { rollout, target } = latest
    // 期望哈希：本设备有设备层覆盖（改位后重生成的自差分）时用覆盖目标的哈希
    const overlay = await this.#layerOverlay(tenantId, release, deviceId)
    const desiredHash = overlay?.targetHash ?? release.contentHash
    const base = {
      releaseId: release.id,
      releaseSeq: release.seq,
      contentHash: desiredHash,
      rolloutId: rollout.id,
    }
    const status = target.status as RolloutTargetStatus
    // 终端报完整哈希；旧终端的回退路径只有心跳里的前 12 位，前缀至少 12 位才算数
    if (currentHash && currentHash.length >= 12 && desiredHash.startsWith(currentHash)) {
      if (status !== 'active') await this.#markAlreadyActive(tenantId, target.id, rollout.id)
      return { ...base, state: 'current' as const, commandId: null, params: null }
    }
    const waiting = { ...base, state: 'waiting' as const, commandId: null, params: null }
    const inFlight = ROLLOUT_IN_FLIGHT.includes(status)
    if (inFlight && target.commandId) {
      const [open] = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select()
          .from(deviceCommands)
          .where(eq(deviceCommands.id, target.commandId as string)),
      )
      // 改位后覆盖目标已变、这条在途指令的参数还是旧哈希（G3c）：顶层 contentHash 是
      // 现算的新目标，照旧参数返回的话两者对不上，终端装完必然错位。作废旧指令，
      // 落到下面 rearm 重新下发一条参数与期望一致的新指令；旧指令的事后回执按
      // commandId 找不到目标（目标随后指向新指令），会被忽略。
      const openParams = open?.params as UpdateContentParams | null
      const stale =
        open?.kind === 'updateContent' &&
        typeof openParams?.contentHash === 'string' &&
        openParams.contentHash !== desiredHash
      if (stale && ['queued', 'delivered', 'acknowledged'].includes(open.status)) {
        await withTenant(this.#db, tenantId, (tx) =>
          tx
            .update(deviceCommands)
            .set({ status: 'cancelled', completedAt: this.#now() })
            .where(
              and(
                eq(deviceCommands.id, open.id),
                inArray(deviceCommands.status, ['queued', 'delivered', 'acknowledged']),
              ),
            ),
        )
      } else if (
        open &&
        ['queued', 'delivered', 'acknowledged'].includes(open.status) &&
        open.expiresAt > this.#now()
      ) {
        // 尽力重推（终端也可以直接按返回的参数执行，回执记在同一条指令上）
        await this.#fleet.dispatch(tenantId, open).catch(() => null)
        return {
          ...base,
          state: 'update' as const,
          commandId: open.id,
          params: open.params as Record<string, unknown>,
        }
      }
    }
    const rearm =
      inFlight ||
      status === 'active' ||
      (status === 'failed' && trigger === 'command') ||
      // 自动重发待派发的目标：终端都来对账了（在线），不等退避到点、立即补发（H4）
      (status === 'pending' && target.errorCode === AUTO_RESEND_CODE)
    if (!rearm) return waiting
    const armed = await withTenant(this.#db, tenantId, async (tx) => {
      const [t] = await tx
        .update(rolloutTargets)
        .set({
          status: 'pending',
          errorCode: null,
          errorMessage: null,
          progress: 0,
          finishedAt: null,
          // 失败链计数（I1）：改位/刷新触发的重下是新链，清零；唯独自动重发待派发被
          // 提前补发时不清——那次派发本身就是失败链里的一次重发，计数已在回执时记过。
          ...(status === 'pending' && target.errorCode === AUTO_RESEND_CODE
            ? {}
            : { retryCount: 0 }),
          updatedAt: this.#now(),
        })
        .where(and(eq(rolloutTargets.id, target.id), eq(rolloutTargets.status, status)))
        .returning({ id: rolloutTargets.id })
      if (!t) return false
      // J1：completed 下发单上的目标被重新置为 pending 时，同事务把下发单翻回 running，
      // 否则 tick/advance 只推进 running 的下发单，重下会永远停在 pending。
      await this.#reopenCompletedRollout(tx, rollout.id)
      return true
    })
    // 并发的另一次对账已经重下：按它的结果回
    if (!armed) return waiting
    await this.#dispatch(tenantId, rollout, target.id, deviceId)
    const [after] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ commandId: rolloutTargets.commandId, status: rolloutTargets.status })
        .from(rolloutTargets)
        .where(eq(rolloutTargets.id, target.id)),
    )
    if (!after?.commandId || after.commandId === target.commandId) return waiting
    const [command] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(deviceCommands)
        .where(eq(deviceCommands.id, after.commandId as string)),
    )
    if (!command) return waiting
    return {
      ...base,
      state: 'update' as const,
      commandId: command.id,
      params: command.params as Record<string, unknown>,
    }
  }

  /** 终端报告已是这次下发的版本：目标（含排队、进行中、失败）记为生效、无需下载，再推进下发 */
  async #markAlreadyActive(tenantId: string, targetId: string, rolloutId: string) {
    const changed = await withTenant(this.#db, tenantId, async (tx) => {
      const [t] = await tx
        .update(rolloutTargets)
        .set({
          status: 'active',
          progress: 100,
          via: 'none',
          errorCode: null,
          errorMessage: null,
          retryCount: 0,
          updatedAt: this.#now(),
          finishedAt: this.#now(),
        })
        .where(
          and(
            eq(rolloutTargets.id, targetId),
            inArray(rolloutTargets.status, ['pending', 'failed', ...ROLLOUT_IN_FLIGHT]),
          ),
        )
        .returning()
      if (!t) return false
      const [r] = await tx.select().from(rollouts).where(eq(rollouts.id, rolloutId))
      if (r) await appendToOutbox(tx, [this.#rolloutEvent(r, t.deviceId, 'active', 100)])
      return true
    })
    if (changed) await this.advance(tenantId, rolloutId)
  }

  /** 后台设备详情：当前内容版本（心跳）与期望版本（最新下发） */
  async contentStatus(tenantId: string, deviceId: string, current: string | null) {
    const latest = await withTenant(this.#db, tenantId, (tx) => this.#latestTarget(tx, deviceId))
    const [release] = latest
      ? await withTenant(this.#db, tenantId, (tx) =>
          tx.select().from(releases).where(eq(releases.id, latest.rollout.releaseId)),
        )
      : []
    const parsed = parseContentVersion(current)
    const currentSeq = parsed?.seq ?? null
    // 后台口径与终端对账一致：本设备有设备层覆盖时，期望是覆盖目标的哈希
    const overlay =
      latest && release?.contentHash ? await this.#layerOverlay(tenantId, release, deviceId) : null
    const desired =
      latest && release?.contentHash
        ? {
            releaseId: release.id,
            releaseSeq: release.seq,
            contentHash: overlay?.targetHash ?? release.contentHash,
            rolloutId: latest.rollout.id,
            rolloutStatus: latest.rollout.status,
            targetStatus: latest.target.status,
            // 失败态可见（I4）：目标失败时带真实错误与已重发次数，详情页据此显示
            // 「下发失败＋原因＋重新下发」，不再与「等待下发」混成一谈
            targetErrorCode: latest.target.errorCode,
            targetErrorMessage: latest.target.errorMessage,
            targetRetryCount: latest.target.retryCount,
          }
        : null
    // 认不出终端报的版本、或终端没报时为 null——后台显示「版本未知」，不能猜成已是最新
    const upToDate = desired ? contentVersionMatches(parsed, desired) : null
    return { current, currentSeq, desired, upToDate }
  }

  /**
   * 派发一个 pending 目标：建 updateContent 指令、目标转 queued。
   * 认领在前、建指令在后（N-d/N3）：同一目标可能被 tick、desiredFor 的锁外 advance、
   * 改位对账后的 advance 同时拿到——以前先建指令、后守 pending，输的一方已经把指令
   * 发到终端，成了没人管的孤儿。现在在一个事务里 FOR UPDATE SKIP LOCKED 锁住仍是
   * pending 的目标行，锁住期间建指令并写回；别的派发者跳过被锁行或看到已不是 pending。
   * 参数（可能要补建覆盖）在锁外先算好，锁内只做建指令与写回。
   */
  async #dispatch(tenantId: string, rollout: RolloutRow, targetId: string, deviceId: string) {
    const ttlSeconds = 7 * 86_400
    const expiresAt = new Date(this.#now().getTime() + ttlSeconds * 1000)
    const isPending = async () => {
      const [row] = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ status: rolloutTargets.status })
          .from(rolloutTargets)
          .where(eq(rolloutTargets.id, targetId)),
      )
      return row?.status === 'pending'
    }
    // 已经被别人派走的就不必再算参数
    if (!(await isPending())) return
    const built = await this.#paramsFor(tenantId, rollout, deviceId, expiresAt)
    if (!built) return
    const { params } = built
    const outcome = await withTenant(this.#db, tenantId, async (tx) => {
      const [claimed] = await tx
        .select({ id: rolloutTargets.id })
        .from(rolloutTargets)
        .where(and(eq(rolloutTargets.id, targetId), eq(rolloutTargets.status, 'pending')))
        .for('update', { skipLocked: true })
      if (!claimed) return { kind: 'skipped' as const }
      let commandId: string
      // 指令在线秒达时 createCommand 已把 deliveredAt 写进指令行；离线则为 null（上线后补发）
      let deliveredAt: Date | null = null
      try {
        const command = await this.#fleet.createCommand(
          { tenantId, userId: rollout.createdBy, scope: undefined },
          { deviceId, kind: 'updateContent', params, ttlSeconds },
        )
        commandId = command.id
        deliveredAt = command.deliveredAt ? new Date(command.deliveredAt) : null
      } catch (error) {
        return { kind: 'failed' as const, error }
      }
      const [t] = await tx
        .update(rolloutTargets)
        .set({
          status: 'queued',
          commandId,
          attempts: sql`${rolloutTargets.attempts} + 1`,
          progress: 0,
          bytes: 0,
          total: 0,
          errorCode: null,
          errorMessage: null,
          deliveredAt,
          updatedAt: this.#now(),
        })
        .where(and(eq(rolloutTargets.id, targetId), eq(rolloutTargets.status, 'pending')))
        .returning()
      if (t) await appendToOutbox(tx, [this.#rolloutEvent(rollout, deviceId, 'queued', 0)])
      return { kind: 'queued' as const }
    })
    if (outcome.kind === 'failed')
      // 行锁已随事务释放，失败落账走常规口（它自己再推进下发）
      await this.#finishTarget(tenantId, targetId, 'failed', {
        errorCode: 'DISPATCH_FAILED',
        errorMessage: outcome.error instanceof Error ? outcome.error.message : '指令没能创建',
      })
  }

  async #finishTarget(
    tenantId: string,
    targetId: string,
    status: 'failed' | 'active',
    fields: { errorCode?: string; errorMessage?: string; via?: string },
  ) {
    const rolloutId = await withTenant(this.#db, tenantId, async (tx) => {
      const [t] = await tx
        .update(rolloutTargets)
        .set({
          status,
          ...(status === 'active' ? { progress: 100, retryCount: 0 } : {}),
          errorCode: fields.errorCode ?? null,
          errorMessage: fields.errorMessage ?? null,
          ...(fields.via ? { via: fields.via } : {}),
          updatedAt: this.#now(),
          finishedAt: this.#now(),
        })
        .where(
          and(
            eq(rolloutTargets.id, targetId),
            inArray(rolloutTargets.status, ['pending', ...ROLLOUT_IN_FLIGHT]),
          ),
        )
        .returning()
      if (!t) return null
      const [r] = await tx.select().from(rollouts).where(eq(rollouts.id, t.rolloutId))
      if (r) await appendToOutbox(tx, [this.#rolloutEvent(r, t.deviceId, status, t.progress)])
      return t.rolloutId
    })
    if (rolloutId) await this.advance(tenantId, rolloutId)
  }

  /** 终端回执（上行消费调用）：只处理 updateContent 指令；状态只向前推进，被接替或取消的目标忽略。 */
  async onCommandAck(
    tenantId: string,
    deviceId: string,
    ack: {
      commandId: string
      phase: string
      error: { code: string; message: string } | null
      result: Record<string, unknown> | null
    },
  ) {
    if (ack.phase === 'rejected' && ack.error?.code === 'not_implemented') {
      await this.#refreshFallback(tenantId, deviceId, ack.commandId)
      return
    }
    const [target] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(rolloutTargets)
        .where(
          and(eq(rolloutTargets.commandId, ack.commandId), eq(rolloutTargets.deviceId, deviceId)),
        ),
    )
    if (!target) return
    if (FINAL_TARGET.includes(target.status as RolloutTargetStatus)) {
      // I1：目标已被判失败后，同一条指令的真回执（成功且哈希与当前期望一致）才迟到——
      // 先到的伪造/错误回执把目标判了失败，终端其实装对了。重新判为已收敛，
      // 不当重复回执丢弃。已取消/被接替的目标不复活（那是明确的人工/系统决定）。
      if (target.status === 'failed' && ack.phase === 'succeeded') {
        await this.#reviveIfConverged(tenantId, deviceId, target, ack)
      }
      return
    }
    // B3-5：终端说「收到了」（received / progress）才叫已通知——与「指令送进网关会话」分开记，
    // 后台因此能区分「待送达（多为离线）」与「已通知」
    if (ack.phase === 'received' || ack.phase === 'progress') {
      const now = this.#now()
      await withTenant(this.#db, tenantId, (tx) =>
        tx
          .update(rolloutTargets)
          .set({
            deliveredAt: sql`coalesce(${rolloutTargets.deliveredAt}, ${now})`,
            notifiedAt: sql`coalesce(${rolloutTargets.notifiedAt}, ${now})`,
          })
          .where(eq(rolloutTargets.id, target.id)),
      )
    }
    if (ack.phase === 'progress') {
      const parsed = updateContentProgressSchema.safeParse(ack.result)
      if (!parsed.success) return
      const p = parsed.data
      const status = STAGE_STATUS[p.stage]
      const floor = STAGE_FLOOR[p.stage]
      const progress =
        p.stage === 'downloading'
          ? Math.min(90, p.total > 0 ? Math.floor((p.bytes * 90) / p.total) : 0)
          : floor
      await withTenant(this.#db, tenantId, async (tx) => {
        const [t] = await tx
          .update(rolloutTargets)
          .set({
            status,
            progress: sql`greatest(${rolloutTargets.progress}, ${progress})`,
            bytes: p.bytes,
            total: p.total,
            via: p.via,
            updatedAt: this.#now(),
          })
          .where(
            and(
              eq(rolloutTargets.id, target.id),
              inArray(rolloutTargets.status, [...ROLLOUT_IN_FLIGHT]),
            ),
          )
          .returning()
        if (!t) return
        const [r] = await tx.select().from(rollouts).where(eq(rollouts.id, t.rolloutId))
        if (r) await appendToOutbox(tx, [this.#rolloutEvent(r, deviceId, status, t.progress)])
      })
      return
    }
    if (ack.phase === 'succeeded') {
      const parsed = updateContentResultSchema.safeParse(ack.result)
      // 回执报的哈希要和当前期望对上才算收敛（G3d）：改位后旧指令装完也会回 succeeded，
      // 但装的是旧哈希——不核对就置 active，界面显示已生效、终端却还停在旧位置，
      // 要等下次重连对账才可能发现。对不上：判未收敛，目标回 pending 并立即重发
      // 一条新参数指令。回执没有可解析哈希（老终端）时无从核对，维持原口径。
      if (parsed.success) {
        const [rollout] = await withTenant(this.#db, tenantId, (tx) =>
          tx.select().from(rollouts).where(eq(rollouts.id, target.rolloutId)),
        )
        const [release] = rollout
          ? await withTenant(this.#db, tenantId, (tx) =>
              tx.select().from(releases).where(eq(releases.id, rollout.releaseId)),
            )
          : []
        const overlay =
          release?.contentHash && rollout
            ? await this.#layerOverlay(tenantId, release, deviceId)
            : null
        const desiredHash = overlay?.targetHash ?? release?.contentHash ?? null
        if (rollout && desiredHash && parsed.data.contentHash !== desiredHash) {
          this.#log.warn(
            {
              deviceId,
              commandId: ack.commandId,
              reported: parsed.data.contentHash,
              desired: desiredHash,
            },
            'updateContent 回执哈希与期望不一致，判未收敛并重发',
          )
          await this.#resendOrFail(tenantId, target, {
            code: 'HASH_MISMATCH',
            message: '终端装上的内容与期望不一致（回执哈希对不上）',
          })
          return
        }
      }
      await this.#finishTarget(
        tenantId,
        target.id,
        'active',
        parsed.success ? { via: parsed.data.via } : {},
      )
      return
    }
    if (ack.phase === 'failed' || ack.phase === 'rejected') {
      // I3（取代 H4 的覆盖门）：静态下发与改位覆盖一视同仁——失败先进自动重发链，
      // 链走完（5 次重发仍失败）才标 failed。分批下发的失败率自动暂停数的是
      // 最终失败（advance 里只统计 active/failed），口径不变、只是时点后移。
      await this.#resendOrFail(tenantId, target, {
        code: ack.error?.code ?? 'UNKNOWN',
        message: ack.error?.message ?? '终端没有给出原因',
      })
    }
  }

  /**
   * 判失败后同指令真回执复活（I1）：目标已 failed，但这条指令的成功回执报的哈希
   * 与当前期望一致——终端装对了，先前判失败的依据（伪造哈希回执/误报失败）作废。
   * 只认目标当前指令号对应的回执；哈希仍对不上的一律维持失败。
   */
  async #reviveIfConverged(
    tenantId: string,
    deviceId: string,
    target: RolloutTargetRow,
    ack: { result: Record<string, unknown> | null },
  ) {
    const parsed = updateContentResultSchema.safeParse(ack.result)
    if (!parsed.success) return
    const [rollout] = await withTenant(this.#db, tenantId, (tx) =>
      tx.select().from(rollouts).where(eq(rollouts.id, target.rolloutId)),
    )
    const [release] = rollout
      ? await withTenant(this.#db, tenantId, (tx) =>
          tx.select().from(releases).where(eq(releases.id, rollout.releaseId)),
        )
      : []
    if (!rollout || !release?.contentHash) return
    const overlay = await this.#layerOverlay(tenantId, release, deviceId)
    const desiredHash = overlay?.targetHash ?? release.contentHash
    if (parsed.data.contentHash !== desiredHash) return
    const changed = await withTenant(this.#db, tenantId, async (tx) => {
      const [t] = await tx
        .update(rolloutTargets)
        .set({
          status: 'active',
          progress: 100,
          via: parsed.data.via,
          errorCode: null,
          errorMessage: null,
          retryCount: 0,
          updatedAt: this.#now(),
          finishedAt: this.#now(),
        })
        .where(and(eq(rolloutTargets.id, target.id), eq(rolloutTargets.status, 'failed')))
        .returning()
      if (!t) return false
      const [r] = await tx.select().from(rollouts).where(eq(rollouts.id, t.rolloutId))
      if (r) await appendToOutbox(tx, [this.#rolloutEvent(r, deviceId, 'active', 100)])
      return true
    })
    if (changed) {
      this.#log.info(
        { deviceId, targetId: target.id },
        '失败目标收到同指令真回执且哈希一致，重新判为已收敛',
      )
      await this.advance(tenantId, target.rolloutId)
    }
  }

  /**
   * 失败/未收敛后的自愈（H4 机制 + I1 计数口径）：计数只认本次失败链（retry_count）——
   * 改位作废重下、刷新/重试重下、生效都清零，attempts 是总派发数、不参与判断（此前
   * 误用 attempts，改位几次就把重发额度耗光、失败链没开始先超限）。未到上限 → 目标回
   * pending 并打自动重发标记、retry_count +1，advance 按退避（5s 起翻倍、封顶 60s）
   * 到点派发，tick 每秒精确推进；终端先来对账（desiredFor）则立即补发。
   * 到上限 → 标 failed 并带真实错误码与已重发次数，后台可见、可手动重试。
   */
  async #resendOrFail(
    tenantId: string,
    target: RolloutTargetRow,
    failure: { code: string; message: string },
  ) {
    if (target.retryCount >= MAX_RESENDS) {
      await this.#finishTarget(tenantId, target.id, 'failed', {
        errorCode: failure.code,
        errorMessage: `${failure.message}（已自动重发 ${MAX_RESENDS} 次仍未成功）`,
      })
      return
    }
    await withTenant(this.#db, tenantId, async (tx) => {
      const [t] = await tx
        .update(rolloutTargets)
        .set({
          status: 'pending',
          errorCode: AUTO_RESEND_CODE,
          errorMessage: `上次未成功（${failure.code}：${failure.message}），到点自动重发`,
          retryCount: sql`${rolloutTargets.retryCount} + 1`,
          progress: 0,
          finishedAt: null,
          updatedAt: this.#now(),
        })
        .where(
          and(
            eq(rolloutTargets.id, target.id),
            inArray(rolloutTargets.status, [...ROLLOUT_IN_FLIGHT]),
          ),
        )
        .returning()
      if (t) {
        // J1：completed 下发单上的目标回 pending 后同样翻回 running，tick 才能到点重发。
        await this.#reopenCompletedRollout(tx, t.rolloutId)
        const [r] = await tx.select().from(rollouts).where(eq(rollouts.id, t.rolloutId))
        if (r) await appendToOutbox(tx, [this.#rolloutEvent(r, t.deviceId, 'pending', 0)])
      }
    })
  }

  /**
   * 旧终端不认识「刷新内容」（回 rejected / not_implemented）：服务端替它按期望版本对账一次，
   * 需要更新就下发它认识的 updateContent。指令本身仍如实记为终端拒绝。
   */
  async #refreshFallback(tenantId: string, deviceId: string, commandId: string) {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ kind: deviceCommands.kind, contentVersion: devices.contentVersion })
        .from(deviceCommands)
        .innerJoin(devices, eq(devices.id, deviceCommands.deviceId))
        .where(and(eq(deviceCommands.id, commandId), eq(deviceCommands.deviceId, deviceId))),
    )
    if (row?.kind !== 'refreshContent') return
    const hash = parseContentVersion(row.contentVersion)?.hash ?? null
    const result = await this.desiredFor(tenantId, deviceId, hash, 'command')
    this.#log.info(
      { deviceId, commandId, state: result.state, updateCommandId: result.commandId },
      '旧终端不支持刷新内容，已由服务端按期望版本对账',
    )
  }

  async #transition(
    actor: ReleaseActor,
    id: string,
    from: readonly string[],
    set: Partial<typeof rollouts.$inferInsert>,
    action: 'release.rollout.paused' | 'release.rollout.resumed' | 'release.rollout.cancelled',
  ) {
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#rolloutRow(tx, actor, id)
      if (!from.includes(row.status))
        throw contractError('ROLLOUT_STATE_INVALID', { status: row.status })
      const [updated] = await tx.update(rollouts).set(set).where(eq(rollouts.id, id)).returning()
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action,
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: row.targetLabel,
        after: { rolloutId: id, status: updated?.status },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
      })
      if (updated)
        await appendToOutbox(tx, [this.#rolloutEvent(updated, null, null, null, actor.traceId)])
      return updated as RolloutRow
    })
    return row
  }

  async pause(actor: ReleaseActor, id: string) {
    await this.#transition(
      actor,
      id,
      ['running', 'scheduled'],
      { status: 'paused', pausedReason: '手动暂停' },
      'release.rollout.paused',
    )
    return this.getRollout(actor, id)
  }

  async resume(actor: ReleaseActor, id: string) {
    await this.#transition(
      actor,
      id,
      ['paused'],
      { status: 'running', pausedReason: null },
      'release.rollout.resumed',
    )
    // 自动暂停后继续：越过失败的那一批
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx.select().from(rollouts).where(eq(rollouts.id, id))
      if (!row) return
      const open = (
        await tx.execute(
          sql`select count(*)::int as n from rollout_targets where rollout_id = ${id} and batch = ${row.currentBatch} and status in ('pending', 'queued', 'downloading', 'verifying', 'waiting_idle', 'switching')`,
        )
      ).rows[0] as { n: number }
      if (open.n === 0 && row.currentBatch + 1 < row.batches)
        await tx
          .update(rollouts)
          .set({ currentBatch: row.currentBatch + 1 })
          .where(eq(rollouts.id, id))
    })
    await this.advance(actor.tenantId, id)
    return this.getRollout(actor, id)
  }

  async cancel(actor: ReleaseActor, id: string) {
    const now = this.#now()
    await this.#transition(
      actor,
      id,
      ['running', 'scheduled', 'paused'],
      { status: 'cancelled', completedAt: now },
      'release.rollout.cancelled',
    )
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const cancelled = await tx
        .update(rolloutTargets)
        .set({ status: 'cancelled', updatedAt: now, finishedAt: now })
        .where(
          and(
            eq(rolloutTargets.rolloutId, id),
            inArray(rolloutTargets.status, ['pending', 'queued']),
          ),
        )
        .returning({ commandId: rolloutTargets.commandId })
      const ids = cancelled.map((c) => c.commandId).filter((x): x is string => !!x)
      if (ids.length)
        await tx
          .update(deviceCommands)
          .set({ status: 'cancelled', completedAt: now })
          .where(and(inArray(deviceCommands.id, ids), eq(deviceCommands.status, 'queued')))
    })
    return this.getRollout(actor, id)
  }

  async retry(actor: ReleaseActor, id: string, deviceIds?: string[]) {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#rolloutRow(tx, actor, id)
      if (row.status === 'cancelled')
        throw contractError('ROLLOUT_STATE_INVALID', { status: row.status })
      const retried = await tx
        .update(rolloutTargets)
        .set({
          status: 'pending',
          errorCode: null,
          errorMessage: null,
          progress: 0,
          // 人工重试是新链（I1）：失败链计数清零
          retryCount: 0,
          finishedAt: null,
          updatedAt: this.#now(),
        })
        .where(
          and(
            eq(rolloutTargets.rolloutId, id),
            eq(rolloutTargets.status, 'failed'),
            deviceIds?.length ? inArray(rolloutTargets.deviceId, deviceIds) : undefined,
          ),
        )
        .returning({ batch: rolloutTargets.batch })
      if (retried.length === 0)
        throw contractError('ROLLOUT_STATE_INVALID', { status: 'no_failed' })
      const minBatch = Math.min(...retried.map((r) => r.batch))
      await tx
        .update(rollouts)
        .set({
          status: 'running',
          pausedReason: null,
          completedAt: null,
          currentBatch: Math.min(row.currentBatch, minBatch),
        })
        .where(eq(rollouts.id, id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.rollout.retried',
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: row.targetLabel,
        after: { rolloutId: id, devices: retried.length },
        userAgent: actor.userAgent,
      })
    })
    await this.advance(actor.tenantId, id)
    return this.getRollout(actor, id)
  }

  /**
   * 一键回滚：目标默认是「当前在用版本」的上一个生成好的版本。
   * 当前在用 = 最近一次下发的版本（含取消、暂停的：发错了正是要回滚的时候）；没有下发过时取最新的生成好的版本。
   */
  async rollback(
    actor: ReleaseActor,
    input: { projectId: string; toReleaseId?: string | undefined },
  ) {
    const targetId = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, input.projectId)
      if (input.toReleaseId) return (await this.#releaseRow(tx, actor, input.toReleaseId)).id
      const ready = await tx
        .select({ id: releases.id, seq: releases.seq })
        .from(releases)
        .where(and(eq(releases.projectId, input.projectId), eq(releases.status, 'ready')))
        .orderBy(desc(releases.seq))
      const [last] = await tx
        .select({ releaseId: rollouts.releaseId })
        .from(rollouts)
        .where(eq(rollouts.projectId, input.projectId))
        .orderBy(desc(rollouts.createdAt), desc(rollouts.id))
        .limit(1)
      const currentSeq = ready.find((r) => r.id === last?.releaseId)?.seq ?? ready[0]?.seq
      const previous = ready.find((r) => currentSeq !== undefined && r.seq < currentSeq)
      if (!previous) throw contractError('NO_PREVIOUS_RELEASE')
      return previous.id
    })
    return this.createRollout(
      actor,
      {
        releaseId: targetId,
        targetKind: 'all',
        strategy: 'immediate',
        failureThreshold: 100,
        switchWhen: 'immediate',
      },
      'rollback',
    )
  }

  // ── 定时发布 ────────────────────────────────────────

  #assertScheduleTime(at: Date) {
    const now = this.#now()
    if (at <= now)
      throw contractError('SCHEDULED_PUBLISH_TIME_INVALID', { detail: '计划时间要晚于现在' })
    if (at.getTime() - now.getTime() > 90 * 24 * 3600 * 1000)
      throw contractError('SCHEDULED_PUBLISH_TIME_INVALID', {
        detail: '计划时间不能超过 90 天',
      })
  }

  /** 校验并归一化下发设置：范围外的组 / 设备按不存在处理；与范围无关的 id 一律清掉。 */
  async #normalizeRolloutSpec(
    tx: Tx,
    actor: ReleaseActor,
    projectId: string,
    rollout: ScheduleRolloutInput | null | undefined,
  ): Promise<ScheduledRolloutSpec | null> {
    if (!rollout) return null
    const spec: ScheduledRolloutSpec = {
      targetKind: rollout.targetKind,
      targetGroupId: null,
      targetDeviceId: null,
      switchWhen: rollout.switchWhen,
    }
    if (rollout.targetKind === 'group') {
      if (!rollout.targetGroupId) throw contractError('DEVICE_GROUP_NOT_FOUND')
      const group = await this.#groupRow(tx, actor, rollout.targetGroupId)
      if (group.projectId !== projectId) throw contractError('DEVICE_GROUP_NOT_FOUND')
      spec.targetGroupId = group.id
    }
    if (rollout.targetKind === 'device') {
      if (!rollout.targetDeviceId) throw contractError('DEVICE_NOT_FOUND', { deviceId: '' })
      await this.#assertDevices(tx, projectId, [rollout.targetDeviceId])
      spec.targetDeviceId = rollout.targetDeviceId
    }
    return spec
  }

  async #scheduleRow(tx: Tx, actor: ReleaseActor, id: string) {
    const [row] = await tx.select().from(scheduledPublishes).where(eq(scheduledPublishes.id, id))
    if (!row) throw contractError('SCHEDULED_PUBLISH_NOT_FOUND', { scheduledPublishId: id })
    await this.#project(tx, actor, row.projectId).catch(() => {
      throw contractError('SCHEDULED_PUBLISH_NOT_FOUND', { scheduledPublishId: id })
    })
    return row
  }

  async #toSchedules(tx: Tx, rows: ScheduledPublishRow[]): Promise<ScheduledPublish[]> {
    if (rows.length === 0) return []
    const userIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))]
    const names = new Map<string, string>()
    if (userIds.length)
      for (const u of await tx
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(inArray(users.id, userIds)))
        names.set(u.id, u.name)
    const releaseIds = [...new Set(rows.map((r) => r.releaseId).filter((x): x is string => !!x))]
    const seqs = new Map<string, number>()
    if (releaseIds.length)
      for (const r of await tx
        .select({ id: releases.id, seq: releases.seq })
        .from(releases)
        .where(inArray(releases.id, releaseIds)))
        seqs.set(r.id, r.seq)
    return rows.map((r) => {
      const spec = r.autoRollout as ScheduledRolloutSpec | null
      return {
        id: r.id,
        projectId: r.projectId,
        scheduledAt: r.scheduledAt.toISOString(),
        notes: r.notes,
        rollout: spec
          ? {
              targetKind: spec.targetKind,
              targetGroupId: spec.targetGroupId,
              targetDeviceId: spec.targetDeviceId,
              switchWhen: spec.switchWhen,
            }
          : null,
        status: r.status as ScheduledPublish['status'],
        releaseId: r.releaseId,
        releaseSeq: r.releaseId ? (seqs.get(r.releaseId) ?? null) : null,
        error: r.error,
        createdAt: r.createdAt.toISOString(),
        createdBy: r.createdBy,
        createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
        executedAt: iso(r.executedAt),
      }
    })
  }

  async #getSchedule(actor: ReleaseActor, id: string): Promise<ScheduledPublish> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#scheduleRow(tx, actor, id)
      return (await this.#toSchedules(tx, [row]))[0] as ScheduledPublish
    })
  }

  /** 把到点唤醒任务交给 worker；投递失败只记日志（maintain 循环兜底执行，不会丢）。 */
  async #armSchedule(row: ScheduledPublishRow) {
    if (!this.#enqueueSchedule) return
    try {
      await this.#enqueueSchedule({
        tenantId: row.tenantId,
        scheduleId: row.id,
        scheduledAt: row.scheduledAt,
      })
    } catch (error) {
      this.#log.warn({ err: error, scheduleId: row.id }, '定时发布唤醒任务投递失败，靠维护循环兜底')
    }
  }

  async listSchedules(actor: ReleaseActor, projectId: string, limit: number) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, projectId)
      const rows = await tx
        .select()
        .from(scheduledPublishes)
        .where(eq(scheduledPublishes.projectId, projectId))
        .orderBy(scheduledPublishes.scheduledAt, scheduledPublishes.id)
        .limit(limit)
      return { items: await this.#toSchedules(tx, rows) }
    })
  }

  async createSchedule(
    actor: ReleaseActor,
    input: {
      projectId: string
      scheduledAt: string
      notes: string
      rollout?: ScheduleRolloutInput | null | undefined
    },
  ) {
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      const at = new Date(input.scheduledAt)
      this.#assertScheduleTime(at)
      const spec = await this.#normalizeRolloutSpec(tx, actor, project.id, input.rollout)
      const [created] = await tx
        .insert(scheduledPublishes)
        .values({
          id: uuidv7(this.#now().getTime()),
          tenantId: actor.tenantId,
          projectId: project.id,
          scheduledAt: at,
          notes: input.notes,
          autoRollout: spec,
          createdBy: actor.userId,
        })
        .returning()
      const schedule = created as ScheduledPublishRow
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.schedule.created',
        targetType: 'project',
        targetId: project.id,
        targetLabel: project.name,
        after: {
          scheduleId: schedule.id,
          scheduledAt: schedule.scheduledAt.toISOString(),
          rollout: spec,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return schedule
    })
    await this.#armSchedule(row)
    return this.#getSchedule(actor, row.id)
  }

  async updateSchedule(
    actor: ReleaseActor,
    input: {
      id: string
      scheduledAt?: string | undefined
      notes?: string | undefined
      rollout?: ScheduleRolloutInput | null | undefined
    },
  ) {
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const current = await this.#scheduleRow(tx, actor, input.id)
      if (current.status !== 'pending')
        throw contractError('SCHEDULED_PUBLISH_STATE_INVALID', { status: current.status })
      const at = input.scheduledAt ? new Date(input.scheduledAt) : current.scheduledAt
      if (input.scheduledAt) this.#assertScheduleTime(at)
      const spec =
        input.rollout !== undefined
          ? await this.#normalizeRolloutSpec(tx, actor, current.projectId, input.rollout)
          : (current.autoRollout as ScheduledRolloutSpec | null)
      const [updated] = await tx
        .update(scheduledPublishes)
        .set({
          scheduledAt: at,
          notes: input.notes ?? current.notes,
          autoRollout: spec,
          version: sql`${scheduledPublishes.version} + 1`,
        })
        .where(eq(scheduledPublishes.id, current.id))
        .returning()
      const schedule = updated as ScheduledPublishRow
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.schedule.updated',
        targetType: 'project',
        targetId: current.projectId,
        targetLabel: schedule.id,
        before: { scheduledAt: current.scheduledAt.toISOString() },
        after: {
          scheduleId: schedule.id,
          scheduledAt: schedule.scheduledAt.toISOString(),
          rollout: spec,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return schedule
    })
    if (input.scheduledAt) await this.#armSchedule(row)
    return this.#getSchedule(actor, row.id)
  }

  async cancelSchedule(actor: ReleaseActor, id: string) {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#scheduleRow(tx, actor, id)
      if (row.status !== 'pending')
        throw contractError('SCHEDULED_PUBLISH_STATE_INVALID', { status: row.status })
      await tx
        .update(scheduledPublishes)
        .set({ status: 'cancelled', version: sql`${scheduledPublishes.version} + 1` })
        .where(eq(scheduledPublishes.id, id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.schedule.cancelled',
        targetType: 'project',
        targetId: row.projectId,
        targetLabel: row.id,
        after: { scheduleId: id },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
    return this.#getSchedule(actor, id)
  }

  /** 条件抢占 pending / failed → executing；抢不到返回 null（别的执行者已接手或状态已变）。 */
  async #claimSchedule(
    tx: Tx,
    id: string,
    from: readonly string[],
  ): Promise<ScheduledPublishRow | null> {
    const [row] = await tx
      .update(scheduledPublishes)
      .set({ status: 'executing', error: null })
      .where(and(eq(scheduledPublishes.id, id), inArray(scheduledPublishes.status, [...from])))
      .returning()
    return (row as ScheduledPublishRow | undefined) ?? null
  }

  async #failSchedule(
    tenantId: string,
    row: ScheduledPublishRow,
    reason: string,
    auditActorUserId: string | null,
  ): Promise<'failed'> {
    await withTenant(this.#db, tenantId, async (tx) => {
      const [failed] = await tx
        .update(scheduledPublishes)
        .set({ status: 'failed', error: reason.slice(0, 500) })
        .where(and(eq(scheduledPublishes.id, row.id), eq(scheduledPublishes.status, 'executing')))
        .returning()
      if (failed)
        await appendAudit(tx, {
          tenantId,
          actorUserId: auditActorUserId,
          action: 'release.schedule.failed',
          targetType: 'project',
          targetId: row.projectId,
          targetLabel: row.id,
          after: { scheduleId: row.id, reason: reason.slice(0, 500) },
        })
    })
    return 'failed'
  }

  /**
   * 执行一条已被抢占的待发布：生成版本（带原定下发设置），结果回写行状态与审计。
   * rethrow=true（立即发布）时落 failed 后把原始错误抛回页面，与普通发布的报错一致。
   */
  async #finishExecution(
    tenantId: string,
    row: ScheduledPublishRow,
    actor: ReleaseActor,
    via: 'scheduled' | 'manual',
    rethrow = false,
  ): Promise<'executed' | 'failed'> {
    try {
      const spec = row.autoRollout as ScheduledRolloutSpec | null
      const release = await this.create(actor, {
        projectId: row.projectId,
        notes: row.notes,
        autoRollout: spec
          ? {
              targetKind: spec.targetKind,
              targetGroupId: spec.targetGroupId,
              targetDeviceId: spec.targetDeviceId,
              switchWhen: spec.switchWhen,
            }
          : undefined,
      })
      await withTenant(this.#db, tenantId, async (tx) => {
        const [done] = await tx
          .update(scheduledPublishes)
          .set({ status: 'executed', releaseId: release.id, executedAt: this.#now(), error: null })
          .where(and(eq(scheduledPublishes.id, row.id), eq(scheduledPublishes.status, 'executing')))
          .returning()
        if (done)
          await appendAudit(tx, {
            tenantId,
            actorUserId: actor.userId,
            action: 'release.schedule.executed',
            targetType: 'project',
            targetId: row.projectId,
            targetLabel: row.id,
            after: { scheduleId: row.id, releaseId: release.id, seq: release.seq, via },
          })
      })
      return 'executed'
    } catch (error) {
      await this.#failSchedule(tenantId, row, scheduleFailureReason(error), actor.userId)
      if (rethrow) throw error
      return 'failed'
    }
  }

  /**
   * 执行时复核创建人（任务书口径）：账号还在且未停用、仍是本单位成员、角色仍有发布权限。
   * 通过返回以创建人身份与数据范围构造的 actor；不过返回给人看的原因。
   */
  async #creatorActor(
    tx: Tx,
    row: ScheduledPublishRow,
  ): Promise<{ actor: ReleaseActor } | { failure: string }> {
    if (!row.createdBy) return { failure: '创建人账号已不存在' }
    const [user] = await tx
      .select({ status: users.status, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, row.createdBy))
    if (!user || user.deletedAt || user.status !== 'active') return { failure: '创建人账号已停用' }
    const tenant = await readTenant(tx, row.tenantId)
    if (!tenant) return { failure: '单位已停用' }
    const [membership] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.tenantId, row.tenantId), eq(memberships.userId, row.createdBy)))
    if (membership?.status !== 'active') return { failure: '创建人已不在本单位，或成员状态已停用' }
    const role = await resolveRole(tx, tenant, membership.roleKey)
    if (!role) return { failure: '创建人的角色已不存在' }
    if (!effectivePermissions(role, tenant).includes('release.version.publish'))
      return { failure: '创建人已没有发布权限' }
    return {
      actor: {
        tenantId: row.tenantId,
        userId: row.createdBy,
        scope: { ...parseDataScope(membership.dataScope), userId: row.createdBy },
      },
    }
  }

  /**
   * 到点执行（worker 唤醒与 maintain 兜底共用）：未到期返回 'not-due' 并按新时间重新投递唤醒；
   * 已被取消 / 执行 / 抢占返回 'gone'。失败落 failed、不重试。
   */
  async executeDueSchedule(
    tenantId: string,
    scheduleId: string,
  ): Promise<'executed' | 'failed' | 'not-due' | 'gone'> {
    const prep = await withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(scheduledPublishes)
        .where(eq(scheduledPublishes.id, scheduleId))
      if (row?.status !== 'pending') return { kind: 'gone' as const }
      if (row.scheduledAt > this.#now()) return { kind: 'not-due' as const, row }
      const claimed = await this.#claimSchedule(tx, scheduleId, ['pending'])
      if (!claimed) return { kind: 'gone' as const }
      const check = await this.#creatorActor(tx, claimed)
      return { kind: 'ready' as const, row: claimed, check }
    })
    if (prep.kind === 'gone') return 'gone'
    if (prep.kind === 'not-due') {
      await this.#armSchedule(prep.row)
      return 'not-due'
    }
    if ('failure' in prep.check)
      return this.#failSchedule(tenantId, prep.row, prep.check.failure, prep.row.createdBy)
    return this.#finishExecution(tenantId, prep.row, prep.check.actor, 'scheduled')
  }

  /** 立即发布：待执行的提前发、失败的手动补发。以当前操作人身份执行，生成失败按普通发布把错误抛回页面。 */
  async runScheduleNow(actor: ReleaseActor, id: string) {
    const claimed = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const row = await this.#scheduleRow(tx, actor, id)
      const got = await this.#claimSchedule(tx, id, ['pending', 'failed'])
      if (!got) throw contractError('SCHEDULED_PUBLISH_STATE_INVALID', { status: row.status })
      return got
    })
    await this.#finishExecution(actor.tenantId, claimed, actor, 'manual', true)
    return this.#getSchedule(actor, id)
  }

  /** 每分钟（worker）：到点的定时发布执行、到点的定时下发开跑、过期指令的目标标失败、补推进行中的下发。 */
  /**
   * 精确推进（I2）：只做与时间点强相关的事——到点的排程下发开跑、退避到点的自动
   * 重发派发、到点的定时发布执行。此前这些全靠 60 秒维护循环兜底：退避设计
   * 5/10/20/40 秒，实测却拖成 14/61/59/60 秒，排程下发也晚约 59 秒。
   * 由 server 以 1 秒节拍调用（到点误差 ≤ 节拍）；全量清扫（过期回收等）仍归 maintain。
   * advance/claim 都有状态守卫，与 maintain 并发调用不重复派发。
   */
  async tick(tenantIds: readonly string[]) {
    const now = this.#now()
    for (const tenantId of tenantIds) {
      const dueRolloutIds = await withTenant(this.#db, tenantId, async (tx) => {
        const started = await tx
          .update(rollouts)
          .set({ status: 'running' })
          .where(and(eq(rollouts.status, 'scheduled'), lte(rollouts.scheduledAt, now)))
          .returning({ id: rollouts.id })
        const pendingResends = await tx
          .select({
            rolloutId: rolloutTargets.rolloutId,
            retryCount: rolloutTargets.retryCount,
            updatedAt: rolloutTargets.updatedAt,
          })
          .from(rolloutTargets)
          .innerJoin(rollouts, eq(rollouts.id, rolloutTargets.rolloutId))
          .where(
            and(
              eq(rollouts.status, 'running'),
              eq(rolloutTargets.status, 'pending'),
              eq(rolloutTargets.errorCode, AUTO_RESEND_CODE),
            ),
          )
        const ids = new Set(started.map((r) => r.id))
        for (const p of pendingResends) {
          if (p.updatedAt.getTime() + resendBackoffMs(p.retryCount) <= now.getTime())
            ids.add(p.rolloutId)
        }
        return [...ids]
      })
      for (const id of dueRolloutIds) await this.advance(tenantId, id)
      // 派出去却一直没有回执的目标：重投同一条指令，别让终端一直停在「有新内容正在更新」
      await this.#redeliverStale(tenantId, now)
      const duePublishes = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select({ id: scheduledPublishes.id })
          .from(scheduledPublishes)
          .where(
            and(eq(scheduledPublishes.status, 'pending'), lte(scheduledPublishes.scheduledAt, now)),
          )
          .orderBy(scheduledPublishes.scheduledAt)
          .limit(20),
      )
      for (const d of duePublishes) {
        try {
          await this.executeDueSchedule(tenantId, d.id)
        } catch (error) {
          this.#log.warn({ err: error, scheduleId: d.id }, '定时发布执行出错')
        }
      }
    }
  }

  async maintain(tenantIds: readonly string[]) {
    const now = this.#now()
    for (const tenantId of tenantIds) {
      // 定时发布兜底：回收卡住的 executing（进程中断遗留，落 failed 不重试），再执行到点的待发布
      const due = await withTenant(this.#db, tenantId, async (tx) => {
        await tx
          .update(scheduledPublishes)
          .set({
            status: 'failed',
            error: '执行中断（服务重启或超时），未自动重试；请在待发布列表里点「立即发布」补发',
          })
          .where(
            and(
              eq(scheduledPublishes.status, 'executing'),
              lt(scheduledPublishes.updatedAt, new Date(now.getTime() - 15 * 60 * 1000)),
            ),
          )
        return tx
          .select({ id: scheduledPublishes.id })
          .from(scheduledPublishes)
          .where(
            and(eq(scheduledPublishes.status, 'pending'), lte(scheduledPublishes.scheduledAt, now)),
          )
          .orderBy(scheduledPublishes.scheduledAt)
          .limit(20)
      })
      for (const d of due) {
        try {
          await this.executeDueSchedule(tenantId, d.id)
        } catch (error) {
          this.#log.warn({ err: error, scheduleId: d.id }, '定时发布执行出错')
        }
      }
      const open = await withTenant(this.#db, tenantId, async (tx) => {
        await tx
          .update(rollouts)
          .set({ status: 'running' })
          .where(and(eq(rollouts.status, 'scheduled'), lte(rollouts.scheduledAt, now)))
        const expired = (
          await tx.execute(sql`
            update rollout_targets t set status = 'failed', error_code = 'EXPIRED',
                   error_message = '设备超过 7 天没上线，指令过期', updated_at = ${now}, finished_at = ${now}
              from device_commands c
             where c.id = t.command_id and c.status = 'expired'
               and t.status in ('queued', 'downloading', 'verifying', 'waiting_idle', 'switching')
            returning t.rollout_id`)
        ).rows as Array<{ rollout_id: string }>
        const running = await tx
          .select({ id: rollouts.id })
          .from(rollouts)
          .where(eq(rollouts.status, 'running'))
        return [...new Set([...running.map((r) => r.id), ...expired.map((e) => e.rollout_id)])]
      })
      for (const id of open) await this.advance(tenantId, id)
    }
  }
}

function summarizeChanges(
  previous: ReleaseRow | undefined,
  manifest: { files: Array<{ path: string; sha256: string; size: number }> },
  stats: StoredStats,
): ReleaseChanges {
  const after = stats.poiDigest ?? {}
  const prevStats = previous?.stats as StoredStats | undefined
  const before = prevStats?.poiDigest ?? {}
  const item = (id: string, d: PoiDigest) => ({ id, name: d[id]?.[0] ?? id })
  const prevFiles = new Map(
    (
      (previous?.manifest as { files?: Array<{ path: string; sha256: string }> } | null)?.files ??
      []
    ).map((f) => [f.path, f.sha256]),
  )
  const nextFiles = new Set(manifest.files.map((f) => f.path))
  return {
    previousSeq: previous?.seq ?? null,
    poisAdded: Object.keys(after)
      .filter((id) => !before[id])
      .map((id) => item(id, after)),
    poisModified: Object.keys(after)
      .filter((id) => before[id] && before[id][1] !== after[id]?.[1])
      .map((id) => item(id, after)),
    poisRemoved: Object.keys(before)
      .filter((id) => !after[id])
      .map((id) => item(id, before)),
    filesAdded: manifest.files.filter((f) => !prevFiles.has(f.path)).length,
    filesChanged: manifest.files.filter(
      (f) => prevFiles.has(f.path) && prevFiles.get(f.path) !== f.sha256,
    ).length,
    filesRemoved: [...prevFiles.keys()].filter((p) => !nextFiles.has(p)).length,
    bytesBefore: prevStats ? prevStats.bytes : null,
    bytesAfter: stats.bytes,
    texts: sizedChanges(stats.textDigest, prevStats?.textDigest, !!previous),
    audio: (() => {
      const base = sizedChanges(stats.audioDigest, prevStats?.audioDigest, !!previous)
      if (!base) return null
      const known = new Set(Object.values(prevStats?.audioDigest ?? {}).map(([h]) => h))
      const fresh = new Map<string, number>()
      for (const [hash, bytes] of Object.values(stats.audioDigest ?? {}))
        if (!known.has(hash)) fresh.set(hash, bytes)
      return { ...base, bytesNew: [...fresh.values()].reduce((n, b) => n + b, 0) }
    })(),
  }
}

/** 文本 / 音频的增删改计数与大小；本版没有摘要（v1.1 之前生成的）时为 null。上一版没有摘要时全算新增、bytesBefore 为 null */
function sizedChanges(
  after: SizedDigest | undefined,
  before: SizedDigest | undefined,
  hasPrevious: boolean,
) {
  if (!after) return null
  const prev = before ?? {}
  const keys = Object.keys(after)
  const sum = (d: SizedDigest) => Object.values(d).reduce((n, [, b]) => n + b, 0)
  return {
    entries: keys.length,
    added: keys.filter((k) => !prev[k]).length,
    changed: keys.filter((k) => prev[k] && prev[k][0] !== after[k]?.[0]).length,
    removed: Object.keys(prev).filter((k) => !after[k]).length,
    bytes: sum(after),
    bytesBefore: hasPrevious && before ? sum(before) : null,
  }
}
