import { describe, expect, it } from 'vitest'
import {
  columnVote,
  confidenceBand,
  contentLang,
  detectLanguage,
  foldHan,
  normalizeLangTag,
} from '../src/index.js'

/**
 * 语种识别语料（测试文本，由测试作者撰写的中性短句，不涉及任何真实地点的事实）。
 * 回归门槛：项目启用中英日韩时整体准确率 ≥ 95%，高置信档（≥ 0.9）不得出错。
 */
const ENABLED = ['zh-Hans', 'en', 'ja', 'ko']
const CORPUS: [string, string][] = [
  ['这里是游客休息的地方，可以坐下来看看风景。', 'zh-Hans'],
  ['沿着这条小路往前走，就能到达下一个点位。', 'zh-Hans'],
  ['请保持安静，爱护周边的花草树木。', 'zh-Hans'],
  ['展馆内禁止吸烟，请把垃圾带走。', 'zh-Hans'],
  ['这条步道两侧种着很多树，夏天比较凉快。', 'zh-Hans'],
  ['游客服务中心提供问询和寄存服务。', 'zh-Hans'],
  ['前方路口向左转，再走一段就是停车场。', 'zh-Hans'],
  ['This is a quiet place where visitors can sit and rest for a while.', 'en'],
  ['Follow the path ahead to reach the next stop on the tour.', 'en'],
  ['Please keep your voice down and take your litter with you.', 'en'],
  ['The visitor centre offers information and luggage storage.', 'en'],
  ['Turn left at the next junction to find the car park.', 'en'],
  ['Smoking is not allowed inside the exhibition hall.', 'en'],
  ['Restrooms are located next to the main entrance.', 'en'],
  ['ここは来場者がしばらく座って休める静かな場所です。', 'ja'],
  ['この道をまっすぐ進むと、次の見どころに着きます。', 'ja'],
  ['館内での喫煙はご遠慮ください。', 'ja'],
  ['案内所では荷物の一時預かりを行っています。', 'ja'],
  ['次の交差点を左に曲がると駐車場があります。', 'ja'],
  ['トイレは正面入口の横にあります。', 'ja'],
  ['ゴミはお持ち帰りください。', 'ja'],
  ['이곳은 방문객이 잠시 앉아 쉴 수 있는 조용한 장소입니다.', 'ko'],
  ['이 길을 따라가면 다음 관람 지점에 도착합니다.', 'ko'],
  ['전시관 안에서는 흡연이 금지되어 있습니다.', 'ko'],
  ['안내소에서 짐 보관 서비스를 제공합니다.', 'ko'],
  ['다음 교차로에서 왼쪽으로 돌면 주차장이 있습니다.', 'ko'],
  ['화장실은 정문 옆에 있습니다.', 'ko'],
  ['쓰레기는 가져가 주세요.', 'ko'],
  ['Visitor Centre', 'en'],
  ['Main Gate', 'en'],
  ['休憩所', 'zh-Hans'],
  ['Le centre d’accueil propose des informations aux visiteurs.', 'fr'],
  ['游客中心 Visitor Centre 提供问询服务。', 'zh-Hans'],
  ['ここは Visitor Centre です。', 'ja'],
  ['入口 Gate A 앞에서 만나요.', 'ko'],
  ['这里有很多游客，大家都在拍照留念。', 'zh-Hans'],
  ['Please do not feed the animals in this area.', 'en'],
  ['写真撮影は自由にお楽しみいただけます。', 'ja'],
  ['사진 촬영은 자유롭게 하실 수 있습니다.', 'ko'],
  ['遊客服務中心提供問詢與寄存服務。', 'zh-Hant'],
]

describe('语种识别（本地）', () => {
  it('语种标签规范化：zh → zh-Hans、大小写、地区子标签、非法标签', () => {
    expect(normalizeLangTag('zh')).toBe('zh-Hans')
    expect(normalizeLangTag('EN-us')).toBe('en-US')
    expect(normalizeLangTag('zh_TW')).toBe('zh-Hant')
    expect(normalizeLangTag('zh-hant-HK')).toBe('zh-Hant')
    expect(normalizeLangTag('not a tag!')).toBeNull()
    expect(contentLang('ja-JP')).toBe('ja')
    expect(contentLang('zh-CN')).toBe('zh-Hans')
  })

  it(`语料 ${CORPUS.length} 条：准确率 ≥ 95%，高置信档零错误`, () => {
    const enabled = [...ENABLED, 'fr', 'zh-Hant']
    let right = 0
    const wrongHigh: string[] = []
    const misses: string[] = []
    for (const [text, expected] of CORPUS) {
      const g = detectLanguage(text, enabled)
      if (g.lang === expected) right += 1
      else {
        misses.push(`${text} → ${g.lang} (${g.confidence})`)
        if (g.confidence >= 0.9) wrongHigh.push(text)
      }
    }
    expect(CORPUS.length).toBeGreaterThanOrEqual(30)
    expect(wrongHigh).toEqual([])
    expect(right / CORPUS.length, misses.join('\n')).toBeGreaterThanOrEqual(0.95)
  })

  it('全汉字短文本置信度压低（可能是日文地名），交给整列投票', () => {
    const g = detectLanguage('休憩所', ENABLED)
    expect(confidenceBand(g.confidence)).toBe('low')
    const vote = columnVote(
      ['休憩所', 'ここは来場者が休める場所です。', '案内所では荷物を預かります。'],
      ENABLED,
    )
    expect(vote.lang).toBe('ja')
  })

  it('整列投票：表头与内容冲突时以内容为准并提示；单格误填别的语言单独标出', () => {
    const cells = [
      'This is a quiet place where visitors can rest.',
      'Follow the path ahead to reach the next stop.',
      '이곳은 방문객이 잠시 쉴 수 있는 장소입니다.',
    ]
    const vote = columnVote(cells, ENABLED, 'ja')
    expect(vote.lang).toBe('en')
    expect(vote.headerConflict).toBe(true)
    expect(vote.outliers).toEqual([2])
  })

  it('简繁折叠', () => {
    expect(foldHan('遊')).toBe('游')
    expect(foldHan('心')).toBe('心')
  })
})
