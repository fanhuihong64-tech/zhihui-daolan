import type { DeviceConfigStatus, DeviceDesiredConfig } from '@zhijing/contract'

/**
 * 配置期望/实际分离（0029）的纯逻辑：哪些指令算配置、期望与实际怎么从指令与回执折算、
 * 状态怎么派生。DB 读写在 fleet.pg / repository.pg，这里只做无副作用的计算，便于单测。
 */

/** 配置类指令：参数即持久设置（音量、亮度、定时开关机）；开关屏、重启是即时动作，不进期望配置。 */
export const CONFIG_COMMAND_KINDS = ['setVolume', 'setBrightness', 'setPowerSchedule'] as const
export type ConfigCommandKind = (typeof CONFIG_COMMAND_KINDS)[number]

export const isConfigCommandKind = (kind: string): kind is ConfigCommandKind =>
  (CONFIG_COMMAND_KINDS as readonly string[]).includes(kind)

/** 指令种类 → 它管理的期望键（一对一） */
const KIND_KEY: Record<ConfigCommandKind, keyof DeviceDesiredConfig> = {
  setVolume: 'volume',
  setBrightness: 'brightness',
  setPowerSchedule: 'powerSchedule',
}

export const configKindForKey = (key: keyof DeviceDesiredConfig): ConfigCommandKind =>
  (Object.entries(KIND_KEY).find(([, k]) => k === key) as [ConfigCommandKind, unknown])[0]

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** 下发即期望：指令参数折算成期望配置增量；非配置指令返回 null。 */
export function desiredFromCommand(
  kind: string,
  params: Record<string, unknown>,
): Partial<DeviceDesiredConfig> | null {
  if (!isConfigCommandKind(kind)) return null
  if (kind === 'setVolume') {
    const level = num(params.level)
    return level === null ? null : { volume: level }
  }
  if (kind === 'setBrightness') {
    const level = num(params.level)
    return level === null ? null : { brightness: level }
  }
  // setPowerSchedule：参数整体就是期望（空 rules = 取消定时开关机）
  return {
    powerSchedule: {
      timezone: String(params.timezone ?? ''),
      rules: Array.isArray(params.rules) ? (params.rules as never[]) : [],
    },
  }
}

/**
 * 回执折算实际值：优先回执 result 里的实测值（现场实证 result.volume=80）；
 * 旧终端回执不带 result 细节时，用指令的目标值回写——指令已 succeeded，目标值即已生效值。
 */
export function appliedFromAck(
  kind: string,
  params: Record<string, unknown>,
  result: Record<string, unknown> | null,
): Partial<DeviceDesiredConfig> | null {
  if (!isConfigCommandKind(kind)) return null
  if (kind === 'setVolume') {
    const value = num(result?.volume) ?? num(result?.level) ?? num(params.level)
    return value === null ? null : { volume: value }
  }
  if (kind === 'setBrightness') {
    const value = num(result?.brightness) ?? num(result?.level) ?? num(params.level)
    return value === null ? null : { brightness: value }
  }
  return {
    powerSchedule: {
      timezone: String(params.timezone ?? ''),
      rules: Array.isArray(params.rules) ? (params.rules as never[]) : [],
    },
  }
}

/** 期望合并：设备自身为底、设备位覆盖（设备位是配置的主人；换机继承靠这个优先级）。 */
export function effectiveDesired(
  deviceDesired: DeviceDesiredConfig | null | undefined,
  slotDesired: DeviceDesiredConfig | null | undefined,
): DeviceDesiredConfig {
  return { ...(deviceDesired ?? {}), ...(slotDesired ?? {}) }
}

/**
 * 最近已知实际配置：applied_config 为底（回执回写与对账都写这里），
 * 心跳遥测里的音量/亮度是非 null 的实时上报，优先于 applied 里的旧值。
 */
export function actualConfig(row: {
  appliedConfig: Record<string, unknown> | null
  telemetry: Record<string, unknown> | null
}): Record<string, unknown> {
  const actual: Record<string, unknown> = { ...(row.appliedConfig ?? {}) }
  const volume = num(row.telemetry?.volume)
  if (volume !== null) actual.volume = volume
  const brightness = num(row.telemetry?.brightness)
  if (brightness !== null) actual.brightness = brightness
  return actual
}

/** 键级稳定比较（powerSchedule 是对象，按 JSON 规范化后比） */
function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
}

export const configValueEqual = (a: unknown, b: unknown) => stable(a) === stable(b)

/** 期望里哪些键与实际不一致（缺失也算不一致） */
export function mismatchedKeys(
  desired: DeviceDesiredConfig,
  actual: Record<string, unknown>,
): Array<keyof DeviceDesiredConfig> {
  return (Object.keys(desired) as Array<keyof DeviceDesiredConfig>).filter(
    (key) => desired[key] !== undefined && !configValueEqual(desired[key], actual[key]),
  )
}

const FAILED_FINALS = ['failed', 'rejected', 'expired']

/**
 * 配置同步状态派生（不落库）：
 * 未纳管（无期望）→ null；有未完结的配置指令 → syncing；
 * 期望与实际全对上 → synced；其余（实际漂移）按下述口径在 failed / syncing /
 * pending_online 之间选：
 * - 最近一条完结的配置指令失败/被拒/过期，且此后实际从未追上过期望 → failed（可重试）；
 * - 同样失败过，但失败之后实际曾追上过（有更晚的成功回执，或心跳曾报到期望值）→
 *   说明同步通道是通的、这次只是又漂移了 → syncing（等重连对账），不再挂失败；
 * - 失败形态是「指令过期」且设备当前离线 → pending_online（待上线同步）：终端没
 *   上线指令送不达，不是同步失败，上线后对账会补下。
 * recoveredAfterFailure / deviceOnline 由仓储层按指令与心跳事实算好传入。
 */
export function configStatusFor(args: {
  desired: DeviceDesiredConfig
  actual: Record<string, unknown>
  hasOpenConfigCommand: boolean
  lastFinishedConfigStatus: string | null
  /** 最近一次失败完结之后，实际是否曾追上过期望（成功回执或心跳追平） */
  recoveredAfterFailure?: boolean
  /** 设备当前是否在线（离线 + 指令过期 → 待上线同步） */
  deviceOnline?: boolean
}): DeviceConfigStatus | null {
  if (Object.keys(args.desired).length === 0) return null
  if (args.hasOpenConfigCommand) return 'syncing'
  if (mismatchedKeys(args.desired, args.actual).length === 0) return 'synced'
  if (args.lastFinishedConfigStatus && FAILED_FINALS.includes(args.lastFinishedConfigStatus)) {
    if (args.lastFinishedConfigStatus === 'expired' && args.deviceOnline === false)
      return 'pending_online'
    if (!args.recoveredAfterFailure) return 'failed'
  }
  return 'syncing'
}
