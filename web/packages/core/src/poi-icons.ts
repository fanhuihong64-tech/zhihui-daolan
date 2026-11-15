/**
 * 点位图标的同义词与分类分组（规则版，不依赖模型）：
 * - inferIconKey：没选图标的点位按名称猜图标（「北门停车场」→ 停车）；后台「按名称自动配图标」与内容包共用，
 *   这样后台分类计数与终端分类按钮上的点位数一致；
 * - matchIconFile：批量导入图标时按文件名匹配到图标位（「厕所.svg」「wc.png」→ 厕所）；
 * - POI_CATEGORY_GROUPS：终端首页 6 个分类各收哪些图标（与 @zhijing/pack 的 DEFAULT_CATEGORIES 同一组，有测试守着）。
 * 键与契约的 POI_ICON_KEYS 相同；这里用字符串，免得 core 依赖 contract。
 */

export interface IconWords {
  /** 后台显示的名称 */
  label: string
  /** 名称里出现就算这个图标（越靠前越具体）；中英文、拼音缩写、常见文件名都放这里 */
  words: readonly string[]
}

/** 顺序有意义：具体的放前面（无障碍厕所在厕所前，纪念馆在展馆前） */
export const POI_ICON_WORDS: Readonly<Record<string, IconWords>> = {
  ic_poi_toilet_accessible: {
    label: '无障碍厕所',
    words: [
      '无障碍厕所',
      '无障碍卫生间',
      '第三卫生间',
      '家庭卫生间',
      'accessible toilet',
      'accessible_toilet',
      'toilet_accessible',
    ],
  },
  ic_poi_nursery: { label: '母婴', words: ['母婴', '哺乳', '育婴', 'nursery', 'baby', 'mother'] },
  ic_poi_toilet: {
    label: '厕所',
    words: [
      '厕所',
      '卫生间',
      '洗手间',
      '公厕',
      '茅房',
      'toilet',
      'restroom',
      'wc',
      'washroom',
      'lavatory',
      'cesuo',
      'wsj',
    ],
  },
  ic_poi_accessible: { label: '无障碍通道', words: ['无障碍', '轮椅', 'accessible', 'wheelchair'] },
  ic_poi_parking: {
    label: '停车',
    words: ['停车', '车场', 'parking', 'car park', 'carpark', 'tcc'],
  },
  ic_poi_charging: { label: '充电', words: ['充电', 'charging', 'charger', 'ev'] },
  ic_poi_bus: {
    label: '公交',
    words: [
      '公交',
      '巴士',
      '车站',
      '站台',
      '班车',
      '观光车',
      '摆渡车',
      'bus',
      'shuttle',
      'station',
    ],
  },
  ic_poi_ticket: { label: '售票', words: ['售票', '票务', '检票', '取票', 'ticket', 'tickets'] },
  ic_poi_visitor_center: {
    label: '游客中心',
    words: [
      '游客中心',
      '游客服务',
      '服务中心',
      '接待中心',
      'visitor center',
      'visitor centre',
      'visitor',
      'service center',
    ],
  },
  ic_poi_info: {
    label: '问询',
    words: ['问询', '咨询', '服务台', '导览', 'information', 'info', 'help'],
  },
  ic_poi_medical: {
    label: '医务',
    words: [
      '医务',
      '医疗',
      '急救',
      '医院',
      '诊所',
      '卫生室',
      '药',
      'medical',
      'first aid',
      'clinic',
      'hospital',
    ],
  },
  ic_poi_entrance: {
    label: '出入口',
    words: [
      '出入口',
      '入口',
      '出口',
      '大门',
      '东门',
      '南门',
      '西门',
      '北门',
      '正门',
      '侧门',
      '闸口',
      'entrance',
      'exit',
      'gate',
    ],
  },
  ic_poi_food: {
    label: '餐饮',
    words: [
      '餐厅',
      '餐饮',
      '饭店',
      '酒楼',
      '食堂',
      '小吃',
      '美食',
      '饭',
      '餐',
      '咖啡',
      '茶馆',
      'restaurant',
      'food',
      'cafe',
      'dining',
    ],
  },
  ic_poi_shop: {
    label: '购物',
    words: [
      '商店',
      '超市',
      '购物',
      '商场',
      '纪念品',
      '小卖部',
      '商铺',
      '文创',
      'shop',
      'store',
      'souvenir',
      'market',
    ],
  },
  ic_poi_water: { label: '饮水', words: ['饮水', '直饮水', '开水', '热水', 'water', 'drinking'] },
  ic_poi_rest: {
    label: '休息',
    words: ['休息', '休憩', '凉亭', '长椅', '座椅', 'rest', 'bench', 'pavilion'],
  },
  ic_poi_memorial: {
    label: '纪念馆',
    words: [
      '纪念馆',
      '纪念园',
      '纪念堂',
      '故居',
      '旧居',
      '陵园',
      '陵',
      '铜像',
      '纪念碑',
      'memorial',
      'former residence',
      'monument',
    ],
  },
  ic_poi_exhibition: {
    label: '展馆',
    words: [
      '展馆',
      '展厅',
      '博物馆',
      '陈列馆',
      '陈列',
      '美术馆',
      '图书馆',
      '文物馆',
      'museum',
      'exhibition',
      'gallery',
      'hall',
    ],
  },
  ic_poi_viewpoint: {
    label: '观景台',
    words: ['观景', '瞭望', '眺望', '观光台', 'viewpoint', 'view', 'lookout', 'observation'],
  },
  ic_poi_photo: { label: '拍照点', words: ['拍照', '打卡', '合影', '摄影', 'photo', 'camera'] },
  ic_poi_scenic: {
    label: '景点',
    words: [
      '景点',
      '景区',
      '广场',
      '公园',
      '山',
      '峰',
      '洞',
      '湖',
      '池',
      '桥',
      '塔',
      '寺',
      '庙',
      '亭',
      '园',
      'scenic',
      'sight',
      'spot',
      'attraction',
      'park',
      'square',
    ],
  },
}

const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_\-.\s]+/g, ' ')
    .trim()

/** 名称里命中哪个图标的词（按 POI_ICON_WORDS 顺序，具体的优先）；都不命中返回 null */
export function inferIconKey(name: string): string | null {
  const n = norm(name)
  if (!n) return null
  for (const [key, w] of Object.entries(POI_ICON_WORDS)) {
    for (const word of w.words) {
      const v = norm(word)
      if (/^[a-z ]+$/.test(v)) {
        // 英文按整词：wc 不能命中 wcdma
        if (new RegExp(`(^|[^a-z])${v}([^a-z]|$)`).test(n)) return key
      } else if (n.includes(v)) return key
    }
  }
  return null
}

/** 终端与内容包里点位实际用的图标：选了就用选的，否则按名称猜，猜不到算景点 */
export function effectiveIconKey(iconKey: string | null | undefined, name: string): string {
  return iconKey ?? inferIconKey(name) ?? 'ic_poi_scenic'
}

export interface PoiTypeGuess {
  typeId: string
  /** true = 名称关键词明确命中；false = 没猜准、归到景点类，需人工确认（后台标黄） */
  certain: boolean
}

/**
 * 按点位名称猜类型（点位简化口径：只有一个类型，管理员不用先选）：
 * 先按名称推图标，再在项目类型里找——图标相同且类型名与点位名互相包含的最优先；
 * 其次图标相同的任意类型；再其次类型名出现在点位名里的。都没命中时归到景点类
 * （图标 ic_poi_scenic 或名字含「景点」），certain = false。项目里连景点类都没有时返回 null。
 */
export function guessPoiTypeByName(
  name: string,
  types: readonly { id: string; name: string; iconKey: string | null }[],
): PoiTypeGuess | null {
  if (!types.length) return null
  const n = norm(name)
  const inferred = inferIconKey(name)
  const byIcon = inferred ? types.filter((t) => t.iconKey === inferred) : []
  const named = byIcon.find((t) => n.includes(norm(t.name)) || norm(t.name).includes(n))
  if (named) return { typeId: named.id, certain: true }
  if (byIcon.length === 1) return { typeId: (byIcon[0] as { id: string }).id, certain: true }
  if (byIcon.length > 1) return { typeId: (byIcon[0] as { id: string }).id, certain: false }
  const nameHit = types.find((t) => t.name && n.includes(norm(t.name)))
  if (nameHit) return { typeId: nameHit.id, certain: true }
  const scenic =
    types.find((t) => t.iconKey === 'ic_poi_scenic') ??
    types.find((t) => norm(t.name).includes(norm('景点')))
  return scenic ? { typeId: scenic.id, certain: false } : null
}

export interface IconFileMatch {
  iconKey: string | null
  /** exact 文件名就是图标名或图标键；word 包含同义词；none 没匹配上 */
  how: 'exact' | 'word' | 'none'
}

/** 批量导入图标：按文件名（去扩展名、去路径）匹配图标位 */
export function matchIconFile(fileName: string): IconFileMatch {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.[a-z0-9]+$/i, '')
  const n = norm(base)
  for (const [key, w] of Object.entries(POI_ICON_WORDS)) {
    if (n === norm(key) || n === norm(key.replace(/^ic_poi_/, '')) || n === norm(w.label))
      return { iconKey: key, how: 'exact' }
  }
  const hit = inferIconKey(base)
  return hit ? { iconKey: hit, how: 'word' } : { iconKey: null, how: 'none' }
}

/** 终端首页分类各收哪些图标（与内容包默认分类同一组，键与顺序一致） */
export const POI_CATEGORY_GROUPS: readonly {
  key: string
  label: string
  iconKey: string
  poiIconKeys: readonly string[]
}[] = [
  {
    key: 'scenic',
    label: '景点',
    iconKey: 'ic_poi_scenic',
    poiIconKeys: ['ic_poi_scenic', 'ic_poi_viewpoint', 'ic_poi_photo'],
  },
  {
    key: 'venue',
    label: '场馆',
    iconKey: 'ic_poi_exhibition',
    poiIconKeys: ['ic_poi_exhibition', 'ic_poi_memorial'],
  },
  {
    key: 'service',
    label: '服务',
    iconKey: 'ic_poi_visitor_center',
    poiIconKeys: ['ic_poi_visitor_center', 'ic_poi_info', 'ic_poi_ticket', 'ic_poi_medical'],
  },
  {
    key: 'toilet',
    label: '厕所',
    iconKey: 'ic_poi_toilet',
    poiIconKeys: ['ic_poi_toilet', 'ic_poi_toilet_accessible', 'ic_poi_nursery'],
  },
  {
    key: 'food',
    label: '餐饮购物',
    iconKey: 'ic_poi_food',
    poiIconKeys: ['ic_poi_food', 'ic_poi_shop', 'ic_poi_water', 'ic_poi_rest', 'ic_poi_charging'],
  },
  {
    key: 'transport',
    label: '出入口交通',
    iconKey: 'ic_poi_entrance',
    poiIconKeys: ['ic_poi_entrance', 'ic_poi_parking', 'ic_poi_bus', 'ic_poi_accessible'],
  },
]

/** 一个点位落在哪个分类（与终端 GuideContent.categoryOf 同一规则：按实际图标归类） */
export function categoryOfIcon(iconKey: string): string | null {
  return POI_CATEGORY_GROUPS.find((g) => g.poiIconKeys.includes(iconKey))?.key ?? null
}

/** 各分类挂了几个点（按实际图标计；终端不显示的点位调用方先滤掉） */
export function countByCategory(pois: readonly { iconKey: string | null; name: string }[]) {
  const counts: Record<string, number> = Object.fromEntries(
    POI_CATEGORY_GROUPS.map((g) => [g.key, 0]),
  )
  for (const p of pois) {
    const key = categoryOfIcon(effectiveIconKey(p.iconKey, p.name))
    if (key) counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}
