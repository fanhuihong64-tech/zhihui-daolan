import type { DeviceHealth, DeviceHealthIssue, DeviceHeartbeatPayload } from '@zhijing/contract'

/** 一台设备近 1 小时的上下文（由上行消费端在内存里维护） */
export interface HealthHistory {
  /** 近 1 小时检测到的重启次数（uptime 回绕） */
  rebootsLastHour: number
  /** 近 1 小时的上线次数 */
  connectsLastHour: number
}

export interface HealthAssessment {
  health: Exclude<DeviceHealth, 'unknown'>
  issues: DeviceHealthIssue[]
}

/** 评估器：规则版与（M4）模型版同一签名，结果按更严重者合并。 */
export type HealthAssessor = (
  snapshot: DeviceHeartbeatPayload,
  history: HealthHistory,
) => HealthAssessment

export const HEALTH_THRESHOLDS = {
  temperatureWarnC: 70,
  temperatureCriticalC: 80,
  storageFreeRatio: 0.05,
  storageFreeMinMb: 500,
  memoryFreeRatio: 0.05,
  clockSkewMs: 60_000,
  rebootsPerHour: 3,
  connectsPerHour: 6,
} as const

/** 规则版健康评估（docs/历史/M1-实施计划.md §3.7）。纯函数，便于单测与以后换模型。 */
export const assessHealthByRules: HealthAssessor = (s, history) => {
  const issues: DeviceHealthIssue[] = []
  const t = HEALTH_THRESHOLDS
  if (s.temperatureC !== null && s.temperatureC >= t.temperatureWarnC) {
    const critical = s.temperatureC >= t.temperatureCriticalC
    issues.push({
      code: 'temperature_high',
      level: critical ? 'critical' : 'warning',
      message: `机身温度 ${Math.round(s.temperatureC)}℃，${critical ? '有过热关机风险' : '偏高，检查散热与通风'}`,
    })
  }
  if (s.storageTotalMb && s.storageFreeMb !== null) {
    const low =
      s.storageFreeMb < t.storageFreeMinMb ||
      s.storageFreeMb / s.storageTotalMb < t.storageFreeRatio
    if (low)
      issues.push({
        code: 'storage_low',
        level: s.storageFreeMb < 100 ? 'critical' : 'warning',
        message: `存储剩余 ${s.storageFreeMb} MB，内容更新可能失败`,
      })
  }
  if (
    s.memoryTotalMb &&
    s.memoryFreeMb !== null &&
    s.memoryFreeMb / s.memoryTotalMb < t.memoryFreeRatio
  )
    issues.push({
      code: 'memory_low',
      level: 'warning',
      message: `可用内存只剩 ${s.memoryFreeMb} MB`,
    })
  if (s.clockSkewMs !== null && Math.abs(s.clockSkewMs) > t.clockSkewMs)
    issues.push({
      code: 'clock_skew',
      level: 'warning',
      message: `终端时钟偏差 ${Math.round(s.clockSkewMs / 1000)} 秒，排期与定时开关机会不准`,
    })
  if (history.rebootsLastHour >= t.rebootsPerHour)
    issues.push({
      code: 'reboot_loop',
      level: 'critical',
      message: `1 小时内重启 ${history.rebootsLastHour} 次，疑似崩溃循环`,
    })
  if (history.connectsLastHour >= t.connectsPerHour)
    issues.push({
      code: 'connection_flapping',
      level: 'warning',
      message: `1 小时内重连 ${history.connectsLastHour} 次，网络不稳定`,
    })
  const health = issues.some((i) => i.level === 'critical')
    ? 'critical'
    : issues.length
      ? 'warning'
      : 'ok'
  return { health, issues }
}

const RANK = { ok: 0, warning: 1, critical: 2 } as const

/** 合并多个评估器（规则 + 以后的模型）：取最严重的结论，问题按 code 去重。 */
export function combineAssessors(...assessors: HealthAssessor[]): HealthAssessor {
  return (snapshot, history) => {
    const results = assessors.map((a) => a(snapshot, history))
    const issues = new Map<string, DeviceHealthIssue>()
    for (const r of results)
      for (const i of r.issues) if (!issues.has(i.code)) issues.set(i.code, i)
    const health = results.reduce<HealthAssessment['health']>(
      (worst, r) => (RANK[r.health] > RANK[worst] ? r.health : worst),
      'ok',
    )
    return { health, issues: [...issues.values()] }
  }
}
