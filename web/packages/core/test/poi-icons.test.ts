import { describe, expect, it } from 'vitest'
import { countByCategory, effectiveIconKey, inferIconKey, matchIconFile } from '../src/index.js'

describe('inferIconKey', () => {
  it.each([
    ['北门停车场', 'ic_poi_parking'],
    ['游客服务中心', 'ic_poi_visitor_center'],
    ['第三卫生间', 'ic_poi_toilet_accessible'],
    ['3 号公厕', 'ic_poi_toilet'],
    ['母婴室', 'ic_poi_nursery'],
    ['毛泽东同志故居', 'ic_poi_memorial'],
    ['韶山广场', 'ic_poi_scenic'],
    ['售票处', 'ic_poi_ticket'],
    ['Visitor Centre', 'ic_poi_visitor_center'],
    ['WC', 'ic_poi_toilet'],
  ])('%s → %s', (name, key) => expect(inferIconKey(name)).toBe(key))

  it('英文按整词匹配', () => expect(inferIconKey('wcdma')).toBeNull())
  it('选了图标就用选的，猜不到算景点', () => {
    expect(effectiveIconKey('ic_poi_shop', '北门停车场')).toBe('ic_poi_shop')
    expect(effectiveIconKey(null, '测试文本')).toBe('ic_poi_scenic')
  })
})

describe('matchIconFile', () => {
  it.each([
    ['厕所.svg', 'ic_poi_toilet', 'exact'],
    ['icons/卫生间.png', 'ic_poi_toilet', 'word'],
    ['ic_poi_parking.svg', 'ic_poi_parking', 'exact'],
    ['parking.png', 'ic_poi_parking', 'exact'],
    ['wc-01.png', 'ic_poi_toilet', 'word'],
    ['logo.png', null, 'none'],
  ])('%s', (file, key, how) => expect(matchIconFile(file)).toEqual({ iconKey: key, how }))
})

describe('countByCategory', () => {
  it('按实际图标归类，没选图标按名称猜', () => {
    const counts = countByCategory([
      { iconKey: null, name: '北门停车场' },
      { iconKey: null, name: '韶山广场' },
      { iconKey: 'ic_poi_toilet', name: '测试文本' },
    ])
    expect(counts).toEqual({ scenic: 1, venue: 0, service: 0, toilet: 1, food: 0, transport: 1 })
  })
})
