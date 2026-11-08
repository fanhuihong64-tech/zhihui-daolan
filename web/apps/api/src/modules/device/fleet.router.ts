import { contractError } from '../../auth/errors.js'
import { type Principal, projectScopeOf, type RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'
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

export function createDeviceFleetRouters(
  fleet: DeviceFleetService | undefined,
  guards: DeviceGuards,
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
    place: guarded.deviceSlot.place.handler(async ({ input, context }) => ({
      items: await need(fleet).placeSlots(actorOf(context), input.items),
    })),
    reissueCode: guarded.deviceSlot.reissueCode.handler(({ input, context }) =>
      need(fleet).reissueCode(actorOf(context), input.id, input.activationCodeTtlDays),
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
  }

  const deviceCommand = {
    create: guarded.deviceCommand.create.handler(({ input, context }) => {
      const extra = KIND_PERMISSION[input.kind as keyof typeof KIND_PERMISSION]
      if (extra && !context.principal?.permissions.has(extra))
        throw contractError('PERMISSION_DENIED', { permission: extra })
      return need(fleet).createCommand(actorOf(context), input)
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
  }

  const deviceOps = {
    revoke: guarded.device.revoke.handler(({ input, context }) =>
      need(fleet).revokeDevice(actorOf(context), input.id),
    ),
    retire: guarded.device.retire.handler(({ input, context }) =>
      need(fleet).retireDevice(actorOf(context), input.id),
    ),
    heartbeats: guarded.device.heartbeats.handler(async ({ input, context }) => ({
      items: await need(fleet).heartbeats(actorOf(context), input.id, input.since, input.limit),
    })),
    session: guarded.device.session.handler(({ input, context }) =>
      need(fleet).session(actorOf(context), input.id),
    ),
  }

  return { deviceSlot, deviceCommand, deviceAuth, deviceOps }
}
