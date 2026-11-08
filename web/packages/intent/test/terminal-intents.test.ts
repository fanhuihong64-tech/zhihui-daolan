import { describe, expect, it } from 'vitest'
import { createIntentEngine } from '../src/index.js'
import { ctx } from './fixtures.js'

const engine = createIntentEngine()

describe('终端外观意图（M3 终端定制）', () => {
  it('「把韶山终端改成浅色主题」：认出项目（名称前几个字），value 是定制覆盖', async () => {
    const r = await engine.parse('把韶山终端改成浅色主题', ctx())
    expect(r.top?.action).toBe('terminal.customize')
    expect(r.top?.slots.project?.id).toBe('p-shaoshan')
    expect(JSON.parse(r.top?.slots.value as string)).toEqual({ 'theme.mode': 'light' })
    expect(r.top?.explanation).toBe('把「韶山市旅游区」的终端主题改为墨白浅色')
  })

  it('「闲置时间改成 90 秒」：不说终端也认，用当前项目；中文数字与分钟换算', async () => {
    const r = await engine.parse('闲置时间改成 90 秒', ctx())
    expect(r.top?.action).toBe('terminal.customize')
    expect(r.top?.slots.project?.id).toBe('p-demo')
    expect(JSON.parse(r.top?.slots.value as string)).toEqual({ 'idle.homeSeconds': 90 })
    const m = await engine.parse('无操作两分钟回首页', ctx())
    expect(JSON.parse(m.top?.slots.value as string)).toEqual({ 'idle.homeSeconds': 120 })
    const a = await engine.parse('进屏保改成 5 分钟', ctx())
    expect(JSON.parse(a.top?.slots.value as string)).toEqual({ 'idle.attractSeconds': 300 })
  })

  it('点名设备：「东门导览屏改成大按钮」进单台层', async () => {
    const r = await engine.parse('东门导览屏改成大按钮', ctx())
    expect(r.top?.slots.device?.id).toBe('d-east')
    expect(r.top?.explanation).toBe('把「示例景区」的终端「东门导览屏」布局改为大按钮')
    expect(r.top?.slots.project?.id).toBe('p-demo')
    expect(JSON.parse(r.top?.slots.value as string)).toEqual({
      'layout.portrait': 'large',
      'layout.landscape': 'large',
    })
  })

  it('不说终端的「切换到深色主题」仍是后台自己的主题', async () => {
    const r = await engine.parse('切换到深色主题', ctx())
    expect(r.top?.action).toBe('theme.set')
  })

  it('没有权限：置灰说明', async () => {
    const r = await engine.parse('闲置时间改成 90 秒', { ...ctx(), permissions: new Set() })
    expect(r.top).toBeUndefined()
    expect(r.intents[0]?.denied).toMatch(/终端外观/)
  })
})
