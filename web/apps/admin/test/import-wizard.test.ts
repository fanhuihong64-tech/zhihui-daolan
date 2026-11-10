import { describe, expect, it } from 'vitest'
import {
  AMBIGUOUS_ACTIONS,
  bandOf,
  doneExtras,
  doneHeadline,
  recomputeAfterEdit,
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
