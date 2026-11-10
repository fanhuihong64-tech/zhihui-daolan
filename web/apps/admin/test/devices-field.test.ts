import type { Device, DeviceCommand, DeviceSlot } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  CONFIG_SYNC_LABEL,
  configAnomaly,
  configCommandFacts,
  configSyncState,
  deleteDeviceCopy,
  deleteSlotCopy,
  desiredConfigOf,
  deviceConfigState,
  locateAction,
  reportedConfigStatus,
  rowUnplaced,
  slotUnplaced,
} from '../src/pages/devices/field.ts'
import { tileUrlsAround } from '../src/pages/space-editor/tile-prefetch.ts'

const audit = {
  createdAt: '2026-11-08T00:00:00.000Z',
  updatedAt: '2026-11-08T00:00:00.000Z',
  createdBy: null,
  updatedBy: null,
  version: 1,
}

function slot(id: string, over: Partial<DeviceSlot> = {}): DeviceSlot {
  return {
    id,
    tenantId: 't',
    projectId: 'p',
    spaceId: null,
    name: `位 ${id}`,
    position: null,
    heading: null,
    orientation: 'landscape',
    screen: null,
    tags: [],
    status: 'pending',
    currentDeviceId: null,
    activationCode: null,
    ...audit,
    ...over,
  } as DeviceSlot
}

function device(id: string, over: Record<string, unknown> = {}): Device {
  return {
    id,
    tenantId: 't',
    projectId: 'p',
    spaceId: null,
    name: `设备 ${id}`,
    model: null,
    serialNumber: `SN-${id}`,
    assetTag: null,
    position: null,
    geo: null,
    status: 'online',
    lastSeenAt: '2026-11-08T00:00:00.000Z',
    softwareVersion: null,
    contentVersion: null,
    ipAddress: null,
    os: null,
    slotId: null,
    lifecycle: 'active',
    activatedAt: null,
    macAddress: null,
    lastDisconnectedAt: null,
    health: 'ok',
    healthIssues: [],
    telemetry: null,
    capabilities: null,
    assistTier: null,
    ...audit,
    ...over,
  } as unknown as Device
}

const pos = { pixel: { x: 120, y: 80 }, floor: 0 }

describe('未标位置判定', () => {
  it('设备位没有 position 就是未标', () => {
    expect(slotUnplaced(slot('s1'))).toBe(true)
    expect(slotUnplaced(slot('s2', { position: pos }))).toBe(false)
    expect(slotUnplaced(null)).toBe(false)
    expect(slotUnplaced(undefined)).toBe(false)
  })
  it('行判定：有设备位看设备位，没有设备位看设备自身登记的位置', () => {
    expect(rowUnplaced({ slot: slot('s1'), device: null })).toBe(true)
    expect(rowUnplaced({ slot: slot('s2', { position: pos }), device: null })).toBe(false)
    expect(rowUnplaced({ slot: null, device: device('d1') })).toBe(true)
    expect(rowUnplaced({ slot: null, device: device('d2', { position: pos }) })).toBe(false)
    expect(rowUnplaced({ slot: null, device: null })).toBe(false)
  })
})

describe('删除确认文案', () => {
  it('在线设备：先吊销再删、不可恢复', () => {
    const copy = deleteDeviceCopy(device('d1', { slotId: 's1' }))
    expect(copy.title).toContain('设备 d1')
    expect(copy.body).toContain('先吊销')
    expect(copy.body).toContain('不可恢复')
    expect(copy.body).toContain('设备位会回到待安装')
    expect(copy.action).toBe('删除设备')
  })
  it('离线设备：不提吊销；没有设备位不提回到待安装', () => {
    const copy = deleteDeviceCopy(device('d2', { status: 'offline' }))
    expect(copy.body).not.toContain('先吊销')
    expect(copy.body).not.toContain('回到待安装')
    expect(copy.body).toContain('不可恢复')
  })
  it('删除设备位：连同位置删除、作废激活码，并提示可改用停用', () => {
    const copy = deleteSlotCopy(slot('s1'))
    expect(copy.title).toContain('位 s1')
    expect(copy.body).toContain('作废')
    expect(copy.body).toContain('停用')
  })
})

describe('期望配置读法（契约字段未到位时为 null）', () => {
  it('没有 desiredConfig 字段 → null，不报错', () => {
    expect(desiredConfigOf(device('d1'))).toBeNull()
    expect(reportedConfigStatus(device('d1'))).toBeNull()
  })
  it('只给音量 → 亮度为 null，整体不为 null', () => {
    const d = device('d2', { desiredConfig: { volume: 80 } })
    expect(desiredConfigOf(d)).toEqual({ volume: 80, brightness: null })
  })
  it('configStatus 缺省为 null，给了三态原样透传（契约侧已按枚举校验）', () => {
    expect(reportedConfigStatus(device('d3'))).toBeNull()
    expect(reportedConfigStatus(device('d4', { configStatus: 'failed' }))).toBe('failed')
    expect(reportedConfigStatus(device('d5', { configStatus: 'synced' }))).toBe('synced')
    expect(desiredConfigOf(device('d6', { desiredConfig: {} }))).toBeNull()
  })
  it('R7：pending_online（待上线同步）原样透传，文案定版为「待上线同步」', () => {
    expect(reportedConfigStatus(device('d7', { configStatus: 'pending_online' }))).toBe(
      'pending_online',
    )
    expect(CONFIG_SYNC_LABEL.pending_online).toBe('待上线同步')
    expect(CONFIG_SYNC_LABEL).toEqual({
      synced: '已生效',
      syncing: '同步中',
      failed: '失败',
      pending_online: '待上线同步',
    })
  })
})

describe('配置指令事实', () => {
  const cmd = (kind: string, status: string) => ({ kind, status }) as unknown as DeviceCommand
  it('在路上的配置指令 → inflight；其他指令不算', () => {
    expect(
      configCommandFacts([cmd('screenshot', 'queued'), cmd('setVolume', 'delivered')]),
    ).toEqual({ inflight: true, failed: false })
    expect(configCommandFacts([cmd('reboot', 'queued')])).toEqual({
      inflight: false,
      failed: false,
    })
  })
  it('最近一条配置指令失败/被拒/过期 → failed；之后有更新的成功则不算', () => {
    expect(configCommandFacts([cmd('setBrightness', 'failed')]).failed).toBe(true)
    expect(configCommandFacts([cmd('setVolume', 'rejected')]).failed).toBe(true)
    expect(
      configCommandFacts([cmd('setVolume', 'succeeded'), cmd('setVolume', 'failed')]).failed,
    ).toBe(false)
  })
})

describe('配置对账结论', () => {
  const base = {
    desired: { volume: 80, brightness: null },
    actualVolume: 80,
    actualBrightness: null,
    inflight: false,
    failed: false,
    reported: null,
  } as const
  it('服务端给了结论优先用服务端的', () => {
    expect(configSyncState({ ...base, reported: 'failed', actualVolume: 80 })).toBe('failed')
  })
  it('没有期望可比 → null（不显示）', () => {
    expect(configSyncState({ ...base, desired: null })).toBeNull()
  })
  it('期望与实际一致 → 已生效', () => {
    expect(configSyncState(base)).toBe('synced')
  })
  it('不一致：在路上 → 同步中；最近失败 → 失败；都没有 → 同步中（等重连对账）', () => {
    expect(configSyncState({ ...base, actualVolume: 60, inflight: true })).toBe('syncing')
    expect(configSyncState({ ...base, actualVolume: 60, failed: true })).toBe('failed')
    expect(configSyncState({ ...base, actualVolume: 60, failed: true, inflight: true })).toBe(
      'syncing',
    )
    expect(configSyncState({ ...base, actualVolume: 60 })).toBe('syncing')
  })
  it('实际未上报（null）也算不一致', () => {
    expect(configSyncState({ ...base, actualVolume: null, failed: true })).toBe('failed')
  })
})

describe('设备级对账与列表异常', () => {
  const telemetry = (volume: number) => ({ volume }) as Device['telemetry']
  it('期望 80、实际 60、在线 → syncing，列表不露（可能正在同步）', () => {
    const d = device('d1', { desiredConfig: { volume: 80 }, telemetry: telemetry(60) })
    expect(deviceConfigState(d)).toBe('syncing')
    expect(configAnomaly(d)).toBe(false)
  })
  it('期望 80、实际 60、离线 → 列表露「配置同步失败」', () => {
    const d = device('d2', {
      desiredConfig: { volume: 80 },
      telemetry: telemetry(60),
      status: 'offline',
    })
    expect(configAnomaly(d)).toBe(true)
  })
  it('服务端直接报 failed → 在线也露', () => {
    const d = device('d3', { configStatus: 'failed' })
    expect(configAnomaly(d)).toBe(true)
  })
  it('R7：服务端报 pending_online → 对账为待上线同步，列表不露「配置同步失败」', () => {
    const d = device('d5', {
      configStatus: 'pending_online',
      desiredConfig: { volume: 80 },
      telemetry: telemetry(60),
      status: 'offline',
    })
    expect(deviceConfigState(d)).toBe('pending_online')
    expect(configAnomaly(d)).toBe(false)
  })
  it('没有期望字段的老设备 → 不露、对账为 null', () => {
    const d = device('d4', { telemetry: telemetry(60), status: 'offline' })
    expect(deviceConfigState(d)).toBeNull()
    expect(configAnomaly(d)).toBe(false)
  })
})

describe('去标注去向（R14；F5 口径修正）', () => {
  it('有所属空间 → 空间页带 space 与 slot 定位（与项目空间数无关）', () => {
    expect(locateAction(slot('s1', { spaceId: 'sp1' }), 0)).toEqual({
      kind: 'locate',
      search: { p: 'p', space: 'sp1', slot: 's1' },
    })
    expect(locateAction(slot('s1', { spaceId: 'sp1' }), 3)).toEqual({
      kind: 'locate',
      search: { p: 'p', space: 'sp1', slot: 's1' },
    })
  })
  it('没有所属空间且项目一个空间都没有 → 先建空间：只带项目参数', () => {
    expect(locateAction(slot('s2'), 0)).toEqual({ kind: 'create-space', search: { p: 'p' } })
  })
  it('没有所属空间但项目已有空间 → 去标注选空间：带项目与设备位，不带 space', () => {
    expect(locateAction(slot('s3'), 1)).toEqual({
      kind: 'pick-space',
      search: { p: 'p', slot: 's3' },
    })
    expect(locateAction(slot('s3'), 5)).toEqual({
      kind: 'pick-space',
      search: { p: 'p', slot: 's3' },
    })
  })
})

describe('瓦片预取地址', () => {
  // 4000×3000：maxLevel = ceil(log2(4000/512)) = 3；zoomOffset 默认 10
  const frame = { width: 4000, height: 3000, maxLevel: 3 }
  const tpl = 'https://tiles/{z}/{x}/{y}.png'
  it('最高级看全图：z=13，x/y 从 4096 起，含外扩但不越界，总数封顶', () => {
    const urls = tileUrlsAround(tpl, frame, { x0: 0, y0: 0, x1: 4000, y1: 3000 }, 13)
    expect(urls).toContain('https://tiles/13/4096/4096.png')
    expect(urls.length).toBeLessThanOrEqual(48)
    expect(new Set(urls).size).toBe(urls.length)
    for (const u of urls) {
      const m = /\/13\/(\d+)\/(\d+)\.png$/.exec(u)
      expect(m).not.toBeNull()
      expect(Number(m?.[1])).toBeGreaterThanOrEqual(4096)
      expect(Number(m?.[1])).toBeLessThan(4096 + 8)
      expect(Number(m?.[2])).toBeGreaterThanOrEqual(4096)
      expect(Number(m?.[2])).toBeLessThan(4096 + 6)
    }
  })
  it('中间级：当前级外扩一圈 + 下一级覆盖视口，两级都有', () => {
    const urls = tileUrlsAround(tpl, frame, { x0: 1500, y0: 1000, x1: 2500, y1: 2000 }, 12)
    expect(urls.some((u) => u.includes('/12/'))).toBe(true)
    expect(urls.some((u) => u.includes('/13/'))).toBe(true)
    // 当前级（z=12）视口 750..1250 × 500..1000（半尺寸）→ tx 1..2，外扩一圈 0..3；half = 2048
    expect(urls).toContain('https://tiles/12/2048/2048.png')
    // 下一级（z=13）只覆盖视口：tx 2..4 → x 4098..4100，不含外扩的 4097
    expect(urls).not.toContain('https://tiles/13/4097/4096.png')
    expect(urls).toContain('https://tiles/13/4098/4097.png')
  })
  it('缩放低于最低级时钳到 0 级；高于最高级钳到最高级', () => {
    const low = tileUrlsAround(tpl, frame, { x0: 0, y0: 0, x1: 500, y1: 400 }, 5)
    expect(low.every((u) => u.includes('/10/') || u.includes('/11/'))).toBe(true)
    const high = tileUrlsAround(tpl, frame, { x0: 0, y0: 0, x1: 500, y1: 400 }, 20)
    expect(high.every((u) => u.includes('/13/'))).toBe(true)
  })
})
