/**
 * 地图自动回中（与安卓同一规则）：无操作 recenterSeconds 秒（默认 15）后，首页地图飞回默认视角。
 * feat/map-recenter 会在共享包里提供与安卓同一套「默认视角与自动回中」算法的 TS 版（含设备偏边时夹取不露边、
 * 底图比屏幕小时居中并用边缘色填充）；合入后把这里的两个函数换成直接调用它，调用方（terminal.tsx、map.tsx）不用改。
 * 目前：回中时机按这里；默认视角与夹取由 map.tsx 的 home() + MapLibre maxBounds / 最小缩放（铺满）保证不露边。
 */
import type { PackageTerminalConfig } from '@zhijing/contract'

export const DEFAULT_RECENTER_SECONDS = 15

/** 定制里的回中秒数（feat/map-recenter 加的 idle.recenterSeconds；没有时 15 秒，0 = 关闭） */
export function recenterSecondsOf(terminal: PackageTerminalConfig): number {
  const t = terminal as unknown as Record<string, unknown>
  const idle = t.idle as { recenterSeconds?: unknown } | undefined
  const v = idle?.recenterSeconds ?? t.recenterSeconds
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : DEFAULT_RECENTER_SECONDS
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
