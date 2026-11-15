import { describe, expect, it } from 'vitest'
import {
  checkQuality,
  cleanImportBody,
  cleanImportName,
  contentHashInput,
  deriveSummary,
  estimateReadMs,
  fitDisplayText,
  fuzzyScore,
  hasConflictingQualifier,
  inferColumnsByContent,
  langCellValue,
  MATCH_MIN,
  matchKey,
  normalizeContent,
  parseHeader,
  protectTerms,
  sheetLang,
} from '../src/index.js'

describe('列名映射', () => {
  it.each([
    ['编号', 'code', null],
    ['点位名称', 'title', null],
    ['英文名称', 'title', 'en'],
    ['日文简介', 'summary', 'ja'],
    ['介绍(EN)', 'body', 'en'],
    ['Intro_ja', 'body', 'ja'],
    ['简介-韩', 'summary', 'ko'],
    ['讲解词（日本語）', 'script', 'ja'],
    ['title_zh-TW', 'title', 'zh-Hant'],
    ['English', 'body', 'en'],
    ['语种', 'lang', null],
    ['别名', 'alias', null],
    ['类型', 'type', null],
    ['点位分类', 'type', null],
    ['备注', null, null],
  ])('%s → %s / %s', (header, field, lang) => {
    expect(parseHeader(header)).toEqual({ field, lang })
  })
  it('工作表名与语种列取值', () => {
    expect(sheetLang('日本語')).toBe('ja')
    expect(sheetLang('Korean')).toBe('ko')
    expect(sheetLang('Sheet1')).toBeNull()
    expect(langCellValue('zh')).toBe('zh-Hans')
    expect(langCellValue('英文')).toBe('en')
  })
})

describe('内容规范化与哈希输入', () => {
  it('换行、首尾空白、连续空行不影响哈希输入', () => {
    const a = contentHashInput({ title: ' 标题 ', body: '第一段\r\n\r\n\r\n第二段  ' })
    const b = contentHashInput({ title: '标题', body: '第一段\n\n第二段' })
    expect(a).toBe(b)
    expect(normalizeContent('全角　空格')).toBe('全角　空格')
  })
})

describe('点位匹配', () => {
  it('规范化去括号说明、空白、后缀；模糊分数', () => {
    expect(matchKey('游客中心（北门）')).toBe(matchKey('游客 中心'))
    expect(matchKey('Main  Gate')).toBe('maingate')
    expect(fuzzyScore('游客服务中心', '游客中心')).toBeGreaterThan(0.6)
    expect(fuzzyScore('停车场', '展览馆')).toBeLessThan(0.3)
  })
  it('R11：数字序号不同不算同一点位——六号卫生间对三号/四号卫生间低于候选阈值（未匹配）', () => {
    expect(hasConflictingQualifier('六号卫生间', '三号卫生间')).toBe(true)
    expect(hasConflictingQualifier('六号卫生间', '四号卫生间')).toBe(true)
    expect(fuzzyScore('六号卫生间', '三号卫生间')).toBeLessThan(MATCH_MIN)
    expect(fuzzyScore('六号卫生间', '四号卫生间')).toBeLessThan(MATCH_MIN)
    // 阿拉伯与中文数字记同一个数：不压分，照常进候选交给人确认
    expect(hasConflictingQualifier('6号卫生间', '六号卫生间')).toBe(false)
    expect(fuzzyScore('6号卫生间', '六号卫生间')).toBeGreaterThanOrEqual(MATCH_MIN)
    expect(hasConflictingQualifier('第一观景台', '第1观景台')).toBe(false)
  })
  it('R11：方位不同不算同一点位；只有一边有数字/方位时不压分', () => {
    expect(hasConflictingQualifier('南区卫生间', '北区卫生间')).toBe(true)
    expect(fuzzyScore('南区卫生间', '北区卫生间')).toBeLessThan(MATCH_MIN)
    expect(fuzzyScore('东门', '西门')).toBeLessThan(MATCH_MIN)
    expect(hasConflictingQualifier('卫生间', '北区卫生间')).toBe(false)
    expect(hasConflictingQualifier('卫生间', '六号卫生间')).toBe(false)
    expect(fuzzyScore('游客服务中心', '游客中心')).toBeGreaterThan(0.6)
  })
  it('B05：名称开头方位不同即不同点位——西停车场对东停车场、南入口对北入口不进歧义', () => {
    // 「停车场」的停、「入口」的入此前不在方位后缀表里，开头方位提不出来，曾判 0.708 歧义
    expect(hasConflictingQualifier('西停车场', '东停车场')).toBe(true)
    expect(fuzzyScore('西停车场', '东停车场')).toBeLessThan(MATCH_MIN)
    expect(hasConflictingQualifier('南入口', '北入口')).toBe(true)
    expect(fuzzyScore('南入口', '北入口')).toBeLessThan(MATCH_MIN)
    expect(hasConflictingQualifier('中门', '西门')).toBe(true)
    // 同方位或只有一边有方位：不冲突，照旧判定
    expect(hasConflictingQualifier('东停车场', '东停车场')).toBe(false)
    expect(fuzzyScore('东停车场', '东停车场')).toBe(1)
    expect(hasConflictingQualifier('停车场', '东停车场')).toBe(false)
    expect(hasConflictingQualifier('停车场', '停车场')).toBe(false)
  })
  it('B05：序号旁方位不同即不同点位——1号东门对1号西门、东1门对西1门', () => {
    expect(hasConflictingQualifier('1号东门', '1号西门')).toBe(true)
    expect(fuzzyScore('1号东门', '1号西门')).toBeLessThan(MATCH_MIN)
    expect(hasConflictingQualifier('东1门', '西1门')).toBe(true)
    expect(hasConflictingQualifier('3号东出口', '3号西出口')).toBe(true)
    expect(hasConflictingQualifier('1号东门', '1号东门')).toBe(false)
  })
})

describe('导入认值清洗（R12）', () => {
  it('名称类：NFKC 转半角、去零宽与控制字符、合并空白', () => {
    expect(cleanImportName('ＡＢＣ廊桥')).toBe('ABC廊桥')
    expect(cleanImportName('第１观景台')).toBe('第1观景台')
    expect(cleanImportName('湖\u200b心\ufeff亭')).toBe('湖心亭')
    expect(cleanImportName('  山门\u0007  牌坊\t')).toBe('山门 牌坊')
    expect(cleanImportName(null)).toBe('')
  })
  it('名称类：部首补充区同正文一样查表转统一汉字，无对应统一字的两字保留', () => {
    // ⻓ = U+2ED3、⻔ = U+2ED4、⻋ = U+2ECB，均无 NFKC 分解：名字不转的话匹配与别名索引都会对不上
    expect(cleanImportName('⻓廊')).toBe('长廊')
    expect(cleanImportName('⻔⻋集散点')).toBe('门车集散点')
    // U+2E80（⺀）与 U+2E9A（⺚）没有对应统一汉字，按定版保留原字
    expect(cleanImportName('\u2e80心\u2e9a桥')).toBe('\u2e80心\u2e9a桥')
  })
  it('正文：康熙部首与兼容汉字转统一汉字，全角字母数字转半角，中文标点不变', () => {
    // ⽂ = U+2F42、⽰ = U+2F70（康熙部首），\uF974 是兼容汉字「若」
    expect(cleanImportBody('⽂化⽰范点')).toBe('文化示范点')
    expect(cleanImportBody('\uF974水长流')).toBe('若水长流')
    expect(cleanImportBody('ＡＢＣ１２３号馆')).toBe('ABC123号馆')
    expect(cleanImportBody('介绍：位于山间，环境清幽。')).toBe('介绍：位于山间，环境清幽。')
    expect(cleanImportBody('湖\u200b心亭')).toBe('湖心亭')
  })
  it('B06：部首补充区查表转统一汉字（NFKC 转不动这批字）——⻓⻔⻋⻝⻩', () => {
    // ⻓ = U+2ED3、⻔ = U+2ED4、⻋ = U+2ECB、⻝ = U+2EDD、⻩ = U+2EE9，均无 NFKC 分解
    expect(cleanImportBody('⻓江两岸，⻔⻋往来，⻝⻩鱼')).toBe('长江两岸，门车往来，食黄鱼')
    expect(cleanImportBody('⾦⽔')).toBe('金水')
  })
  it('B06：两区全部已分配字清洗后不残留部首区字符（仅 ⺀、⺚ 无对应统一字保留）', () => {
    const assigned: string[] = []
    for (let cp = 0x2e80; cp <= 0x2ef3; cp++) assigned.push(String.fromCodePoint(cp))
    for (let cp = 0x2f00; cp <= 0x2fd5; cp++) assigned.push(String.fromCodePoint(cp))
    const cleaned = cleanImportBody(assigned.join(''))
    const rest = [...cleaned].filter((ch) => {
      const cp = ch.codePointAt(0) as number
      return cp >= 0x2e80 && cp <= 0x2fdf
    })
    expect(rest).toEqual(['\u2e80', '\u2e9a'])
    // 普通正文不被误改：已是统一汉字的正文与中文标点原样
    expect(cleanImportBody('山长青，水长流。')).toBe('山长青，水长流。')
  })
})

describe('术语保护、朗读时长、质检', () => {
  it('占位往返：固定译法与不译', () => {
    const p = protectTerms('欢迎来到知径园区，请到游客中心。', [
      { term: '知径园区', mode: 'keep' },
      { term: '游客中心', mode: 'fixed', translation: 'Visitor Centre' },
    ])
    expect(p.text).toBe('欢迎来到⟦T0⟧，请到⟦T1⟧。')
    expect(p.restore('Welcome to ⟦T0⟧. Please go to the ⟦ T1 ⟧.')).toBe(
      'Welcome to 知径园区. Please go to the Visitor Centre.',
    )
  })
  it('朗读时长按语种估算', () => {
    expect(estimateReadMs('一'.repeat(250), 'zh-Hans')).toBe(60_000)
    expect(estimateReadMs(Array(150).fill('word').join(' '), 'en')).toBe(60_000)
  })
  it('质检规则正反例', () => {
    const clean = checkQuality({
      lang: 'zh-Hans',
      title: '游客中心',
      body: '提供问询服务。',
      script: '提供问询服务。',
    })
    expect(clean).toEqual([])
    const bad = checkQuality(
      {
        lang: 'en',
        title: ' Gate ',
        body: 'Hello world.. 你好. Hello world again here. Hello world again here.',
      },
      { forbidden: ['Hello world again'] },
    )
    const rules = new Set(bad.map((i) => i.rule))
    for (const r of [
      'whitespace',
      'punctuation',
      'duplicate',
      'forbidden_term',
      'residual_source',
      'missing_script',
    ])
      expect(rules, r).toContain(r)
  })
})

describe('简介自动摘取与屏上缩短', () => {
  it('短正文整段即简介，取第一段', () => {
    expect(deriveSummary('第一段介绍。\n\n第二段细节。')).toBe('第一段介绍。')
    expect(deriveSummary('')).toBe('')
    expect(deriveSummary(null)).toBe('')
  })
  it('长正文在句末收尾，不硬切半句', () => {
    const body = `${'景区位于山中，环境清幽。'.repeat(8)}后面还有很多很多内容继续往下写不会停`
    const s = deriveSummary(body, 60)
    expect(s.length).toBeLessThanOrEqual(60)
    expect(s.endsWith('。')).toBe(true)
  })
  it('没有句末时硬截加省略号；fitDisplayText 同规则且压平空白', () => {
    const s = deriveSummary('没有标点的一长串文字'.repeat(20), 30)
    expect(s.endsWith('…')).toBe(true)
    expect(fitDisplayText('  多  余\n空白  ', 100)).toBe('多 余 空白')
    expect(fitDisplayText('短文本', 100)).toBe('短文本')
  })
})

describe('inferColumnsByContent（无表头按内容认列）', () => {
  it('名称+介绍两列：短的认名称、长的认介绍', () => {
    const cols = inferColumnsByContent([
      [
        '烈士陵园',
        '毛泽东故居',
        '韶山广场',
        '滴水洞',
        '纪念园',
        '铜像广场',
        '南岸停车场',
        '游客中心',
        '故居景区',
        '毛氏宗祠',
        '滴水洞景区',
        '韶峰',
      ],
      [
        '这里安葬着革命烈士，园区庄严肃穆，是开展爱国主义教育的重要场所，全年免费开放参观。',
        '伟人故居是一栋土木结构的农舍，前临碧水，背依青山，院落里陈列着当年的生活用品。',
        '广场中央矗立着铜像，两侧是花坛与草坪，每逢节假日都有大量游客前来瞻仰合影留念。',
        '山洞幽深，溪水潺潺，传说与伟人少年时代的读书生活有关，洞内冬暖夏凉非常舒适。',
        '纪念园里松柏常青，石碑林立，记录着这片土地上发生过的重大历史事件与人物故事。',
        '广场开阔平整，是集会与纪念活动的中心场地，铜像高高矗立，游客在此驻足拍照。',
        '停车场共有车位三百余个，配有充电桩与无障碍车位，节假日建议提前预约错峰出行。',
        '游客中心提供咨询、寄存、轮椅租借等服务，一楼设有母婴室与医务室，方便游客。',
        '景区内绿树成荫，步道完善，沿途设有休息长椅与观景台，适合慢慢游览细细品味。',
        '宗祠始建于清代，木雕石刻精美，是研究当地家族文化与建筑艺术的重要实物资料。',
        '景区以自然山水为主，兼有人文景观，门票价格亲民，是周边市民周末出游的好去处。',
        '主峰海拔五百余米，登顶可俯瞰全景，山间云雾缭绕，古寺钟声悠扬，令人心旷神怡。',
      ],
    ])
    expect(cols).toEqual(['title', 'body'])
  })
  it('编号+名称+类型+介绍四列都认得出', () => {
    const names = [
      '烈士陵园',
      '毛泽东故居',
      '韶山广场',
      '滴水洞一号桥',
      '纪念园',
      '铜像广场',
      '南岸停车场',
      '游客中心',
      '故居景区',
      '毛氏宗祠',
      '滴水洞景区',
      '韶峰索道',
    ]
    const bodies = names.map(
      (n) =>
        `${n}的介绍文字写在这里，内容比较长，包含历史、位置、开放时间等信息，足够和名称区分开来。`,
    )
    const cols = inferColumnsByContent([
      names.map((_, i) => `A${String(i + 1).padStart(2, '0')}`),
      names,
      [
        '景点',
        '景点',
        '景点',
        '景点',
        '景点',
        '景点',
        '交通',
        '服务',
        '景点',
        '景点',
        '景点',
        '交通',
      ],
      bodies,
    ])
    expect(cols).toEqual(['code', 'title', 'type', 'body'])
  })
  it('语种列认得出；空列为 null', () => {
    const cols = inferColumnsByContent([['中文', '英文', '中文'], [], ['短', '短', '短']])
    expect(cols[0]).toBe('lang')
    expect(cols[1]).toBeNull()
  })
  it('R04：5 行无表头「名称+介绍」——名称列全是不同值，不能判成类型', () => {
    const names = ['湖心亭', '纪念碑', '临水长廊', '竹林小径', '云端索道站']
    const cols = inferColumnsByContent([
      names,
      names.map(
        (n) => `${n}的介绍文字写在这里，内容比较长，包含位置、历史与游览提示信息，足够区分。`,
      ),
    ])
    expect(cols).toEqual(['title', 'body'])
  })
  it('R04：8 行无表头「编号+名称+类型+介绍」——只出一列类型', () => {
    const names = [
      '湖心亭',
      '纪念碑',
      '临水长廊',
      '竹林小径',
      '云端索道站',
      '山门牌坊',
      '问询处',
      '临溪茶室',
    ]
    const cols = inferColumnsByContent([
      names.map((_, i) => `A${String(i + 1).padStart(2, '0')}`),
      names,
      ['景点', '景点', '景点', '景点', '交通', '景点', '服务', '景点'],
      names.map(
        (n) => `${n}的介绍文字写在这里，内容比较长，包含位置、历史与游览提示信息，足够区分。`,
      ),
    ])
    expect(cols).toEqual(['code', 'title', 'type', 'body'])
    expect(cols.filter((c) => c === 'type')).toHaveLength(1)
  })
})
