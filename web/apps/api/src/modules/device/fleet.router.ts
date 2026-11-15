import { AUTH_POLICY } from '@zhijing/contract'
import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
import type { ReleaseService } from '../release/service.pg.js'
import type { Actor, DeviceFleetService } from './fleet.pg.js'
import { DEVICE_LIMITS, type DeviceGuards } from './limits.js'

function actorOf(context: RequestContext): Actor {
  const principal = context.principal as Principal
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    scope: projectScopeOf(principal),
    ip: context.ip,
    userAgent: context.userAgent,
    traceId: context.traceId,
  }
}

function need(fleet: DeviceFleetService | undefined): DeviceFleetService {
  if (!fleet) throw contractError('SERVICE_UNAVAILABLE')
  return fleet
}

async function limit(
  guards: DeviceGuards,
  key: string,
  rule: { limit: number; windowSeconds: number },
) {
  const retryAfterSeconds = await guards.hit(key, rule.limit, rule.windowSeconds)
  if (retryAfterSeconds > 0) throw contractError('RATE_LIMITED', { retryAfterSeconds })
}

/** 指令种类 → 额外需要的权限点（device.command.create 之外） */
const KIND_PERMISSION = {
  reboot: 'device.unit.reboot',
  screenOff: 'device.unit.reboot',
  screenOn: 'device.unit.reboot',
  setPowerSchedule: 'device.unit.reboot',
  screenshot: 'device.unit.screenshot',
  // 更新内容由下发面板发起（带签名下载地址）；手动下发需要下发权限
  updateContent: 'release.rollout.manage',
} as const

function permitKind(context: RequestContext, kind: string) {
  const extra = KIND_PERMISSION[kind as keyof typeof KIND_PERMISSION]
  if (extra && !context.principal?.permissions.has(extra))
    throw contractError('PERMISSION_DENIED', { permission: extra })
}

export function createDeviceFleetRouters(
  fleet: DeviceFleetService | undefined,
  guards: DeviceGuards,
  deps: {
    releases?: ReleaseService | undefined
    storage?: { head(key: string): Promise<{ byteSize: number } | null> } | undefined
  } = {},
) {
  const deviceSlot = {
    list: guarded.deviceSlot.list.handler(({ input, context }) =>
      need(fleet).listSlots(actorOf(context), input),
    ),
    get: guarded.deviceSlot.get.handler(({ input, context }) =>
      need(fleet).getSlot(actorOf(context), input.id),
    ),
    create: guarded.deviceSlot.create.handler(({ input, context }) =>
      need(fleet).createSlot(actorOf(context), input),
    ),
    createBatch: guarded.deviceSlot.createBatch.handler(async ({ input, context }) => {
      const names =
        input.names ??
        Array.from(
          { length: input.count ?? 0 },
          (_, i) => `${input.prefix ?? ''}${String(input.start + i).padStart(2, '0')}`,
        )
      return { items: await need(fleet).createSlots(actorOf(context), { ...input, names }) }
    }),
    update: guarded.deviceSlot.update.handler(({ input, context }) =>
      need(fleet).updateSlot(actorOf(context), input),
    ),
    suggestName: guarded.deviceSlot.suggestName.handler(({ input, context }) =>
      need(fleet).suggestSlotNames(actorOf(context), input),
    ),
    place: guarded.deviceSlot.place.handler(async ({ input, context }) => ({
      items: await need(fleet).placeSlots(actorOf(context), input.items),
    })),
    reissueCode: guarded.deviceSlot.reissueCode.handler(({ input, context }) =>
      need(fleet).reissueCode(actorOf(context), input.id, {
        activationCodeTtlDays: input.activationCodeTtlDays,
        format: input.format,
        activationCodeTtlMinutes: input.activationCodeTtlMinutes,
      }),
    ),
    voidCode: guarded.deviceSlot.voidCode.handler(({ input, context }) =>
      need(fleet).voidCode(actorOf(context), input.id),
    ),
    claim: guarded.deviceSlot.claim.handler(({ input, context }) =>
      need(fleet).claim(actorOf(context), input),
    ),
    retire: guarded.deviceSlot.retire.handler(({ input, context }) =>
      need(fleet).retireSlot(actorOf(context), input.id),
    ),
    delete: guarded.deviceSlot.delete.handler(async ({ input, context }) => {
      // R1 返工：带 retireBoundDevice 且确实绑着在役设备时，退役动作必须与单独退役
      // 同口径——device.unit.retire 权限 + 有效期内二次验证（implementer.ts 的
      // stepUp 公式）。两闸都在写事务之前查，不满足零写入；不带标记走原路径。
      // 返工二 S7：预检到的绑定位原样传进删除事务，事务内复核一致才动手——
      // 预检之后、事务之前有新设备激活进同一设备位时，绑定已变，抛
      // DEVICE_SLOT_BINDING_CHANGED 零写入，不许拿旧预检的闸去退役新设备。
      let expectedBoundDeviceId: string | null | undefined
      if (input.retireBoundDevice) {
        const boundId = await need(fleet).boundActiveDeviceId(actorOf(context), input.id)
        expectedBoundDeviceId = boundId
        if (boundId) {
          const principal = context.principal as Principal
          if (!principal.permissions.has('device.unit.retire')) {
            throw contractError('PERMISSION_DENIED', { permission: 'device.unit.retire' })
          }
          const at = principal.stepUpAt?.getTime() ?? 0
          if (Date.now() - at > AUTH_POLICY.stepUpSeconds * 1000) {
            throw contractError('STEP_UP_REQUIRED')
          }
        }
      }
      return need(fleet).deleteSlot(actorOf(context), input.id, {
        retireBoundDevice: input.retireBoundDevice ?? false,
        ...(expectedBoundDeviceId !== undefined ? { expectedBoundDeviceId } : {}),
      })
    }),
  }

  const deviceCommand = {
    create: guarded.deviceCommand.create.handler(({ input, context }) => {
      permitKind(context, input.kind)
      return need(fleet).createCommand(actorOf(context), input)
    }),
    createBatch: guarded.deviceCommand.createBatch.handler(({ input, context }) => {
      permitKind(context, input.kind)
      return need(fleet).createCommands(actorOf(context), input)
    }),
    screenshot: guarded.deviceCommand.screenshot.handler(({ input, context }) => {
      if (!deps.storage) throw contractError('SERVICE_UNAVAILABLE')
      return need(fleet).screenshot(actorOf(context), input.id, deps.storage)
    }),
    list: guarded.deviceCommand.list.handler(({ input, context }) =>
      need(fleet).listCommands(actorOf(context), input),
    ),
    get: guarded.deviceCommand.get.handler(({ input, context }) =>
      need(fleet).getCommand(actorOf(context), input.id),
    ),
    cancel: guarded.deviceCommand.cancel.handler(({ input, context }) =>
      need(fleet).cancelCommand(actorOf(context), input.id),
    ),
  }

  const deviceAuth = {
    register: guarded.deviceAuth.register.handler(async ({ input, context }) => {
      await limit(guards, `reg:ip:${context.ip}`, DEVICE_LIMITS.registerPerIp)
      await limit(
        guards,
        `reg:fp:${input.hardware.fingerprint}`,
        DEVICE_LIMITS.registerPerFingerprint,
      )
      return need(fleet).register(input, context.ip)
    }),
    poll: guarded.deviceAuth.poll.handler(async ({ input, context, signal }) => {
      await limit(guards, `poll:${input.registrationId}`, DEVICE_LIMITS.pollPerRegistration)
      void context
      return need(fleet).poll(input, signal)
    }),
    activate: guarded.deviceAuth.activate.handler(async ({ input, context }) => {
      await limit(guards, `act:ip:${context.ip}`, DEVICE_LIMITS.activatePerIp)
      await limit(guards, `act:reg:${input.registrationId}`, DEVICE_LIMITS.activatePerRegistration)
      return need(fleet).activateWithCode(input, context.ip)
    }),
    token: guarded.deviceAuth.token.handler(async ({ input, context }) => {
      await limit(guards, `tok:ip:${context.ip}`, DEVICE_LIMITS.tokenPerIp)
      await limit(guards, `tok:cred:${input.credentialId}`, DEVICE_LIMITS.tokenPerCredential)
      if (
        !(await guards.claimNonce(
          `${input.credentialId}:${input.nonce}`,
          DEVICE_LIMITS.nonceTtlSeconds,
        ))
      )
        throw contractError('DEVICE_AUTH_FAILED')
      return need(fleet).issueToken(input)
    }),
    rotate: guarded.deviceAuth.rotate.handler(async ({ input, context }) => {
      await limit(guards, `rot:ip:${context.ip}`, DEVICE_LIMITS.tokenPerIp)
      await limit(guards, `rot:cred:${input.credentialId}`, DEVICE_LIMITS.rotatePerCredential)
      if (
        !(await guards.claimNonce(
          `rot:${input.credentialId}:${input.nonce}`,
          DEVICE_LIMITS.nonceTtlSeconds,
        ))
      )
        throw contractError('DEVICE_AUTH_FAILED')
      return need(fleet).rotateCredential(input)
    }),
    content: guarded.deviceAuth.content.handler(async ({ input }) => {
      const claims = need(fleet).verifyAccessToken(input.accessToken)
      await limit(guards, `content:${claims.sub}`, DEVICE_LIMITS.contentPerDevice)
      if (!deps.releases)
        return {
          state: 'none' as const,
          releaseId: null,
          releaseSeq: null,
          contentHash: null,
          rolloutId: null,
          commandId: null,
          params: null,
        }
      return deps.releases.desiredFor(claims.tid, claims.sub, input.contentHash, input.trigger)
    }),
  }

  const deviceOps = {
    delete: guarded.device.delete.handler(({ input, context }) =>
      need(fleet).deleteDevice(actorOf(context), input.id),
    ),
    revoke: guarded.device.revoke.handler(({ input, context }) =>
      need(fleet).revokeDevice(actorOf(context), input.id),
    ),
    retire: guarded.device.retire.handler(({ input, context }) =>
      need(fleet).retireDevice(actorOf(context), input.id),
    ),
    heartbeats: guarded.device.heartbeats.handler(async ({ input, context }) => ({
      items: await need(fleet).heartbeats(actorOf(context), input.id, input.since, input.limit),
    })),
    hardware: guarded.device.hardware.handler(({ input, context }) =>
      need(fleet).hardware(actorOf(context), input.id),
    ),
    session: guarded.device.session.handler(({ input, context }) =>
      need(fleet).session(actorOf(context), input.id),
    ),
    content: guarded.device.content.handler(async ({ input, context }) => {
      const device = await need(fleet).getDevice(actorOf(context), input.id)
      if (!deps.releases)
        return { current: device.contentVersion, currentSeq: null, desired: null, upToDate: null }
      return deps.releases.contentStatus(actorOf(context).tenantId, input.id, device.contentVersion)
    }),
  }

  return { deviceSlot, deviceCommand, deviceAuth, deviceOps }
}
