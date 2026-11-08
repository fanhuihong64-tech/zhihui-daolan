import { describe, expect, it } from 'vitest'
import { answerQuestion, type GuideContext, type GuideIntentKind } from '../src/index.js'
import { HERE, memorySearch, NETWORK, POIS } from './fixtures.js'

const ctx: GuideContext = { pois: POIS, network: NETWORK, here: HERE, search: memorySearch() }

interface Case {
  q: string
  intent: GuideIntentKind
  /** 回答的第一个点位（目标或求助点） */
  poi?: string | null
  lang?: 'zh' | 'en' | 'ja' | 'ko'
  accessible?: boolean
  /** 期望的来源条目 */
  source?: string
}

/** 50 条问句：中文 27、英文 11、日文 6、韩文 6（测试园区见 fixtures.ts） */
const CASES: Case[] = [
  // ── 中文 ──
  { q: '最近的厕所在哪', intent: 'facility', poi: 'toiletW' },
  { q: '附近有洗手间吗？', intent: 'facility', poi: 'toiletW' },
  { q: '卫生间怎么走', intent: 'facility', poi: 'toiletW' },
  { q: '我坐轮椅，最近的厕所在哪', intent: 'facility', poi: 'toiletA', accessible: true },
  { q: '带我去纪念馆', intent: 'goto', poi: 'memorial' },
  { q: '示例展馆怎么走', intent: 'goto', poi: 'hall' },
  { q: '怎么去观景台', intent: 'goto', poi: 'viewpoint' },
  { q: '售票处在哪里', intent: 'facility', poi: 'ticket' },
  { q: '我想买票', intent: 'facility', poi: 'ticket' },
  { q: '出口在哪', intent: 'facility', poi: 'gate' },
  { q: '哪里有吃饭的地方', intent: 'facility', poi: 'food' },
  { q: '停车场', intent: 'facility', poi: 'parking' },
  { q: '游客中心怎么走', intent: 'facility', poi: 'visitor' },
  { q: '有医务室吗', intent: 'facility', poi: 'visitor' },
  { q: '母婴室在哪', intent: 'facility', poi: 'visitor' },
  { q: '示例展馆几点开门', intent: 'hours', poi: 'hall', source: 'faq-hall-hours' },
  { q: '介绍一下示例纪念馆', intent: 'intro', poi: 'memorial', source: 'poi-memorial' },
  { q: '可以带宠物吗', intent: 'knowledge', poi: null, source: 'faq-pet' },
  { q: '轮椅在哪里借', intent: 'knowledge', source: 'faq-wheelchair', accessible: true },
  { q: '你好', intent: 'unknown', poi: 'visitor' },
  { q: '今天天气怎么样', intent: 'unknown', poi: 'visitor' },
  { q: '我要找工作人员', intent: 'handoff', poi: 'visitor' },
  { q: 'shilijinianguan', intent: 'goto', poi: 'memorial' },
  { q: 'sljng', intent: 'goto', poi: 'memorial' },
  { q: '带我去记念馆', intent: 'goto', poi: 'memorial' },
  { q: '去示列展馆', intent: 'goto', poi: 'hall' },
  { q: '坐轮椅怎么去示例展馆', intent: 'goto', poi: 'hall', accessible: true },
  // ── 英文 ──
  { q: 'Where is the nearest restroom?', intent: 'facility', poi: 'toiletW', lang: 'en' },
  { q: 'I need a toilet', intent: 'facility', poi: 'toiletW', lang: 'en' },
  { q: 'Take me to the Sample Memorial Hall', intent: 'goto', poi: 'memorial', lang: 'en' },
  { q: 'How do I get to the exit?', intent: 'facility', poi: 'gate', lang: 'en' },
  { q: 'Where can I eat?', intent: 'facility', poi: 'food', lang: 'en' },
  { q: 'Is there a first aid station?', intent: 'facility', poi: 'visitor', lang: 'en' },
  {
    q: 'What are the opening hours of the Sample Exhibition Hall?',
    intent: 'hours',
    poi: 'hall',
    lang: 'en',
    source: 'doc-en',
  },
  { q: 'Where is the visitor center?', intent: 'facility', poi: 'visitor', lang: 'en' },
  { q: 'How do I get to the car park', intent: 'facility', poi: 'parking', lang: 'en' },
  { q: "What's the weather like today?", intent: 'unknown', poi: 'visitor', lang: 'en' },
  { q: 'Can I talk to a staff member?', intent: 'handoff', poi: 'visitor', lang: 'en' },
  // ── 日文 ──
  { q: '一番近いトイレはどこですか', intent: 'facility', poi: 'toiletW', lang: 'ja' },
  { q: 'サンプル記念館への行き方', intent: 'goto', poi: 'memorial', lang: 'ja' },
  { q: '駐車場はどこ？', intent: 'facility', poi: 'parking', lang: 'ja' },
  { q: '案内所に行きたい', intent: 'facility', poi: 'visitor', lang: 'ja' },
  {
    q: 'サンプル展示館は何時に開きますか',
    intent: 'hours',
    poi: 'hall',
    lang: 'ja',
    source: 'doc-ja',
  },
  {
    q: '車椅子でトイレに行きたい',
    intent: 'facility',
    poi: 'toiletA',
    lang: 'ja',
    accessible: true,
  },
  // ── 韩文 ──
  { q: '가장 가까운 화장실은 어디예요?', intent: 'facility', poi: 'toiletW', lang: 'ko' },
  { q: '매표소 어디예요', intent: 'facility', poi: 'ticket', lang: 'ko' },
  { q: '샘플 기념관 가는 길', intent: 'goto', poi: 'memorial', lang: 'ko' },
  { q: '출구는 어디예요?', intent: 'facility', poi: 'gate', lang: 'ko' },
  { q: '샘플 전시관 운영시간', intent: 'hours', poi: 'hall', lang: 'ko', source: 'doc-ko' },
  { q: '직원 불러 주세요', intent: 'handoff', poi: 'visitor', lang: 'ko' },
]

describe('导览问答：中英日韩问句', () => {
  it('问句不少于 40 条，四种语言都有', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40)
    for (const lang of ['en', 'ja', 'ko'])
      expect(CASES.filter((c) => c.lang === lang).length).toBeGreaterThanOrEqual(5)
  })

  it.each(CASES)('$q → $intent', async (c) => {
    const a = await answerQuestion(c.q, ctx)
    const why = `${a.understanding.trace.join(' | ')} || ${a.text}`
    expect(a.understanding.intent, why).toBe(c.intent)
    expect(a.understanding.lang, why).toBe(c.lang ?? 'zh')
    if (c.poi !== undefined) expect(a.pois[0]?.poiId ?? null, why).toBe(c.poi)
    if (c.accessible !== undefined) expect(a.understanding.accessible, why).toBe(c.accessible)
    if (c.source)
      expect(
        a.sources.map((s) => s.entryId),
        why,
      ).toContain(c.source)
    expect(a.text.length).toBeGreaterThan(0)
    expect(a.provider).toBe('rules')
  })
})

describe('导览问答：路线与回答', () => {
  it('找设施：按路网距离取最近 3 个，路线从设备位到第一个，回答带米数与分钟', async () => {
    const a = await answerQuestion('最近的厕所在哪', ctx)
    expect(a.pois.map((p) => p.poiId)).toEqual(['toiletW', 'toiletA', 'toiletE'])
    expect(a.pois.map((p) => p.role)).toEqual(['target', 'alternative', 'alternative'])
    expect(a.pois[0]?.meters).toBe(500)
    expect(a.route?.poiId).toBe('toiletW')
    expect(a.route?.points[0]).toEqual([500, 500])
    expect(a.route?.points.at(-1)).toEqual([100, 400])
    expect(a.text).toBe('离您最近的厕所是「西侧厕所」，约 500 米，步行约 8 分钟。')
  })

  it('无障碍：去展馆不走台阶，绕行更远；普通模式走台阶', async () => {
    const normal = await answerQuestion('示例展馆怎么走', ctx)
    expect(normal.route?.hasStairs).toBe(true)
    expect(normal.route?.meters).toBe(450)
    const acc = await answerQuestion('坐轮椅怎么去示例展馆', ctx)
    expect(acc.route?.hasStairs).toBe(false)
    expect(acc.route?.accessible).toBe(true)
    expect(acc.pois[0]?.meters).toBe(990)
    expect(acc.text).toContain('已按无台阶路线规划')
  })

  it('回答用问句的语种', async () => {
    const en = await answerQuestion('Where is the nearest restroom?', ctx)
    expect(en.text).toBe(
      'The nearest restroom is West Restroom, about 500 m away — roughly a 8-minute walk.',
    )
    const ja = await answerQuestion('一番近いトイレはどこですか', ctx)
    expect(ja.text).toContain('「西側トイレ」')
    const ko = await answerQuestion('샘플 기념관 가는 길', ctx)
    expect(ko.text).toContain('「샘플 기념관」')
  })

  it('同音错别字与拼音：标出匹配方式', async () => {
    expect((await answerQuestion('带我去记念馆', ctx)).understanding.place?.via).toBe('homophone')
    expect((await answerQuestion('sljng', ctx)).understanding.place?.via).toBe('pinyin')
    expect((await answerQuestion('带我去纪念馆', ctx)).understanding.place?.via).toBe('alias')
  })

  it('没有该类设施：说没标出，并给游客中心路线', async () => {
    const a = await answerQuestion('有医务室吗', ctx)
    expect(a.text).toContain('这张导览图上还没有标出医务室，游客中心可以问询')
    expect(a.pois[0]).toMatchObject({ poiId: 'visitor', role: 'help', meters: 100 })
    expect(a.route?.poiId).toBe('visitor')
  })

  it('知识库：回答带来源与命中片段', async () => {
    const a = await answerQuestion('示例展馆几点开门', ctx)
    expect(a.text.startsWith('根据资料：')).toBe(true)
    const src = a.sources[0]
    expect(src?.poiId).toBe('hall')
    expect(src?.segments.some((s) => s.hit && s.text.includes('展馆'))).toBe(true)
    // 认出了地点：顺带给路线
    expect(a.route?.poiId).toBe('hall')
  })

  it('没有设备位或路网：只指出点位，不给路线', async () => {
    const a = await answerQuestion('带我去纪念馆', { pois: POIS })
    expect(a.route).toBeNull()
    expect(a.text).toBe('「示例纪念馆」已在地图上标出。')
    const f = await answerQuestion('最近的厕所在哪', {
      pois: POIS,
      here: { slotId: 'none', x: 500, y: 500 },
    })
    // 设备位不在路网上：按直线距离排
    expect(f.route).toBeNull()
    expect(f.pois[0]?.poiId).toBe('toiletE')
  })

  it('不给检索函数也能答：知识类问题走兜底', async () => {
    const a = await answerQuestion('可以带宠物吗', { pois: POIS, network: NETWORK, here: HERE })
    expect(a.understanding.intent).toBe('unknown')
    expect(a.text).toContain('我还回答不了这个问题')
  })

  it('大模型适配位：只改写文字，点位与路线保持规则结果；出错时保留规则回答', async () => {
    const llm = {
      id: 'fake-llm',
      compose: async ({ answer }: { answer: { pois: { name: string }[] } }) => ({
        text: `（改写）${answer.pois[0]?.name}`,
      }),
    }
    const a = await answerQuestion('最近的厕所在哪', { ...ctx, llm })
    expect(a.provider).toBe('rules+llm')
    expect(a.text).toBe('（改写）西侧厕所')
    expect(a.route?.poiId).toBe('toiletW')
    const broken = {
      id: 'broken',
      compose: async () => {
        throw new Error('timeout')
      },
    }
    const b = await answerQuestion('最近的厕所在哪', { ...ctx, llm: broken })
    expect(b.provider).toBe('rules')
    expect(b.understanding.trace).toContain('大模型不可用：保留规则回答')
  })
})
