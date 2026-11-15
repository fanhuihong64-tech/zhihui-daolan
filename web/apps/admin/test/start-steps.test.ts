import type { ProjectProgress } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  deriveNextSteps,
  nextStepOf,
  targetOfStep,
  wizardResumeStep,
  wizardTrackLabel,
  wizardTrackStatus,
} from '../src/pages/overview/start-steps.ts'

const EMPTY: ProjectProgress = {
  projectId: 'p1',
  basemaps: 0,
  pois: 0,
  poisWithIntro: 0,
  poisWithAudio: 0,
  poisMissingPhoto: 0,
  poisMissingEn: 0,
  poisTypeUnconfirmed: 0,
  slots: 0,
  devices: 0,
  lastReleaseAt: null,
  lastReleaseSeq: null,
  contentChangedAt: null,
}

const progress = (patch: Partial<ProjectProgress>): ProjectProgress => ({ ...EMPTY, ...patch })

const DONE_ALL = progress({
  basemaps: 1,
  pois: 2,
  poisWithIntro: 2,
  poisWithAudio: 2,
  slots: 1,
  devices: 1,
  lastReleaseAt: '2026-11-01T10:00:00.000Z',
  lastReleaseSeq: 1,
  contentChangedAt: '2026-10-30T10:00:00.000Z',
})

describe('项目首页「下一步」的推导', () => {
  it('空项目：亮第一件「传平面图」，其余都没做', () => {
    const steps = deriveNextSteps(EMPTY)
    expect(steps.map((s) => s.key)).toEqual([
      'basemap',
      'poi',
      'intro',
      'audio',
      'slots',
      'release',
    ])
    expect(steps.every((s) => !s.done)).toBe(true)
    expect(nextStepOf(EMPTY)?.key).toBe('basemap')
  })

  it('传了平面图：下一件是放第一个点位', () => {
    expect(nextStepOf(progress({ basemaps: 1 }))?.key).toBe('poi')
  })

  it('落了一个点位但没写介绍：下一件是写介绍', () => {
    expect(nextStepOf(progress({ basemaps: 1, pois: 1 }))?.key).toBe('intro')
  })

  it('介绍写了一半：仍是写介绍；都写了才轮到生成讲解', () => {
    expect(nextStepOf(progress({ basemaps: 1, pois: 2, poisWithIntro: 1 }))?.key).toBe('intro')
    expect(nextStepOf(progress({ basemaps: 1, pois: 2, poisWithIntro: 2 }))?.key).toBe('audio')
    expect(
      nextStepOf(progress({ basemaps: 1, pois: 2, poisWithIntro: 2, poisWithAudio: 1 }))?.key,
    ).toBe('audio')
  })

  it('内容齐了但没设备位：下一件是建设备位', () => {
    const p = progress({ basemaps: 1, pois: 1, poisWithIntro: 1, poisWithAudio: 1 })
    expect(nextStepOf(p)?.key).toBe('slots')
  })

  it('设备位有了没发布：下一件是发布第一版', () => {
    const p = progress({
      basemaps: 1,
      pois: 1,
      poisWithIntro: 1,
      poisWithAudio: 1,
      slots: 1,
    })
    const next = nextStepOf(p)
    expect(next?.key).toBe('release')
    expect(next?.title).toBe('发布第一版')
  })

  it('发布后又改过内容：发布算没做完，标题是「发布改动」', () => {
    const p = progress({ ...DONE_ALL, contentChangedAt: '2026-11-02T10:00:00.000Z' })
    const next = nextStepOf(p)
    expect(next?.key).toBe('release')
    expect(next?.title).toBe('发布改动')
  })

  it('全部做完：nextStepOf 返回 null（首页整块收起）', () => {
    expect(deriveNextSteps(DONE_ALL).every((s) => s.done)).toBe(true)
    expect(nextStepOf(DONE_ALL)).toBeNull()
  })
})

describe('每件事去做的地方', () => {
  it('向导里能做的回向导（带 project 参数）', () => {
    const p = progress({ projectId: 'p9' })
    expect(targetOfStep('basemap', p)).toEqual({
      to: '/projects/new',
      search: { project: 'p9', p: 'p9' },
    })
    expect(targetOfStep('poi', p).to).toBe('/projects/new')
    expect(targetOfStep('slots', p).to).toBe('/projects/new')
  })

  it('写介绍、生成讲解去内容页对应标签', () => {
    const p = progress({ projectId: 'p9' })
    expect(targetOfStep('intro', p)).toEqual({
      to: '/content',
      search: { p: 'p9', tab: 'import' },
    })
    expect(targetOfStep('audio', p).search).toEqual({ p: 'p9', tab: 'voice' })
  })

  it('没发布过回向导发布；发布后改过则去发布页', () => {
    const p = progress({ projectId: 'p9' })
    expect(targetOfStep('release', p).to).toBe('/projects/new')
    expect(
      targetOfStep('release', progress({ projectId: 'p9', lastReleaseAt: '2026-11-01T00:00:00Z' }))
        .to,
    ).toBe('/release')
  })
})

describe('向导轨道：正在看的那一步永远带环', () => {
  it('回退到已完成的步：带环（不是实心），读屏说清已完成且正在看', () => {
    expect(wizardTrackStatus('basemap', 'basemap', true)).toBe('current')
    expect(wizardTrackLabel('传平面图', 'current', true)).toBe('传平面图：已完成，正在看')
  })

  it('当前这步还没做完：带环，读屏只说正在看', () => {
    expect(wizardTrackStatus('poi', 'poi', false)).toBe('current')
    expect(wizardTrackLabel('放点位', 'current', false)).toBe('放点位：正在看')
  })

  it('做完但不在看：实心；没到：空心', () => {
    expect(wizardTrackStatus('slots', 'release', true)).toBe('done')
    expect(wizardTrackLabel('建设备位', 'done', true)).toBe('建设备位：已完成')
    expect(wizardTrackStatus('release', 'poi', false)).toBe('todo')
    expect(wizardTrackLabel('发布', 'todo', false)).toBe('发布：还没到')
  })

  it('全部做完仍停在发布：发布这颗是带环的「已完成，正在看」', () => {
    expect(wizardTrackStatus('release', 'release', true)).toBe('current')
    expect(wizardTrackLabel('发布', 'current', true)).toBe('发布：已完成，正在看')
  })
})

describe('向导续作：从项目进度推第一个没做完的步', () => {
  it('空项目从「传平面图」开始', () => {
    expect(wizardResumeStep(EMPTY)).toBe('basemap')
  })

  it('平面图有了从「放点位」开始', () => {
    expect(wizardResumeStep(progress({ basemaps: 1 }))).toBe('poi')
  })

  it('点位有了但没设备位：跳过介绍与讲解，直接到「建设备位」', () => {
    expect(wizardResumeStep(progress({ basemaps: 1, pois: 1 }))).toBe('slots')
  })

  it('设备位有了没发布：从「发布」开始', () => {
    expect(wizardResumeStep(progress({ basemaps: 1, pois: 1, slots: 1 }))).toBe('release')
  })

  it('全部做完也停在「发布」（再进向导就是再发一版）', () => {
    expect(wizardResumeStep(DONE_ALL)).toBe('release')
  })
})
