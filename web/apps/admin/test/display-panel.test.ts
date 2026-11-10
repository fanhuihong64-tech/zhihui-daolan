import { describe, expect, it } from 'vitest'
import { dayChipClass, isValidTime24 } from '../src/pages/space-editor/display-panel-logic.ts'
import {
  compactStatusAfterToggle,
  compactVisible,
} from '../src/pages/space-editor/poi-form-logic.ts'

describe('显示页签星期芯片（R27）', () => {
  it('选中态用令牌色类（石青浅底），不含地图选中填充裸变量', () => {
    const on = dayChipClass(true)
    expect(on).toContain('--zj-accent-secondary-subtle')
    expect(on).not.toContain('map-marker')
    expect(dayChipClass(false)).not.toContain('accent-secondary-subtle')
  })
  it('时间是 24 小时制 HH:MM', () => {
    expect(isValidTime24('09:00')).toBe(true)
    expect(isValidTime24('23:59')).toBe(true)
    expect(isValidTime24('24:00')).toBe(false)
    expect(isValidTime24('9:00')).toBe(false)
  })
})

describe('compact 表单三态（R20）', () => {
  it('临时关闭在开关视角是「显示」，切换开关不改掉 closed', () => {
    expect(compactVisible('closed')).toBe(true)
    expect(compactStatusAfterToggle('closed', false)).toBe('closed')
    expect(compactStatusAfterToggle('closed', true)).toBe('closed')
  })
  it('active/hidden 按开关切换', () => {
    expect(compactStatusAfterToggle('active', false)).toBe('hidden')
    expect(compactStatusAfterToggle('hidden', true)).toBe('active')
    expect(compactVisible('hidden')).toBe(false)
  })
})
