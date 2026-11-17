import { describe, expect, it } from 'vitest'
import { fleetStats, sortForOverview } from '../../src/pages/overview/fleet-stats.ts'

const d = (
  name: string,
  status: 'online' | 'offline',
  lifecycle: 'active' | 'retired' = 'active',
) => ({
  name,
  status,
  lifecycle,
})

describe('概览设备数字与顺序（t3h）', () => {
  it('退役的不计入在线、总数、离线', () => {
    expect(
      fleetStats([
        d('a', 'online'),
        d('b', 'offline'),
        d('c', 'online', 'retired'),
        d('e', 'offline', 'retired'),
      ]),
    ).toEqual({ total: 2, online: 1, offline: 1 })
  })

  it('离线在前、在线其次、退役排最后', () => {
    const out = sortForOverview([
      d('退1', 'online', 'retired'),
      d('在', 'online'),
      d('离', 'offline'),
    ])
    expect(out.map((x) => x.name)).toEqual(['离', '在', '退1'])
  })
})
