import type { Device, DeviceCommand, DeviceSlot } from '@zhijing/contract'
import { DEVICE_CODE_LENGTH } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  batchNames,
  batchProgress,
  contentState,
  countByFilter,
  daysLabel,
  describeCommand,
  filterFromStatus,
  formatCode,
  headingLabel,
  isFinalStatus,
  matchesQuery,
  mergeFleet,
  nextRotation,
  parseDeviceCodeInput,
  refreshResultText,
  syncLabel,
  visibleFleetRows,
} from '../src/pages/devices/fleet.ts'
import { buildXlsx, crc32, zipStore } from '../src/pages/devices/xlsx.ts'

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
    activationCode: {
      hint: 'ABCD',
      format: 'long',
      expiresAt: '2027-02-06T00:00:00.000Z',
      usedAt: null,
    },
    ...audit,
    ...over,
  } as DeviceSlot
}

function device(id: string, over: Partial<Device> = {}): Device {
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
    ipAddress: '10.0.0.8',
    os: null,
    slotId: null,
    lifecycle: 'active',
    activatedAt: null,
    macAddress: null,
    lastDisconnectedAt: null,
    health: 'ok',
    healthIssues: [],
    telemetry: null,
    ...audit,
    ...over,
  } as Device
}

describe('设备位 + 设备合表', () => {
  const rows = mergeFleet(
    [
      slot('s1'),
      slot('s2', { status: 'active', currentDeviceId: 'd2' }),
      slot('s3', { status: 'retired' }),
      slot('s4', { status: 'active', currentDeviceId: 'd4' }),
    ],
    [
      device('d2', { slotId: 's2' }),
      device('d4', { slotId: 's4', health: 'warning', healthIssues: [] }),
      device('d9', { status: 'offline' }),
      device('d8', { lifecycle: 'retired' }),
    ],
  )
  it('停用的设备位与退役设备不列；旧设备（没有设备位）单独成行', () => {
    expect(rows.map((r) => r.id)).toEqual(['s1', 's2', 's4', 'd9'])
    expect(rows.map((r) => r.state)).toEqual(['pending', 'online', 'warning', 'offline'])
  })
  it('计数：告警也算在线', () => {
    expect(countByFilter(rows)).toEqual({
      all: 4,
      pending: 1,
      online: 2,
      offline: 1,
      alert: 1,
      retired: 0,
    })
  })
  it('搜索名称、序列号、IP、激活码末 4 位', () => {
    expect(rows.filter((r) => matchesQuery(r, 'sn-d9')).map((r) => r.id)).toEqual(['d9'])
    expect(rows.filter((r) => matchesQuery(r, 'abcd')).map((r) => r.id)).not.toContain('d9')
    expect(rows.filter((r) => matchesQuery(r, 'abcd')).map((r) => r.id)).toContain('s1')
  })
  it('实时事件先到：设备带 slotId 但设备位还没回填当前设备', () => {
    const r = mergeFleet([slot('s5')], [device('d5', { slotId: 's5' })])
    expect(r).toHaveLength(1)
    expect(r[0]?.device?.id).toBe('d5')
  })
  it('地址栏状态 → 筛选', () => {
    expect(filterFromStatus('offline')).toBe('offline')
    expect(filterFromStatus('fault')).toBe('alert')
    expect(filterFromStatus('never')).toBe('offline')
    expect(filterFromStatus(undefined)).toBe('all')
  })
})

describe('设备码输入容错', () => {
  it('小写、空格、横线、全角都接受', () => {
    expect(parseDeviceCodeInput('abc-def')).toEqual({ code: 'ABCDEF', valid: true })
    expect(parseDeviceCodeInput(' ab cd ef ').valid).toBe(true)
    expect(parseDeviceCodeInput('ＡＢＣＤＥＦ').code).toBe('ABCDEF')
  })
  it('0 O 1 I 不在字母表：不猜，直接说明', () => {
    const r = parseDeviceCodeInput('AB0DEFGH')
    expect(r.valid).toBe(false)
    expect(r.problem).toContain('没有 0')
    expect(parseDeviceCodeInput('ABIDEFGH').problem).toContain('I')
  })
  it('位数不够不报错（还在输入），多了报错', () => {
    expect(parseDeviceCodeInput('ABC')).toEqual({ code: 'ABC', valid: false })
    const tooLong = 'ABCDEFGHJ'
    expect(parseDeviceCodeInput(tooLong).problem).toContain(
      `多了 ${tooLong.length - DEVICE_CODE_LENGTH} 位`,
    )
  })
})

describe('命名与说法', () => {
  it('批量命名补零', () => {
    expect(batchNames({ prefix: '北区 ', start: 9, count: 3, pad: 2 })).toEqual([
      '北区 09',
      '北区 10',
      '北区 11',
    ])
    expect(batchNames({ prefix: 'A', start: 1, count: 2, pad: 0 })).toEqual(['A1', 'A2'])
  })
  it('激活码分组', () => {
    expect(formatCode('abcd2345efgh')).toBe('ABCD-2345-EFGH')
  })
  it('指令说法', () => {
    expect(describeCommand({ kind: 'setVolume', params: { level: 55 } })).toBe('调音量到 55')
    expect(
      describeCommand({
        kind: 'setPowerSchedule',
        params: {
          timezone: 'Asia/Shanghai',
          rules: [{ days: [1, 2, 3, 4, 5], on: '08:00', off: '18:00' }],
        },
      }),
    ).toBe('定时开关机：周一至周五 08:00–18:00')
    expect(describeCommand({ kind: 'setPowerSchedule', params: { rules: [] } })).toBe(
      '取消定时开关机',
    )
    expect(daysLabel([6, 7])).toBe('周六、周日')
    expect(daysLabel([1, 2, 3, 4, 5, 6, 7])).toBe('每天')
  })
  it('朝向', () => {
    expect(headingLabel(90)).toBe('朝东（90°）')
    expect(headingLabel(350)).toBe('朝北（350°）')
    expect(headingLabel(null)).toBe('未设定')
  })
})

describe('xlsx', () => {
  it('CRC32 与标准值一致', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })
  it('ZIP 结构：本地头、中央目录、结尾记录', () => {
    const z = zipStore([{ name: 'a.txt', data: new TextEncoder().encode('hi') }])
    const v = new DataView(z.buffer)
    expect(v.getUint32(0, true)).toBe(0x04034b50)
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50)
    expect(v.getUint16(z.length - 22 + 10, true)).toBe(1)
  })
  it('工作表含转义后的中文与激活码', () => {
    const bytes = buildXlsx({
      name: '激活码',
      header: ['设备位', '激活码'],
      rows: [['北门 <1>', 'ABCD-2345-EFGH']],
    })
    const text = new TextDecoder().decode(bytes)
    expect(text).toContain('xl/worksheets/sheet1.xml')
    expect(text).toContain('北门 &lt;1&gt;')
    expect(text).toContain('ABCD-2345-EFGH')
  })
})

describe('批量指令进度', () => {
  const at = (status: DeviceCommand['status'] | null) => ({
    command: status ? ({ status } as Pick<DeviceCommand, 'status'>) : null,
  })
  it('成功、失败、执行中、排队分开计，只剩排队也算完成', () => {
    expect(batchProgress([at('succeeded'), at('rejected'), at(null), at('queued')])).toEqual({
      total: 4,
      succeeded: 1,
      failed: 2,
      inFlight: 0,
      queued: 1,
      done: true,
    })
    expect(batchProgress([at('delivered'), at('acknowledged')]).done).toBe(false)
    expect(isFinalStatus('expired')).toBe(true)
    expect(isFinalStatus('delivered')).toBe(false)
  })
})

describe('内容版本对账状态', () => {
  const desired = (targetStatus: string, rolloutStatus = 'running') => ({
    releaseSeq: 3,
    contentHash: 'abcdef0123456789',
    rolloutStatus,
    targetStatus,
  })
  it('没有下发为 none，哈希一致为 current', () => {
    expect(contentState({ current: null, desired: null, upToDate: null })).toBe('none')
    expect(
      contentState({ current: 'v3 abcdef012345', desired: desired('active'), upToDate: true }),
    ).toBe('current')
  })
  it('当前与期望一致：带哈希、只报序号都算；expected 未知不算', () => {
    expect(
      contentState({ current: 'v3 abcdef012345', desired: desired('active'), upToDate: true }),
    ).toBe('current')
    expect(contentState({ current: 'v3', desired: desired('active'), upToDate: true })).toBe(
      'current',
    )
  })

  it('下发已 active 但终端版本未知时不是 current，显示版本未知', () => {
    expect(contentState({ current: null, desired: desired('active'), upToDate: null })).toBe(
      'unknown',
    )
    expect(
      contentState({ current: '看不懂的版本', desired: desired('active'), upToDate: null }),
    ).toBe('unknown')
  })

  it('本批未到、暂停为 waiting，失败单独成态，其余未到期望版本为 update', () => {
    expect(contentState({ current: null, desired: desired('pending'), upToDate: null })).toBe(
      'waiting',
    )
    expect(
      contentState({ current: null, desired: desired('queued', 'paused'), upToDate: null }),
    ).toBe('waiting')
    expect(
      contentState({ current: 'v2 aaaaaaaaaaaa', desired: desired('failed'), upToDate: false }),
    ).toBe('failed')
    // 终端已报告与期望一致（回执丢了等场景）时，失败态不能盖过 current
    expect(
      contentState({ current: 'v3 abcdef012345', desired: desired('failed'), upToDate: true }),
    ).toBe('current')
    expect(
      contentState({
        current: 'v2 aaaaaaaaaaaa',
        desired: desired('downloading'),
        upToDate: false,
      }),
    ).toBe('update')
    expect(
      contentState({ current: 'v2 aaaaaaaaaaaa', desired: desired('active'), upToDate: false }),
    ).toBe('update')
  })
  it('刷新内容回执说成一句话', () => {
    expect(refreshResultText({ state: 'current', releaseSeq: 3 })).toBe('已是最新 v3')
    expect(refreshResultText({ state: 'update', releaseSeq: 4 })).toBe('已开始更新到 v4')
    expect(refreshResultText({ state: 'none', releaseSeq: null })).toBe('还没有发布过内容')
    expect(refreshResultText(null)).toBeNull()
  })
  it('下次自动轮换按 30 天算', () => {
    expect(nextRotation('2026-11-01T00:00:00.000Z', 30)?.toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    )
    expect(nextRotation(null, 30)).toBeNull()
  })
})

describe('设备列表下发状态与退役排序（t3h）', () => {
  const t = (
    status: string,
    extra: { retryCount?: number; errorCode?: string | null; deliveredAt?: string } = {},
  ) => ({
    status,
    errorCode: null,
    errorMessage: null,
    ...extra,
  })
  it('已更新 / 更新中 / 等待重试 / 失败', () => {
    expect(syncLabel(t('active'))).toEqual({ text: '已更新', tone: 'success' })
    expect(syncLabel(t('downloading'))?.text).toBe('更新中')
    expect(syncLabel(t('queued', { retryCount: 2, deliveredAt: 'x' }))?.text).toBe(
      '重试中（第 2 次）',
    )
    expect(syncLabel(t('queued'))?.text).toBe('待送达，上线后自动更新')
    expect(syncLabel(t('pending', { retryCount: 1, errorCode: 'AUTO_RESEND' }))).toEqual({
      text: '失败，等待第 2 次重试',
      tone: 'danger',
    })
    expect(syncLabel(t('failed', { retryCount: 5 }))?.text).toBe('下发失败（已自动重试 5 次）')
    expect(syncLabel(t('superseded'))).toBeNull()
    expect(syncLabel(undefined)).toBeNull()
  })

  it('「全部」里退役排最后，其他页签不列退役', () => {
    const row = (id: string, state: 'online' | 'offline') =>
      ({ id, name: id, state, slot: null, device: null }) as unknown as Parameters<
        typeof visibleFleetRows
      >[0][number]
    const active = [row('a', 'online'), row('b', 'offline')]
    const retired = [row('r', 'offline')]
    const yes = () => true
    expect(visibleFleetRows(active, retired, 'all', yes).map((r) => r.id)).toEqual(['a', 'b', 'r'])
    expect(visibleFleetRows(active, retired, 'offline', yes).map((r) => r.id)).toEqual(['b'])
    expect(visibleFleetRows(active, retired, 'retired', yes).map((r) => r.id)).toEqual(['r'])
  })
})
