/**
 * 地图自动回中（与安卓同一规则）：无操作 recenterSeconds 秒（默认 15）后，首页地图飞回默认视角。
 * 默认视角与夹取用 @zhijing/core 的 defaultViewport（map.tsx 的 home / recenter / fit），秒数规整用 core 的
 * recenterSecondsOf，与安卓 MapViewport 同一算法、同一组对拍向量（终端体验设计 §5.3）。
 */
import type { PackageTerminalConfig } from '@zhijing/contract'
import { recenterSecondsOf as normalizeRecenterSeconds } from '@zhijing/core'

export const DEFAULT_RECENTER_SECONDS = 15

/**
 * 定制里的回中秒数：feat/customize-v2 的 terminal.idleRecenterSeconds，或 feat/map-recenter 的 idle.recenterSeconds。
 * 读的是 pickTerminal 之后的配置，所以单台设备的覆盖值优先。规整规则与 map-recenter 的 recenterSecondsOf 相同：
 * 缺省 15；0 = 关闭；合法 5…600 的整数，其余回落 15。
 */
export function recenterSecondsOf(terminal: PackageTerminalConfig): number {
  const t = terminal as unknown as Record<string, unknown>
  const idle = t.idle as { recenterSeconds?: unknown } | undefined
  const raw = t.idleRecenterSeconds ?? idle?.recenterSeconds ?? t.recenterSeconds
  return normalizeRecenterSeconds(typeof raw === 'number' ? raw : null)
}

/** 该不该回中：开着、首页、没选中点位、距上次触摸到了秒数、这次闲置里还没回过 */
export function shouldRecenter(o: {
  seconds: number
  idleMs: number
  home: boolean
  alreadyDone: boolean
}): boolean {
  return o.seconds > 0 && o.home && !o.alreadyDone && o.idleMs >= o.seconds * 1000
}
