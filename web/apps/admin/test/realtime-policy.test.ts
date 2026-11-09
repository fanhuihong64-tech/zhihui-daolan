import { describe, expect, it } from 'vitest'
import { backoffMs, keysForEvent } from '../src/shell/realtime-policy.ts'

describe('backoffMs', () => {
  it('从 1 秒开始指数增长', () => {
    const mid = () => 0.5
    expect(backoffMs(0, mid)).toBe(1000)
    expect(backoffMs(1, mid)).toBe(2000)
    expect(backoffMs(3, mid)).toBe(8000)
  })

  it('上限 30 秒', () => {
    expect(backoffMs(20, () => 0.5)).toBe(30_000)
  })

  it('抖动在 ±20% 内', () => {
    expect(backoffMs(2, () => 0)).toBe(3200)
    expect(backoffMs(2, () => 1)).toBe(4800)
    for (let i = 0; i < 50; i++) {
      const v = backoffMs(10)
      expect(v).toBeGreaterThanOrEqual(24_000)
      expect(v).toBeLessThanOrEqual(36_000)
    }
  })
})

describe('keysForEvent', () => {
  it('成员事件失效成员与审计', () => {
    expect(keysForEvent('identity.member.roleChanged')).toEqual([['member'], ['audit']])
  })

  it('角色事件还要失效成员（成员列表显示角色名）', () => {
    expect(keysForEvent('identity.role.updated')).toEqual([['role'], ['member'], ['audit']])
  })

  it('项目事件只失效项目', () => {
    expect(keysForEvent('project.project.created')).toEqual([['project']])
  })

  it('不认识的事件不失效任何查询', () => {
    expect(keysForEvent('release.version.published')).toEqual([])
  })

  it('设备事件：设备、设备位、指令分别失效', () => {
    // 在线状态也显示在下发面板的设备列表里
    expect(keysForEvent('device.unit.online')).toEqual([
      ['device'],
      ['deviceSlot'],
      ['rollout', 'get'],
    ])
    expect(keysForEvent('device.slot.updated')).toEqual([['deviceSlot']])
    expect(keysForEvent('device.command.updated')).toEqual([['deviceCommand']])
  })

  it('发布事件：版本与下发分别失效，下发变化顺带刷新版本列表', () => {
    expect(keysForEvent('release.version.updated')).toEqual([['release']])
    expect(keysForEvent('release.rollout.updated')).toEqual([['rollout'], ['release', 'list']])
  })

  it('现场求助事件：告警弹窗、求助记录与统计一起失效', () => {
    for (const t of ['assist.request.raised', 'assist.request.updated', 'assist.request.escalated'])
      expect(keysForEvent(t)).toEqual([['assist']])
  })
})
