/**
 * 系统内置点位类型（点位编辑器「零学习」）：名称、图标、中/英/日/韩四种写法，和一条「按名称猜」规则。
 *
 * 用户不需要先去别处建分类：类型就是一排带图标的点选块，点一下选中。项目里还没有这个内置类型时，
 * 保存点位时用现有建类型接口建上（带图标与内置译名），旧项目不做迁移。
 * 猜类型是纯规则（关键词），不接任何 AI / 翻译服务。
 */
import type { PoiIconKey } from '@zhijing/contract'

export interface PoiTypeNames {
  zh: string
  en: string
  ja: string
  ko: string
}

export interface BuiltinPoiType {
  key: string
  name: PoiTypeNames
  iconKey: PoiIconKey
  /** 名称关键词：越具体的越靠前（纪念馆在馆之前、母婴室在卫生间之前） */
  words: readonly string[]
}

// 日文名里字体子集没有的汉字写成 \u 转义：这些是写进库的日文译名，主要给大屏用；后台的字体子集只收简体常用字（见 test/charset.test.ts）
export const BUILTIN_POI_TYPES: readonly BuiltinPoiType[] = [
  {
    key: 'scenic',
    name: { zh: '景点', en: 'Scenic Spot', ja: '\u89b3光スポット', ko: '명소' },
    iconKey: 'ic_poi_scenic',
    words: ['景点', '景区', '风景', 'scenic', 'spot'],
  },
  {
    key: 'exhibition',
    name: { zh: '展馆', en: 'Exhibition Hall', ja: '展示\u9928', ko: '전시관' },
    iconKey: 'ic_poi_exhibition',
    words: ['展馆', '展厅', '展览', '陈列', 'exhibition', 'gallery'],
  },
  {
    key: 'memorial',
    name: { zh: '纪念馆', en: 'Memorial', ja: '\u8a18念\u9928', ko: '기념관' },
    iconKey: 'ic_poi_memorial',
    words: ['纪念馆', '故居', '旧址', '纪念', 'memorial'],
  },
  {
    key: 'visitor_center',
    name: { zh: '游客中心', en: 'Visitor Center', ja: 'ビジターセンター', ko: '관광안내소' },
    iconKey: 'ic_poi_visitor_center',
    words: ['游客中心', '服务中心', '游客服务', '咨询', 'visitor center', 'information'],
  },
  {
    key: 'ticket',
    name: { zh: '售票处', en: 'Ticket Office', ja: 'チケット\u58f2り場', ko: '매표소' },
    iconKey: 'ic_poi_ticket',
    words: ['售票', '票务', '购票', '取票', 'ticket'],
  },
  {
    key: 'toilet',
    name: { zh: '卫生间', en: 'Restroom', ja: 'トイレ', ko: '화장실' },
    iconKey: 'ic_poi_toilet',
    words: ['厕所', '卫生间', '洗手间', '公厕', 'restroom', 'toilet', 'wc'],
  },
  {
    key: 'nursery',
    name: { zh: '母婴室', en: 'Nursery', ja: 'ベビールーム', ko: '수유실' },
    iconKey: 'ic_poi_nursery',
    words: ['母婴', '哺乳', '育婴', 'nursery', 'baby'],
  },
  {
    key: 'parking',
    name: { zh: '停车场', en: 'Parking', ja: '\u99d0\u8eca場', ko: '주차장' },
    iconKey: 'ic_poi_parking',
    words: ['停车场', '停车', '车库', 'parking', 'car park'],
  },
  {
    key: 'entrance',
    name: { zh: '出入口', en: 'Entrance', ja: '出入口', ko: '출입구' },
    iconKey: 'ic_poi_entrance',
    words: ['出入口', '入口', '出口', '大门', '门', 'entrance', 'exit', 'gate'],
  },
  {
    key: 'food',
    name: { zh: '餐饮', en: 'Food', ja: '\u98f2食', ko: '음식점' },
    iconKey: 'ic_poi_food',
    words: ['餐厅', '餐饮', '食堂', '咖啡', '茶室', '小吃', 'food', 'restaurant', 'cafe'],
  },
  {
    key: 'shop',
    name: { zh: '商店', en: 'Shop', ja: '\u58f2店', ko: '상점' },
    iconKey: 'ic_poi_shop',
    words: ['商店', '购物', '小卖部', '文创', 'shop', 'store'],
  },
  {
    key: 'rest',
    name: { zh: '休息区', en: 'Rest Area', ja: '休憩エリア', ko: '휴게소' },
    iconKey: 'ic_poi_rest',
    words: ['休息', '歇脚', '座椅', 'rest area', 'lounge'],
  },
  {
    key: 'medical',
    name: { zh: '医务室', en: 'First Aid', ja: '医\u52d9室', ko: '의무실' },
    iconKey: 'ic_poi_medical',
    words: ['医务', '医疗', '急救', '诊所', 'first aid', 'medical'],
  },
  {
    key: 'viewpoint',
    name: { zh: '观景台', en: 'Viewpoint', ja: '展望台', ko: '전망대' },
    iconKey: 'ic_poi_viewpoint',
    words: ['观景', '观景台', '眺望', 'viewpoint', 'observation'],
  },
  {
    key: 'station',
    name: { zh: '车站', en: 'Station', ja: '\u99c5', ko: '정류장' },
    iconKey: 'ic_poi_bus',
    words: ['车站', '公交', '巴士', '索道', '站台', 'station', 'bus stop'],
  },
  {
    key: 'pier',
    name: { zh: '码头', en: 'Pier', ja: '\u685f\u6a4b', ko: '부두' },
    iconKey: 'ic_poi_bus',
    words: ['码头', '渡口', '游船', 'pier', 'dock', 'ferry'],
  },
]

/** 全角/空白归一：去掉空白、转小写，便于关键词匹配 */
function norm(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
}

/**
 * 按名称猜内置类型：取「最靠名称末尾」的那个关键词——中文地名通常把要说的东西放在最后
 * （游客中心厕所 → 卫生间；南大门 → 出入口）。末尾相同取更长的词（纪念馆胜过馆）。
 * 猜不中返回 null（界面留空，不硬塞一个「景点」）。
 */
export function guessBuiltinType(name: string): BuiltinPoiType | null {
  const n = norm(name)
  if (!n) return null
  let best: { type: BuiltinPoiType; end: number; len: number; order: number } | null = null
  BUILTIN_POI_TYPES.forEach((type, order) => {
    for (const word of type.words) {
      const w = norm(word)
      const at = n.lastIndexOf(w)
      if (at < 0) continue
      const end = at + w.length
      const candidate = { type, end, len: w.length, order }
      if (
        !best ||
        end > best.end ||
        (end === best.end && w.length > best.len) ||
        (end === best.end && w.length === best.len && order < best.order)
      )
        best = candidate
    }
  })
  if (best) return (best as { type: BuiltinPoiType }).type
  // 「P1」「P2」这样的停车位写法
  if (/(^|[^\p{L}])p\d*($|[^\p{L}])/u.test(name))
    return BUILTIN_POI_TYPES.find((t) => t.key === 'parking') ?? null
  return null
}

/** 按中文名找内置类型（项目里已有同名类型时用它对齐图标与译名） */
export function builtinTypeByName(name: string): BuiltinPoiType | null {
  const zh = name.trim()
  return BUILTIN_POI_TYPES.find((t) => t.name.zh === zh) ?? null
}

/** 按图标找内置类型（自定义类型只选了图标时，猜它对应哪个常用类型） */
export function builtinTypeByIcon(iconKey: string | null | undefined): BuiltinPoiType | null {
  if (!iconKey) return null
  return BUILTIN_POI_TYPES.find((t) => t.iconKey === iconKey) ?? null
}
