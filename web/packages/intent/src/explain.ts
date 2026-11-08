import type { IntentSlots } from '@zhijing/contract'
import lexicon from './data/lexicon.json' with { type: 'json' }
import { terminalValueLabel } from './terminal.js'
import type { ActionDef } from './types.js'

const statusLabels: Record<string, string> = lexicon.statusLabels

/** 设置取值的说法：取词典里该组的第一个词（"深色"、"减弱动效"） */
function valueLabel(object: string, value: string): string {
  if (object === 'terminal') return terminalValueLabel(value)
  const words = (lexicon.settings as Record<string, string[]>)[`${object}:${value}`]
  return words?.[0] ?? value
}

function slotText(def: ActionDef, slots: IntentSlots, name: string): string | undefined {
  switch (name) {
    case 'project':
    case 'space':
    case 'poi':
    case 'device':
    case 'member':
    case 'role': {
      const ref = slots[name]
      return ref ? `「${ref.name}」` : undefined
    }
    case 'status':
      return slots.status ? (statusLabels[slots.status] ?? slots.status) : undefined
    case 'time':
      return slots.timeRange?.label
    case 'count':
      return slots.count ? String(slots.count) : undefined
    case 'name':
      return slots.name ? `「${slots.name}」` : undefined
    case 'near':
      return slots.near ? `「${slots.near.name}」` : undefined
    case 'value':
      return slots.value ? valueLabel(def.object, slots.value) : undefined
    default:
      return undefined
  }
}

/**
 * 「理解为：…」：按动作模板 {前缀<槽位>后缀} 填槽位，槽位为空的整段省略。
 * 例：'{在<project>}列出{<status>}设备' → 在「示例景区」列出离线设备
 */
export function renderExplanation(def: ActionDef, slots: IntentSlots): string {
  return def.explain.replace(
    /\{([^<{}]*)<(\w+)>([^{}]*)\}/g,
    (_, before: string, name: string, after: string) => {
      const value = slotText(def, slots, name)
      return value ? `${before}${value}${after}` : ''
    },
  )
}
