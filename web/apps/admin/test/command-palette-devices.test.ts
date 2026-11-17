import type { Device, DeviceSlot } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { deviceEntities } from '../src/components/command-palette/device-rows.ts'
import { scoreTarget } from '../src/components/command-palette/match.ts'
import type { PaletteIo } from '../src/components/command-palette/registry.ts'

const slot = (over: Partial<DeviceSlot> = {}): DeviceSlot =>
  ({
    id: 'slot-1',
    tenantId: 't1',
    projectId: 'p1',
    spaceId: null,
    name: '东门导览机',
    position: null,
    heading: null,
    orientation: 'auto',
    screen: null,
    tags: [],
    status: 'pending',
    deviceType: { id: 'dt1', key: 'kiosk', name: '导览机' },
    currentDeviceId: null,
    activationCode: null,
    desiredConfig: {},
    configStatus: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    version: 0,
    ...over,
  }) as DeviceSlot

const device = (over: Partial<Device> = {}): Device =>
  ({
    id: 'dev-1',
    tenantId: 't1',
    projectId: 'p1',
    slotId: 'slot-1',
    name: '东门导览机',
    assetTag: 'ZJ-001',
    serialNumber: 'SN-001',
    lifecycle: 'active',
    status: 'online',
    ...over,
  }) as Device

const io = (calls: { to: string; search?: Record<string, unknown>; projectId?: string }[]) =>
  ({
    projectId: 'p1',
    query: '',
    go: (to: string, search?: Record<string, string | number | undefined>, projectId?: string) => {
      calls.push({ to, search, projectId })
    },
    switchProject: () => {},
    setTheme: () => {},
    setMotion: () => {},
  }) as PaletteIo

describe('设备与设备位合成一组', () => {
  it('设备位按名称与首字母进「设备」组，回车带行 id 打开详情', () => {
    const [row] = deviceEntities([slot()], [], '韶山验收客户')
    expect(row?.typeLabel).toBe('设备')
    expect(row?.title).toBe('东门导览机')
    expect(scoreTarget('东门', { title: row?.title ?? '' })).toBeGreaterThan(0)
    expect(scoreTarget('dmdlj', { title: row?.title ?? '' })).toBeGreaterThan(0)

    const calls: { to: string; search?: Record<string, unknown>; projectId?: string }[] = []
    row?.run(io(calls))
    expect(calls).toEqual([{ to: '/devices', search: { device: 'slot-1' }, projectId: 'p1' }])
  })

  it('已绑终端的设备位只出一行，不重复出终端', () => {
    const rows = deviceEntities([slot({ status: 'active', currentDeviceId: 'dev-1' })], [device()])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.key).toBe('entity:deviceSlot:slot-1')
  })

  it('已停用设备位上的终端单独成行', () => {
    const rows = deviceEntities(
      [slot({ status: 'retired', currentDeviceId: 'dev-1' })],
      [device({ slotId: null })],
    )
    expect(rows.map((r) => r.key)).toEqual(['entity:device:dev-1'])
  })
})
