import type { TtsJob } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  alreadyReadyCount,
  type BatchScopeState,
  canEstimate,
  estimateCopy,
  existingVoiceCount,
  failureRows,
  isUnconfigured,
  jobActions,
  jobNumbers,
  jobStatusLabel,
  type MatrixRowLike,
  missingTextGroups,
  scopeFingerprint,
  toggleLang,
  voiceButtonBlock,
  voiceScopeOf,
} from '../src/pages/content/voice-batch.ts'

const base: BatchScopeState = {
  projectId: 'project-1',
  scope: 'project',
  poiIds: [],
  currentPoiId: null,
  spaceId: null,
  langs: ['zh-Hans'],
}

describe('范围切成请求体', () => {
  it('一个点位 = selected + 单个 id', () => {
    expect(voiceScopeOf({ ...base, scope: 'single', currentPoiId: 'poi-1' })).toEqual({
      projectId: 'project-1',
      mode: 'selected',
      poiIds: ['poi-1'],
      langs: ['zh-Hans'],
    })
  })

  it('选中几个 = selected + 多个 id', () => {
    expect(voiceScopeOf({ ...base, scope: 'selected', poiIds: ['a', 'b'] })).toEqual({
      projectId: 'project-1',
      mode: 'selected',
      poiIds: ['a', 'b'],
      langs: ['zh-Hans'],
    })
  })

  it('整个空间 = all + spaceId，整个项目 = all 不带空间', () => {
    expect(voiceScopeOf({ ...base, scope: 'space', spaceId: 'space-1' })).toEqual({
      projectId: 'project-1',
      mode: 'all',
      spaceId: 'space-1',
      langs: ['zh-Hans'],
    })
    expect(voiceScopeOf({ ...base, scope: 'project' })).toEqual({
      projectId: 'project-1',
      mode: 'all',
      langs: ['zh-Hans'],
    })
  })

  it('缺上下文时不发请求', () => {
    expect(canEstimate({ ...base, scope: 'single' })).toBe(false)
    expect(canEstimate({ ...base, scope: 'selected' })).toBe(false)
    expect(canEstimate({ ...base, scope: 'space' })).toBe(false)
    expect(canEstimate({ ...base, scope: 'project', langs: [] })).toBe(false)
    expect(canEstimate({ ...base, scope: 'single', currentPoiId: 'poi-1' })).toBe(true)
  })

  it('改了范围指纹就变，同样的范围指纹不变', () => {
    const a = { ...base, scope: 'selected' as const, poiIds: ['a'] }
    expect(scopeFingerprint(a)).toBe(scopeFingerprint({ ...a }))
    expect(scopeFingerprint(a)).not.toBe(scopeFingerprint({ ...a, poiIds: ['a', 'b'] }))
  })
})

describe('估算与主按钮', () => {
  const estimate = {
    items: 15,
    toSynthesize: 12,
    skipped: 3,
    chars: 900,
    provider: 'edge-readaloud',
  }

  it('主按钮直接写结果，旁边写跳过几条', () => {
    expect(estimateCopy(estimate)).toEqual({ primary: '生成 12 条语音', skip: '跳过 3 条已有' })
    expect(estimateCopy({ ...estimate, skipped: 0 })).toEqual({
      primary: '生成 12 条语音',
      skip: null,
    })
    expect(estimateCopy(estimate, 2)).toEqual({
      primary: '生成 12 条语音',
      skip: '跳过 5 条已有',
    })
    expect(estimateCopy(null)).toEqual({ primary: '生成语音', skip: null })
  })

  it('0 条可生成、没估算、正在生成都禁用', () => {
    const baseInput = { unconfigured: false, running: false }
    expect(voiceButtonBlock({ ...baseInput, estimate: { ...estimate, toSynthesize: 0 } })).toBe(
      'nothing',
    )
    expect(voiceButtonBlock({ ...baseInput, estimate: null })).toBe('no-estimate')
    expect(voiceButtonBlock({ ...baseInput, estimate, running: true })).toBe('running')
    expect(voiceButtonBlock({ ...baseInput, estimate })).toBeNull()
  })

  it('跳过数要算上范围里已有 ready 的成品（估算接口不算它们）', () => {
    const rows: MatrixRowLike[] = [
      {
        poiId: 'poi-1',
        spaceId: 'space-1',
        cells: {
          'zh-Hans': { text: { id: 't1' }, audio: { status: 'ready' } },
          ja: { text: { id: 't2' }, audio: { status: 'stale' } },
        },
      },
      {
        poiId: 'poi-2',
        spaceId: 'space-1',
        cells: {
          'zh-Hans': { text: { id: 't3' }, audio: { status: 'locked' } },
        },
      },
      {
        poiId: 'poi-3',
        spaceId: 'space-2',
        cells: {
          'zh-Hans': { text: { id: 't4' }, audio: { status: 'ready' } },
        },
      },
    ]
    expect(
      alreadyReadyCount(rows, {
        ...base,
        scope: 'selected',
        poiIds: ['poi-1', 'poi-2'],
        langs: ['zh-Hans'],
      }),
    ).toBe(2)
    expect(
      alreadyReadyCount(rows, {
        ...base,
        scope: 'space',
        spaceId: 'space-1',
        langs: ['zh-Hans'],
      }),
    ).toBe(2)
    expect(alreadyReadyCount(rows, { ...base, scope: 'project', langs: ['zh-Hans', 'ja'] })).toBe(3)
  })

  it('语音服务没开：provider 为空，按钮呈不可用形状', () => {
    expect(isUnconfigured({ ...estimate, provider: null })).toBe(true)
    expect(
      voiceButtonBlock({
        estimate: { ...estimate, provider: null },
        unconfigured: true,
        running: false,
      }),
    ).toBe('unconfigured')
    expect(isUnconfigured(estimate)).toBe(false)
  })
})

describe('0 条时说清缺稿原因', () => {
  const estimate = {
    items: 15,
    toSynthesize: 12,
    skipped: 3,
    chars: 900,
    provider: 'edge-readaloud',
  }
  const rows: MatrixRowLike[] = [
    {
      poiId: 'poi-1',
      spaceId: 'space-1',
      name: '韶山烈士陵园',
      placed: true,
      cells: {
        'zh-Hans': { text: { id: 't1' }, audio: { status: 'ready' } },
      },
    },
    {
      poiId: 'poi-2',
      spaceId: 'space-1',
      name: '毛泽东同志故居',
      placed: true,
      cells: {
        'zh-Hans': { text: { id: 't2' }, audio: { status: 'missing' } },
        en: { text: { id: 't3' }, audio: { status: 'missing' } },
      },
    },
    {
      poiId: 'poi-3',
      spaceId: 'space-2',
      name: '滴水洞',
      placed: false,
      cells: {
        'zh-Hans': { text: { id: 't4' }, audio: { status: 'missing' } },
      },
    },
  ]

  it('按语种列出缺稿点位，只算当前范围', () => {
    const project = { ...base, langs: ['en' as const] }
    expect(
      missingTextGroups(rows, project).map((g) => [g.lang, g.pois.map((p) => p.poiId)]),
    ).toEqual([['en', ['poi-1', 'poi-3']]])
    expect(
      missingTextGroups(rows, { ...project, scope: 'space', spaceId: 'space-1' })[0]?.pois.map(
        (p) => p.poiId,
      ),
    ).toEqual(['poi-1'])
    expect(
      missingTextGroups(rows, {
        ...project,
        scope: 'selected',
        poiIds: ['poi-2', 'poi-3'],
      })[0]?.pois.map((p) => p.poiId),
    ).toEqual(['poi-3'])
  })

  it('多个语种各成一组，全有稿的语种不出现', () => {
    const groups = missingTextGroups(rows, { ...base, langs: ['zh-Hans', 'en', 'ja'] })
    expect(groups.map((g) => g.lang)).toEqual(['en', 'ja'])
    expect(groups[0]?.pois.map((p) => p.name)).toEqual(['韶山烈士陵园', '滴水洞'])
  })

  it('已有语音只报一次，估算跳过数与内容表取大', () => {
    expect(existingVoiceCount({ ...estimate, skipped: 3 }, 0)).toBe(3)
    expect(existingVoiceCount({ ...estimate, skipped: 2 }, 5)).toBe(5)
    expect(existingVoiceCount(null, 4)).toBe(4)
    expect(existingVoiceCount(null, 0)).toBe(0)
  })
})

describe('进度与批次动作', () => {
  const job = (patch: Partial<TtsJob> = {}): TtsJob => ({
    id: 'job-1',
    projectId: 'project-1',
    provider: 'edge-readaloud',
    status: 'running',
    total: 20,
    done: 8,
    skipped: 5,
    failed: 2,
    charsEstimated: 1200,
    charsBilled: 300,
    createdAt: '2026-11-15T02:00:00.000Z',
    finishedAt: null,
    cancelledAt: null,
    lastRetriedAt: null,
    cancellable: true,
    retryable: true,
    failures: [],
    byLang: [],
    poiIds: null,
    ...patch,
  })

  it('完成 = 合成 + 跳过 + 失败，进度按总数算', () => {
    expect(jobNumbers(job())).toEqual({
      done: 8,
      skipped: 5,
      failed: 2,
      total: 20,
      finished: 15,
      progress: 0.75,
    })
    expect(jobNumbers(job({ total: 0 })).progress).toBe(0)
  })

  it('取消 / 重试只看服务端给的 cancellable / retryable', () => {
    expect(jobActions(job())).toEqual({ canCancel: true, canRetry: true })
    expect(jobActions(job({ cancellable: false, retryable: false }))).toEqual({
      canCancel: false,
      canRetry: false,
    })
    expect(jobActions(null)).toEqual({ canCancel: false, canRetry: false })
  })

  it('状态人话', () => {
    expect(jobStatusLabel(job({ status: 'running' }))).toBe('正在生成')
    expect(jobStatusLabel(job({ status: 'cancelled' }))).toBe('已取消没开始的条目')
    expect(jobStatusLabel(job({ status: 'done' }))).toBe('生成完成')
  })

  it('失败明细换成点位名，拿不到名字时不露出内部 id', () => {
    const failures = [
      { poiTextId: 'text-1', format: 'mp3' as const, errorKey: 'TTS_RATE_LIMITED' },
      { poiTextId: 'text-2', format: 'opus' as const, errorKey: null },
    ]
    expect(
      failureRows(job({ failures }), (id) => (id === 'text-1' ? '韶山烈士陵园 · 中文' : null)),
    ).toEqual([
      { key: 'text-1-mp3-0', label: '韶山烈士陵园 · 中文', format: 'MP3' },
      { key: 'text-2-opus-1', label: '第 2 条', format: 'OPUS' },
    ])
    expect(failureRows(null, () => null)).toEqual([])
  })

  it('语种勾选可开可关', () => {
    expect(toggleLang(['zh-Hans'], 'ja')).toEqual(['zh-Hans', 'ja'])
    expect(toggleLang(['zh-Hans', 'ja'], 'zh-Hans')).toEqual(['ja'])
  })
})
