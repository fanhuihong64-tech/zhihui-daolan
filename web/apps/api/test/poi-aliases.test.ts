import { describe, expect, it } from 'vitest'
import {
  aliasesAfterRename,
  aliasesForNewPoi,
  autoPoiAliases,
  stripGenericSuffix,
} from '../src/modules/space/poi-aliases.js'

/**
 * 搜索别名自动生成（点位编辑器零学习）：全拼、首字母、去通用后缀。
 * 规则是纯函数，这里把「游客会打的几种写法」和「删掉的不回来」钉死。
 */
describe('搜索别名自动生成', () => {
  it('全拼与首字母', () => {
    const aliases = autoPoiAliases('韶山烈士陵园')
    expect(aliases).toContain('shaoshanlieshilingyuan')
    expect(aliases).toContain('sslsly')
  })

  it('去掉通用后缀：陵园 / 纪念馆 / 停车场 / 卫生间', () => {
    expect(stripGenericSuffix('韶山烈士陵园')).toBe('韶山烈士')
    expect(stripGenericSuffix('毛泽东同志纪念馆')).toBe('毛泽东同志')
    expect(stripGenericSuffix('游客中心停车场')).toBe('游客中心')
    expect(stripGenericSuffix('东门卫生间')).toBe('东门')
    expect(autoPoiAliases('韶山烈士陵园')).toContain('韶山烈士')
  })

  it('去后缀至少留两个字，短的就不截', () => {
    expect(stripGenericSuffix('陵园')).toBe('陵园')
    expect(stripGenericSuffix('公园')).toBe('公园')
  })

  it('没有汉字时不给拼音别名', () => {
    const aliases = autoPoiAliases('Visitor Centre 2')
    expect(aliases).toEqual([])
  })

  it('新建：用户填的在前，自动别名补在后面且不重复', () => {
    expect(aliasesForNewPoi(['简称一'], '韶山广场')).toEqual([
      '简称一',
      'shaoshanguangchang',
      'ssgc',
      '韶山',
      'shaoshan',
      'ss',
    ])
    expect(aliasesForNewPoi(['ssgc'], '韶山广场').filter((a) => a === 'ssgc')).toHaveLength(1)
  })

  it('改名：旧名称的自动别名换掉，手加的与删掉的都不回来', () => {
    // 用户建了「韶山烈士陵园」，随后删掉首字母 sslsly，又手加了「陵园」
    const afterDelete = aliasesForNewPoi(['陵园'], '韶山烈士陵园').filter((a) => a !== 'sslsly')
    const renamed = aliasesAfterRename(afterDelete, '韶山烈士陵园', '韶山烈士纪念塔')
    // 新名称的自动别名在
    expect(renamed).toContain('shaoshanlieshijinianta')
    // 旧名称独有的全拼不在
    expect(renamed).not.toContain('shaoshanlieshilingyuan')
    // 用户手加的「陵园」还在
    expect(renamed).toContain('陵园')
    // 用户删掉的 sslsly 没有因为再次保存而回来
    expect(renamed).not.toContain('sslsly')
  })

  it('名称没变时调用方不重算：删掉的自动别名不会被加回', () => {
    const aliases = aliasesForNewPoi([], '韶山广场').filter((a) => a !== 'ssgc')
    expect(aliases).not.toContain('ssgc')
    expect(autoPoiAliases('韶山广场')).toContain('ssgc')
  })
})
