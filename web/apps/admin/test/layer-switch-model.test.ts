import { describe, expect, it } from 'vitest'
import { projectChoices } from '../src/shell/layer-switch-model.ts'

const make = (n: number, prefix = '项目') =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `${prefix}${i + 1}` }))

describe('项目切换器的项目来源', () => {
  it('8 个以内不显示搜索槽', () => {
    expect(projectChoices(make(8), make(8), '').searchable).toBe(false)
    expect(projectChoices(make(9), make(9), '').searchable).toBe(true)
  })

  it('没有搜索时只列 access.projects（已过滤、已排序）', () => {
    const primary = [
      { id: 'a', name: '甲' },
      { id: 'b', name: '乙' },
    ]
    expect(projectChoices(primary, [], '').items).toEqual(primary)
  })

  it('搜索时用 GET /v1/projects 的全量补齐前 200 之外的项目，且不重复', () => {
    const primary = make(3)
    const full = [...make(3), { id: 'p99', name: '韶山烈士陵园' }]
    const { items } = projectChoices(primary, full, '韶山')
    expect(items).toEqual([{ id: 'p99', name: '韶山烈士陵园' }])
  })

  it('搜索不区分大小写，按名称包含匹配', () => {
    const { items } = projectChoices([{ id: 'a', name: 'B3-5 通知验收园区' }], [], 'b3-5')
    expect(items).toHaveLength(1)
  })

  it('搜不到时返回空列表（界面给一句「没有匹配的项目」）', () => {
    expect(projectChoices(make(3), [], '不存在').items).toEqual([])
  })
})
