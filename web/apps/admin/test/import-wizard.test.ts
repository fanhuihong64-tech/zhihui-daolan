import { describe, expect, it } from 'vitest'
import {
  AMBIGUOUS_ACTIONS,
  applyButtonLabel,
  bandOf,
  checkListRows,
  countNewPois,
  type DuplicateGroup,
  type DupRowLike,
  doneExtras,
  doneHeadline,
  doneMediaLine,
  doneMediaSplit,
  doneTranslationLine,
  duplicateGroupByRowId,
  duplicateGroups,
  duplicateHint,
  mediaNotice,
  mediaSupport,
  newPoiRows,
  placedNewPoiCount,
  predictApplyCounts,
  previewFigures,
  recomputeAfterEdit,
  stepScrollLeft,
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

  it('未匹配重复文案写明与哪一行重名（C03：统一叫「表里重名」）', () => {
    const rows = [
      row({ id: 'a', rowNo: 3 }),
      row({ id: 'b', rowNo: 7, diff: 'conflict', conflictReason: 'duplicate_in_file' }),
    ]
    const g = duplicateGroups(rows)[0]
    expect(g).toBeDefined()
    if (!g) return
    expect(duplicateHint(rows[1] as DupRowLike, g)).toBe('表里重名：与第 3 行同名')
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

describe('核对步选行后整组状态（C03）', () => {
  const matchedRow = (over: Partial<DupRowLike>): DupRowLike => ({
    id: 'r',
    sheet: 'Sheet1',
    rowNo: 1,
    key: '望湖亭',
    lang: 'zh-CN',
    diff: 'conflict',
    conflictReason: 'duplicate_in_file',
    resolution: null,
    match: { poiId: 'p1' },
    duplicate: { kind: 'matched', name: '望湖亭', rowNos: [2, 3, 8], primaryRowNo: 2 },
    ...over,
  })
  it('已选行不在列表（被 needsDecision 过滤）时，全组行号与已选行仍正确', () => {
    // 核对步待决定列表只剩被后端自动 skip 的第 2/3 行，第 8 行 diff 已变 new 不在列表
    const rows = [
      matchedRow({ id: 'a', rowNo: 2, resolution: 'skip' }),
      matchedRow({ id: 'b', rowNo: 3, resolution: 'skip' }),
    ]
    const g = duplicateGroups(rows)[0]
    expect(g?.rowNos).toEqual([2, 3, 8])
    expect(g?.members.map((m) => m.rowNo)).toEqual([2, 3])
    expect(g?.chosenRowNo).toBe(8)
    expect(duplicateHint(rows[0] as DupRowLike, g as DuplicateGroup)).toBe(
      '已选第 8 行，这一行不导入',
    )
  })
  it('没选时不推断已选行：成员未决、缺一行，chosenRowNo 仍为 null', () => {
    const rows = [matchedRow({ id: 'a', rowNo: 2 }), matchedRow({ id: 'b', rowNo: 3 })]
    expect(duplicateGroups(rows)[0]?.chosenRowNo).toBeNull()
  })
  it('已选行在场：被选行写「已选这一行」，其余写「已选第 N 行，这一行不导入」', () => {
    const rows = [
      matchedRow({ id: 'a', rowNo: 2, resolution: 'skip' }),
      matchedRow({ id: 'b', rowNo: 3, resolution: 'skip' }),
      matchedRow({ id: 'c', rowNo: 8, diff: 'new', resolution: 'apply' }),
    ]
    const g = duplicateGroups(rows)[0] as DuplicateGroup
    expect(g.chosenRowNo).toBe(8)
    expect(duplicateHint(rows[2] as DupRowLike, g)).toBe('已选这一行')
    expect(duplicateHint(rows[0] as DupRowLike, g)).toBe('已选第 8 行，这一行不导入')
  })
  it('未匹配合并：并入行写明并入哪一行、介绍以哪行为准；主行写明内容并入', () => {
    const dup = { kind: 'unmatched' as const, name: '花房', rowNos: [6, 7], primaryRowNo: 6 }
    const rows = [
      row({ id: 'a', rowNo: 6, key: '花房', duplicate: { ...dup, isPrimary: true } }),
      row({
        id: 'b',
        rowNo: 7,
        key: '花房',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'merge',
        duplicate: { ...dup, isPrimary: false },
      }),
    ]
    const g = duplicateGroups(rows)[0] as DuplicateGroup
    expect(g.mergedRowNos).toEqual([7])
    expect(duplicateHint(rows[1] as DupRowLike, g)).toBe('并入第 6 行的新点位，介绍以第 7 行为准')
    expect(duplicateHint(rows[0] as DupRowLike, g)).toContain('第 7 行的内容并入这一行')
    // 还没点合并时，非主行只写表里重名
    const before = [rows[0] as DupRowLike, { ...(rows[1] as DupRowLike), resolution: null }]
    const g0 = duplicateGroups(before)[0] as DuplicateGroup
    expect(duplicateHint(before[1] as DupRowLike, g0)).toBe('表里重名：与第 6 行同名')
  })
  it('checkListRows：已处置的重复组整组留在列表，非重复行不补', () => {
    const chosen = matchedRow({ id: 'c', rowNo: 8, diff: 'new', resolution: 'apply' })
    const sibA = matchedRow({ id: 'a', rowNo: 2, resolution: 'skip' })
    const sibB = matchedRow({ id: 'b', rowNo: 3, resolution: 'skip' })
    const plain = row({ id: 'z', rowNo: 9, key: '湖亭' })
    const all = [sibA, sibB, chosen, plain]
    // 待决定列表里只有被自动 skip 的两行（diff 仍 conflict）与一行无关行
    const list = checkListRows([sibA, sibB], all)
    expect(list.map((r) => r.id)).toEqual(['a', 'b', 'c'])
    // 另一组从没被处置、成员也不在待决定列表 → 不凭空出现
    const untouched = [20, 21].map((n) =>
      matchedRow({
        id: `u${n}`,
        rowNo: n,
        duplicate: { kind: 'matched', name: '望湖亭', rowNos: [20, 21], primaryRowNo: 20 },
      }),
    )
    expect(checkListRows([plain], [plain, ...untouched]).map((r) => r.id)).toEqual(['z'])
    // 全量行还没加载完 → 退回待决定列表本身
    expect(checkListRows([sibA], []).map((r) => r.id)).toEqual(['a'])
  })
})

describe('步骤条当前步滚动（C05）', () => {
  it('当前步尽量居中，两头 clamp', () => {
    expect(
      stepScrollLeft({ itemLeft: 150, itemWidth: 40, containerWidth: 200, maxScrollLeft: 500 }),
    ).toBe(70)
    expect(
      stepScrollLeft({ itemLeft: 0, itemWidth: 50, containerWidth: 300, maxScrollLeft: 100 }),
    ).toBe(0)
    // PM 实测口径：容器 111、内容 310（max 199），当前步在 400 处也要 clamp 到 max
    expect(
      stepScrollLeft({ itemLeft: 400, itemWidth: 60, containerWidth: 111, maxScrollLeft: 199 }),
    ).toBe(199)
    expect(
      stepScrollLeft({ itemLeft: 10, itemWidth: 60, containerWidth: 390, maxScrollLeft: 0 }),
    ).toBe(0)
  })
})

describe('导入条数按 apply 口径预演（C06）', () => {
  type ApplyRowLike = import('../src/pages/content/import-wizard-logic.ts').ApplyRowLike
  const arow = (p: Partial<ApplyRowLike> & { id: string }): ApplyRowLike => ({
    sheet: 'Sheet1',
    rowNo: 1,
    key: '花房',
    lang: 'zh-CN',
    diff: 'unmatched',
    conflictReason: null,
    resolution: null,
    match: null,
    langBand: 'high',
    langDecidedBy: 'user',
    after: { title: '花房', summary: '', body: '正文', script: '' },
    ...p,
  })
  it('s5 回归：3 个新建点位自带文本算新增 3 条，与完成页同数（旧口径 stats.new 为 0）', () => {
    const rows = [
      arow({ id: 'a', rowNo: 1, resolution: 'create' }),
      arow({ id: 'b', rowNo: 2, key: '湖亭', resolution: 'create' }),
      arow({ id: 'c', rowNo: 3, key: '东门', resolution: 'create' }),
    ]
    const counts = predictApplyCounts(rows)
    expect(counts).toEqual({ created: 3, updated: 0 })
    const label = applyButtonLabel({
      redCount: 0,
      newPois: countNewPois(rows),
      addedTexts: counts.created,
      updatedTexts: counts.updated,
    })
    expect(label).toBe('导入：新建 3 个点位，新增 3 条，更新 0 条')
    // 与完成页标题同数：已导入 = created + updated
    expect(
      doneHeadline({
        created: counts.created,
        updated: counts.updated,
        newPois: 3,
        summariesDerived: 0,
        voiceQueued: 0,
        typesCreated: 0,
        mediaAttached: 0,
        staleAudio: 0,
      }),
    ).toContain('已导入 3 条')
  })
  it('匹配点位：diff new 算新增、update 算更新、unchanged 与 keep 冲突不写', () => {
    const rows = [
      arow({ id: 'a', rowNo: 1, diff: 'new', resolution: 'apply', match: { poiId: 'p1' } }),
      arow({
        id: 'b',
        rowNo: 2,
        key: '湖亭',
        diff: 'update',
        resolution: 'apply',
        match: { poiId: 'p2' },
      }),
      arow({ id: 'c', rowNo: 3, key: '东门', diff: 'unchanged', match: { poiId: 'p3' } }),
      arow({
        id: 'd',
        rowNo: 4,
        key: '西门',
        diff: 'conflict',
        conflictReason: 'locked',
        resolution: 'keep',
        match: { poiId: 'p4' },
      }),
    ]
    expect(predictApplyCounts(rows)).toEqual({ created: 1, updated: 1 })
  })
  it('已匹配重复只算被选行：选行 diff 已按既有文本重算为 update', () => {
    const dup = { kind: 'matched' as const, name: '望湖亭', rowNos: [2, 3, 8], primaryRowNo: 2 }
    const rows = [
      arow({
        id: 'a',
        rowNo: 2,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'skip',
        match: { poiId: 'p1' },
        duplicate: { ...dup, isPrimary: true },
      }),
      arow({
        id: 'b',
        rowNo: 3,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'skip',
        match: { poiId: 'p1' },
        duplicate: { ...dup, isPrimary: false },
      }),
      arow({
        id: 'c',
        rowNo: 8,
        key: '望湖亭',
        diff: 'update',
        resolution: 'apply',
        match: { poiId: 'p1' },
        duplicate: { ...dup, isPrimary: false },
      }),
    ]
    expect(predictApplyCounts(rows)).toEqual({ created: 0, updated: 1 })
  })
  it('合并行覆盖主行：同语种内容不同算更新、相同不算、异语种算新增', () => {
    const dup = { kind: 'unmatched' as const, name: '花房', rowNos: [6, 7], primaryRowNo: 6 }
    const primary = arow({
      id: 'a',
      rowNo: 6,
      resolution: 'create',
      duplicate: { ...dup, isPrimary: true },
      after: { title: '花房', summary: '', body: '花房第一遍', script: '' },
    })
    const mergeRow = (over: Partial<ApplyRowLike>): ApplyRowLike =>
      arow({
        id: 'b',
        rowNo: 7,
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'merge',
        duplicate: { ...dup, isPrimary: false },
        after: { title: '花房', summary: '', body: '花房第二遍', script: '' },
        ...over,
      })
    expect(predictApplyCounts([primary, mergeRow({})])).toEqual({ created: 1, updated: 1 })
    expect(
      predictApplyCounts([
        primary,
        mergeRow({ after: { title: '花房', summary: '', body: '花房第一遍', script: '' } }),
      ]),
    ).toEqual({ created: 1, updated: 0 })
    expect(predictApplyCounts([primary, mergeRow({ lang: 'en' })])).toEqual({
      created: 2,
      updated: 0,
    })
    // 主行被跳过没建点位：合并行无处可并，不计数
    expect(predictApplyCounts([{ ...primary, resolution: 'skip' }, mergeRow({})])).toEqual({
      created: 0,
      updated: 0,
    })
  })
  it('语种自动判定低档的行不写；人工定语种照常', () => {
    const low = arow({
      id: 'a',
      diff: 'new',
      resolution: 'apply',
      match: { poiId: 'p1' },
      langBand: 'low',
      langDecidedBy: 'auto',
    })
    expect(predictApplyCounts([low])).toEqual({ created: 0, updated: 0 })
    expect(predictApplyCounts([{ ...low, langDecidedBy: 'user' }])).toEqual({
      created: 1,
      updated: 0,
    })
  })
})

describe('新建计数与预览统计三处同源（第四轮 C06）', () => {
  type ApplyRowLike = import('../src/pages/content/import-wizard-logic.ts').ApplyRowLike
  const arow = (p: Partial<ApplyRowLike> & { id: string }): ApplyRowLike => ({
    sheet: 'Sheet1',
    rowNo: 1,
    key: '花房',
    lang: 'zh-CN',
    diff: 'unmatched',
    conflictReason: null,
    resolution: null,
    match: null,
    langBand: 'high',
    langDecidedBy: 'user',
    after: { title: '花房', summary: '', body: '正文', script: '' },
    ...p,
  })
  it('歧义行选「新建」计入新建数（旧口径只认 diff=unmatched 会漏，按钮 1 / 完成页 2 的病灶）', () => {
    const rows = [
      arow({ id: 'a', rowNo: 1, resolution: 'create' }),
      arow({
        id: 'b',
        rowNo: 2,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'ambiguous_match',
        resolution: 'create',
        after: { title: '望湖亭', summary: '', body: '正文', script: '' },
      }),
    ]
    expect(countNewPois(rows)).toBe(2)
    // 条数同源：两个新点位各写一条 zh 文本，按钮与完成页同数
    const figures = previewFigures(rows)
    expect(figures.created).toBe(2)
    expect(
      applyButtonLabel({
        redCount: 0,
        newPois: countNewPois(rows),
        addedTexts: figures.created,
        updatedTexts: figures.updated,
      }),
    ).toBe('导入：新建 2 个点位，新增 2 条，更新 0 条')
  })
  it('歧义行未处置不计；create 行若已命中既有点位也不计（不是新建）', () => {
    const undecided = arow({
      id: 'a',
      diff: 'conflict',
      conflictReason: 'ambiguous_match',
      resolution: null,
    })
    expect(countNewPois([undecided])).toBe(0)
    const matchedCreate = arow({ id: 'b', resolution: 'create', match: { poiId: 'p1' } })
    expect(countNewPois([matchedCreate])).toBe(0)
  })
  it('同名多行（含 conflict 的合并成员）仍只算一个点位', () => {
    const rows = [
      arow({ id: 'a', rowNo: 6, resolution: 'create' }),
      arow({
        id: 'b',
        rowNo: 7,
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'merge',
      }),
      arow({ id: 'c', rowNo: 8, lang: 'en', resolution: 'create' }),
    ]
    expect(countNewPois(rows)).toBe(1)
  })
  it('落位列表与新建数同源：每组一个代表行，歧义新建也在列；已落位按组内任一成员带像素算', () => {
    const rows = [
      arow({ id: 'a1', rowNo: 6, resolution: 'create' }),
      arow({
        id: 'a2',
        rowNo: 7,
        diff: 'conflict',
        conflictReason: 'duplicate_in_file',
        resolution: 'merge',
        pixel: { x: 10, y: 20 },
      }),
      arow({
        id: 'b1',
        rowNo: 9,
        key: '望湖亭',
        diff: 'conflict',
        conflictReason: 'ambiguous_match',
        resolution: 'create',
      }),
      arow({ id: 'c1', rowNo: 10, key: '东门', resolution: 'skip' }),
    ]
    expect(newPoiRows(rows).map((r) => r.id)).toEqual(['a1', 'b1'])
    expect(newPoiRows(rows)).toHaveLength(countNewPois(rows))
    // a 组代表行没像素、合并成员有 → 该组算已落位；b 组没落 → 1
    expect(placedNewPoiCount(rows)).toBe(1)
  })
  it('s5 五格与按钮同数：处置完后新增 3、未匹配待定 0（旧 stats 口径是新增 0 / 未匹配 3）', () => {
    const decided = [
      arow({ id: 'a', rowNo: 1, resolution: 'create' }),
      arow({ id: 'b', rowNo: 2, key: '湖亭', resolution: 'create' }),
      arow({ id: 'c', rowNo: 3, key: '东门', resolution: 'create' }),
    ]
    expect(previewFigures(decided)).toEqual({
      created: 3,
      updated: 0,
      unchanged: 0,
      conflictPending: 0,
      unmatchedPending: 0,
    })
    // 还没处置时：新增 0、未匹配待定 3——待决定计数随处置归零
    const pending = decided.map((r) => ({ ...r, resolution: null }))
    expect(previewFigures(pending)).toEqual({
      created: 0,
      updated: 0,
      unchanged: 0,
      conflictPending: 0,
      unmatchedPending: 3,
    })
  })
  it('五格混合：更新/无变化按行算，冲突只数未处置的', () => {
    const rows = [
      arow({ id: 'a', rowNo: 1, diff: 'update', resolution: 'apply', match: { poiId: 'p1' } }),
      arow({ id: 'b', rowNo: 2, key: '湖亭', diff: 'unchanged', match: { poiId: 'p2' } }),
      arow({
        id: 'c',
        rowNo: 3,
        key: '东门',
        diff: 'conflict',
        conflictReason: 'ambiguous_match',
        resolution: null,
      }),
      arow({
        id: 'd',
        rowNo: 4,
        key: '西门',
        diff: 'conflict',
        conflictReason: 'locked',
        resolution: 'keep',
        match: { poiId: 'p4' },
      }),
    ]
    expect(previewFigures(rows)).toEqual({
      created: 0,
      updated: 1,
      unchanged: 1,
      conflictPending: 1,
      unmatchedPending: 0,
    })
  })
})

describe('完成页媒体拆分（C06）', () => {
  const base = {
    created: 3,
    updated: 0,
    newPois: 3,
    summariesDerived: 0,
    voiceQueued: 0,
    typesCreated: 0,
    mediaAttached: 2,
    staleAudio: 0,
  }
  const files = [
    { fileName: '花房讲解.mp3', poiName: '花房', matched: true },
    { fileName: '花房-1.jpg', poiName: '花房', matched: true },
    { fileName: '湖亭.wav', poiName: '湖亭', matched: true },
  ]
  it('mp3 算讲解音频、图片算图片/视频，合计等于后端总数；wav 不算', () => {
    expect(doneMediaSplit(files, 2)).toEqual({ audio: 1, visual: 1 })
    const text = doneExtras(base, doneMediaSplit(files, 2))
    expect(text).toBe('导入时顺手办完：1 个图片/视频已挂到点位上、1 条讲解音频已挂上')
    expect(text).not.toContain('2 个图片/视频')
  })
  it('只有讲解音频时不写图片/视频', () => {
    const split = doneMediaSplit([files[0] as (typeof files)[number]], 1)
    expect(split).toEqual({ audio: 1, visual: 0 })
    expect(doneExtras({ ...base, mediaAttached: 1 }, split)).toBe(
      '导入时顺手办完：1 条讲解音频已挂上',
    )
  })
  it('推算自相矛盾（音频推算数大于总数）返回 null，完成页退回合计口径', () => {
    const two = [
      files[0] as (typeof files)[number],
      { fileName: '湖亭.opus', poiName: '湖亭', matched: true },
    ]
    expect(doneMediaSplit(two, 1)).toBeNull()
    expect(doneExtras({ ...base, mediaAttached: 1 }, null)).toBe(
      '导入时顺手办完：1 个图片/视频已挂到点位上',
    )
    expect(doneMediaSplit(files, 0)).toBeNull()
  })
})
