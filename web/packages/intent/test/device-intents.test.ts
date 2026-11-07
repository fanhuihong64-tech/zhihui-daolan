import { describe, expect, it } from 'vitest'
import { createIntentEngine, deviceNumberAliases } from '../src/index.js'
import { parseCount } from '../src/rules.js'
import { ctx } from './fixtures.js'

const engine = createIntentEngine()

describe('设备意图（M1 I4）', () => {
  it('「重启 3 号设备」按编号找到设备，危险动作要确认', async () => {
    for (const q of ['重启 3 号设备', '重启3号机', '把 03 号屏重启一下']) {
      const r = await engine.parse(q, ctx())
      expect(r.top?.action, q).toBe('device.reboot')
      expect(r.top?.slots.device?.id, q).toBe('d-03')
      expect(r.top?.confirm, q).toBe(true)
    }
  })

  it('「列出离线设备」', async () => {
    const r = await engine.parse('列出离线设备', ctx())
    expect(r.clarify).toBe(false)
    expect(r.top?.action).toBe('device.list')
    expect(r.top?.slots.status).toBe('offline')
  })

  it('「给韶山新建 5 个设备位」：项目、数量都进槽位', async () => {
    const r = await engine.parse('给韶山新建 5 个设备位', ctx())
    expect(r.clarify).toBe(false)
    expect(r.top?.action).toBe('deviceSlot.create')
    expect(r.top?.slots.project?.id).toBe('p-shaoshan')
    expect(r.top?.slots.count).toBe(5)
    expect(r.top?.explanation).toBe('在「韶山市旅游区」新建 5 个设备位')
  })

  it('中文数字与其他量词', async () => {
    const r = await engine.parse('新建十个机位', ctx())
    expect(r.top?.action).toBe('deviceSlot.create')
    expect(r.top?.slots.count).toBe(10)
    const plain = await engine.parse('新建设备位', ctx())
    expect(plain.top?.action).toBe('deviceSlot.create')
    expect(plain.top?.slots.count).toBeUndefined()
  })

  it('没有 device.slot.manage 时置灰并说明', async () => {
    const r = await engine.parse(
      '新建 3 个设备位',
      ctx({ permissions: new Set(['device.unit.read']) }),
    )
    const hit = r.intents.find((i) => i.action === 'deviceSlot.create')
    expect(hit?.denied).toContain('权限')
  })
})

describe('数量与编号', () => {
  it('parseCount 只认带量词的数量', () => {
    expect(parseCount('新建5个设备位')?.value).toBe(5)
    expect(parseCount('二十台')?.value).toBe(20)
    expect(parseCount('重启3号设备')).toBeUndefined()
    expect(parseCount('新建500个')).toBeUndefined()
  })

  it('deviceNumberAliases 取名称最后一串数字', () => {
    expect(deviceNumberAliases('停车场 03')).toEqual(
      expect.arrayContaining(['3号', '3号设备', '03号机', '3号屏']),
    )
    expect(deviceNumberAliases('东门导览屏')).toEqual([])
    expect(deviceNumberAliases('二期 12 区 7')).toContain('7号')
  })
})
