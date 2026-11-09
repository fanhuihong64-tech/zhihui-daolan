import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ASSIST_TRANSITIONS,
  assistPhonesFor,
  assistRaisePayloadSchema,
  assistTierFor,
  canTransition,
  deviceAssistLabel,
  deviceHeartbeatPayloadSchema,
  packageManifestSchema,
} from '../src/index.js'

const vector = JSON.parse(
  readFileSync(
    new URL('../../../../android/core/src/test/resources/assist-v16.json', import.meta.url),
    'utf8',
  ),
) as {
  cases: {
    name: string
    assist: { emergencyPhone: string; rescuePhone: string | null } | null
    reason: 'unwell' | 'directions' | 'lost' | 'other'
    online: boolean
    phones: string[]
  }[]
  tiers: { camera: never; microphone: never; speaker: boolean; tier: string }[]
}

describe('现场求助契约', () => {
  it('状态机：待接 → 处理中 / 误报；处理中 → 已解决 / 误报；终态不能再变', () => {
    expect(canTransition('pending', 'handling')).toBe(true)
    expect(canTransition('pending', 'false_alarm')).toBe(true)
    expect(canTransition('pending', 'resolved')).toBe(false)
    expect(canTransition('handling', 'resolved')).toBe(true)
    expect(canTransition('handling', 'pending')).toBe(false)
    expect(ASSIST_TRANSITIONS.resolved).toEqual([])
    expect(ASSIST_TRANSITIONS.false_alarm).toEqual([])
  })

  it.each(vector.cases)('共用向量：$name', (c) => {
    expect(assistPhonesFor(c.assist, { reason: c.reason, online: c.online })).toEqual(c.phones)
  })

  it.each(vector.tiers)('能力 → 最高档 $tier', (t) => {
    expect(assistTierFor(t)).toBe(t.tier)
  })

  it('设备页标签：视频 / 语音 / 仅求助', () => {
    expect(deviceAssistLabel('video')).toBe('视频')
    expect(deviceAssistLabel('voice')).toBe('语音')
    expect(deviceAssistLabel('text')).toBe('仅求助')
    expect(deviceAssistLabel(null)).toBe('仅求助')
  })

  it('旧终端心跳不带能力也合法；新终端带能力', () => {
    const hb = {
      seq: 1,
      uptimeSeconds: 10,
      network: { type: 'wifi', signal: null, ip: null },
      storageTotalMb: null,
      storageFreeMb: null,
      memoryTotalMb: null,
      memoryFreeMb: null,
      cpuPercent: null,
      temperatureC: null,
      volume: null,
      brightness: null,
      screenOn: null,
      appVersion: '1.0.0',
      contentVersion: null,
      clockSkewMs: null,
    }
    expect(deviceHeartbeatPayloadSchema.safeParse(hb).success).toBe(true)
    const caps = {
      camera: 'uvc',
      cameraCount: 1,
      microphone: 'usb',
      speaker: true,
      board: { soc: 'rk3568', key: 'rk3568', name: 'RK3568', notes: [] },
      tier: 'video',
      detectedAt: '2026-11-08T08:00:00.000Z',
    }
    expect(deviceHeartbeatPayloadSchema.parse({ ...hb, capabilities: caps }).capabilities).toEqual(
      caps,
    )
  })

  it('求助上行：本地去重键格式受限，补发带原始时间', () => {
    const ok = assistRaisePayloadSchema.safeParse({
      localId: 'local-0001-abcd',
      reason: 'lost',
      tier: 'text',
      raisedAt: '2026-11-08T08:00:00.000Z',
      queued: true,
      lang: 'zh-Hans',
      capabilities: null,
    })
    expect(ok.success).toBe(true)
    const bad = assistRaisePayloadSchema.safeParse({ ...ok.data, localId: 'a b' })
    expect(bad.success).toBe(false)
  })

  it('清单 assist 可选：没有时旧清单照样合法', () => {
    const shape = packageManifestSchema.shape
    expect(shape.assist.safeParse(undefined).success).toBe(true)
    expect(
      shape.assist.safeParse({ emergencyPhone: '120', rescuePhone: '0731-0000000' }).success,
    ).toBe(true)
  })
})
