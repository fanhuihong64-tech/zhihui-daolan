import { describe, expect, it } from 'vitest'
import {
  dayChipClass,
  isValidTime24,
  parseTimeInput,
} from '../src/pages/space-editor/display-panel-logic.ts'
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

describe('自有时间输入归一（B09）', () => {
  it('标准 HH:MM 原样通过，17:00 不受区域影响', () => {
    expect(parseTimeInput('17:00')).toBe('17:00')
    expect(parseTimeInput('09:00')).toBe('09:00')
    expect(parseTimeInput('00:00')).toBe('00:00')
    expect(parseTimeInput('23:59')).toBe('23:59')
  })
  it('宽松写法归一：一位时分补零、连写、整点、全角冒号', () => {
    expect(parseTimeInput('9:5')).toBe('09:05')
    expect(parseTimeInput('1700')).toBe('17:00')
    expect(parseTimeInput('930')).toBe('09:30')
    expect(parseTimeInput('17')).toBe('17:00')
    expect(parseTimeInput('17：00')).toBe('17:00')
    expect(parseTimeInput(' 17:00 ')).toBe('17:00')
  })
  it('非法值返回 null（超界、字母、空）', () => {
    expect(parseTimeInput('24:00')).toBeNull()
    expect(parseTimeInput('17:60')).toBeNull()
    expect(parseTimeInput('25')).toBeNull()
    expect(parseTimeInput('abc')).toBeNull()
    expect(parseTimeInput('')).toBeNull()
    expect(parseTimeInput('17:00:00')).toBeNull()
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
