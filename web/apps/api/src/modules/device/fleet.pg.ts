import {
  ACTIVATION_CODE_DEFAULT_TTL_DAYS,
  ACTIVATION_CODE_LENGTH,
  COMMAND_DEFAULT_TTL_SECONDS,
  COMMAND_FINAL_STATUSES,
  commandParamsSchemas,
  DEFAULT_DEVICE_NAMING,
  DEVICE_CODE_LENGTH,
  DEVICE_CODE_TTL_SECONDS,
  DEVICE_PROTOCOL_VERSION,
  DEVICE_TOKEN_CLOCK_SKEW_SECONDS,
  DEVICE_TOKEN_TTL_SECONDS,
  type Device,
  type DeviceActivation,
  type DeviceCommand,
  type DeviceCommandKind,
  type DeviceCommandStatus,
  type DeviceDesiredConfig,
  type DeviceHeartbeat,
  type DeviceHeartbeatPayload,
  type DeviceOfflineSummary,
  type DeviceSlot,
  deviceHardwareSchema,
  deviceRotateSigningInput,
  deviceTokenSigningInput,
  type EventType,
  formatActivationCode,
  formatDeviceName,
  type IssuedActivationCode,
  isWellFormedCode,
  normalizeDeviceCode,
  SHORT_ACTIVATION_CODE_DEFAULT_TTL_MINUTES,
  SHORT_ACTIVATION_CODE_LENGTH,
} from '@zhijing/contract'
import { buildCursorPage, uuidv7 } from '@zhijing/core'
import {
  type ActivationCodeRow,
  activationCodes,
  and,
  appendToOutbox,
  asc,
  type Database,
  type DeviceCommandRow,
  type DeviceRegistrationRow,
  type DeviceSlotRow,
  desc,
  deviceCommands,
  deviceCredentials,
  deviceCredentialTombstones,
  deviceGroups,
  deviceHeartbeats,
  deviceRegistrations,
  deviceSlots,
  devices,
  deviceTypes,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  type OutboxEvent,
  platformSettings,
  projects,
  type SQL,
  spaces,
  sql,
  type Transaction,
  terminalCustomizations,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { buildEvent } from '../../events.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import {
  operationSnapshotChanged,
  recordSpaceOperation,
  slotOperationSnapshot,
} from '../space/operations.pg.js'
import { parseIdCursor } from '../space/repository.js'
import { type DeviceBus, kickMessage, NullDeviceBus } from './bus.js'
import { randomCode, randomToken, sameHash, sha256Hex } from './codes.js'
import {
  actualConfig,
  appliedFromAck,
  configKindForKey,
  desiredFromCommand,
  isConfigCommandKind,
  mismatchedKeys,
} from './config.js'
import { assessHealthByRules, type HealthAssessor, type HealthHistory } from './health.js'
import { toDevice, withConfigState } from './repository.pg.js'
import { type DeviceTokenSigner, isP256Spki, verifyDeviceSignature } from './tokens.js'
import { screenshotKey, type UploadSigner } from './uploads.js'

/** 后台调用者（来自会话；匿名期接口为 null） */
export interface Actor {
  tenantId: string
  userId: string | null
  scope: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface DeviceFleetOptions {
  db: Database
  signer: DeviceTokenSigner
  bus?: DeviceBus
  /** 在役设备上限（许可证）；null 不限 */
  deviceQuota?: () => Promise<number | null>
  /** 设备网关对外地址（wss://…/v1/device/connect）；null 时终端用 api 同域 */
  gatewayUrl?: string | null
  /** 后台地址，用于设备码二维码直达认领页 */
  adminUrl?: string | null
  health?: HealthAssessor
  /** 截屏签名上传地址；不传时截屏指令 uploadUrl 为 null（终端内联小图） */
  uploads?: UploadSigner
  /**
   * 任何会改变设备层输入的操作（新建/挪动/删除/退役设备位、绑定/解绑）后的统一钩子：
   * 重建设备层覆盖并对账受影响设备。与具体设备无关，失败只记日志、不回滚操作。
   */
  onDeviceLayersChanged?: (info: { tenantId: string; projectId: string }) => Promise<void>
  /**
   * 换机（同设备位重新激活）时在激活事务内调用：把旧机当前生效的下发过户给新机。
   * 实现在 ReleaseService.inheritOnReplace（R4 返工）；钩子未挂时不做下发过户。
   */
  onDeviceReplaced?: (
    tx: Tx,
    info: { tenantId: string; oldDeviceId: string; newDeviceId: string },
  ) => Promise<void>
  now?: () => Date
}

type Tx = Transaction
type SlotInput = {
  spaceId?: string | null | undefined
  position?: { pixel: { x: number; y: number }; floor: number } | null | undefined
  heading?: number | null | undefined
  orientation?: DeviceSlot['orientation'] | undefined
  screen?: DeviceSlot['screen'] | undefined
  tags?: string[] | undefined
  deviceTypeId?: string | undefined
}

const OPEN_STATUSES = ['queued', 'delivered', 'acknowledged'] as const
const isFinal = (status: string) => (COMMAND_FINAL_STATUSES as readonly string[]).includes(status)
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function toCommand(row: DeviceCommandRow): DeviceCommand {
  return {
    id: row.id,
    tenantId: row.tenantId,
    deviceId: row.deviceId,
    kind: row.kind as DeviceCommandKind,
    params: (row.params ?? {}) as Record<string, unknown>,
    status: row.status as DeviceCommandStatus,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    expiresAt: row.expiresAt.toISOString(),
    deliveredAt: iso(row.deliveredAt),
    acknowledgedAt: iso(row.acknowledgedAt),
    completedAt: iso(row.completedAt),
    result: (row.result ?? null) as Record<string, unknown> | null,
    error: (row.error ?? null) as DeviceCommand['error'],
  }
}

/**
 * 设备闭环服务（docs/历史/M1-实施计划.md §3）：注册、两种激活、凭据与令牌、吊销与退役、设备位与激活码、指令、上行处理。
 * 租户内的读写一律在 withTenant 里（RLS）；匿名期只碰全局表 device_registrations 与两个 SECURITY DEFINER 查找函数。
 */
export class DeviceFleetService {
  readonly #db: Database
  readonly #signer: DeviceTokenSigner
  readonly bus: DeviceBus
  readonly #quota: () => Promise<number | null>
  readonly #gatewayUrl: string | null
  readonly #adminUrl: string | null
  readonly #assess: HealthAssessor
  readonly #uploads: UploadSigner | null
  readonly #now: () => Date
  #onDeviceLayersChanged: DeviceFleetOptions['onDeviceLayersChanged']
  #onDeviceReplaced: DeviceFleetOptions['onDeviceReplaced']

  constructor(options: DeviceFleetOptions) {
    this.#db = options.db
    this.#signer = options.signer
    this.bus = options.bus ?? new NullDeviceBus()
    this.#quota = options.deviceQuota ?? (async () => null)
    this.#gatewayUrl = options.gatewayUrl ?? null
    this.#adminUrl = options.adminUrl ?? null
    this.#assess = options.health ?? assessHealthByRules
    this.#uploads = options.uploads ?? null
    this.#onDeviceLayersChanged = options.onDeviceLayersChanged
    this.#onDeviceReplaced = options.onDeviceReplaced
    this.#now = options.now ?? (() => new Date())
  }

  /** 设备层输入变化钩子后挂（server.ts 在发布服务构造完后调用） */
  setDeviceLayersChangedHook(hook: NonNullable<DeviceFleetOptions['onDeviceLayersChanged']>): void {
    this.#onDeviceLayersChanged = hook
  }

  /** 换机下发过户钩子后挂（server.ts 在发布服务构造完后调用） */
  setDeviceReplacedHook(hook: NonNullable<DeviceFleetOptions['onDeviceReplaced']>): void {
    this.#onDeviceReplaced = hook
  }

  /** 设备位/绑定变化后统一入口：重建覆盖 + 对账受影响设备；失败不影响已落库的操作 */
  async #notifyDeviceLayersChanged(actor: Actor, projectId: string): Promise<void> {
    if (!this.#onDeviceLayersChanged) return
    try {
      await this.#onDeviceLayersChanged({ tenantId: actor.tenantId, projectId })
    } catch {
      /* 覆盖重建/对账失败由下次下发或重连兜底，不回滚设备位操作 */
    }
  }

  // ── 匿名期：注册、轮询、激活码激活、换令牌 ─────────────────

  async register(
    input: {
      hardware: {
        fingerprint: string
        model: string
        manufacturer: string | null
        serialNumber: string | null
        macAddress: string | null
        osVersion: string
        appVersion: string
        screen: unknown
      }
      publicKey: { algorithm: 'ES256'; spki: string }
    },
    ip: string,
  ) {
    if (!isP256Spki(input.publicKey.spki))
      throw contractError('VALIDATION_FAILED', {
        issues: [{ path: ['publicKey', 'spki'], message: '不是 P-256 公钥（SPKI DER 的 base64）' }],
      })
    const now = this.#now()
    const expiresAt = new Date(now.getTime() + DEVICE_CODE_TTL_SECONDS * 1000)
    const pollToken = randomToken()
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomCode(DEVICE_CODE_LENGTH)
      try {
        const row = await this.#db.transaction(async (tx) => {
          // 同一硬件重新注册 = 设备码轮换：旧码立即失效
          await tx
            .update(deviceRegistrations)
            .set({ status: 'superseded' })
            .where(
              and(
                eq(deviceRegistrations.fingerprint, input.hardware.fingerprint),
                eq(deviceRegistrations.status, 'pending'),
              ),
            )
          const [inserted] = await tx
            .insert(deviceRegistrations)
            .values({
              fingerprint: input.hardware.fingerprint,
              hardware: input.hardware,
              publicKey: input.publicKey.spki,
              keyAlgorithm: input.publicKey.algorithm,
              deviceCodeHash: sha256Hex(code),
              pollTokenHash: sha256Hex(pollToken),
              expiresAt,
              ipAddress: ip,
            })
            .returning({ id: deviceRegistrations.id })
          return inserted as { id: string }
        })
        return {
          registrationId: row.id,
          pollToken,
          deviceCode: code,
          expiresAt: expiresAt.toISOString(),
          claimUrl: this.#adminUrl
            ? `${this.#adminUrl.replace(/\/$/, '')}/devices/claim?code=${code}`
            : null,
          pollWaitSeconds: 25,
        }
      } catch (error) {
        // 设备码撞上另一台待认领终端（6 位约 10 亿种，在等终端很少）：换一个重试
        if ((error as { code?: string }).code !== '23505') throw error
      }
    }
    throw contractError('INTERNAL_ERROR')
  }

  /** 读注册并校验 pollToken；无效统一 DEVICE_REGISTRATION_INVALID（不泄露是否存在） */
  async #registration(id: string, pollToken: string): Promise<DeviceRegistrationRow> {
    const [row] = await this.#db
      .select()
      .from(deviceRegistrations)
      .where(eq(deviceRegistrations.id, id))
    if (!row || !sameHash(pollToken, row.pollTokenHash))
      throw contractError('DEVICE_REGISTRATION_INVALID')
    return row
  }

  #pollResult(row: DeviceRegistrationRow) {
    let state = row.status as 'pending' | 'activated' | 'expired' | 'superseded'
    if (state === 'pending' && row.expiresAt <= this.#now()) state = 'expired'
    return {
      state,
      activation:
        state === 'activated' ? ((row.activation ?? null) as DeviceActivation | null) : null,
    }
  }

  async poll(
    input: { registrationId: string; pollToken: string; waitSeconds: number },
    signal?: AbortSignal,
  ) {
    const deadline = Date.now() + input.waitSeconds * 1000
    let row = await this.#registration(input.registrationId, input.pollToken)
    for (;;) {
      const result = this.#pollResult(row)
      if (result.state !== 'pending' || Date.now() >= deadline || signal?.aborted) {
        if (result.state === 'expired' && row.status === 'pending')
          await this.#db
            .update(deviceRegistrations)
            .set({ status: 'expired' })
            .where(
              and(eq(deviceRegistrations.id, row.id), eq(deviceRegistrations.status, 'pending')),
            )
        return result
      }
      await sleep(Math.min(1000, Math.max(0, deadline - Date.now())))
      const [next] = await this.#db
        .select()
        .from(deviceRegistrations)
        .where(eq(deviceRegistrations.id, row.id))
      if (!next) throw contractError('DEVICE_REGISTRATION_INVALID')
      row = next
    }
  }

  /** 路径 B：终端输入激活码 */
  async activateWithCode(
    input: { registrationId: string; pollToken: string; activationCode: string },
    ip: string,
  ) {
    const registration = await this.#registration(input.registrationId, input.pollToken)
    if (this.#pollResult(registration).state !== 'pending')
      throw contractError('DEVICE_REGISTRATION_INVALID')
    const code = normalizeDeviceCode(input.activationCode)
    // 两种长度都收：后台刚发的 6 位短码，以及印在旧标签上的 12 位长码
    if (
      !isWellFormedCode(code, SHORT_ACTIVATION_CODE_LENGTH) &&
      !isWellFormedCode(code, ACTIVATION_CODE_LENGTH)
    )
      throw contractError('ACTIVATION_CODE_INVALID')
    const found = await this.#db.execute<{
      id: string
      tenant_id: string
      slot_id: string
      expires_at: Date
      used_at: Date | null
      voided_at: Date | null
    }>(sql`select * from app_find_activation_code(${sha256Hex(code)})`)
    const hit = found.rows[0]
    if (!hit || hit.used_at || hit.voided_at || new Date(hit.expires_at) <= this.#now())
      throw contractError('ACTIVATION_CODE_INVALID')
    await this.#bind({
      tenantId: hit.tenant_id,
      slotId: hit.slot_id,
      registration,
      method: 'activation_code',
      // 激活码重发即用于换机：设备位上的旧设备自动退役
      replace: true,
      actor: { tenantId: hit.tenant_id, userId: null, scope: undefined, ip },
      activationCodeId: hit.id,
    })
    const [after] = await this.#db
      .select()
      .from(deviceRegistrations)
      .where(eq(deviceRegistrations.id, registration.id))
    return this.#pollResult(after as DeviceRegistrationRow)
  }

  /** 设备私钥签名换访问令牌（时间窗 + nonce 防重放由调用方先做 nonce 声明） */
  async issueToken(input: {
    deviceId: string
    credentialId: string
    timestamp: string
    nonce: string
    signature: string
  }) {
    const now = this.#now()
    const cred = await this.#verifiedCredential(
      input,
      deviceTokenSigningInput(input),
      input.signature,
      now,
    )
    const { token, claims } = this.#signer.sign(
      {
        sub: cred.device_id,
        tid: cred.tenant_id,
        pid: cred.project_id,
        sid: cred.slot_id,
        cid: input.credentialId,
      },
      DEVICE_TOKEN_TTL_SECONDS,
      now,
    )
    return {
      accessToken: token,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
      gatewayUrl: this.#gatewayUrl,
      serverTime: now.toISOString(),
    }
  }

  /**
   * 终端签名校验（换令牌与轮换共用）：时钟偏差单独给错误码并带服务器时间（终端据此校准后重试，不会误当成吊销清凭据）；
   * 签名通过（确是这台终端）才告诉它凭据的真实状态，免得拿凭据 ID 就能探测吊销情况。
   */
  async #verifiedCredential(
    input: { deviceId: string; credentialId: string; timestamp: string },
    message: string,
    signature: string,
    now: Date,
  ) {
    if (
      Math.abs(new Date(input.timestamp).getTime() - now.getTime()) >
      DEVICE_TOKEN_CLOCK_SKEW_SECONDS * 1000
    )
      throw contractError('DEVICE_CLOCK_SKEW', { serverTime: now.toISOString() })
    const found = await this.#db.execute<{
      tenant_id: string
      device_id: string
      project_id: string
      slot_id: string | null
      algorithm: string
      public_key: string
      status: string
      lifecycle: string
    }>(sql`select * from app_device_credential(${input.credentialId}::uuid)`)
    const cred = found.rows[0]
    if (!cred) {
      // R3 返工：凭据行不存在（设备多半已被删除）——查墓碑（0032）。墓碑公钥验签
      // 通过（确是原终端）才回 DEVICE_CREDENTIAL_REVOKED，让它清凭据回激活页；
      // 验签不过照旧 AUTH_FAILED，避免凭 credentialId 枚举设备存亡。
      const tomb = await this.#db.execute<{ device_id: string; public_key: string }>(
        sql`select * from app_device_credential_tombstone(${input.credentialId}::uuid)`,
      )
      const t = tomb.rows[0]
      if (
        t &&
        t.device_id === input.deviceId &&
        verifyDeviceSignature(t.public_key, message, signature)
      )
        throw contractError('DEVICE_CREDENTIAL_REVOKED')
      throw contractError('DEVICE_AUTH_FAILED')
    }
    if (cred.device_id !== input.deviceId) throw contractError('DEVICE_AUTH_FAILED')
    if (!verifyDeviceSignature(cred.public_key, message, signature))
      throw contractError('DEVICE_AUTH_FAILED')
    if (cred.lifecycle !== 'active') throw contractError('DEVICE_RETIRED')
    if (cred.status !== 'active') throw contractError('DEVICE_CREDENTIAL_REVOKED')
    return cred
  }

  /**
   * 凭据轮换（device-auth/rotate）：旧私钥签名 + 新私钥签名都通过后，同一事务里把旧凭据标为 rotated、登记新凭据；
   * 并发的两次轮换只有一次能把旧凭据从 active 改掉，另一次回 DEVICE_CREDENTIAL_REVOKED。
   * 提交后把旧凭据写进网关吊销表：旧凭据签的令牌不能再连网关或续期；在线会话由终端用新令牌 auth.refresh 续上，不断线。
   */
  async rotateCredential(input: {
    deviceId: string
    credentialId: string
    timestamp: string
    nonce: string
    newPublicKey: { algorithm: 'ES256'; spki: string }
    signature: string
    newSignature: string
  }) {
    const now = this.#now()
    const message = deviceRotateSigningInput(input)
    const cred = await this.#verifiedCredential(input, message, input.signature, now)
    if (
      !isP256Spki(input.newPublicKey.spki) ||
      input.newPublicKey.spki === cred.public_key ||
      !verifyDeviceSignature(input.newPublicKey.spki, message, input.newSignature)
    )
      throw contractError('DEVICE_AUTH_FAILED')
    const created = await withTenant(this.#db, cred.tenant_id, async (tx) => {
      const [old] = await tx
        .update(deviceCredentials)
        .set({ status: 'rotated', revokedAt: now })
        .where(
          and(
            eq(deviceCredentials.id, input.credentialId),
            eq(deviceCredentials.deviceId, input.deviceId),
            eq(deviceCredentials.status, 'active'),
          ),
        )
        .returning({ id: deviceCredentials.id })
      if (!old) throw contractError('DEVICE_CREDENTIAL_REVOKED')
      const [next] = await tx
        .insert(deviceCredentials)
        .values({
          tenantId: cred.tenant_id,
          deviceId: input.deviceId,
          algorithm: input.newPublicKey.algorithm,
          publicKey: input.newPublicKey.spki,
          issuedAt: now,
        })
        .returning({ id: deviceCredentials.id })
      return next as { id: string }
    })
    try {
      await this.bus.markRevoked([input.credentialId])
    } catch {
      /* 尽力而为：吊销已落库，旧凭据换不到令牌；已签出的旧令牌最多再活一个令牌周期 */
    }
    return {
      credentialId: created.id,
      rotatedAt: now.toISOString(),
      serverTime: now.toISOString(),
    }
  }

  /** 校验设备访问令牌（终端调 api 的设备侧接口用：查期望内容版本等） */
  verifyAccessToken(accessToken: string) {
    const claims = this.#signer.verify(accessToken, this.#now())
    if (!claims) throw contractError('DEVICE_AUTH_FAILED')
    return claims
  }

  // ── 后台：设备码认领（路径 A）─────────────────────────────

  async claim(
    actor: Actor,
    input: {
      deviceCode: string
      slotId?: string | undefined
      newSlot?:
        | {
            projectId: string
            name: string
            spaceId?: string | null | undefined
            position?: { pixel: { x: number; y: number }; floor: number } | null | undefined
            heading?: number | null | undefined
          }
        | undefined
      replace: boolean
    },
  ): Promise<Device> {
    const code = normalizeDeviceCode(input.deviceCode)
    if (!isWellFormedCode(code, DEVICE_CODE_LENGTH)) throw contractError('DEVICE_CODE_INVALID')
    const [registration] = await this.#db
      .select()
      .from(deviceRegistrations)
      .where(
        and(
          eq(deviceRegistrations.deviceCodeHash, sha256Hex(code)),
          eq(deviceRegistrations.status, 'pending'),
        ),
      )
    if (!registration || registration.expiresAt <= this.#now())
      throw contractError('DEVICE_CODE_INVALID')
    let slotId = input.slotId
    if (!slotId && input.newSlot) {
      const created = await this.createSlot(actor, { ...input.newSlot, withCode: false })
      slotId = created.slot.id
    }
    return this.#bind({
      tenantId: actor.tenantId,
      slotId: slotId as string,
      registration,
      method: 'device_code',
      replace: input.replace,
      actor,
      activationCodeId: null,
    })
  }

  /** 把注册中的终端绑到设备位：建设备与凭据、旧设备退役、写审计与事件。两种激活路径共用。 */
  async #bind(args: {
    tenantId: string
    slotId: string
    registration: DeviceRegistrationRow
    method: 'device_code' | 'activation_code'
    replace: boolean
    actor: Actor
    activationCodeId: string | null
  }): Promise<Device> {
    const { tenantId, registration, actor } = args
    const now = this.#now()
    const hw = registration.hardware as {
      fingerprint: string
      model: string
      serialNumber: string | null
      macAddress: string | null
      osVersion: string
      appVersion: string
      capabilities?: Record<string, unknown> | null
    }
    const revoked: string[] = []
    const kicked: string[] = []
    const device = await withTenant(this.#db, tenantId, async (tx) => {
      // T2 返工五：要动的设备位一次按 id 排序锁齐——先预读 occupying 定出
      // 锁集合（目标位＋旧设备所在的旧位），排序后一趟锁完，再读权威数据。
      // 返工四是「目标位先锁、旧位排序后补」，两台硬件同时对调位置时两个
      // #bind 仍能各持一个目标位、互等对方的旧位（同类死锁，40P01）。
      // 预读只用来定锁集合、不作任何判断依据；锁齐后的复读才是权威。
      const occupyingPre = await tx
        .select({ slotId: devices.slotId })
        .from(devices)
        .where(
          and(
            eq(devices.lifecycle, 'active'),
            isNull(devices.deletedAt),
            sql`(${devices.slotId} = ${args.slotId} or ${devices.hardwareFingerprint} = ${hw.fingerprint})`,
          ),
        )
      const lockSet = new Set<string>([args.slotId])
      for (const d of occupyingPre) if (d.slotId) lockSet.add(d.slotId)
      for (const slotId of [...lockSet].sort()) await this.#lockSlot(tx, slotId)

      const slotRows = await tx
        .select({ slot: deviceSlots, projectName: projects.name })
        .from(deviceSlots)
        .innerJoin(projects, eq(projects.id, deviceSlots.projectId))
        .where(
          and(
            eq(deviceSlots.id, args.slotId),
            isNull(deviceSlots.deletedAt),
            ne(deviceSlots.status, 'retired'),
            this.#scoped(actor.scope),
          ),
        )
        .for('update', { of: deviceSlots })
      const found = slotRows[0]
      if (!found) throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId: args.slotId })
      const { slot, projectName } = found

      // 同一张注册不能用两次（并发认领时只有一个成功）
      const [claimed] = await tx
        .update(deviceRegistrations)
        .set({ status: 'activated', activatedAt: now, activatedTenantId: tenantId })
        .where(
          and(
            eq(deviceRegistrations.id, registration.id),
            eq(deviceRegistrations.status, 'pending'),
          ),
        )
        .returning({ id: deviceRegistrations.id })
      if (!claimed)
        throw contractError(
          args.method === 'device_code' ? 'DEVICE_CODE_INVALID' : 'DEVICE_REGISTRATION_INVALID',
        )

      // 要退役的旧设备：设备位上的在役设备（换机），以及同一硬件在本租户别处的在役记录（硬件挪位）
      // 锁齐后的复读才是权威（预读只用来定锁集合）
      const occupying = await tx
        .select()
        .from(devices)
        .where(
          and(
            eq(devices.lifecycle, 'active'),
            isNull(devices.deletedAt),
            sql`(${devices.slotId} = ${slot.id} or ${devices.hardwareFingerprint} = ${hw.fingerprint})`,
          ),
        )
      // 预读与锁齐之间新激活进来、复读才出现的设备位：增量补锁（极小概率；
      // 补完以复读结果为准）。正常路径下集合不变，这一段不执行。
      const extraSlotIds = [
        ...new Set(
          occupying.map((d) => d.slotId).filter((s): s is string => s !== null && !lockSet.has(s)),
        ),
      ].sort()
      for (const extraSlotId of extraSlotIds) await this.#lockSlot(tx, extraSlotId)
      const onSlot = occupying.find((d) => d.slotId === slot.id)
      if (onSlot && !args.replace)
        throw contractError('DEVICE_SLOT_OCCUPIED', { slotId: slot.id, deviceId: onSlot.id })

      const quota = await this.#quota()
      if (quota !== null) {
        const { rows } = await tx.execute<{ n: string }>(sql`select app_active_device_count() as n`)
        const active = Number(rows[0]?.n ?? 0) - occupying.length
        if (active >= quota) throw contractError('DEVICE_QUOTA_EXCEEDED', { limit: quota })
      }

      for (const old of occupying) {
        await tx
          .update(devices)
          .set({ lifecycle: 'retired', retiredAt: now, version: sql`${devices.version} + 1` })
          .where(eq(devices.id, old.id))
        const creds = await tx
          .update(deviceCredentials)
          .set({ status: 'revoked', revokedAt: now })
          .where(
            and(eq(deviceCredentials.deviceId, old.id), eq(deviceCredentials.status, 'active')),
          )
          .returning({ id: deviceCredentials.id })
        revoked.push(...creds.map((c) => c.id))
        kicked.push(old.id)
        if (old.slotId && old.slotId !== slot.id)
          await tx
            .update(deviceSlots)
            .set({ status: 'pending' })
            .where(eq(deviceSlots.id, old.slotId))
      }

      const [created] = await tx
        .insert(devices)
        .values({
          tenantId,
          projectId: slot.projectId,
          spaceId: slot.spaceId,
          name: slot.name,
          model: hw.model,
          serialNumber: hw.serialNumber,
          x: slot.x,
          y: slot.y,
          floor: slot.floor,
          softwareVersion: hw.appVersion,
          os: hw.osVersion,
          slotId: slot.id,
          registrationId: registration.id,
          hardwareFingerprint: hw.fingerprint,
          macAddress: hw.macAddress,
          activatedAt: now,
          ipAddress: registration.ipAddress,
          capabilities: hw.capabilities ?? null,
        })
        .returning()
      const row = created as typeof devices.$inferSelect
      const [credential] = await tx
        .insert(deviceCredentials)
        .values({
          tenantId,
          deviceId: row.id,
          algorithm: registration.keyAlgorithm,
          publicKey: registration.publicKey,
        })
        .returning({ id: deviceCredentials.id })
      // 换机继承：按设备位走的（名称、坐标、期望配置、槽位层定制）天然跟着设备位；
      // 按设备 id 记的三样必须在同一事务里过户，否则新机悄悄丢内容：
      // ① 单台定制旧写法层（scope_kind='device'，0012）改挂新设备（B1-2d，保留）；
      // ② 设备组名单里的旧机 id 换成新机（R5，名单跟设备位走）；
      // ③ 下发只继承旧机当前生效的那一个目标（R4，ReleaseService.inheritOnReplace）——
      //    B1-2d 的旧实现把旧机历史上所有单台下发都过户，新机会装回旧版本，已废。
      if (onSlot) {
        await tx
          .update(terminalCustomizations)
          .set({
            scopeDeviceId: row.id,
            version: sql`${terminalCustomizations.version} + 1`,
            updatedAt: now,
          })
          .where(
            and(
              eq(terminalCustomizations.scopeDeviceId, onSlot.id),
              eq(terminalCustomizations.scopeKind, 'device'),
            ),
          )
        // ② 设备组名单跟设备位走（R5，总控已定）：名单里的旧机 id 换成新机，
        //    去重、组 version+1、写审计（口径同 release.group.updated）；组下发由
        //    ③ 的 inheritOnReplace 按「当前生效」口径给新机补目标。
        const groups = await tx
          .select()
          .from(deviceGroups)
          .where(
            and(
              eq(deviceGroups.tenantId, tenantId),
              sql`${onSlot.id}::uuid = ANY(${deviceGroups.deviceIds})`,
            ),
          )
        for (const g of groups) {
          const nextIds = [...new Set(g.deviceIds.map((x) => (x === onSlot.id ? row.id : x)))]
          await tx
            .update(deviceGroups)
            .set({
              deviceIds: nextIds,
              version: sql`${deviceGroups.version} + 1`,
              updatedAt: now,
            })
            .where(eq(deviceGroups.id, g.id))
          await appendAudit(tx, {
            tenantId,
            actorUserId: actor.userId,
            action: 'release.group.updated',
            targetType: 'project',
            targetId: g.projectId,
            targetLabel: g.name,
            after: {
              groupId: g.id,
              memberReplaced: { from: onSlot.id, to: row.id },
              via: 'device_replace',
            },
            ...(actor.ip ? { ip: actor.ip } : {}),
            userAgent: actor.userAgent,
            ...(actor.traceId ? { traceId: actor.traceId } : {}),
          })
        }
        // ③ 下发过户（R4）：只继承旧机当前生效的那一个目标，逻辑在
        //    ReleaseService.inheritOnReplace，经钩子在同一事务里执行。
        if (this.#onDeviceReplaced)
          await this.#onDeviceReplaced(tx, {
            tenantId,
            oldDeviceId: onSlot.id,
            newDeviceId: row.id,
          })
      }
      await tx
        .update(deviceSlots)
        .set({ status: 'active', version: sql`${deviceSlots.version} + 1` })
        .where(eq(deviceSlots.id, slot.id))
      if (args.activationCodeId) {
        const [used] = await tx
          .update(activationCodes)
          .set({ usedAt: now, usedByDeviceId: row.id })
          .where(
            and(
              eq(activationCodes.id, args.activationCodeId),
              isNull(activationCodes.usedAt),
              isNull(activationCodes.voidedAt),
            ),
          )
          .returning({ id: activationCodes.id })
        if (!used) throw contractError('ACTIVATION_CODE_INVALID')
      }
      const activation: DeviceActivation = {
        deviceId: row.id,
        credentialId: (credential as { id: string }).id,
        tenantId,
        projectId: slot.projectId,
        projectName,
        slotId: slot.id,
        slotName: slot.name,
        gatewayUrl: this.#gatewayUrl,
      }
      await tx
        .update(deviceRegistrations)
        .set({ deviceId: row.id, activation })
        .where(eq(deviceRegistrations.id, registration.id))

      await appendAudit(tx, {
        tenantId,
        actorUserId: actor.userId,
        action: 'device.activated',
        targetType: 'device',
        targetId: row.id,
        targetLabel: slot.name,
        after: { slotId: slot.id, method: args.method, model: hw.model, replaced: kicked },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      const ref = { deviceId: row.id, projectId: slot.projectId, slotId: slot.id, name: slot.name }
      const events: OutboxEvent[] = [
        this.#event('device.unit.activated', tenantId, actor.traceId, {
          ...ref,
          method: args.method,
          replacedDeviceId: onSlot?.id ?? null,
          actorUserId: actor.userId,
        }),
        this.#event('device.slot.updated', tenantId, actor.traceId, {
          slotId: slot.id,
          projectId: slot.projectId,
          change: 'bound',
        }),
        ...occupying.map((old) =>
          this.#event('device.unit.retired', tenantId, actor.traceId, {
            deviceId: old.id,
            projectId: old.projectId,
            slotId: old.slotId,
            name: old.name,
            actorUserId: actor.userId,
          }),
        ),
      ]
      await appendToOutbox(tx, events)
      return row
    })
    await this.#afterRevoke(revoked, kicked, 'retired')
    // 绑定会改设备层的 deviceIds，其他设备的期望哈希也可能变（P2）
    await this.#notifyDeviceLayersChanged(actor, device.projectId)
    const [decorated] = await withConfigState(this.#db, tenantId, [device], now)
    return decorated as Device
  }

  async #afterRevoke(credentialIds: string[], deviceIds: string[], reason: 'revoked' | 'retired') {
    // 尽力而为：Redis 不可用时吊销仍已落库（换令牌立即失败），已连上的会话在令牌到期时断开
    try {
      if (credentialIds.length) await this.bus.markRevoked(credentialIds)
      for (const id of deviceIds) await this.bus.send(id, kickMessage(id, reason))
    } catch {
      /* 见上 */
    }
  }

  #event<T extends EventType>(
    type: T,
    tenantId: string,
    traceId: string | undefined,
    payload: unknown,
  ) {
    return buildEvent(type, { tenantId, traceId, payload: payload as never })
  }

  /** 数据范围：设备位 / 设备所在项目必须在调用者的范围内 */
  #scoped(
    scope: ProjectScope | undefined,
    column: typeof deviceSlots.projectId | typeof devices.projectId = deviceSlots.projectId,
  ): SQL | undefined {
    const condition = projectScopeCondition(scope)
    if (!condition) return undefined
    return inArray(column, this.#db.select({ id: projects.id }).from(projects).where(condition))
  }

  // ── 设备位与激活码 ───────────────────────────────────────

  async #issueCode(
    tx: Tx,
    tenantId: string,
    slotId: string,
    ttlDays: number | undefined,
    userId: string | null,
    options: { format?: 'long' | 'short'; ttlMinutes?: number } = {},
  ): Promise<{ code: string; format: 'long' | 'short'; expiresAt: Date }> {
    const short = options.format === 'short'
    const format: 'long' | 'short' = short ? 'short' : 'long'
    const expiresAt = new Date(
      this.#now().getTime() +
        (short
          ? (options.ttlMinutes ?? SHORT_ACTIVATION_CODE_DEFAULT_TTL_MINUTES) * 60_000
          : (ttlDays ?? ACTIVATION_CODE_DEFAULT_TTL_DAYS) * 86_400_000),
    )
    // 发短码只作废未用的旧短码，印在标签上的长码保持有效；发长码沿用「重发即作废」，所有未用旧码一起失效
    await tx
      .update(activationCodes)
      .set({ voidedAt: this.#now() })
      .where(
        and(
          eq(activationCodes.slotId, slotId),
          isNull(activationCodes.usedAt),
          isNull(activationCodes.voidedAt),
          short ? eq(activationCodes.format, 'short') : undefined,
        ),
      )
    const length = short ? SHORT_ACTIVATION_CODE_LENGTH : ACTIVATION_CODE_LENGTH
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomCode(length)
      const inserted = await tx
        .insert(activationCodes)
        .values({
          tenantId,
          slotId,
          codeHash: sha256Hex(code),
          hint: code.slice(-4),
          format,
          expiresAt,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning({ id: activationCodes.id })
      if (inserted.length) return { code: formatActivationCode(code), format, expiresAt }
    }
    throw contractError('INTERNAL_ERROR')
  }

  async #assertProjectAndSpace(
    tx: Tx,
    actor: Actor,
    projectId: string,
    spaceId: string | null | undefined,
  ) {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId })
    if (spaceId) {
      const [space] = await tx
        .select({ id: spaces.id })
        .from(spaces)
        .where(
          and(eq(spaces.id, spaceId), eq(spaces.projectId, projectId), isNull(spaces.deletedAt)),
        )
      if (!space) throw contractError('SPACE_NOT_FOUND', { spaceId })
    }
  }

  #slotValues(input: SlotInput) {
    return {
      ...(input.spaceId !== undefined ? { spaceId: input.spaceId } : {}),
      ...(input.position !== undefined
        ? {
            x: input.position?.pixel.x ?? null,
            y: input.position?.pixel.y ?? null,
            floor: input.position?.floor ?? 0,
          }
        : {}),
      ...(input.heading !== undefined ? { heading: input.heading } : {}),
      ...(input.orientation !== undefined ? { orientation: input.orientation } : {}),
      ...(input.screen !== undefined ? { screen: input.screen } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.deviceTypeId !== undefined ? { deviceTypeId: input.deviceTypeId } : {}),
    }
  }

  /** 设备类型必须存在、启用，且本项目没隐藏（平台目录 device_types，人人可读） */
  async #assertDeviceType(tx: Tx, projectId: string, typeId: string | undefined) {
    if (!typeId) return
    const [type] = await tx
      .select({ id: deviceTypes.id })
      .from(deviceTypes)
      .where(and(eq(deviceTypes.id, typeId), eq(deviceTypes.status, 'active')))
    const [project] = await tx
      .select({ hidden: projects.hiddenDeviceTypes })
      .from(projects)
      .where(eq(projects.id, projectId))
    if (!type || project?.hidden.includes(typeId)) throw contractError('DEVICE_TYPE_NOT_FOUND')
  }

  /**
   * 按命名规则给新设备位起名（平台设置 device.naming，默认「{项目简称}-{位置}-{类型}-{序号}」）。
   * 位置：调用方给了就用；否则取所选空间里离落点最近的点位名。序号：同前缀下已有最大序号 + 1。
   */
  async suggestSlotNames(
    actor: Actor,
    input: {
      projectId: string
      deviceTypeId?: string | undefined
      spaceId?: string | null | undefined
      pixel?: { x: number; y: number } | null | undefined
      location?: string | undefined
      count: number
    },
  ) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [project] = await tx
        .select({ code: projects.code, shortName: projects.shortName })
        .from(projects)
        .where(
          and(
            eq(projects.id, input.projectId),
            isNull(projects.deletedAt),
            projectScopeCondition(actor.scope),
          ),
        )
      if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId: input.projectId })
      await this.#assertDeviceType(tx, input.projectId, input.deviceTypeId)
      const [type] = await tx
        .select({ name: deviceTypes.name })
        .from(deviceTypes)
        .where(
          input.deviceTypeId
            ? eq(deviceTypes.id, input.deviceTypeId)
            : eq(deviceTypes.key, 'guide'),
        )
      const [naming] = await tx
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, 'device.naming'))
      const pattern =
        (naming?.value as { pattern?: string } | undefined)?.pattern ?? DEFAULT_DEVICE_NAMING
      let nearestPoi: { id: string; name: string } | null = null
      if (input.spaceId && input.pixel) {
        const found = await tx.execute<{ id: string; name: string }>(sql`
          select id, coalesce(name->>'zh-Hans', name->>'zh',
                   (select value from jsonb_each_text(name) limit 1), '') as name
            from pois
           where project_id = ${input.projectId} and space_id = ${input.spaceId} and deleted_at is null
           order by (x - ${input.pixel.x}) ^ 2 + (y - ${input.pixel.y}) ^ 2
           limit 1`)
        const row = found.rows[0]
        if (row?.name) nearestPoi = { id: row.id, name: row.name }
      }
      const location = (input.location?.trim() || nearestPoi?.name || '').slice(0, 40)
      const typeName = type?.name ?? '导览屏'
      const shortName = project.shortName ?? project.code
      const parts = { project: shortName, location, type: typeName }
      // 序号：把 {序号} 换成数字通配，找同前缀下已用的最大号
      const probe = formatDeviceName(pattern, { ...parts, seq: 0 })
      const [prefix = '', suffix = ''] = probe.split('00')
      const existing = await tx
        .select({ name: deviceSlots.name })
        .from(deviceSlots)
        .where(and(eq(deviceSlots.projectId, input.projectId), isNull(deviceSlots.deletedAt)))
      let max = 0
      for (const { name } of existing) {
        if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue
        const middle = name.slice(prefix.length, name.length - suffix.length)
        if (/^\d+$/.test(middle)) max = Math.max(max, Number.parseInt(middle, 10))
      }
      const names = Array.from({ length: input.count }, (_, i) =>
        formatDeviceName(pattern, { ...parts, seq: max + 1 + i }),
      )
      return {
        names,
        location,
        nearestPoi,
        pattern,
        projectShortName: shortName,
        typeName,
        startSeq: max + 1,
      }
    })
  }

  async createSlot(
    actor: Actor,
    input: SlotInput & {
      projectId: string
      name: string
      activationCodeTtlDays?: number | undefined
      withCode?: boolean
    },
  ): Promise<{ slot: DeviceSlot; activationCode: IssuedActivationCode }> {
    const [result] = await this.createSlots(
      actor,
      { ...input, names: [input.name] },
      input.withCode ?? true,
    )
    return result as { slot: DeviceSlot; activationCode: IssuedActivationCode }
  }

  async createSlots(
    actor: Actor,
    input: SlotInput & {
      projectId: string
      names: string[]
      activationCodeTtlDays?: number | undefined
    },
    withCode = true,
  ) {
    const issued = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#assertProjectAndSpace(tx, actor, input.projectId, input.spaceId)
      await this.#assertDeviceType(tx, input.projectId, input.deviceTypeId)
      const out: Array<{
        slot: DeviceSlotRow
        code: { code: string; format: 'long' | 'short'; expiresAt: Date } | null
      }> = []
      for (const name of input.names) {
        const [slot] = await tx
          .insert(deviceSlots)
          .values({
            tenantId: actor.tenantId,
            projectId: input.projectId,
            name,
            createdBy: actor.userId,
            ...this.#slotValues(input),
          })
          .returning()
        const row = slot as DeviceSlotRow
        const code = withCode
          ? await this.#issueCode(
              tx,
              actor.tenantId,
              row.id,
              input.activationCodeTtlDays,
              actor.userId,
            )
          : null
        out.push({ slot: row, code })
      }
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.slot.created',
        targetType: 'project',
        targetId: input.projectId,
        targetLabel:
          input.names.length === 1 ? (input.names[0] as string) : `${input.names.length} 个设备位`,
        after: { slotIds: out.map((o) => o.slot.id) },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(
        tx,
        out.map((o) =>
          this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
            slotId: o.slot.id,
            projectId: input.projectId,
            change: 'created',
          }),
        ),
      )
      return out
    })
    // 新设备位会进入所有在用版本的设备层，其他设备的期望哈希随之变化（P2）
    await this.#notifyDeviceLayersChanged(actor, input.projectId)
    const slots = await this.#decorateSlots(
      actor.tenantId,
      issued.map((i) => i.slot),
    )
    return issued.map((item, index) => ({
      slot: slots[index] as DeviceSlot,
      activationCode: {
        slotId: item.slot.id,
        slotName: item.slot.name,
        code: item.code?.code ?? '',
        format: item.code?.format ?? 'long',
        expiresAt: (item.code?.expiresAt ?? this.#now()).toISOString(),
      },
    }))
  }

  async #decorateSlots(tenantId: string, rows: DeviceSlotRow[]): Promise<DeviceSlot[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id)
    // B1-2a：同一个事务（同一连接）上不许并发查询——pg 已报弃用警告，pg@9 会直接报错。
    // 三条读查询顺序执行；结果口径不变。
    const [codes, active, types] = await withTenant(this.#db, tenantId, async (tx) => {
      const codes = await tx
        .select()
        .from(activationCodes)
        .where(and(inArray(activationCodes.slotId, ids), isNull(activationCodes.voidedAt)))
        .orderBy(desc(activationCodes.createdAt))
      const active = await tx
        .select({ id: devices.id, slotId: devices.slotId })
        .from(devices)
        .where(
          and(
            inArray(devices.slotId, ids),
            eq(devices.lifecycle, 'active'),
            isNull(devices.deletedAt),
          ),
        )
      const types = await tx
        .select({ id: deviceTypes.id, key: deviceTypes.key, name: deviceTypes.name })
        .from(deviceTypes)
      return [codes, active, types] as const
    })
    const typeOf = new Map(types.map((t) => [t.id, t]))
    const fallbackType = types.find((t) => t.key === 'guide') ?? {
      id: '',
      key: 'guide',
      name: '导览屏',
    }
    const latestCode = new Map<string, ActivationCodeRow>()
    for (const c of codes) if (!latestCode.has(c.slotId)) latestCode.set(c.slotId, c)
    const deviceOf = new Map(active.map((d) => [d.slotId, d.id]))
    // 在役设备的配置同步状态（期望在本设备位上，状态按设备口径算，与设备视图一致）
    const statusOf = new Map<string, Device['configStatus']>()
    if (active.length) {
      const deviceRows = await withTenant(this.#db, tenantId, (tx) =>
        tx
          .select()
          .from(devices)
          .where(
            and(
              inArray(
                devices.id,
                active.map((d) => d.id),
              ),
              isNull(devices.deletedAt),
            ),
          ),
      )
      const decorated = await withConfigState(this.#db, tenantId, deviceRows, this.#now())
      for (const d of decorated) statusOf.set(d.id, d.configStatus ?? null)
    }
    return rows.map((r) => {
      const code = latestCode.get(r.id)
      const currentDeviceId = deviceOf.get(r.id) ?? null
      return {
        id: r.id,
        tenantId: r.tenantId,
        projectId: r.projectId,
        spaceId: r.spaceId,
        name: r.name,
        position:
          r.x !== null && r.y !== null ? { pixel: { x: r.x, y: r.y }, floor: r.floor } : null,
        heading: r.heading,
        orientation: r.orientation as DeviceSlot['orientation'],
        screen: (r.screen ?? null) as DeviceSlot['screen'],
        tags: r.tags,
        status: r.status as DeviceSlot['status'],
        deviceType: (r.deviceTypeId ? typeOf.get(r.deviceTypeId) : undefined) ?? fallbackType,
        currentDeviceId,
        activationCode: code
          ? {
              hint: code.hint,
              format: code.format as 'long' | 'short',
              expiresAt: code.expiresAt.toISOString(),
              usedAt: iso(code.usedAt),
            }
          : null,
        desiredConfig: (r.desiredConfig ?? {}) as DeviceSlot['desiredConfig'],
        configStatus: currentDeviceId ? (statusOf.get(currentDeviceId) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        version: r.version,
      }
    })
  }

  async listSlots(
    actor: Actor,
    query: {
      projectId?: string | undefined
      status?: DeviceSlot['status'] | undefined
      deviceTypeId?: string | undefined
      cursor?: string | undefined
      limit: number
    },
  ) {
    const cursor = parseIdCursor(query.cursor)
    if (!cursor.ok) throw contractError('INVALID_CURSOR')
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(deviceSlots)
        .where(
          and(
            isNull(deviceSlots.deletedAt),
            query.projectId ? eq(deviceSlots.projectId, query.projectId) : undefined,
            query.status ? eq(deviceSlots.status, query.status) : undefined,
            query.deviceTypeId ? eq(deviceSlots.deviceTypeId, query.deviceTypeId) : undefined,
            cursor.value ? gt(deviceSlots.id, cursor.value) : undefined,
            this.#scoped(actor.scope),
          ),
        )
        .orderBy(asc(deviceSlots.id))
        .limit(query.limit + 1),
    )
    const page = buildCursorPage(rows, query.limit, (last) => ({ id: last.id }))
    return {
      items: await this.#decorateSlots(actor.tenantId, page.items),
      nextCursor: page.nextCursor,
    }
  }

  async #slotRow(tx: Tx, actor: Actor, id: string, opts: { lock?: boolean } = {}) {
    const query = tx
      .select()
      .from(deviceSlots)
      .where(and(eq(deviceSlots.id, id), isNull(deviceSlots.deletedAt), this.#scoped(actor.scope)))
    const [row] = await (opts.lock ? query.for('update') : query)
    if (!row) throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId: id })
    return row
  }

  /**
   * 只锁设备位行、不读数据（R1 返工四）：统一加锁顺序的第一步（见 deleteSlot
   * 的注释）。与 #slotRow 不同，这里不带 deletedAt/可见范围过滤、查不到不抛错
   * ——退役/删设备路径里设备还指着一位已软删的设备位是存量事实，锁不到就按
   * 旧流程继续走（后面的状态更新本来就只命中 status='active' 的行）。
   */
  async #lockSlot(tx: Tx, slotId: string): Promise<void> {
    await tx
      .select({ id: deviceSlots.id })
      .from(deviceSlots)
      .where(eq(deviceSlots.id, slotId))
      .for('update')
  }

  async getSlot(actor: Actor, id: string) {
    const row = await withTenant(this.#db, actor.tenantId, (tx) => this.#slotRow(tx, actor, id))
    return (await this.#decorateSlots(actor.tenantId, [row]))[0] as DeviceSlot
  }

  async updateSlot(
    actor: Actor,
    input: SlotInput & { id: string; expectedVersion: number; name?: string | undefined },
  ) {
    const { row, boundDeviceId, layerChanged } = await withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => {
        const current = await this.#slotRow(tx, actor, input.id)
        if (input.spaceId)
          await this.#assertProjectAndSpace(tx, actor, current.projectId, input.spaceId)
        if (input.deviceTypeId && input.deviceTypeId !== current.deviceTypeId)
          await this.#assertDeviceType(tx, current.projectId, input.deviceTypeId)
        const [updated] = await tx
          .update(deviceSlots)
          .set({
            ...(input.name ? { name: input.name } : {}),
            ...this.#slotValues(input),
            version: sql`${deviceSlots.version} + 1`,
          })
          .where(and(eq(deviceSlots.id, input.id), eq(deviceSlots.version, input.expectedVersion)))
          .returning()
        if (!updated)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: current.version,
            updatedAt: current.updatedAt.toISOString(),
            updatedBy: null,
          })
        // 设备位是位置的主人：同步给在役设备（名称、空间、坐标、楼层）。
        // 此前只同步名称，设备行坐标停在激活那一刻——设备详情/列表看着像「改不了位置」。
        const [bound] = await tx
          .update(devices)
          .set({
            ...(input.name ? { name: input.name } : {}),
            spaceId: updated.spaceId,
            x: updated.x,
            y: updated.y,
            floor: updated.floor,
          })
          .where(
            and(
              eq(devices.slotId, input.id),
              eq(devices.lifecycle, 'active'),
              isNull(devices.deletedAt),
            ),
          )
          .returning({ id: devices.id })
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'device.slot.updated',
          targetType: 'device_slot',
          targetId: input.id,
          targetLabel: updated.name,
          before: { name: current.name, version: current.version },
          after: { name: updated.name, version: updated.version },
          ...(actor.ip ? { ip: actor.ip } : {}),
          userAgent: actor.userAgent,
        })
        await appendToOutbox(tx, [
          this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
            slotId: input.id,
            projectId: updated.projectId,
            change: 'updated',
            ...(updated.spaceId ? { spaceId: updated.spaceId } : {}),
          }),
        ])
        const positionChanged =
          current.spaceId !== updated.spaceId ||
          current.x !== updated.x ||
          current.y !== updated.y ||
          current.floor !== updated.floor ||
          current.heading !== updated.heading
        const opSpaceId = updated.spaceId ?? current.spaceId
        const beforeSnap = slotOperationSnapshot(current)
        const afterSnap = slotOperationSnapshot(updated)
        if (opSpaceId && operationSnapshotChanged(beforeSnap, afterSnap))
          await recordSpaceOperation(tx, {
            tenantId: actor.tenantId,
            projectId: updated.projectId,
            spaceId: opSpaceId,
            kind: positionChanged ? 'slot_move' : 'slot_update',
            targetType: 'slot',
            actorUserId: actor.userId,
            before: [beforeSnap],
            after: [afterSnap],
          })
        // 设备层还带名称、朝向、屏幕与设备类型：这些变了也要重建覆盖，不能只看坐标。
        const layerChanged =
          positionChanged ||
          current.name !== updated.name ||
          current.orientation !== updated.orientation ||
          current.deviceTypeId !== updated.deviceTypeId ||
          JSON.stringify(current.screen) !== JSON.stringify(updated.screen)
        return {
          row: updated,
          boundDeviceId: bound?.id ?? null,
          layerChanged,
        }
      },
    )
    if (layerChanged) await this.#notifyDeviceLayersChanged(actor, row.projectId)
    if (layerChanged && boundDeviceId) await this.#requestContentRefresh(actor, boundDeviceId)
    return (await this.#decorateSlots(actor.tenantId, [row]))[0] as DeviceSlot
  }

  /**
   * 设备层变了之后提醒这台终端重查期望内容（refreshContent，在线立即下发、离线排队补发）。
   * 覆盖重建与对账已由 #notifyDeviceLayersChanged 做完；这里只是让终端尽快来对一次账。
   * 失败不回滚改位（设备刚退役等竞态：终端下次上线/刷新时自然拿到新设备层）。
   */
  async #requestContentRefresh(actor: Actor, deviceId: string) {
    try {
      await this.createCommand(actor, { deviceId, kind: 'refreshContent', params: {} })
    } catch {
      /* 见上 */
    }
  }

  /** 批量设定设备位位置（空间编辑器拖动「您在这里」）：同一事务，任何一个版本冲突整批回滚 */
  async placeSlots(
    actor: Actor,
    items: {
      id: string
      expectedVersion: number
      spaceId: string
      pixel: { x: number; y: number }
      floor: number
    }[],
  ) {
    const { rows, changed, projects } = await withTenant(this.#db, actor.tenantId, async (tx) => {
      // 全局加锁顺序：槽位 id 升序。items 来自前端拖拽、顺序不可控；逐条
      // #slotRow + UPDATE 会按传入顺序拿行锁，与同样按 id 升序锁齐的 #bind
      // （见上文）交叉时先锁大 id、再锁小 id 就会互等对方的锁（40P01）。
      // 事务开头先把本批设备位去重、升序锁齐，后面的读改都在已持有锁的行上做。
      for (const slotId of [...new Set(items.map((item) => item.id))].sort())
        await this.#lockSlot(tx, slotId)
      const out: (typeof deviceSlots.$inferSelect)[] = []
      const changed: string[] = []
      const recorded: {
        before: typeof deviceSlots.$inferSelect
        after: typeof deviceSlots.$inferSelect
      }[] = []
      const batchId = uuidv7()
      // 位置变了的设备位所在项目（绑没绑设备都算）：合并覆盖里有全部设备位的层，
      // 挪未绑定的位也会改别的设备的期望哈希（R2）
      const projects = new Set<string>()
      for (const item of items) {
        const current = await this.#slotRow(tx, actor, item.id)
        await this.#assertProjectAndSpace(tx, actor, current.projectId, item.spaceId)
        const [updated] = await tx
          .update(deviceSlots)
          .set({
            ...this.#slotValues({
              spaceId: item.spaceId,
              position: { pixel: item.pixel, floor: item.floor },
            }),
            version: sql`${deviceSlots.version} + 1`,
          })
          .where(and(eq(deviceSlots.id, item.id), eq(deviceSlots.version, item.expectedVersion)))
          .returning()
        if (!updated)
          throw contractError('VERSION_CONFLICT', {
            currentVersion: current.version,
            updatedAt: current.updatedAt.toISOString(),
            updatedBy: null,
          })
        // 与 updateSlot 同步口径：位置同步给在役设备，并记下要通知的设备
        const [bound] = await tx
          .update(devices)
          .set({ spaceId: updated.spaceId, x: updated.x, y: updated.y, floor: updated.floor })
          .where(
            and(
              eq(devices.slotId, item.id),
              eq(devices.lifecycle, 'active'),
              isNull(devices.deletedAt),
            ),
          )
          .returning({ id: devices.id })
        const moved =
          current.spaceId !== updated.spaceId ||
          current.x !== updated.x ||
          current.y !== updated.y ||
          current.floor !== updated.floor
        if (moved) projects.add(updated.projectId)
        if (bound && moved) changed.push(bound.id)
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'device.slot.updated',
          targetType: 'device_slot',
          targetId: item.id,
          targetLabel: updated.name,
          before: { spaceId: current.spaceId, x: current.x, y: current.y },
          after: { spaceId: item.spaceId, x: item.pixel.x, y: item.pixel.y },
          ...(actor.ip ? { ip: actor.ip } : {}),
          userAgent: actor.userAgent,
        })
        out.push(updated)
        recorded.push({ before: current, after: updated })
      }
      // 批量挪设备位 = 一条操作记录（按空间分组；同一批次 id，撤回时整批一起回）
      const bySpace = new Map<string, typeof recorded>()
      for (const pair of recorded) {
        const spaceId = pair.after.spaceId ?? pair.before.spaceId
        if (!spaceId) continue
        const list = bySpace.get(spaceId)
        if (list) list.push(pair)
        else bySpace.set(spaceId, [pair])
      }
      for (const [spaceId, group] of bySpace) {
        await recordSpaceOperation(tx, {
          tenantId: actor.tenantId,
          projectId: group[0]?.after.projectId ?? '',
          spaceId,
          kind: 'slot_move',
          targetType: 'slot',
          actorUserId: actor.userId,
          before: group.map((pair) => slotOperationSnapshot(pair.before)),
          after: group.map((pair) => slotOperationSnapshot(pair.after)),
          batchId,
        })
      }
      await appendToOutbox(
        tx,
        out.map((slot) =>
          this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
            slotId: slot.id,
            projectId: slot.projectId,
            change: 'updated',
            ...(slot.spaceId ? { spaceId: slot.spaceId } : {}),
          }),
        ),
      )
      return { rows: out, changed, projects }
    })
    // 事务提交后按项目各走一次统一入口（整批一次，不按设备位逐个刷新）：重建覆盖、
    // 对账受影响设备并在锁外重下；再提醒被挪的终端来对一次账。
    for (const projectId of projects) await this.#notifyDeviceLayersChanged(actor, projectId)
    for (const deviceId of changed) await this.#requestContentRefresh(actor, deviceId)
    return this.#decorateSlots(actor.tenantId, rows)
  }

  async reissueCode(
    actor: Actor,
    id: string,
    options: {
      activationCodeTtlDays?: number | undefined
      format?: 'long' | 'short' | undefined
      activationCodeTtlMinutes?: number | undefined
    } = {},
  ): Promise<IssuedActivationCode> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const slot = await this.#slotRow(tx, actor, id)
      if (slot.status === 'retired') throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId: id })
      const issued = await this.#issueCode(
        tx,
        actor.tenantId,
        id,
        options.activationCodeTtlDays,
        actor.userId,
        { format: options.format, ttlMinutes: options.activationCodeTtlMinutes },
      )
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.activation_code.issued',
        targetType: 'device_slot',
        targetId: id,
        targetLabel: slot.name,
        after: {
          hint: issued.code.replace(/-/g, '').slice(-4),
          format: issued.format,
          expiresAt: issued.expiresAt.toISOString(),
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
      })
      await appendToOutbox(tx, [
        this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
          slotId: id,
          projectId: slot.projectId,
          change: 'code_issued',
        }),
      ])
      return {
        slotId: id,
        slotName: slot.name,
        code: issued.code,
        format: issued.format,
        expiresAt: issued.expiresAt.toISOString(),
      }
    })
  }

  async voidCode(actor: Actor, id: string) {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const slot = await this.#slotRow(tx, actor, id)
      await tx
        .update(activationCodes)
        .set({ voidedAt: this.#now() })
        .where(
          and(
            eq(activationCodes.slotId, id),
            isNull(activationCodes.usedAt),
            isNull(activationCodes.voidedAt),
          ),
        )
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.activation_code.voided',
        targetType: 'device_slot',
        targetId: id,
        targetLabel: slot.name,
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
      })
      await appendToOutbox(tx, [
        this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
          slotId: id,
          projectId: slot.projectId,
          change: 'code_voided',
        }),
      ])
    })
    return this.getSlot(actor, id)
  }

  async retireSlot(actor: Actor, id: string) {
    const active = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#slotRow(tx, actor, id)
      const [row] = await tx
        .select({ id: devices.id })
        .from(devices)
        .where(
          and(eq(devices.slotId, id), eq(devices.lifecycle, 'active'), isNull(devices.deletedAt)),
        )
      return row?.id ?? null
    })
    // 设备与设备位一起退役：设备层只在最后刷新一次（N-c）
    if (active) await this.revokeDevice(actor, active, true, { notifyLayers: false })
    const projectId = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const slot = await this.#slotRow(tx, actor, id)
      await tx
        .update(deviceSlots)
        .set({ status: 'retired', version: sql`${deviceSlots.version} + 1` })
        .where(eq(deviceSlots.id, id))
      await tx
        .update(activationCodes)
        .set({ voidedAt: this.#now() })
        .where(
          and(
            eq(activationCodes.slotId, id),
            isNull(activationCodes.usedAt),
            isNull(activationCodes.voidedAt),
          ),
        )
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.slot.retired',
        targetType: 'device_slot',
        targetId: id,
        targetLabel: slot.name,
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
      })
      await appendToOutbox(tx, [
        this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
          slotId: id,
          projectId: slot.projectId,
          change: 'retired',
        }),
      ])
      return slot.projectId
    })
    await this.#notifyDeviceLayersChanged(actor, projectId)
    return this.getSlot(actor, id)
  }

  /**
   * 删除设备位（0029）：软删除，与仓库其他实体的删除口径一致（deleted_at）。
   * 有在役设备绑定时拒绝 DEVICE_SLOT_OCCUPIED——先删设备或走退役/换机；只剩退役历史时可删，
   * 历史设备行的 slot_id 保留指向（软删行仍在，展示不受影响）。未用激活码一并作废。
   */
  /** 槽上绑着的在役设备 id（没有返回 null）。删位带标记时的权限预检用，只读。 */
  async boundActiveDeviceId(actor: Actor, slotId: string): Promise<string | null> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [bound] = await tx
        .select({ id: devices.id })
        .from(devices)
        .where(
          and(
            eq(devices.slotId, slotId),
            eq(devices.lifecycle, 'active'),
            isNull(devices.deletedAt),
          ),
        )
      return bound?.id ?? null
    })
  }

  async deleteSlot(
    actor: Actor,
    id: string,
    opts: { retireBoundDevice?: boolean; expectedBoundDeviceId?: string | null } = {},
  ): Promise<{ id: string }> {
    const now = this.#now()
    const { projectId, credentialIds, retiredDeviceId } = await withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => {
        // Q3 返工三：事务一开始就锁住设备位行（与 #bind 激活路径同一把锁）。
        // 只读复核挡不住竞态——激活事务先锁位、插入新设备未提交时，普通读看不见
        // 它，比对会放行，随后删位写操作等锁结束又照删，留下在役设备挂在已删位上。
        // 先拿锁再查绑定：等锁期间对方要么提交（复核读得到新绑定，拦下）、
        // 要么回滚（绑定确实没变，放行），两种结局都一致。
        //
        // 【全仓统一的加锁顺序：先设备位，后设备与凭据】（R1 返工四）
        // 本事务先锁位、后动凭据/设备；revokeDevice、deleteDevice、#bind 原先
        // 是凭据/设备在前、设备位在后，两边并发时互等成死锁（40P01，实测并发
        // 20 轮 19 轮中招）。三条路径已按本顺序对齐（revokeDevice/deleteDevice
        // 读出设备后先 #lockSlot；#bind 在退役旧设备前按 id 排序锁齐所有要动的
        // 设备位）。今后新增会同时动「设备位」与「设备/凭据」的事务，一律照
        // 这个顺序，不许反着来；矩阵 R1 三条用例守着这条规矩。
        const slot = await this.#slotRow(tx, actor, id, { lock: true })
        const [bound] = await tx
          .select({ id: devices.id, name: devices.name })
          .from(devices)
          .where(
            and(eq(devices.slotId, id), eq(devices.lifecycle, 'active'), isNull(devices.deletedAt)),
          )
        // S7 返工二：带期望绑定时先复核——预检之后绑定变了（新设备激活进来、
        // 或原设备已不在）就不许继续，抛冲突且零写入，由前端重新确认。
        if (
          opts.expectedBoundDeviceId !== undefined &&
          (bound?.id ?? null) !== opts.expectedBoundDeviceId
        ) {
          throw contractError('DEVICE_SLOT_BINDING_CHANGED', {
            slotId: id,
            deviceId: bound?.id ?? null,
          })
        }
        let credentialIds: string[] = []
        let retiredDeviceId: string | null = null
        if (bound) {
          if (!opts.retireBoundDevice)
            throw contractError('DEVICE_SLOT_OCCUPIED', { slotId: id, deviceId: bound.id })
          // 一步完成（B2-1）：同一事务里先退役绑定设备——吊销凭据、置退役、
          // 未执行指令作废，口径与 revokeDevice(retire) 一致——再删设备位。
          const creds = await tx
            .update(deviceCredentials)
            .set({ status: 'revoked', revokedAt: now })
            .where(
              and(eq(deviceCredentials.deviceId, bound.id), eq(deviceCredentials.status, 'active')),
            )
            .returning({ id: deviceCredentials.id })
          credentialIds = creds.map((c) => c.id)
          await tx
            .update(devices)
            .set({ lifecycle: 'retired', retiredAt: now, version: sql`${devices.version} + 1` })
            .where(eq(devices.id, bound.id))
          await tx
            .update(deviceCommands)
            .set({ status: 'cancelled', completedAt: now })
            .where(
              and(
                eq(deviceCommands.deviceId, bound.id),
                inArray(deviceCommands.status, [...OPEN_STATUSES]),
              ),
            )
          retiredDeviceId = bound.id
          await appendAudit(tx, {
            tenantId: actor.tenantId,
            actorUserId: actor.userId,
            action: 'device.retired',
            targetType: 'device',
            targetId: bound.id,
            targetLabel: bound.name,
            after: { credentials: credentialIds, via: 'slot_delete' },
            ...(actor.ip ? { ip: actor.ip } : {}),
            userAgent: actor.userAgent,
            ...(actor.traceId ? { traceId: actor.traceId } : {}),
          })
          await appendToOutbox(tx, [
            this.#event('device.unit.retired', actor.tenantId, actor.traceId, {
              deviceId: bound.id,
              projectId: slot.projectId,
              slotId: id,
              name: bound.name,
              actorUserId: actor.userId,
            }),
          ])
        }
        await tx
          .update(activationCodes)
          .set({ voidedAt: now })
          .where(
            and(
              eq(activationCodes.slotId, id),
              isNull(activationCodes.usedAt),
              isNull(activationCodes.voidedAt),
            ),
          )
        await tx
          .update(deviceSlots)
          .set({ deletedAt: now, version: sql`${deviceSlots.version} + 1` })
          .where(eq(deviceSlots.id, id))
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'device.slot.deleted',
          targetType: 'device_slot',
          targetId: id,
          targetLabel: slot.name,
          before: { name: slot.name, status: slot.status, projectId: slot.projectId },
          ...(retiredDeviceId ? { after: { retiredDeviceId } } : {}),
          ...(actor.ip ? { ip: actor.ip } : {}),
          userAgent: actor.userAgent,
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
        await appendToOutbox(tx, [
          this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
            slotId: id,
            projectId: slot.projectId,
            change: 'deleted',
          }),
        ])
        return { projectId: slot.projectId, credentialIds, retiredDeviceId }
      },
    )
    // 退役的网关侧动作在事务提交后做（写吊销表、踢下线），与单独退役一致
    if (retiredDeviceId) await this.#afterRevoke(credentialIds, [retiredDeviceId], 'retired')
    await this.#notifyDeviceLayersChanged(actor, projectId)
    return { id }
  }

  // ── 设备：数据范围、吊销、退役、心跳、会话 ─────────────────

  async #deviceRow(tx: Tx, actor: Actor, id: string) {
    const [row] = await tx
      .select()
      .from(devices)
      .where(
        and(
          eq(devices.id, id),
          isNull(devices.deletedAt),
          this.#scoped(actor.scope, devices.projectId),
        ),
      )
    if (!row) throw contractError('DEVICE_NOT_FOUND', { deviceId: id })
    return row
  }

  /** 按 ID 取设备并校验数据范围（M0 遗留：按 ID 取设备补数据范围） */
  async getDevice(actor: Actor, id: string): Promise<Device> {
    const row = await withTenant(this.#db, actor.tenantId, (tx) => this.#deviceRow(tx, actor, id))
    const [device] = await withConfigState(this.#db, actor.tenantId, [row], this.#now())
    return device as Device
  }

  /**
   * 吊销/退役设备。opts.notifyLayers=false 只给 retireSlot 用：它在把设备位也退役之后
   * 自己统一刷新一次设备层，内层不再刷第二次（N-c）。
   */
  async revokeDevice(
    actor: Actor,
    id: string,
    retire = false,
    opts: { notifyLayers?: boolean } = {},
  ): Promise<Device> {
    const now = this.#now()
    const { row, credentialIds, projectId } = await withTenant(
      this.#db,
      actor.tenantId,
      async (tx) => {
        const current = await this.#deviceRow(tx, actor, id)
        // R1 返工四：统一加锁顺序——先锁设备位，再动凭据与设备（见 deleteSlot
        // 注释）。旧顺序先改凭据、再改设备、最后才改设备位，与 deleteSlot 的
        // 「先锁位」正好相反，两条路径并发时互等成死锁（40P01）。
        if (current.slotId) await this.#lockSlot(tx, current.slotId)
        const creds = await tx
          .update(deviceCredentials)
          .set({ status: 'revoked', revokedAt: now })
          .where(and(eq(deviceCredentials.deviceId, id), eq(deviceCredentials.status, 'active')))
          .returning({ id: deviceCredentials.id })
        let row = current
        if (retire && current.lifecycle === 'active') {
          const [updated] = await tx
            .update(devices)
            .set({ lifecycle: 'retired', retiredAt: now, version: sql`${devices.version} + 1` })
            .where(eq(devices.id, id))
            .returning()
          row = updated as typeof current
          if (current.slotId)
            await tx
              .update(deviceSlots)
              .set({ status: 'pending', version: sql`${deviceSlots.version} + 1` })
              .where(and(eq(deviceSlots.id, current.slotId), eq(deviceSlots.status, 'active')))
          // 未执行的指令随退役作废
          await tx
            .update(deviceCommands)
            .set({ status: 'cancelled', completedAt: now })
            .where(
              and(
                eq(deviceCommands.deviceId, id),
                inArray(deviceCommands.status, [...OPEN_STATUSES]),
              ),
            )
        }
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: retire ? 'device.retired' : 'device.revoked',
          targetType: 'device',
          targetId: id,
          targetLabel: current.name,
          after: { credentials: creds.map((c) => c.id) },
          ...(actor.ip ? { ip: actor.ip } : {}),
          userAgent: actor.userAgent,
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
        const ref = {
          deviceId: id,
          projectId: current.projectId,
          slotId: current.slotId,
          name: current.name,
          actorUserId: actor.userId,
        }
        const events = [
          this.#event(
            retire ? 'device.unit.retired' : 'device.unit.revoked',
            actor.tenantId,
            actor.traceId,
            ref,
          ),
        ]
        if (retire && current.slotId)
          events.push(
            this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
              slotId: current.slotId,
              projectId: current.projectId,
              change: 'unbound',
            }),
          )
        await appendToOutbox(tx, events)
        return { row, credentialIds: creds.map((c) => c.id), projectId: current.projectId }
      },
    )
    await this.#afterRevoke(credentialIds, [id], retire ? 'retired' : 'revoked')
    // 退役会解开设备位并把它从设备层 deviceIds 里移除（P2）
    if (retire && opts.notifyLayers !== false)
      await this.#notifyDeviceLayersChanged(actor, projectId)
    return toDevice(row, now)
  }

  retireDevice(actor: Actor, id: string) {
    return this.revokeDevice(actor, id, true)
  }

  /**
   * 删除设备（0029）：物理删除，与退役的区别是记录不保留。
   * 在役设备先在同一事务里吊销凭据（提交后写网关吊销表并踢下线），绑定位回到待安装；
   * 设备行删除后，凭据/指令/心跳/求助/用量按外键 cascade 一并清除，
   * 发布目标等引用按各自外键策略置空（schema-release 的 set null）。删除写审计（快照留在审计里）。
   */
  async deleteDevice(actor: Actor, id: string): Promise<{ id: string }> {
    const now = this.#now()
    const { credentialIds, projectId } = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const current = await this.#deviceRow(tx, actor, id)
      // R1 返工四：统一加锁顺序——先锁设备位，再动凭据（见 deleteSlot 注释）
      if (current.slotId) await this.#lockSlot(tx, current.slotId)
      const creds = await tx
        .update(deviceCredentials)
        .set({ status: 'revoked', revokedAt: now })
        .where(and(eq(deviceCredentials.deviceId, id), eq(deviceCredentials.status, 'active')))
        .returning({ id: deviceCredentials.id })
      if (current.slotId)
        await tx
          .update(deviceSlots)
          .set({ status: 'pending', version: sql`${deviceSlots.version} + 1` })
          .where(and(eq(deviceSlots.id, current.slotId), eq(deviceSlots.status, 'active')))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.deleted',
        targetType: 'device',
        targetId: id,
        targetLabel: current.name,
        before: {
          name: current.name,
          model: current.model,
          serialNumber: current.serialNumber,
          projectId: current.projectId,
          slotId: current.slotId,
          lifecycle: current.lifecycle,
        },
        after: { credentials: creds.map((c) => c.id) },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      if (current.slotId)
        await appendToOutbox(tx, [
          this.#event('device.slot.updated', actor.tenantId, actor.traceId, {
            slotId: current.slotId,
            projectId: current.projectId,
            change: 'unbound',
          }),
        ])
      // 设备组名单是 id 数组（无外键）：删设备时把死 id 从名单里摘掉，
      // 否则组页成员数与按组下发会一直对着不存在的设备（B2-1）
      await tx
        .update(deviceGroups)
        .set({
          deviceIds: sql`array_remove(${deviceGroups.deviceIds}, ${id}::uuid)`,
          version: sql`${deviceGroups.version} + 1`,
        })
        .where(
          and(
            eq(deviceGroups.tenantId, actor.tenantId),
            sql`${id}::uuid = ANY(${deviceGroups.deviceIds})`,
          ),
        )
      // R3 返工：凭据行会被级联物理删掉，先把全部凭据（在役/已轮换/已吊销）
      // 写进墓碑表（0032），离线终端之后换令牌才能得到 REVOKED 而非 AUTH_FAILED。
      const allCreds = await tx
        .select({
          id: deviceCredentials.id,
          algorithm: deviceCredentials.algorithm,
          publicKey: deviceCredentials.publicKey,
        })
        .from(deviceCredentials)
        .where(eq(deviceCredentials.deviceId, id))
      if (allCreds.length > 0) {
        await tx
          .insert(deviceCredentialTombstones)
          .values(
            allCreds.map((c) => ({
              credentialId: c.id,
              deviceId: id,
              tenantId: actor.tenantId,
              algorithm: c.algorithm,
              publicKey: c.publicKey,
              deletedAt: now,
            })),
          )
          .onConflictDoNothing()
      }
      await tx.delete(devices).where(eq(devices.id, id))
      return {
        credentialIds: creds.map((c) => c.id),
        projectId: current.slotId ? current.projectId : null,
      }
    })
    await this.#afterRevoke(credentialIds, [id], 'revoked')
    if (projectId) await this.#notifyDeviceLayersChanged(actor, projectId)
    return { id }
  }

  async heartbeats(
    actor: Actor,
    id: string,
    since: string | undefined,
    limit: number,
  ): Promise<DeviceHeartbeat[]> {
    const rows = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#deviceRow(tx, actor, id)
      return tx
        .select()
        .from(deviceHeartbeats)
        .where(
          and(
            eq(deviceHeartbeats.deviceId, id),
            since ? gte(deviceHeartbeats.receivedAt, new Date(since)) : undefined,
          ),
        )
        .orderBy(desc(deviceHeartbeats.receivedAt))
        .limit(limit)
    })
    return rows.map((r) => {
      // 补报的样本在 payload 里带 backfilled 标记（不另开列），读出时拆出来
      const { backfilled, ...payload } = r.payload as DeviceHeartbeatPayload & {
        backfilled?: boolean
      }
      return {
        deviceId: r.deviceId,
        receivedAt: r.receivedAt.toISOString(),
        payload,
        backfilled: backfilled === true,
      }
    })
  }

  /** 激活时上报的硬件信息（设备注册记录里；租户隔离靠先按租户取设备，再按设备的注册记录 ID 读） */
  async hardware(actor: Actor, id: string) {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const device = await this.#deviceRow(tx, actor, id)
      const registrationId = device.registrationId
      if (!registrationId) return { hardware: null, registeredAt: null }
      const [reg] = await tx
        .select({
          hardware: deviceRegistrations.hardware,
          createdAt: deviceRegistrations.createdAt,
        })
        .from(deviceRegistrations)
        .where(eq(deviceRegistrations.id, registrationId))
      if (!reg) return { hardware: null, registeredAt: null }
      const parsed = deviceHardwareSchema.omit({ fingerprint: true }).safeParse(reg.hardware)
      return {
        hardware: parsed.success ? parsed.data : null,
        registeredAt: reg.createdAt.toISOString(),
      }
    })
  }

  async session(actor: Actor, id: string) {
    await this.getDevice(actor, id)
    const node = await this.bus.routeOf(id).catch(() => null)
    return { deviceId: id, online: node !== null, gatewayNode: node }
  }

  // ── 指令 ─────────────────────────────────────────────────

  async createCommand(
    actor: Actor,
    input: {
      deviceId: string
      kind: DeviceCommandKind
      params: Record<string, unknown>
      ttlSeconds?: number | undefined
    },
  ): Promise<DeviceCommand> {
    const parsed = commandParamsSchemas[input.kind].safeParse(input.params)
    if (!parsed.success)
      throw contractError('INVALID_COMMAND_PARAMS', {
        kind: input.kind,
        issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(参数)'}：${i.message}`),
      })
    const now = this.#now()
    const commandId = uuidv7(now.getTime())
    const expiresAt = new Date(
      now.getTime() + (input.ttlSeconds ?? COMMAND_DEFAULT_TTL_SECONDS[input.kind]) * 1000,
    )
    // 截屏：签名上传地址（绑定这条指令，与指令同时过期）；终端 PUT 原图，回执带对象 key
    if (
      input.kind === 'screenshot' &&
      this.#uploads &&
      !(parsed.data as { uploadUrl?: unknown }).uploadUrl
    )
      (parsed.data as { uploadUrl: string | null }).uploadUrl = this.#uploads.url(
        'put',
        actor.tenantId,
        input.deviceId,
        commandId,
        expiresAt,
      )
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const device = await this.#deviceRow(tx, actor, input.deviceId)
      if (device.lifecycle !== 'active') throw contractError('DEVICE_RETIRED')
      const [created] = await tx
        .insert(deviceCommands)
        .values({
          id: commandId,
          tenantId: actor.tenantId,
          deviceId: input.deviceId,
          kind: input.kind,
          params: parsed.data as Record<string, unknown>,
          createdAt: now,
          createdBy: actor.userId,
          expiresAt,
        })
        .returning()
      const command = created as DeviceCommandRow
      // 下发即期望（0029）：配置类指令把目标值记进期望配置——有设备位记设备位（换机继承），
      // 无设备位的老设备记设备自身。状态从此刻起是 syncing，直到回执/心跳证明已生效。
      const desired = desiredFromCommand(input.kind, parsed.data as Record<string, unknown>)
      if (desired) {
        const patch = sql`coalesce(${device.slotId ? deviceSlots.desiredConfig : devices.desiredConfig}, '{}'::jsonb) || ${JSON.stringify(desired)}::jsonb`
        if (device.slotId)
          await tx
            .update(deviceSlots)
            .set({ desiredConfig: patch })
            .where(eq(deviceSlots.id, device.slotId))
        else await tx.update(devices).set({ desiredConfig: patch }).where(eq(devices.id, device.id))
      }
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.command.created',
        targetType: 'device',
        targetId: input.deviceId,
        targetLabel: device.name,
        after: {
          commandId: command.id,
          kind: input.kind,
          params: parsed.data as Record<string, unknown>,
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [
        this.#event('device.command.created', actor.tenantId, actor.traceId, {
          commandId: command.id,
          deviceId: input.deviceId,
          kind: input.kind,
        }),
      ])
      return command
    })
    // 提交后立即尝试下发（在线秒达）；不在线就留在队列里，上线补发
    const delivered = await this.dispatch(actor.tenantId, row)
    return toCommand(delivered ?? row)
  }

  /**
   * 批量下发：一次请求给多台设备各建一条指令，按设备分别返回（某台失败不影响其他台）。
   * 参数先统一校验一次，坏参数整批拒绝；每台的回执照常记在各自的指令上。
   */
  async createCommands(
    actor: Actor,
    input: {
      deviceIds: string[]
      kind: DeviceCommandKind
      params: Record<string, unknown>
      ttlSeconds?: number | undefined
    },
  ) {
    const parsed = commandParamsSchemas[input.kind].safeParse(input.params)
    if (!parsed.success)
      throw contractError('INVALID_COMMAND_PARAMS', {
        kind: input.kind,
        issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(参数)'}：${i.message}`),
      })
    const items: Array<{
      deviceId: string
      command: DeviceCommand | null
      error: { code: string; message: string } | null
    }> = []
    for (const deviceId of [...new Set(input.deviceIds)]) {
      try {
        const command = await this.createCommand(actor, {
          deviceId,
          kind: input.kind,
          params: input.params,
          ttlSeconds: input.ttlSeconds,
        })
        items.push({ deviceId, command, error: null })
      } catch (error) {
        const e = error as { code?: string; message?: string }
        items.push({
          deviceId,
          command: null,
          error: { code: e.code ?? 'INTERNAL', message: e.message ?? '没能创建指令' },
        })
      }
    }
    return { items }
  }

  /** 截屏原图的查看地址（10 分钟）；没有上传过原图为 null */
  async screenshot(
    actor: Actor,
    commandId: string,
    storage: { head(key: string): Promise<{ byteSize: number } | null> },
  ) {
    const row = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#commandRow(tx, actor, commandId),
    )
    const none = { url: null, expiresAt: null, objectKey: null, bytes: null }
    if (row.kind !== 'screenshot' || !this.#uploads) return none
    const key = screenshotKey(actor.tenantId, row.deviceId, row.id)
    const head = await storage.head(key)
    if (!head) return none
    const expiresAt = new Date(this.#now().getTime() + 600_000)
    return {
      url: this.#uploads.url('get', actor.tenantId, row.deviceId, row.id, expiresAt),
      expiresAt: expiresAt.toISOString(),
      objectKey: key,
      bytes: head.byteSize,
    }
  }

  /** 把一条未完结指令推给设备所在网关节点；推成功则 queued → delivered。返回更新后的行。 */
  async dispatch(tenantId: string, row: DeviceCommandRow): Promise<DeviceCommandRow | null> {
    if (isFinal(row.status) || row.expiresAt <= this.#now()) return null
    const envelope = {
      v: DEVICE_PROTOCOL_VERSION,
      id: uuidv7(),
      type: 'command',
      ts: this.#now().toISOString(),
      payload: {
        commandId: row.id,
        kind: row.kind,
        params: row.params,
        issuedAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      },
    }
    let sent = false
    try {
      sent = await this.bus.send(row.deviceId, { op: 'command', deviceId: row.deviceId, envelope })
    } catch {
      sent = false
    }
    if (!sent) return null
    const [updated] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .update(deviceCommands)
        .set({
          status: sql`case when ${deviceCommands.status} = 'queued' then 'delivered' else ${deviceCommands.status} end`,
          deliveredAt: sql`coalesce(${deviceCommands.deliveredAt}, ${this.#now()})`,
          attempts: sql`${deviceCommands.attempts} + 1`,
        })
        .where(eq(deviceCommands.id, row.id))
        .returning(),
    )
    return updated ?? null
  }

  async listCommands(
    actor: Actor,
    query: {
      deviceId: string
      status?: DeviceCommandStatus | undefined
      cursor?: string | undefined
      limit: number
    },
  ) {
    const cursor = parseIdCursor(query.cursor)
    if (!cursor.ok) throw contractError('INVALID_CURSOR')
    const rows = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#deviceRow(tx, actor, query.deviceId)
      return tx
        .select()
        .from(deviceCommands)
        .where(
          and(
            eq(deviceCommands.deviceId, query.deviceId),
            query.status ? eq(deviceCommands.status, query.status) : undefined,
            cursor.value ? lt(deviceCommands.id, cursor.value) : undefined,
          ),
        )
        .orderBy(desc(deviceCommands.id))
        .limit(query.limit + 1)
    })
    const page = buildCursorPage(rows, query.limit, (last) => ({ id: last.id }))
    return { items: page.items.map(toCommand), nextCursor: page.nextCursor }
  }

  async #commandRow(tx: Tx, actor: Actor, id: string) {
    const [row] = await tx.select().from(deviceCommands).where(eq(deviceCommands.id, id))
    if (!row) throw contractError('COMMAND_NOT_FOUND', { commandId: id })
    try {
      await this.#deviceRow(tx, actor, row.deviceId)
    } catch {
      throw contractError('COMMAND_NOT_FOUND', { commandId: id })
    }
    return row
  }

  async getCommand(actor: Actor, id: string) {
    return toCommand(
      await withTenant(this.#db, actor.tenantId, (tx) => this.#commandRow(tx, actor, id)),
    )
  }

  async cancelCommand(actor: Actor, id: string) {
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#commandRow(tx, actor, id)
      const [updated] = await tx
        .update(deviceCommands)
        .set({ status: 'cancelled', completedAt: this.#now() })
        .where(and(eq(deviceCommands.id, id), eq(deviceCommands.status, 'queued')))
        .returning()
      if (!updated) throw contractError('COMMAND_NOT_CANCELLABLE')
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'device.command.cancelled',
        targetType: 'device',
        targetId: updated.deviceId,
        after: { commandId: id },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
      })
      await appendToOutbox(tx, [
        this.#event('device.command.updated', actor.tenantId, actor.traceId, {
          commandId: id,
          deviceId: updated.deviceId,
          status: 'cancelled',
        }),
      ])
      return updated
    })
    return toCommand(row)
  }

  // ── 上行（网关 → Redis 流 → 这里）──────────────────────────

  async #ref(tx: Tx, deviceId: string) {
    const [row] = await tx.select().from(devices).where(eq(devices.id, deviceId))
    return row ?? null
  }

  async deviceOnline(tenantId: string, deviceId: string, node: string, at: Date) {
    const ok = await withTenant(this.#db, tenantId, async (tx) => {
      const device = await this.#ref(tx, deviceId)
      if (device?.lifecycle !== 'active') return false
      await tx.update(devices).set({ lastSeenAt: at }).where(eq(devices.id, deviceId))
      await appendToOutbox(tx, [
        this.#event('device.unit.online', tenantId, undefined, {
          deviceId,
          projectId: device.projectId,
          slotId: device.slotId,
          name: device.name,
          gatewayNode: node,
        }),
      ])
      return true
    })
    if (ok) {
      await this.redeliver(tenantId, deviceId)
      await this.#reconcileConfig(tenantId, deviceId)
    }
  }

  /**
   * 重连对账（0029）：上线时比对期望与实际，不一致的键自动补下配置指令。
   * 幂等/节流：该种类已有未完结指令、或 60 秒内刚下过同种类指令，都不重复下发；
   * 来源记在审计里（系统对账），指令参数保持协议原样，不给终端塞额外字段。
   * 换机继承也走这里：新设备激活后第一次上线，设备位的期望配置自动推给它。
   */
  async #reconcileConfig(tenantId: string, deviceId: string): Promise<number> {
    const now = this.#now()
    const plan = await withTenant(this.#db, tenantId, async (tx) => {
      const device = await this.#ref(tx, deviceId)
      if (device?.lifecycle !== 'active') return []
      let slotDesired: Record<string, unknown> = {}
      if (device.slotId) {
        const [slot] = await tx
          .select({ desiredConfig: deviceSlots.desiredConfig })
          .from(deviceSlots)
          .where(eq(deviceSlots.id, device.slotId))
        slotDesired = (slot?.desiredConfig ?? {}) as Record<string, unknown>
      }
      const desired = {
        ...((device.desiredConfig ?? {}) as Record<string, unknown>),
        ...slotDesired,
      }
      if (!Object.keys(desired).length) return []
      const actual = actualConfig({
        appliedConfig: (device.appliedConfig ?? {}) as Record<string, unknown>,
        telemetry: (device.telemetry ?? null) as Record<string, unknown> | null,
      })
      const keys = mismatchedKeys(desired as DeviceDesiredConfig, actual)
      if (!keys.length) return []
      const kinds = [...new Set(keys.map((k) => configKindForKey(k)))]
      const open = await tx
        .select({ kind: deviceCommands.kind })
        .from(deviceCommands)
        .where(
          and(
            eq(deviceCommands.deviceId, deviceId),
            inArray(deviceCommands.status, [...OPEN_STATUSES]),
            inArray(deviceCommands.kind, kinds),
          ),
        )
      const recent = await tx
        .select({ kind: deviceCommands.kind })
        .from(deviceCommands)
        .where(
          and(
            eq(deviceCommands.deviceId, deviceId),
            inArray(deviceCommands.kind, kinds),
            gte(deviceCommands.createdAt, new Date(now.getTime() - 60_000)),
          ),
        )
      const busy = new Set([...open, ...recent].map((r) => r.kind))
      const todo = kinds.filter((kind) => !busy.has(kind))
      if (!todo.length) return []
      const created: DeviceCommandRow[] = []
      for (const kind of todo) {
        const params =
          kind === 'setPowerSchedule'
            ? (desired.powerSchedule as Record<string, unknown>)
            : { level: desired[kind === 'setVolume' ? 'volume' : 'brightness'] }
        const [row] = await tx
          .insert(deviceCommands)
          .values({
            id: uuidv7(now.getTime()),
            tenantId,
            deviceId,
            kind,
            params,
            createdAt: now,
            createdBy: null,
            expiresAt: new Date(now.getTime() + COMMAND_DEFAULT_TTL_SECONDS[kind] * 1000),
          })
          .returning()
        created.push(row as DeviceCommandRow)
      }
      for (const row of created)
        await appendAudit(tx, {
          tenantId,
          actorUserId: null,
          action: 'device.command.created',
          targetType: 'device',
          targetId: deviceId,
          after: { commandId: row.id, kind: row.kind, source: 'reconcile' },
        })
      await appendToOutbox(
        tx,
        created.map((row) =>
          this.#event('device.command.created', tenantId, undefined, {
            commandId: row.id,
            deviceId,
            kind: row.kind,
          }),
        ),
      )
      return created
    })
    for (const row of plan) await this.dispatch(tenantId, row)
    return plan.length
  }

  async deviceOffline(tenantId: string, deviceId: string, reason: string | null, at: Date) {
    await withTenant(this.#db, tenantId, async (tx) => {
      const device = await this.#ref(tx, deviceId)
      if (!device) return
      await tx.update(devices).set({ lastDisconnectedAt: at }).where(eq(devices.id, deviceId))
      await appendToOutbox(tx, [
        this.#event('device.unit.offline', tenantId, undefined, {
          deviceId,
          projectId: device.projectId,
          slotId: device.slotId,
          name: device.name,
          reason,
        }),
      ])
    })
  }

  /** 补发：设备上线时，把未完结、未过期的指令按创建顺序重推 */
  async redeliver(tenantId: string, deviceId: string) {
    const open = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(deviceCommands)
        .where(
          and(
            eq(deviceCommands.deviceId, deviceId),
            inArray(deviceCommands.status, ['queued', 'delivered']),
            gt(deviceCommands.expiresAt, this.#now()),
          ),
        )
        .orderBy(asc(deviceCommands.id)),
    )
    for (const row of open) await this.dispatch(tenantId, row)
    return open.length
  }

  /**
   * 心跳：更新设备当前状态，按需落快照，跑健康规则。
   * snapshot=true 时写一行 device_heartbeats（调用方按每台 5 分钟节流）。
   */
  async heartbeat(
    tenantId: string,
    deviceId: string,
    payload: DeviceHeartbeatPayload,
    at: Date,
    history: HealthHistory,
    snapshot: boolean,
  ) {
    const assessment = this.#assess(payload, history)
    // 心跳是终端的实时上报：音量/亮度（物理按键改动也走这里）折入实际配置底账（0029）
    const reported: Record<string, number> = {}
    if (typeof payload.volume === 'number') reported.volume = payload.volume
    if (typeof payload.brightness === 'number') reported.brightness = payload.brightness
    await withTenant(this.#db, tenantId, async (tx) => {
      const device = await this.#ref(tx, deviceId)
      if (device?.lifecycle !== 'active') return
      await tx
        .update(devices)
        .set({
          lastSeenAt: at,
          telemetry: payload,
          ...(Object.keys(reported).length
            ? {
                appliedConfig: sql`coalesce(${devices.appliedConfig}, '{}'::jsonb) || ${JSON.stringify(reported)}::jsonb`,
              }
            : {}),
          ipAddress: payload.network.ip ?? device.ipAddress,
          softwareVersion: payload.appVersion,
          contentVersion: payload.contentVersion,
          health: assessment.health,
          healthIssues: assessment.issues,
          // 设备能力（现场求助）：新终端每次心跳都带；旧终端不带时保留上次的
          ...(payload.capabilities ? { capabilities: payload.capabilities } : {}),
        })
        .where(eq(devices.id, deviceId))
      if (snapshot)
        await tx.insert(deviceHeartbeats).values({ tenantId, deviceId, receivedAt: at, payload })
      if (device.health !== assessment.health)
        await appendToOutbox(tx, [
          this.#event('device.unit.health_changed', tenantId, undefined, {
            deviceId,
            projectId: device.projectId,
            slotId: device.slotId,
            name: device.name,
            from: device.health,
            to: assessment.health,
            issues: assessment.issues.map((i) => i.code),
          }),
        ])
    })
    return assessment
  }

  /**
   * 离线心跳补报（终端重连后以 offlineSummary 事件补交）：样本按时钟偏差校正到服务器时间后写进心跳历史，
   * payload 带 backfilled 标记；不改设备当前状态、不跑健康规则、不发在线事件。
   * 未来时间（超过 5 分钟）与 7 天前的样本丢弃；同一时刻已有记录的跳过（终端重发、多实例重复消费都不会重复入库）。
   */
  async offlineSummary(tenantId: string, deviceId: string, summary: DeviceOfflineSummary) {
    const now = this.#now().getTime()
    const samples = summary.samples
      .map((s) => ({
        at: new Date(Date.parse(s.at) - (s.heartbeat.clockSkewMs ?? 0)),
        payload: s.heartbeat,
      }))
      .filter(
        (s) =>
          !Number.isNaN(s.at.getTime()) &&
          s.at.getTime() <= now + 5 * 60_000 &&
          s.at.getTime() >= now - 7 * 86_400_000,
      )
    return withTenant(this.#db, tenantId, async (tx) => {
      const device = await this.#ref(tx, deviceId)
      if (!device) return { stored: 0, skipped: summary.samples.length }
      if (!samples.length) return { stored: 0, skipped: summary.samples.length }
      const times = samples.map((s) => s.at.getTime())
      const existing = await tx
        .select({ receivedAt: deviceHeartbeats.receivedAt })
        .from(deviceHeartbeats)
        .where(
          and(
            eq(deviceHeartbeats.deviceId, deviceId),
            gte(deviceHeartbeats.receivedAt, new Date(Math.min(...times))),
            lte(deviceHeartbeats.receivedAt, new Date(Math.max(...times))),
          ),
        )
      const seen = new Set(existing.map((e) => e.receivedAt.getTime()))
      const fresh = samples.filter((s) => {
        const t = s.at.getTime()
        if (seen.has(t)) return false
        seen.add(t)
        return true
      })
      if (fresh.length)
        await tx.insert(deviceHeartbeats).values(
          fresh.map((s) => ({
            tenantId,
            deviceId,
            receivedAt: s.at,
            payload: { ...s.payload, backfilled: true },
          })),
        )
      return { stored: fresh.length, skipped: summary.samples.length - fresh.length }
    })
  }

  /** 回执：状态只向前推进；重复或过期回执忽略。返回是否推进。 */
  async commandAck(
    tenantId: string,
    deviceId: string,
    ack: {
      commandId: string
      phase: 'received' | 'progress' | 'succeeded' | 'failed' | 'rejected'
      error: { code: string; message: string } | null
      result: Record<string, unknown> | null
    },
  ): Promise<boolean> {
    const now = this.#now()
    // progress（长任务的中间进度）对指令本身等同于「已收到」：不完结，进度由发布模块记在下发目标上
    const received = ack.phase === 'received' || ack.phase === 'progress'
    return withTenant(this.#db, tenantId, async (tx) => {
      const allowed = received ? ['queued', 'delivered'] : [...OPEN_STATUSES]
      const [command] = await tx
        .select({ kind: deviceCommands.kind, params: deviceCommands.params })
        .from(deviceCommands)
        .where(and(eq(deviceCommands.id, ack.commandId), eq(deviceCommands.deviceId, deviceId)))
      const [updated] = await tx
        .update(deviceCommands)
        .set(
          received
            ? {
                status: 'acknowledged',
                acknowledgedAt: now,
                deliveredAt: sql`coalesce(${deviceCommands.deliveredAt}, ${now})`,
              }
            : {
                status: ack.phase as 'succeeded' | 'failed' | 'rejected',
                completedAt: now,
                acknowledgedAt: sql`coalesce(${deviceCommands.acknowledgedAt}, ${now})`,
                result: ack.result,
                error: ack.error,
              },
        )
        .where(
          and(
            eq(deviceCommands.id, ack.commandId),
            eq(deviceCommands.deviceId, deviceId),
            inArray(deviceCommands.status, allowed),
          ),
        )
        .returning({ id: deviceCommands.id, status: deviceCommands.status })
      if (!updated) return false
      // 配置类指令成功回执 → 把实际值回写设备（0029）。此前 result 只存指令行，
      // devices.telemetry 要等下一次心跳才刷新——后台看到的音量长期停在旧值。
      // 回写两处：applied_config（实际配置底账）与已有 telemetry 的音量/亮度键（现读口径立即对齐）。
      if (!received && ack.phase === 'succeeded' && command && isConfigCommandKind(command.kind)) {
        const applied = appliedFromAck(
          command.kind,
          (command.params ?? {}) as Record<string, unknown>,
          ack.result,
        )
        if (applied) {
          const telemetryPatch: Record<string, unknown> = {}
          if (typeof applied.volume === 'number') telemetryPatch.volume = applied.volume
          if (typeof applied.brightness === 'number') telemetryPatch.brightness = applied.brightness
          await tx
            .update(devices)
            .set({
              appliedConfig: sql`coalesce(${devices.appliedConfig}, '{}'::jsonb) || ${JSON.stringify(applied)}::jsonb`,
              ...(Object.keys(telemetryPatch).length
                ? {
                    telemetry: sql`case when ${devices.telemetry} is null then null else ${devices.telemetry} || ${JSON.stringify(telemetryPatch)}::jsonb end`,
                  }
                : {}),
            })
            .where(eq(devices.id, deviceId))
        }
      }
      await appendToOutbox(tx, [
        this.#event('device.command.updated', tenantId, undefined, {
          commandId: updated.id,
          deviceId,
          status: updated.status,
        }),
      ])
      return true
    })
  }

  // ── 定时维护（每分钟，worker 实例）───────────────────────────

  /** 过期指令、过期注册、未送达指令重推、清理 30 天前心跳快照。用 zhijing_app 按租户逐个处理。 */
  async maintain(tenantIds: readonly string[]) {
    const now = this.#now()
    let expired = 0
    let redelivered = 0
    await this.#db
      .update(deviceRegistrations)
      .set({ status: 'expired' })
      .where(and(eq(deviceRegistrations.status, 'pending'), lt(deviceRegistrations.expiresAt, now)))
    for (const tenantId of tenantIds) {
      const result = await withTenant(this.#db, tenantId, async (tx) => {
        const rows = await tx
          .update(deviceCommands)
          .set({ status: 'expired', completedAt: now })
          .where(
            and(
              inArray(deviceCommands.status, [...OPEN_STATUSES]),
              lt(deviceCommands.expiresAt, now),
            ),
          )
          .returning({ id: deviceCommands.id, deviceId: deviceCommands.deviceId })
        if (rows.length)
          await appendToOutbox(
            tx,
            rows.map((r) =>
              this.#event('device.command.updated', tenantId, undefined, {
                commandId: r.id,
                deviceId: r.deviceId,
                status: 'expired',
              }),
            ),
          )
        await tx
          .delete(deviceHeartbeats)
          .where(lt(deviceHeartbeats.receivedAt, new Date(now.getTime() - 30 * 86_400_000)))
        // 排队超过 5 秒还没送出的：设备可能在线但当时推送失败，再试一次
        return {
          expired: rows.length,
          queued: await tx
            .select()
            .from(deviceCommands)
            .where(
              and(
                eq(deviceCommands.status, 'queued'),
                lt(deviceCommands.createdAt, new Date(now.getTime() - 5000)),
              ),
            )
            .orderBy(asc(deviceCommands.id))
            .limit(500),
        }
      })
      expired += result.expired
      for (const row of result.queued) if (await this.dispatch(tenantId, row)) redelivered++
    }
    return { expired, redelivered }
  }

  /** 有设备的租户（维护任务逐租户处理用） */
  async tenantsWithDevices(): Promise<string[]> {
    const { rows } = await this.#db.execute<{ id: string }>(
      sql`select distinct activated_tenant_id as id from device_registrations where activated_tenant_id is not null`,
    )
    return rows.map((r) => r.id)
  }
}
