import { ACTIONS } from '@zhijing/intent'
import { describe, expect, it } from 'vitest'
import { NAV, NAV_INTENTS, SETTINGS_NAV } from '../src/shell/nav.ts'

describe('⌘K 空输入建议：每个侧栏入口都有对应的打开动作', () => {
  it.each([...NAV, ...SETTINGS_NAV].map((d) => [d.label, d.id] as const))('%s', (_label, id) => {
    const entry = NAV_INTENTS[id as keyof typeof NAV_INTENTS]
    expect(entry).toBeDefined()
    const [action, object] = entry
    const def = ACTIONS.find((a) => a.id === action)
    expect(def, `动作目录里没有 ${action}`).toBeDefined()
    expect(def?.object).toBe(object)
  })

  it('知识库在建议里（之前漏掉过）', () => {
    expect(NAV_INTENTS.knowledge).toEqual(['knowledge.open', 'knowledge'])
  })
})
