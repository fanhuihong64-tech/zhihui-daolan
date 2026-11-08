import { describe, expect, it } from 'vitest'
import {
  Bm25Index,
  bm25Term,
  chunkText,
  guessLang,
  highlight,
  rrfFuse,
  searchTokens,
  segmentsText,
} from '../src/index.js'

describe('检索切词（ADR-007）', () => {
  it('汉字二元 + 拼音词；拉丁按词并去复数；标点断开', () => {
    expect(searchTokens('开放时间')).toEqual([
      '开放',
      'py_kaifang',
      '放时',
      'py_fangshi',
      '时间',
      'py_shijian',
    ])
    expect(searchTokens('Opening Hours, 展馆。')).toEqual([
      'opening',
      'hour',
      '展馆',
      'py_zhanguan',
    ])
    expect(searchTokens('厕')).toEqual(['厕'])
  })
  it('问句一侧拉丁词另出拼音词，能命中汉字二元', () => {
    expect(searchTokens('kaifang', { query: true })).toEqual(['kaifang', 'py_kaifang'])
  })
  it('假名、韩文同样二元切', () => {
    expect(searchTokens('トイレ')).toEqual(['トイ', 'イレ'])
    expect(searchTokens('화장실')).toEqual(['화장', '장실'])
  })
  it('语种粗判', () => {
    expect(guessLang('最近的厕所')).toBe('zh')
    expect(guessLang('Where is it')).toBe('en')
    expect(guessLang('トイレはどこ')).toBe('ja')
    expect(guessLang('駐車場')).toBe('zh')
    expect(guessLang('화장실')).toBe('ko')
  })
})

describe('BM25 与融合', () => {
  const index = new Bm25Index<string>()
  index.add({ id: 'a', text: '测试文本：示例展馆的开放时间以现场公告为准。', data: 'a' })
  index.add({ id: 'b', text: '测试文本：园区能不能带宠物，请以现场规定为准。', data: 'b' })
  index.add({ id: 'c', text: 'Test text: opening hours follow the notice on site.', data: 'c' })

  it('按命中词打分排序；拼音也能命中', () => {
    expect(index.search('展馆开放时间')[0]?.id).toBe('a')
    expect(index.search('宠物')[0]?.id).toBe('b')
    expect(index.search('opening hours')[0]?.id).toBe('c')
    expect(index.search('chongwu')[0]?.id).toBe('b')
    expect(index.search('无关的问题')).toEqual([])
  })
  it('BM25 分量：词频越高分越高，文档越长分越低', () => {
    const base = { df: 1, docs: 10, avgLength: 10 }
    expect(bm25Term({ ...base, tf: 2, docLength: 10 })).toBeGreaterThan(
      bm25Term({ ...base, tf: 1, docLength: 10 }),
    )
    expect(bm25Term({ ...base, tf: 1, docLength: 30 })).toBeLessThan(
      bm25Term({ ...base, tf: 1, docLength: 10 }),
    )
  })
  it('RRF：两路都靠前的排第一；只有一路时按那一路的名次', () => {
    const fused = rrfFuse([
      ['x', 'y', 'z'],
      ['y', 'x'],
    ])
    expect([...fused.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]).toBe('x')
    expect([...rrfFuse([['p', 'q']]).keys()]).toEqual(['p', 'q'])
  })
})

describe('命中高亮', () => {
  it('标出命中的字，长文取命中最密的一段', () => {
    const segs = highlight('测试文本：示例展馆的开放时间以现场公告为准。', '展馆几点开放')
    expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(['展馆', '开放'])
    const long = `${'无关内容。'.repeat(60)}这里写着开放时间。${'其他内容。'.repeat(60)}`
    const s2 = highlight(long, '开放时间', 40)
    expect(segmentsText(s2)).toContain('开放时间')
    expect(s2[0]?.text).toBe('…')
  })
  it('英文按整词高亮（含复数）', () => {
    const segs = highlight('Opening hours follow the notice.', 'hour')
    expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(['hours'])
  })
})

describe('文档切块', () => {
  it('Markdown 按标题切，块带标题路径', () => {
    const md =
      '# 参观须知\n\n测试文本第一段。\n\n## 开放安排\n\n测试文本：以现场公告为准。\n\n## 交通\n\n测试文本：交通说明。'
    const chunks = chunkText(md, { format: 'md' })
    expect(chunks.map((c) => c.heading)).toEqual([
      '参观须知',
      '参观须知 › 开放安排',
      '参观须知 › 交通',
    ])
    expect(chunks[1]?.content).toBe('测试文本：以现场公告为准。')
  })
  it('同一标题下的短段落合并到目标长度；超长段落按句子切', () => {
    const txt = Array.from({ length: 6 }, (_, i) => `测试文本第${i + 1}段。`).join('\n\n')
    expect(chunkText(txt, { target: 400 })).toHaveLength(1)
    const long = '测试句子写得比较长一些。'.repeat(100)
    const parts = chunkText(long, { target: 200, max: 300 })
    expect(parts.length).toBeGreaterThan(3)
    expect(parts.every((p) => p.content.length <= 300)).toBe(true)
  })
  it('纯文本：短行后跟正文时当作小标题', () => {
    const txt = '开放安排\n测试文本：开放安排以现场公告为准，本段只用于检查切块逻辑是否正确。'
    expect(chunkText(txt)[0]?.heading).toBe('开放安排')
  })
})
