/**
 * 点位表单状态的纯逻辑（R20）：compact（手机）表单原来用一个布尔开关表示
 * 「终端显示」，保存时把 closed 也压成 hidden/active，临时关闭会丢。
 * 现在 compact 也用三态 status，开关只在 active/hidden 之间切换、closed 原样保留。
 */
import type { Poi } from '@zhijing/contract'

export type PoiStatus = Poi['status']

/** compact 开关状态：closed 时开关显示为开（终端上是显示的，只是变灰），且不可被开关改掉 */
export function compactVisible(status: PoiStatus): boolean {
  return status !== 'hidden'
}

/** compact 开关切换后的状态：closed 保持 closed；其余在 active/hidden 间切换 */
export function compactStatusAfterToggle(status: PoiStatus, visible: boolean): PoiStatus {
  if (status === 'closed') return 'closed'
  return visible ? 'active' : 'hidden'
}
