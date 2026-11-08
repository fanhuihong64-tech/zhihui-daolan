/**
 * 测试园区（构造数据，不是任何真实景区）：点位名一律用中性示例名，知识条目都是标注过的「测试文本」，
 * 不含真实开放时间等事实。每像素 1 米。
 *
 *              观景台(700,100)
 *   纪念馆(300,250)        展馆(700,250)
 *  西厕(100,400)─J2(300,400)─J1(500,400)═台阶═J3(700,400)
 *                          │                 ╲ 东厕(800,500)
 *          游客中心(400,500)─S(500,500)         │
 *                          │                 │
 *               J5(300,700)─J4(500,700)──────J6(800,700)─餐厅(900,700)
 *          无障碍厕所(300,850)  │
 *                     入口(500,800)─售票处(600,800)
 *                          │
 *                     停车场(500,950)
 */
import type { RouteGraph } from '@zhijing/core'
import {
  Bm25Index,
  type GuidePoi,
  type GuideSearch,
  type GuideSource,
  highlight,
} from '../src/index.js'

export const SLOT = 'slot-here'

type P = {
  id: string
  names: GuidePoi['names']
  icon: string
  x: number
  y: number
  aliases?: string[]
}

const P: P[] = [
  {
    id: 'gate',
    names: { zh: '示例入口', en: 'Sample Gate', ja: 'サンプル入口', ko: '샘플 입구' },
    icon: 'ic_poi_entrance',
    x: 500,
    y: 800,
  },
  {
    id: 'memorial',
    names: {
      zh: '示例纪念馆',
      en: 'Sample Memorial Hall',
      ja: 'サンプル記念館',
      ko: '샘플 기념관',
    },
    icon: 'ic_poi_memorial',
    x: 300,
    y: 250,
    aliases: ['纪念馆'],
  },
  {
    id: 'hall',
    names: {
      zh: '示例展馆',
      en: 'Sample Exhibition Hall',
      ja: 'サンプル展示館',
      ko: '샘플 전시관',
    },
    icon: 'ic_poi_exhibition',
    x: 700,
    y: 250,
  },
  {
    id: 'toiletE',
    names: { zh: '东侧厕所', en: 'East Restroom', ja: '東側トイレ', ko: '동쪽 화장실' },
    icon: 'ic_poi_toilet',
    x: 800,
    y: 500,
  },
  {
    id: 'toiletW',
    names: { zh: '西侧厕所', en: 'West Restroom', ja: '西側トイレ', ko: '서쪽 화장실' },
    icon: 'ic_poi_toilet',
    x: 100,
    y: 400,
  },
  {
    id: 'toiletA',
    names: { zh: '无障碍厕所', en: 'Accessible Restroom', ja: '多目的トイレ', ko: '장애인 화장실' },
    icon: 'ic_poi_toilet_accessible',
    x: 300,
    y: 850,
  },
  {
    id: 'ticket',
    names: { zh: '售票处', en: 'Ticket Office', ja: 'チケット売り場', ko: '매표소' },
    icon: 'ic_poi_ticket',
    x: 600,
    y: 800,
  },
  {
    id: 'food',
    names: { zh: '示例餐厅', en: 'Sample Restaurant', ja: 'サンプルレストラン', ko: '샘플 식당' },
    icon: 'ic_poi_food',
    x: 900,
    y: 700,
  },
  {
    id: 'visitor',
    names: { zh: '游客中心', en: 'Visitor Center', ja: '案内所', ko: '안내소' },
    icon: 'ic_poi_visitor_center',
    x: 400,
    y: 500,
  },
  {
    id: 'parking',
    names: { zh: '停车场', en: 'Car Park', ja: '駐車場', ko: '주차장' },
    icon: 'ic_poi_parking',
    x: 500,
    y: 950,
  },
  {
    id: 'viewpoint',
    names: { zh: '示例观景台', en: 'Sample Viewpoint', ja: 'サンプル展望台', ko: '샘플 전망대' },
    icon: 'ic_poi_viewpoint',
    x: 700,
    y: 100,
  },
]

export const POIS: GuidePoi[] = P.map((p) => ({
  id: p.id,
  names: p.names,
  icons: [p.icon],
  ...(p.aliases ? { aliases: p.aliases } : {}),
  x: p.x,
  y: p.y,
}))

const nodes = [
  { id: 'S', x: 500, y: 500, slotId: SLOT },
  { id: 'J1', x: 500, y: 400 },
  { id: 'J2', x: 300, y: 400 },
  { id: 'J3', x: 700, y: 400 },
  { id: 'J4', x: 500, y: 700 },
  { id: 'J5', x: 300, y: 700 },
  { id: 'J6', x: 800, y: 700 },
  ...P.map((p) => ({ id: `n-${p.id}`, x: p.x, y: p.y, poiId: p.id })),
]

const e = (from: string, to: string, kind: 'walkway' | 'stairs' = 'walkway') => ({
  id: `${from}-${to}`,
  from,
  to,
  kind,
  accessible: kind !== 'stairs',
  oneway: false,
})

export const GRAPH: RouteGraph = {
  nodes,
  edges: [
    e('S', 'J1'),
    e('J1', 'J2'),
    e('J1', 'J3', 'stairs'),
    e('J2', 'n-toiletW'),
    e('J2', 'n-memorial'),
    e('J3', 'n-hall'),
    e('n-hall', 'n-viewpoint'),
    e('J3', 'n-toiletE'),
    e('n-toiletE', 'J6'),
    e('S', 'n-visitor'),
    e('S', 'J4'),
    e('J4', 'J5'),
    e('J5', 'n-toiletA'),
    e('J4', 'J6'),
    e('J6', 'n-food'),
    e('J4', 'n-gate'),
    e('n-gate', 'n-ticket'),
    e('n-gate', 'n-parking'),
  ],
}

export const NETWORK = { graph: GRAPH, scale: { metersPerPixel: 1 } }
export const HERE = { slotId: SLOT, name: '测试设备位', x: 500, y: 500 }

/** 知识条目：全部是标注过的测试文本 */
const DOCS: {
  id: string
  kind: GuideSource['kind']
  title: string
  text: string
  poiId: string | null
}[] = [
  {
    id: 'faq-hall-hours',
    kind: 'faq',
    title: '示例 FAQ：展馆开放时间（测试文本）',
    text: '测试文本：示例展馆的开放时间以现场公告为准，本条只用于检查检索。',
    poiId: 'hall',
  },
  {
    id: 'faq-pet',
    kind: 'faq',
    title: '示例 FAQ：宠物（测试文本）',
    text: '测试文本：园区能不能带宠物，请以现场规定为准。',
    poiId: null,
  },
  {
    id: 'faq-wheelchair',
    kind: 'faq',
    title: '示例 FAQ：借用轮椅（测试文本）',
    text: '测试文本：借用轮椅请咨询游客中心工作人员。',
    poiId: null,
  },
  {
    id: 'poi-memorial',
    kind: 'poi',
    title: '示例纪念馆',
    text: '测试文本：这是示例纪念馆的介绍，用于检查问答引擎能否按地点取到条目。',
    poiId: 'memorial',
  },
  {
    id: 'doc-en',
    kind: 'document',
    title: 'Sample guide (test text)',
    text: 'Test text: the Sample Exhibition Hall opening hours follow the notice posted on site. Lost items can be reported at the visitor center.',
    poiId: 'hall',
  },
  {
    id: 'doc-ja',
    kind: 'document',
    title: 'サンプル案内（テスト）',
    text: 'テスト用の文章：サンプル展示館の開館時間は現地の案内をご確認ください。',
    poiId: 'hall',
  },
  {
    id: 'doc-ko',
    kind: 'document',
    title: '샘플 안내(테스트)',
    text: '테스트용 문장: 샘플 전시관 운영시간은 현장 안내를 확인하세요.',
    poiId: 'hall',
  },
]

export function memorySearch(): GuideSearch {
  const index = new Bm25Index<(typeof DOCS)[number]>()
  for (const d of DOCS) index.add({ id: d.id, text: `${d.title}\n${d.text}`, data: d })
  return async (query, { limit }) =>
    index.search(query, limit).map((hit) => ({
      entryId: hit.id,
      chunkId: `${hit.id}#0`,
      kind: hit.data.kind,
      title: hit.data.title,
      segments: highlight(hit.data.text, query),
      score: hit.score,
      bm25: hit.score,
      vector: null,
      poiId: hit.data.poiId,
      terms: hit.terms,
    }))
}
