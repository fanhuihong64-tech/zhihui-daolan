import { describe, expect, it } from 'vitest'
import {
  AMBIGUOUS_ACTIONS,
  applyButtonLabel,
  bandOf,
  countNewPois,
  type DupRowLike,
  doneExtras,
  doneHeadline,
  doneMediaLine,
  doneTranslationLine,
  duplicateGroupByRowId,
  duplicateGroups,
  duplicateHint,
  mediaNotice,
  mediaSupport,
  recomputeAfterEdit,
  unhandledRedIds,
  WIZARD_STEPS,
} from '../src/pages/content/import-wizard-logic.ts'

describe('Stepper 五步（R31）', () => {
  it('五步与流水线对应：上传/认值/核对/落位/完成', () => {
    expect(WIZARD_STEPS.map((s) => s.label)).toEqual(['上传', '认值', '核对', '落位', '完成'])
    expect(WIZARD_STEPS.map((s) => s.id)).toEqual(['upload', 'map', 'check', 'preview', 'done'])
  })
})

describe('行内编辑重算把握分（R09）', () => {
  const base = {
    diff: 'unmatched',
    conflictReason: null,
    confidence: 33,
    band: 'red' as const,
    after: { title: '' },
    resolution: null,
  }
  it('没名称时改出名称且选了新建：红转黄', () => {
    const rec = recomputeAfterEdit(
      { ...base, resolution: 'create' },
      { title: '新建的花房', typeName: '景点' },
    )
    expect(rec.band).toBe('yellow')
    expect(rec.confidence).toBeGreaterThanOrEqual(60)
  })
  it('名称仍为空保持红', () => {
    const rec = recomputeAfterEdit({ ...base, resolution: 'create' }, { title: ' ' })
    expect(rec.band).toBe('red')
  })
  it('歧义没选决定前保持红', () => {
    const rec = recomputeAfterEdit(
      { ...base, diff: 'conflict', conflictReason: 'ambiguous_match', confidence: 40 },
      { title: '六号卫生间' },
    )
    expect(rec.band).toBe('red')
  })
  it('band 档位与服务端一致：绿 ≥85、黄 60–84、红 <60', () => {
    expect(bandOf(85)).toBe('green')
    expect(bandOf(84)).toBe('yellow')
    expect(bandOf(60)).toBe('yellow')
    expect(bandOf(59)).toBe('red')
  })
})

describe('歧义行补选项（R10）', () => {
  it('候选之外有新建与跳过', () => {
    expect(AMBIGUOUS_ACTIONS.map((a) => a.resolution)).toEqual(['create', 'skip'])
    expect(AMBIGUOUS_ACTIONS.map((a) => a.label)).toEqual(['新建', '跳过'])
  })
})

describe('完成文案（R28）', () => {
  const result = {
    created: 5,
    updated: 2,
    newPois: 3,
    summariesDerived: 0,
    voiceQueued: 4,
    typesCreated: 0,
    mediaAttached: 1,
    staleAudio: 0,
  }
  it('已落位与待落位分开写', () => {
    expect(doneHeadline({ ...result, placedPois: 2 })).toBe(
      '已导入 7 条，新建 3 个点位，已落位 2 个，待落位 1 个',
    )
    expect(doneHeadline({ ...result, placedPois: 3 })).not.toContain('待落位')
    expect(doneHeadline({ ...result, newPois: 0, placedPois: 0 })).toBe('已导入 7 条')
  })
  it('顺手办完只列非 0 项、顿号拼接、不以分号开头', () => {
    const text = doneExtras(result)
    expect(text).toBe('导入时顺手办完：4 个点位的讲解音频已排队生成、1 个图片/视频已挂到点位上')
    expect(text).not.toContain('；')
    expect(doneExtras({ ...result, voiceQueued: 0, mediaAttached: 0 })).toBeNull()
  })
})

describe('完成步翻译结果（B07）', () => {
  const base = {
    created: 1,
    updated: 0,
    newPois: 1,
    summariesDerived: 0,
    voiceQueued: 0,
    typesCreated: 0,
    mediaAttached: 0,
    staleAudio: 0,
  }
  it('生成了译稿写条数', () => {
    expect(doneTranslationLine({ ...base, translationsQueued: 6, translationNote: 'x' })).toBe(
      '已生成 6 条译稿（机器翻译，待审）',
    )
  })
  it('没生成写「未翻译：原因」，不空白', () => {
    expect(
      doneTranslationLine({
        ...base,
        translationsQueued: 0,
        translationNote: '未接入免费或本地翻译引擎，en 译稿未自动生成',
      }),
    ).toBe('未翻译：未接入免费或本地翻译引擎，en 译稿未自动生成')
  })
  it('条数为 0 且无说明时整行不显示', () => {
    expect(
      doneTranslationLine({ ...base, translationsQueued: 0, translationNote: null }),
    ).toBeNull()
    expect(doneTranslationLine(base)).toBeNull()
  })
})

// 一行导入数据的最小构造（DupRowLike）
const row = (p: Partial<DupRowLike> & { id: string }): DupRowLike => ({
  sheet: 'Sheet1',
  rowNo: 1,
  key: '花房',
  lang: 'zh-CN',
  diff: 'unmatched',
  conflictReason: null,
  resolution: null,
  match: null,
  ...p,
})

describe('文件内重复分组（B04）', () => {
  it('未匹配重复：同名同语种多行、其一被标重复，一组，目标是没被标的那行', () => {
    const rows = [
      row({ id: 'a', rowNo: 3 }),
      row({ id: 'b', rowNo: 7, diff: 'conflict', conflictReason: 'duplicate_in_file' }),
      row({ id: 'c', rowNo: 9, key: '湖亭' }),
    ]
    const groups = duplicateGroups(rows)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.matched).toBe(false)
    expect(groups[0]?.rowNos).toEqual([3, 7])
    expect(groups[0]?.targetRowNo).toBe(3)
    expect(groups[0]?.targetRowId).toBe('a')
    const byId = duplicateGroupByRowId(rows)
    expect(byId.get('b')?.targetRowNo).toBe(3)
    expect(byId.has('c')).toBe(false)
  })

  it('未匹配重复文案写明与哪一行重名', () => {
    const rows = [
      row({ id: 'a', rowNo: 3 }),
      row({ id: 'b', rowNo: 7, diff: 'conflict', conflictReason: 'duplicate_in_file' }),
    ]
    const g = duplicateGroups(rows)[0]
    expect(g).toBeDefined()
    if (!g) return
    expect(duplicateHint(rows[1] as DupRowLike, g)).toContain('与第 3 行重名')
    expect(duplicateHint(rows[0] as DupRowLike, g)).toContain('只会新建这一个点位')
  })

  it('已匹配重复：多行对上同一点位同语种，一组，未选时 chosenRowNo 为 null', () => {
    const rows = [
      row({
        id: 'a',
        rowNo: 2,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        match: { poiId: 'p1' },
      }),
      row({
        id: 'b',
        rowNo: 8,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        match: { poiId: 'p1' },
      }),
      row({
        id: 'c',
        rowNo: 5,
        key: '望湖亭',
        lang: 'en',
        diff: 'new',
        resolution: 'apply',
        match: { poiId: 'p1' },
      }),
    ]
    const groups = duplicateGroups(rows)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.matched).toBe(true)
    expect(groups[0]?.rowNos).toEqual([2, 8])
    expect(groups[0]?.chosenRowNo).toBeNull()
    const g = groups[0]
    if (g) expect(duplicateHint(rows[0] as DupRowLike, g)).toContain('先选一行用')
  })

  it('已匹配重复已选行（apply/skip 预置），chosenRowNo 为被选行', () => {
    const rows = [
      row({
        id: 'a',
        rowNo: 2,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'skip',
        match: { poiId: 'p1' },
      }),
      row({
        id: 'b',
        rowNo: 8,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'apply',
        match: { poiId: 'p1' },
      }),
    ]
    expect(duplicateGroups(rows)[0]?.chosenRowNo).toBe(8)
  })

  it('后端 duplicate 字段优先：按行号组聚组，不靠推导', () => {
    const rows = [
      row({ id: 'a', rowNo: 4, key: '甲', duplicate: { rowNos: [4, 6] } }),
      row({ id: 'b', rowNo: 6, key: '乙', duplicate: { rowNos: [4, 6] } }),
    ]
    const groups = duplicateGroups(rows)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.rowNos).toEqual([4, 6])
  })

  it('同名不同语种不算重复；同名只有一行不算重复', () => {
    const rows = [
      row({ id: 'a', rowNo: 1 }),
      row({ id: 'b', rowNo: 2, lang: 'en', diff: 'conflict', conflictReason: 'duplicate_in_file' }),
    ]
    expect(duplicateGroups(rows)).toHaveLength(0)
    expect(duplicateGroups([row({ id: 'x' })])).toHaveLength(0)
  })
})

describe('未处理红行计数（B02）', () => {
  const banded = (p: Partial<DupRowLike> & { id: string }, band: 'green' | 'yellow' | 'red') => ({
    ...row(p),
    band,
  })
  it('红档未决计入；已给决定（skip）不计；黄绿不计', () => {
    const ids = unhandledRedIds([
      banded({ id: 'a', diff: 'conflict', conflictReason: 'ambiguous_match' }, 'red'),
      banded({ id: 'b', resolution: 'skip' }, 'red'),
      banded({ id: 'c' }, 'yellow'),
      banded({ id: 'd' }, 'red'),
    ])
    expect([...ids].sort()).toEqual(['a', 'd'])
  })

  it('已匹配重复未选行整组计入；选行后不再计入', () => {
    const mk = (p: Partial<DupRowLike> & { id: string }, band: 'green' | 'yellow' | 'red') =>
      banded(
        {
          key: '望湖亭',
          diff: 'conflict',
          conflictReason: 'duplicate_in_file',
          match: { poiId: 'p1' },
          ...p,
        },
        band,
      )
    const unchosen = unhandledRedIds([
      mk({ id: 'a', rowNo: 2 }, 'yellow'),
      mk({ id: 'b', rowNo: 8 }, 'yellow'),
    ])
    expect(unchosen.size).toBe(2)
    const chosen = unhandledRedIds([
      mk({ id: 'a', rowNo: 2, resolution: 'skip' }, 'yellow'),
      mk({ id: 'b', rowNo: 8, resolution: 'apply' }, 'red'),
    ])
    expect(chosen.size).toBe(0)
  })
})

describe('导入按钮文案（B02 + 小问题2）', () => {
  it('有未处理红行：写还有 N 行必须处理', () => {
    expect(applyButtonLabel({ redCount: 3, newPois: 2, addedTexts: 0, updatedTexts: 0 })).toBe(
      '还有 3 行必须处理',
    )
  })
  it('写清新建点位数，不再只有条数', () => {
    expect(applyButtonLabel({ redCount: 0, newPois: 2, addedTexts: 0, updatedTexts: 0 })).toBe(
      '导入：新建 2 个点位，新增 0 条，更新 0 条',
    )
    expect(applyButtonLabel({ redCount: 0, newPois: 0, addedTexts: 1, updatedTexts: 4 })).toBe(
      '导入：新增 1 条，更新 4 条',
    )
  })
  it('新建点位数按名去重（多语种行算一个点位）', () => {
    const rows = [
      row({ id: 'a', resolution: 'create' }),
      row({ id: 'b', lang: 'en', resolution: 'create' }),
      row({ id: 'c', key: '湖亭', resolution: 'create' }),
      row({ id: 'd', key: '东门' }),
    ]
    expect(countNewPois(rows)).toBe(2)
  })
})

describe('媒体格式判定（B11）', () => {
  it('wav/m4a 即使配上了也不算支持；mp3/opus/图片算支持', () => {
    expect(mediaSupport({ fileName: '花房.wav', poiName: '花房', matched: true })).toBe(
      'unsupported',
    )
    expect(mediaSupport({ fileName: '花房.m4a', poiName: '花房', matched: true })).toBe(
      'unsupported',
    )
    expect(mediaSupport({ fileName: '花房.mp3', poiName: '花房', matched: true })).toBe('ok')
    expect(mediaSupport({ fileName: '花房.opus', poiName: '花房', matched: true })).toBe('ok')
    expect(mediaSupport({ fileName: '花房.jpg', poiName: '花房', matched: true })).toBe('ok')
  })
  it('后端 formatStatus 优先于扩展名', () => {
    expect(
      mediaSupport({ fileName: 'a.wav', poiName: 'a', matched: true, formatStatus: 'supported' }),
    ).toBe('ok')
    expect(
      mediaSupport({ fileName: 'a.mp3', poiName: 'a', matched: true, formatStatus: 'unsupported' }),
    ).toBe('unsupported')
  })
  it('清单文案：配上数不含格式不支持的，不支持的单列总数与文件名', () => {
    const n = mediaNotice([
      { fileName: '花房.jpg', poiName: '花房', matched: true },
      { fileName: '花房.wav', poiName: '花房', matched: true },
      { fileName: '湖亭.m4a', poiName: '湖亭', matched: false },
      { fileName: '东门.png', poiName: '东门', matched: false },
    ])
    expect(n?.hasUnsupported).toBe(true)
    expect(n?.text).toContain('4 个文件：1 个已按文件名配上点位')
    expect(n?.text).toContain('2 个音频格式不支持')
    expect(n?.text).toContain('花房.wav')
    expect(n?.text).toContain('没配上的：东门.png')
    expect(mediaNotice([])).toBeNull()
  })
  it('后端 unsupported 字段（定版形状）优先：mp3 标了不支持也不算配上', () => {
    expect(
      mediaSupport({ fileName: 'a.mp3', poiName: 'a', matched: true, unsupported: true }),
    ).toBe('unsupported')
    expect(
      mediaSupport({ fileName: 'a.wav', poiName: 'a', matched: true, unsupported: false }),
    ).toBe('unsupported')
  })
})

describe('完成步未挂音频（B11）', () => {
  const base = {
    created: 1,
    updated: 0,
    newPois: 1,
    summariesDerived: 0,
    voiceQueued: 0,
    typesCreated: 0,
    mediaAttached: 0,
    staleAudio: 0,
  }
  it('有未挂条数才写，写明格式不支持', () => {
    expect(doneMediaLine({ ...base, mediaUnsupported: 2 })).toBe(
      '未挂 2 条音频：格式不支持（只收 mp3 / opus）',
    )
    expect(doneMediaLine({ ...base, mediaUnsupported: 0 })).toBeNull()
    expect(doneMediaLine(base)).toBeNull()
  })
})

describe('重复分组读后端定版字段（B04 集成）', () => {
  const row = (over: Partial<DupRowLike>): DupRowLike => ({
    id: 'r',
    sheet: 'Sheet1',
    rowNo: 1,
    key: '望湖亭',
    lang: 'zh-CN',
    diff: 'conflict',
    conflictReason: 'duplicate_in_file',
    resolution: null,
    match: null,
    ...over,
  })
  it('kind=matched 时不依赖 match 字段也判已匹配组，未选行为未处理', () => {
    const rows = [
      row({
        id: 'a',
        rowNo: 2,
        duplicate: { kind: 'matched', rowNos: [2, 8], primaryRowNo: 2, isPrimary: true },
      }),
      row({
        id: 'b',
        rowNo: 8,
        duplicate: { kind: 'matched', rowNos: [2, 8], primaryRowNo: 2, isPrimary: false },
      }),
    ]
    const gs = duplicateGroups(rows)
    expect(gs).toHaveLength(1)
    expect(gs[0]?.matched).toBe(true)
    expect(gs[0]?.chosenRowNo).toBeNull()
  })
  it('kind=unmatched 时合并目标取 primaryRowNo', () => {
    const rows = [
      row({
        id: 'a',
        rowNo: 5,
        diff: 'unmatched',
        conflictReason: null,
        duplicate: { kind: 'unmatched', rowNos: [5, 7], primaryRowNo: 5, isPrimary: true },
      }),
      row({
        id: 'b',
        rowNo: 7,
        duplicate: { kind: 'unmatched', rowNos: [5, 7], primaryRowNo: 5, isPrimary: false },
      }),
    ]
    const g = duplicateGroups(rows).find((x) => !x.matched)
    expect(g?.targetRowNo).toBe(5)
    expect(g?.members.map((m) => m.rowNo)).toEqual([5, 7])
  })
})
