import { poiCodeBase, uniquePoiCode } from '@zhijing/pack'
import { describe, expect, it } from 'vitest'
import { isAutoPoiCode } from '../src/modules/space/poi-editor.pg.js'

/** 编号是不是按名称自动生成的（t3g：改名时只有自动编号跟着换，人手改过的不动） */
describe('isAutoPoiCode', () => {
  it('名称首字母、可带同名去重的数字尾巴：算自动', () => {
    const base = poiCodeBase('韶山烈士陵园')
    expect(isAutoPoiCode(base, '韶山烈士陵园')).toBe(true)
    expect(isAutoPoiCode(uniquePoiCode(base, [base]), '韶山烈士陵园')).toBe(true)
    expect(isAutoPoiCode(base.toLowerCase(), '韶山烈士陵园')).toBe(true)
  })
  it('人手改过的编号：不算', () => {
    expect(isAutoPoiCode('A01', '韶山烈士陵园')).toBe(false)
    expect(isAutoPoiCode(`${poiCodeBase('韶山烈士陵园')}-X`, '韶山烈士陵园')).toBe(false)
    expect(isAutoPoiCode(poiCodeBase('毛泽东故居'), '韶山烈士陵园')).toBe(false)
  })
})
