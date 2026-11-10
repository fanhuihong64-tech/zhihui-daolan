import { describe, expect, it } from 'vitest'
import {
  actualConfig,
  appliedFromAck,
  configStatusFor,
  desiredFromCommand,
  effectiveDesired,
  mismatchedKeys,
} from '../src/modules/device/config.js'

describe('配置期望/实际折算（0029）', () => {
  it('下发即期望：配置类指令折算，动作类指令不进期望', () => {
    expect(desiredFromCommand('setVolume', { level: 80 })).toEqual({ volume: 80 })
    expect(desiredFromCommand('setBrightness', { level: 0 })).toEqual({ brightness: 0 })
    expect(
      desiredFromCommand('setPowerSchedule', { timezone: 'Asia/Shanghai', rules: [] }),
    ).toEqual({ powerSchedule: { timezone: 'Asia/Shanghai', rules: [] } })
    expect(desiredFromCommand('reboot', {})).toBeNull()
    expect(desiredFromCommand('screenOff', {})).toBeNull()
    expect(desiredFromCommand('setVolume', {})).toBeNull()
  })

  it('回执回写：优先 result 实测值；旧终端无 result 用指令目标值', () => {
    expect(appliedFromAck('setVolume', { level: 80 }, { volume: 80 })).toEqual({ volume: 80 })
    // 终端回的实测与目标不同（被限幅）时以实测为准
    expect(appliedFromAck('setVolume', { level: 80 }, { volume: 75 })).toEqual({ volume: 75 })
    expect(appliedFromAck('setVolume', { level: 80 }, null)).toEqual({ volume: 80 })
    expect(appliedFromAck('setBrightness', { level: 60 }, {})).toEqual({ brightness: 60 })
    expect(appliedFromAck('refreshContent', {}, { volume: 1 })).toBeNull()
  })

  it('期望合并：设备位覆盖设备自身（换机继承的优先级）', () => {
    expect(effectiveDesired({ volume: 10, brightness: 20 }, { volume: 66 })).toEqual({
      volume: 66,
      brightness: 20,
    })
    expect(effectiveDesired(null, undefined)).toEqual({})
  })

  it('实际配置：心跳遥测的非 null 值优先于 applied 底账', () => {
    expect(
      actualConfig({
        appliedConfig: { volume: 80, powerSchedule: { timezone: 'UTC', rules: [] } },
        telemetry: { volume: 55, brightness: null },
      }),
    ).toEqual({ volume: 55, powerSchedule: { timezone: 'UTC', rules: [] } })
    expect(actualConfig({ appliedConfig: null, telemetry: null })).toEqual({})
  })

  it('不一致键与状态派生', () => {
    const desired = { volume: 80, brightness: 50 }
    expect(mismatchedKeys(desired, { volume: 80 })).toEqual(['brightness'])
    const base = { desired, actual: { volume: 80, brightness: 50 } }
    expect(
      configStatusFor({
        ...base,
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: 'succeeded',
      }),
    ).toBe('synced')
    expect(
      configStatusFor({
        ...base,
        hasOpenConfigCommand: true,
        lastFinishedConfigStatus: 'succeeded',
      }),
    ).toBe('syncing')
    // 漂移（物理按键改过）+ 最近完结是失败、且失败后从未追上 → failed 可重试
    expect(
      configStatusFor({
        desired,
        actual: { volume: 30, brightness: 50 },
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: 'failed',
        recoveredAfterFailure: false,
        deviceOnline: true,
      }),
    ).toBe('failed')
    // R7：失败过但之后实际曾追上、如今再漂移 → syncing（通道是通的，等对账），不是 failed
    expect(
      configStatusFor({
        desired,
        actual: { volume: 30, brightness: 50 },
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: 'failed',
        recoveredAfterFailure: true,
        deviceOnline: true,
      }),
    ).toBe('syncing')
    // R7：离线设备 + 最近完结是指令过期 → pending_online（待上线同步），不标失败
    expect(
      configStatusFor({
        desired,
        actual: { volume: 30, brightness: 50 },
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: 'expired',
        recoveredAfterFailure: false,
        deviceOnline: false,
      }),
    ).toBe('pending_online')
    // R7：在线设备 + 指令过期且从未追上 → 仍是 failed
    expect(
      configStatusFor({
        desired,
        actual: { volume: 30, brightness: 50 },
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: 'expired',
        recoveredAfterFailure: false,
        deviceOnline: true,
      }),
    ).toBe('failed')
    // 漂移 + 最近完结是成功 → syncing（等重连对账）
    expect(
      configStatusFor({
        desired,
        actual: { volume: 30, brightness: 50 },
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: 'succeeded',
      }),
    ).toBe('syncing')
    // 实际已追上期望时，即使有过失败也算 synced
    expect(
      configStatusFor({ ...base, hasOpenConfigCommand: false, lastFinishedConfigStatus: 'failed' }),
    ).toBe('synced')
    // 未纳管
    expect(
      configStatusFor({
        desired: {},
        actual: {},
        hasOpenConfigCommand: false,
        lastFinishedConfigStatus: null,
      }),
    ).toBeNull()
  })
})
