import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { homeNotices, type NoticeLike, selectNotices, standbyNotice } from '../src/index.js'

/**
 * 对拍向量：test/vectors/notices-v15.json，与 android/core/src/test/resources/notices-v15.json 同一份字节。
 * Kotlin NoticeSelectTest 读同一份；改规则先改这里，两端一起过才算数。
 */
const here = dirname(fileURLToPath(import.meta.url))
const VECTORS = join(here, 'vectors', 'notices-v15.json')

interface VectorCase {
  name: string
  now: string
  generatedAt: string
  notices: NoticeLike[]
  expect: {
    active: string[]
    home: string[]
    standby: string | null
    clockSkew: boolean
  }
}

const file = JSON.parse(readFileSync(VECTORS, 'utf8')) as { cases: VectorCase[] }

describe('公告终端选取规则（v1.5 对拍向量）', () => {
  it('向量用例齐全', () => {
    expect(file.cases.length).toBeGreaterThanOrEqual(8)
  })
  for (const c of file.cases) {
    it(c.name, () => {
      const selection = selectNotices(c.notices, Date.parse(c.now), Date.parse(c.generatedAt))
      expect(selection.active.map((n) => n.id)).toEqual(c.expect.active)
      expect(homeNotices(selection).map((n) => n.id)).toEqual(c.expect.home)
      expect(standbyNotice(selection)?.id ?? null).toBe(c.expect.standby)
      expect(selection.clockSkew).toBe(c.expect.clockSkew)
    })
  }

  it('不传生成时间时不做时钟守卫', () => {
    const selection = selectNotices(
      [
        {
          id: 'x',
          level: 'normal' as const,
          startsAt: '2026-11-10T00:00:00+08:00',
          endsAt: '2026-11-11T00:00:00+08:00',
        },
      ],
      Date.parse('2026-11-10T12:00:00+08:00'),
    )
    expect(selection.clockSkew).toBe(false)
    expect(selection.active).toHaveLength(1)
  })
})
