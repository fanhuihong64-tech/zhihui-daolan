import { describe, expect, it } from 'vitest'
import { resolveAiSwitches, systemAiEnabled, tenantAiEnabled } from '../src/index.js'

describe('开关', () => {
  it('系统设定值默认关：缺失、null、格式不对都按关处理', () => {
    expect(systemAiEnabled(undefined)).toBe(false)
    expect(systemAiEnabled(null)).toBe(false)
    expect(systemAiEnabled({})).toBe(false)
    expect(systemAiEnabled({ enabled: 'true' })).toBe(false)
    expect(systemAiEnabled('true')).toBe(false)
  })

  it('系统设定值支持 { enabled } 与裸布尔', () => {
    expect(systemAiEnabled({ enabled: true })).toBe(true)
    expect(systemAiEnabled(true)).toBe(true)
    expect(systemAiEnabled(false)).toBe(false)
  })

  it('租户级开关看功能包 ai，默认关', () => {
    expect(tenantAiEnabled([])).toBe(false)
    expect(tenantAiEnabled(['core', 'release'])).toBe(false)
    expect(tenantAiEnabled(['core', 'ai'])).toBe(true)
    expect(tenantAiEnabled(new Set(['ai']))).toBe(true)
  })

  it('两个开关都开才启用', () => {
    expect(resolveAiSwitches({ system: { enabled: true }, tenantFeatures: ['ai'] })).toEqual({
      systemEnabled: true,
      tenantEnabled: true,
      enabled: true,
    })
    expect(resolveAiSwitches({ system: { enabled: true }, tenantFeatures: [] }).enabled).toBe(false)
    expect(resolveAiSwitches({ system: undefined, tenantFeatures: ['ai'] }).enabled).toBe(false)
    expect(resolveAiSwitches({ system: undefined, tenantFeatures: [] })).toEqual({
      systemEnabled: false,
      tenantEnabled: false,
      enabled: false,
    })
  })
})
