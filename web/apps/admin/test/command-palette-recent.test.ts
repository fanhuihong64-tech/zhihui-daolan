import { beforeEach, describe, expect, it } from 'vitest'
import { clearRecent, readRecent, recordRecent } from '../src/components/command-palette/recent.ts'

describe('最近访问', () => {
  beforeEach(() => clearRecent('test-scope'))

  it('新的在前，同一个 key 只留一条', () => {
    recordRecent('test-scope', { key: 'action:overview.open', at: 1 })
    recordRecent('test-scope', { key: 'entity:poi:p1', at: 2 })
    recordRecent('test-scope', { key: 'action:overview.open', at: 3 })
    expect(readRecent('test-scope').map((x) => x.key)).toEqual([
      'action:overview.open',
      'entity:poi:p1',
    ])
  })

  it('最多留 12 条', () => {
    for (let i = 0; i < 20; i += 1)
      recordRecent('test-scope', { key: `entity:device:d${i}`, at: i })
    const list = readRecent('test-scope')
    expect(list).toHaveLength(12)
    expect(list[0]?.key).toBe('entity:device:d19')
  })

  it('没有记录时返回空', () => {
    expect(readRecent('test-scope')).toEqual([])
  })
})
