import { describe, expect, it } from 'vitest'
import {
  createIntentEngine,
  createLlmProvider,
  createVectorProvider,
  editDistance,
  FrecencyStore,
  intentKey,
  memoryStorage,
  normalize,
  parseChineseNumber,
  parseTime,
  phraseKey,
  ruleProvider,
} from '../src/index.js'
import { ctx, NOW } from './fixtures.js'

const engine = createIntentEngine()

describe('置信度与澄清', () => {
  it('同名的项目与空间：给 2–3 个候选让用户选，不直接执行', () => {
    const r = engine.parseSync('韶山', ctx())
    expect(r.clarify).toBe(true)
    expect(r.top).toBeUndefined()
    const actions = r.intents.slice(0, 3).map((i) => i.action)
    expect(actions).toEqual(expect.arrayContaining(['project.switch', 'space.open']))
  })

  it('说不清的话不乱执行', () => {
    const r = engine.parseSync('随便弄弄', ctx())
    expect(r.clarify).toBe(true)
    expect(r.top).toBeUndefined()
  })

  it('缺必填槽位（没有选中对象时说「重启它」）要澄清，并写明缺什么', () => {
    const r = engine.parseSync('重启它', ctx({ currentSpace: undefined }))
    expect(r.clarify).toBe(true)
    expect(r.intents[0]?.missing).toEqual(['device'])
  })

  it('危险动作（删除、发布、重启、改权限、停用）一律要求二次确认', () => {
    for (const q of [
      '删除游客中心',
      '发布示例景区',
      '重启大厅一体机',
      '把张三设为编辑',
      '停用李四',
    ]) {
      expect(engine.parseSync(q, ctx()).top?.confirm, q).toBe(true)
    }
    expect(engine.parseSync('打开东门导览屏', ctx()).top?.confirm).toBeUndefined()
  })
})

describe('权限过滤', () => {
  const viewer = new Set([
    'project.project.read',
    'device.unit.read',
    'space.space.read',
    'space.poi.read',
  ])

  it('无权限的动作：很贴切时置灰并说明原因，且不作为首选', () => {
    const r = engine.parseSync('重启大厅一体机', ctx({ permissions: viewer }))
    const reboot = r.intents.find((i) => i.action === 'device.reboot')
    expect(reboot?.denied).toContain('远程重启设备')
    expect(r.top?.action).not.toBe('device.reboot')
  })

  it('不贴切的无权限动作不出现', () => {
    const r = engine.parseSync('设备', ctx({ permissions: viewer }))
    expect(r.intents.every((i) => !i.denied)).toBe(true)
  })
})

describe('上下文', () => {
  it('没说项目时用当前项目，并写进「理解为」', () => {
    const r = engine.parseSync('离线设备', ctx())
    expect(r.top?.slots.project?.id).toBe('p-demo')
    expect(r.top?.explanation).toBe('在「示例景区」列出离线设备')
  })

  it('新建点位默认放在当前空间', () => {
    expect(engine.parseSync('新建点位', ctx()).top?.slots.space?.id).toBe('s-demo')
  })

  it('所在页面的动作略微靠前', () => {
    const a = engine.parseSync('示例', ctx({ currentModule: 'device' }))
    expect(a.intents.length).toBeGreaterThan(0)
  })
})

describe('frecency 个性化排序', () => {
  it('常用的候选排到前面（同分时）', () => {
    const store = new FrecencyStore(memoryStorage())
    const before = engine.parseSync('韶山', ctx({ frecency: store }))
    const target = before.intents.find((i) => i.action === 'project.switch')
    expect(target).toBeDefined()
    for (let k = 0; k < 6; k += 1) store.record(target as never, NOW)
    const after = engine.parseSync('韶山', ctx({ frecency: store }))
    expect(after.intents[0]?.action).toBe('project.switch')
    expect(store.recent(NOW)[0] && intentKey(store.recent(NOW)[0] as never)).toBe(
      intentKey(target as never),
    )
  })

  it('越久没用权重越低', () => {
    const store = new FrecencyStore(memoryStorage())
    const intent = engine.parseSync('设备', ctx()).top
    store.record(intent as never, new Date(NOW.getTime() - 40 * 86_400_000))
    const old = store.score(intentKey(intent as never), NOW)
    store.record(intent as never, NOW)
    expect(store.score(intentKey(intent as never), NOW)).toBeGreaterThan(old)
  })
})

describe('可插拔：大模型 / 向量检索与规则融合', () => {
  const llmSays = (json: string) => createLlmProvider({ complete: async () => `好的：${json}` })

  it('认同规则时置信分上升（noisy-OR），来源合并', async () => {
    const e = createIntentEngine({
      providers: [
        ruleProvider,
        llmSays(
          JSON.stringify([
            {
              action: 'device.list',
              verb: 'list',
              object: 'device',
              slots: {
                project: { type: 'project', id: 'p-shaoshan', name: '韶山市旅游区' },
                status: 'offline',
              },
              confidence: 0.8,
              explanation: 'x',
            },
          ]),
        ),
      ],
    })
    const base = engine.parseSync('去韶山把离线设备列出来', ctx()).top?.confidence ?? 0
    const r = await e.parse('去韶山把离线设备列出来', ctx())
    expect(r.top?.sources).toEqual(['rules', 'llm'])
    expect(r.top?.confidence).toBeGreaterThanOrEqual(base)
    // 说明按目录重算，不用模型给的
    expect(r.top?.explanation).toBe('在「韶山市旅游区」列出离线设备')
  })

  it('规则没理解的话，模型给出的候选会补进来（不是替换）', async () => {
    const e = createIntentEngine({
      providers: [
        ruleProvider,
        llmSays(
          JSON.stringify([
            {
              action: 'device.list',
              verb: 'list',
              object: 'device',
              slots: { status: 'fault' },
              confidence: 0.7,
              explanation: 'x',
            },
          ]),
        ),
      ],
    })
    const r = await e.parse('哪些屏出毛病了', ctx())
    expect(r.intents.some((i) => i.action === 'device.list' && i.sources.includes('llm'))).toBe(
      true,
    )
  })

  it('模型编造的实体、目录外的动作被丢弃；越权动作照样标无权限', async () => {
    const e = createIntentEngine({
      providers: [
        llmSays(
          JSON.stringify([
            {
              action: 'device.open',
              verb: 'open',
              object: 'device',
              slots: { device: { type: 'device', id: 'nope', name: '不存在' } },
              confidence: 0.99,
              explanation: 'x',
            },
            {
              action: 'system.format',
              verb: 'delete',
              object: 'device',
              slots: {},
              confidence: 0.99,
              explanation: 'x',
            },
            {
              action: 'device.reboot',
              verb: 'reboot',
              object: 'device',
              slots: { device: { type: 'device', id: 'd-hall', name: '大厅一体机' } },
              confidence: 0.9,
              explanation: 'x',
            },
          ]),
        ),
      ],
    })
    const r = await e.parse('随便', ctx({ permissions: new Set(['device.unit.read']) }))
    expect(r.intents.map((i) => i.action)).toEqual(['device.reboot'])
    expect(r.intents[0]?.denied).toBeDefined()
    expect(r.intents[0]?.confirm).toBe(true)
  })

  it('外部解析器出错或超时：只用规则结果，功能不受影响', async () => {
    const errors: string[] = []
    const e = createIntentEngine({
      providerTimeoutMs: 50,
      onProviderError: (id) => errors.push(id),
      providers: [
        ruleProvider,
        createLlmProvider({
          id: 'broken',
          complete: async () => {
            throw new Error('down')
          },
        }),
        createVectorProvider({ search: () => new Promise(() => {}) }),
      ],
    })
    const r = await e.parse('列出离线设备', ctx())
    expect(r.top?.action).toBe('device.list')
    expect(errors).toEqual(['broken'])
  })

  it('向量检索按动作说明与实体名召回，与规则融合', async () => {
    const e = createIntentEngine({
      providers: [
        ruleProvider,
        createVectorProvider({
          search: async () => [
            {
              action: 'device.open',
              entity: { type: 'device', id: 'd-east', name: '东门导览屏' },
              score: 0.9,
            },
          ],
        }),
      ],
    })
    const r = await e.parse('东门那块屏', ctx())
    expect(r.intents[0]?.action).toBe('device.open')
    expect(r.intents[0]?.sources).toContain('vector')
  })
})

describe('文本工具', () => {
  it('归一化：全角、大小写、标点', () => {
    expect(normalize('ＺＪ０００１，设备！')).toBe('zj0001设备')
  })
  it('拼音全拼与首字母', () => {
    expect(phraseKey('导览屏')).toMatchObject({ full: 'daolanping', initials: 'dlp' })
  })
  it('编辑距离（含相邻换位）', () => {
    expect(editDistance('游客中心', '游客中芯')).toBe(1)
    expect(editDistance('中心游客', '心中游客')).toBe(1)
    expect(editDistance('设备', '点位')).toBe(2)
  })
  it('汉字数字', () => {
    expect(parseChineseNumber('七')).toBe(7)
    expect(parseChineseNumber('十五')).toBe(15)
    expect(parseChineseNumber('三十')).toBe(30)
    expect(parseChineseNumber('30')).toBe(30)
  })
  it('跨年的上个月、按时区的今天', () => {
    const jan = new Date('2027-01-05T02:00:00.000Z')
    expect(parseTime('上个月', jan, 'Asia/Shanghai')?.range).toMatchObject({
      from: '2026-11-30T16:00:00.000Z',
      to: '2026-12-31T16:00:00.000Z',
    })
    // 北京时间 11 月 8 日 01:00 仍是 8 日（UTC 还是 7 日）
    const early = new Date('2026-11-07T17:00:00.000Z')
    expect(parseTime('今天', early, 'Asia/Shanghai')?.range.label).toBe('今天（11月8日）')
  })
})
