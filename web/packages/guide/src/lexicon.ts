/**
 * 导览问答关键词表（中英日韩）。终端 Kotlin 端照抄这份表（或由构建脚本导出 JSON），两边命中一致。
 *
 * - FACILITIES：设施类别 → 图标集图标（ic_poi_*，点位或点位类型上的 iconKey）与各语种的说法。
 * - CUES：句式提示词（找最近、去某地、开放时间、介绍、无障碍、转人工）。
 * 拉丁词按整词比较（normalize 后），中日韩按子串比较。
 */
import type { GuideLang } from './text.js'

export type FacilityKey =
  | 'toilet'
  | 'entrance'
  | 'ticket'
  | 'food'
  | 'parking'
  | 'medical'
  | 'info'
  | 'water'
  | 'nursery'
  | 'charging'
  | 'shop'
  | 'rest'
  | 'bus'

export interface FacilityDef {
  key: FacilityKey
  /** 属于这一类的图标（点位或点位类型的 iconKey） */
  icons: readonly string[]
  words: Readonly<Record<GuideLang, readonly string[]>>
  /** 回答里的称呼 */
  label: Readonly<Record<GuideLang, string>>
}

export const FACILITIES: readonly FacilityDef[] = [
  {
    key: 'toilet',
    icons: ['ic_poi_toilet', 'ic_poi_toilet_accessible'],
    words: {
      zh: ['厕所', '卫生间', '洗手间', '公厕', '茅房', '如厕', '上厕所'],
      en: ['toilet', 'restroom', 'bathroom', 'washroom', 'wc', 'lavatory', 'loo'],
      ja: ['トイレ', 'お手洗い', '化粧室', '便所'],
      ko: ['화장실'],
    },
    label: { zh: '厕所', en: 'restroom', ja: 'トイレ', ko: '화장실' },
  },
  {
    key: 'entrance',
    icons: ['ic_poi_entrance'],
    words: {
      zh: ['出入口', '入口', '出口', '大门', '门口'],
      en: ['entrance', 'exit', 'gate', 'way out', 'way in'],
      ja: ['入口', '出口', 'ゲート', '入り口', '出入口'],
      ko: ['입구', '출구', '정문', '출입구'],
    },
    label: { zh: '出入口', en: 'entrance', ja: '出入口', ko: '출입구' },
  },
  {
    key: 'ticket',
    icons: ['ic_poi_ticket'],
    words: {
      zh: ['售票处', '售票', '买票', '购票', '票务', '门票', '取票'],
      en: ['ticket office', 'ticket', 'box office', 'buy tickets'],
      ja: ['チケット売り場', 'チケット', '切符', '券売機', '窓口'],
      ko: ['매표소', '티켓', '표 사는'],
    },
    label: { zh: '售票处', en: 'ticket office', ja: 'チケット売り場', ko: '매표소' },
  },
  {
    key: 'food',
    icons: ['ic_poi_food'],
    words: {
      zh: ['餐厅', '吃饭', '饭店', '餐饮', '美食', '小吃', '食堂', '吃的', '吃东西', '饿了'],
      en: ['restaurant', 'food', 'eat', 'dining', 'cafe', 'snack', 'hungry', 'lunch'],
      ja: ['レストラン', '食堂', '食事', 'ご飯', 'カフェ', '食べる'],
      ko: ['식당', '음식', '레스토랑', '밥', '카페', '먹을'],
    },
    label: { zh: '餐饮', en: 'place to eat', ja: '飲食店', ko: '식당' },
  },
  {
    key: 'parking',
    icons: ['ic_poi_parking'],
    words: {
      zh: ['停车场', '停车', '车位'],
      en: ['parking', 'car park', 'park my car'],
      ja: ['駐車場', '駐車'],
      ko: ['주차장', '주차'],
    },
    label: { zh: '停车场', en: 'parking', ja: '駐車場', ko: '주차장' },
  },
  {
    key: 'medical',
    icons: ['ic_poi_medical'],
    words: {
      zh: ['医务室', '医疗点', '急救', '医生', '受伤', '买药'],
      en: ['first aid', 'medical', 'clinic', 'doctor', 'injured'],
      ja: ['救護所', '医務室', '救護', '医者'],
      ko: ['의무실', '응급', '의사', '구급'],
    },
    label: { zh: '医务室', en: 'first aid station', ja: '救護所', ko: '의무실' },
  },
  {
    key: 'info',
    icons: ['ic_poi_info', 'ic_poi_visitor_center'],
    words: {
      zh: ['游客中心', '服务中心', '咨询处', '问询处', '服务台', '游客服务'],
      en: ['visitor center', 'visitor centre', 'information desk', 'info desk', 'help desk'],
      ja: ['案内所', 'インフォメーション', 'ビジターセンター'],
      ko: ['안내소', '관광안내', '안내센터', '방문자 센터'],
    },
    label: { zh: '游客中心', en: 'visitor center', ja: '案内所', ko: '안내소' },
  },
  {
    key: 'water',
    icons: ['ic_poi_water'],
    words: {
      zh: ['饮水', '喝水', '饮水机', '开水', '直饮水', '接水'],
      en: ['drinking water', 'water fountain', 'water'],
      ja: ['給水', '水飲み', '飲み水'],
      ko: ['식수', '정수기', '음수대'],
    },
    label: { zh: '饮水点', en: 'drinking water', ja: '給水所', ko: '음수대' },
  },
  {
    key: 'nursery',
    icons: ['ic_poi_nursery'],
    words: {
      zh: ['母婴室', '母婴', '哺乳', '喂奶', '换尿布'],
      en: ['nursery', 'baby room', 'nursing room', 'baby changing'],
      ja: ['授乳室', 'ベビールーム', 'おむつ'],
      ko: ['수유실', '기저귀'],
    },
    label: { zh: '母婴室', en: 'nursing room', ja: '授乳室', ko: '수유실' },
  },
  {
    key: 'charging',
    icons: ['ic_poi_charging'],
    words: {
      zh: ['充电宝', '充电桩', '充电'],
      en: ['charging', 'charger', 'charge my phone'],
      ja: ['充電'],
      ko: ['충전'],
    },
    label: { zh: '充电点', en: 'charging point', ja: '充電スポット', ko: '충전소' },
  },
  {
    key: 'shop',
    icons: ['ic_poi_shop'],
    words: {
      zh: ['商店', '小卖部', '超市', '纪念品', '文创店', '买水'],
      en: ['shop', 'store', 'souvenir'],
      ja: ['売店', 'ショップ', 'お土産'],
      ko: ['매점', '상점', '기념품'],
    },
    label: { zh: '商店', en: 'shop', ja: '売店', ko: '매점' },
  },
  {
    key: 'rest',
    icons: ['ic_poi_rest'],
    words: {
      zh: ['休息区', '休息', '歇脚', '坐一下'],
      en: ['rest area', 'seating', 'bench', 'sit down'],
      ja: ['休憩所', '休憩', 'ベンチ'],
      ko: ['휴게소', '쉼터', '쉬는 곳'],
    },
    label: { zh: '休息区', en: 'rest area', ja: '休憩所', ko: '휴게소' },
  },
  {
    key: 'bus',
    icons: ['ic_poi_bus'],
    words: {
      zh: ['公交站', '公交', '班车', '观光车', '摆渡车'],
      en: ['bus stop', 'bus', 'shuttle'],
      ja: ['バス停', 'バス', 'シャトル'],
      ko: ['버스 정류장', '버스', '셔틀'],
    },
    label: { zh: '乘车点', en: 'bus stop', ja: 'バス乗り場', ko: '버스 정류장' },
  },
]

export type CueKey = 'nearest' | 'goto' | 'hours' | 'intro' | 'accessible' | 'human'

export const CUES: Readonly<Record<CueKey, Readonly<Record<GuideLang, readonly string[]>>>> = {
  nearest: {
    zh: ['最近', '附近', '离我近', '哪里有', '哪儿有', '哪有', '有没有', '找个', '找一下'],
    en: ['nearest', 'closest', 'nearby', 'near me', 'close by', 'is there a', 'any'],
    ja: ['一番近い', '近く', '最寄り', 'ありますか'],
    ko: ['가장 가까운', '가까운', '근처', '있나요', '있어요'],
  },
  goto: {
    zh: [
      '带我去',
      '我要去',
      '我想去',
      '怎么走',
      '怎么去',
      '怎样去',
      '去往',
      '前往',
      '导航',
      '路线',
      '在哪里',
      '在哪儿',
      '在哪',
    ],
    en: [
      'take me to',
      'go to',
      'get to',
      'how do i get',
      'how to get',
      'way to',
      'directions',
      'navigate',
      'route to',
      'where is',
      'where s',
      'where are',
      'where',
    ],
    ja: ['連れて行って', '行きたい', '行き方', 'への道', 'までの道', 'どうやって行', 'どこ'],
    ko: ['데려다', '가고 싶어', '가는 길', '어떻게 가', '가려면', '길 안내', '어디'],
  },
  hours: {
    zh: [
      '几点开',
      '几点关',
      '几点',
      '开放时间',
      '营业时间',
      '开门',
      '关门',
      '什么时候开',
      '闭馆',
      '开馆',
      '开放吗',
      '还开着',
    ],
    en: ['opening hours', 'open', 'hours', 'close', 'closing', 'what time', 'when does'],
    ja: ['何時', '営業時間', '開館', '閉館', '開いて', '開園', '閉園'],
    ko: ['몇 시', '운영시간', '영업시간', '개장', '폐장', '문 열', '문 닫'],
  },
  intro: {
    zh: [
      '介绍',
      '讲讲',
      '讲一下',
      '是什么',
      '什么是',
      '有什么好',
      '历史',
      '讲解',
      '了解',
      '简介',
      '说说',
    ],
    en: [
      'tell me about',
      'what is',
      'about',
      'history',
      'introduce',
      'introduction',
      'information about',
    ],
    ja: ['紹介', 'について', '何ですか', '歴史', '説明', '教えて'],
    ko: ['소개', '무엇', '역사', '설명', '대해', '알려'],
  },
  accessible: {
    zh: ['轮椅', '无障碍', '婴儿车', '推车', '不走台阶', '没有台阶', '不要台阶'],
    en: [
      'wheelchair',
      'accessible',
      'stroller',
      'pram',
      'step free',
      'no stairs',
      'without stairs',
    ],
    ja: ['車椅子', '車いす', 'ベビーカー', 'バリアフリー', '段差'],
    ko: ['휠체어', '유모차', '무장애', '계단 없'],
  },
  human: {
    zh: ['人工', '工作人员', '客服', '找人'],
    en: ['staff', 'human', 'real person', 'someone'],
    ja: ['スタッフ', '係員', '人と話'],
    ko: ['직원', '상담원'],
  },
}

/** 回答模板（四语种）。{x} 占位 */
export const TEMPLATES: Readonly<Record<string, Readonly<Record<GuideLang, string>>>> = {
  nearestRoute: {
    zh: '离您最近的{label}是「{name}」，约 {m} 米，步行约 {min} 分钟。',
    en: 'The nearest {label} is {name}, about {m} m away — roughly a {min}-minute walk.',
    ja: '一番近い{label}は「{name}」です。約 {m} メートル、徒歩約 {min} 分です。',
    ko: '가장 가까운 {label}은(는) 「{name}」입니다. 약 {m}m, 걸어서 약 {min}분 거리입니다.',
  },
  nearestNoScale: {
    zh: '离您最近的{label}是「{name}」，已在地图上画出路线。',
    en: 'The nearest {label} is {name}. The route is shown on the map.',
    ja: '一番近い{label}は「{name}」です。地図にルートを表示しました。',
    ko: '가장 가까운 {label}은(는) 「{name}」입니다. 지도에 경로를 표시했습니다.',
  },
  nearestNoHere: {
    zh: '地图上标出了 {n} 处{label}，最先列出的是「{name}」。',
    en: 'There are {n} {label} location(s) on the map, starting with {name}.',
    ja: '地図には{label}が {n} か所あります。最初は「{name}」です。',
    ko: '지도에 {label} {n}곳이 표시되어 있습니다. 첫 번째는 「{name}」입니다.',
  },
  noFacility: {
    zh: '这张导览图上还没有标出{label}，游客中心可以问询。',
    en: 'No {label} is marked on this map yet. Please ask at the visitor center.',
    ja: 'この案内図にはまだ{label}が載っていません。案内所でお尋ねください。',
    ko: '이 안내도에는 아직 {label}이(가) 표시되어 있지 않습니다. 안내소에 문의해 주세요.',
  },
  gotoRoute: {
    zh: '去「{name}」约 {m} 米，步行约 {min} 分钟，路线已画在地图上。',
    en: '{name} is about {m} m away, roughly a {min}-minute walk. The route is on the map.',
    ja: '「{name}」まで約 {m} メートル、徒歩約 {min} 分です。地図にルートを表示しました。',
    ko: '「{name}」까지 약 {m}m, 걸어서 약 {min}분입니다. 지도에 경로를 표시했습니다.',
  },
  gotoNoScale: {
    zh: '去「{name}」的路线已画在地图上。',
    en: 'The route to {name} is shown on the map.',
    ja: '「{name}」へのルートを地図に表示しました。',
    ko: '「{name}」까지의 경로를 지도에 표시했습니다.',
  },
  gotoNoRoute: {
    zh: '「{name}」已在地图上标出，从这里暂时没有可走的路线，可以问问工作人员。',
    en: '{name} is marked on the map, but there is no walkable route from here yet. Please ask a staff member.',
    ja: '「{name}」は地図に表示しています。ここからのルートはまだありません。係員にお尋ねください。',
    ko: '「{name}」은(는) 지도에 표시되어 있지만 여기서 가는 경로가 아직 없습니다. 직원에게 문의해 주세요.',
  },
  gotoNoHere: {
    zh: '「{name}」已在地图上标出。',
    en: '{name} is marked on the map.',
    ja: '「{name}」を地図に表示しました。',
    ko: '「{name}」을(를) 지도에 표시했습니다.',
  },
  accessibleNote: {
    zh: '已按无台阶路线规划。',
    en: 'This route avoids stairs.',
    ja: '段差のないルートです。',
    ko: '계단이 없는 경로입니다.',
  },
  accessibleNone: {
    zh: '没有找到不走台阶的路线，下面是普通路线。',
    en: 'No step-free route was found; showing the regular route.',
    ja: '段差のないルートが見つからないため、通常のルートを表示します。',
    ko: '계단 없는 경로를 찾지 못해 일반 경로를 표시합니다.',
  },
  knowledge: {
    zh: '根据资料：{snippet}',
    en: 'From our information: {snippet}',
    ja: '資料によると：{snippet}',
    ko: '자료에 따르면: {snippet}',
  },
  noKnowledge: {
    zh: '我还回答不了这个问题。',
    en: "I can't answer that yet.",
    ja: 'その質問にはまだお答えできません。',
    ko: '아직 그 질문에는 답하기 어렵습니다.',
  },
  askDesk: {
    zh: '可以到「{name}」问询，路线已画在地图上。',
    en: 'You can ask at {name}; the route is on the map.',
    ja: '「{name}」でお尋ねください。地図にルートを表示しました。',
    ko: '「{name}」에서 문의하실 수 있습니다. 지도에 경로를 표시했습니다.',
  },
  askStaff: {
    zh: '可以向现场工作人员问询。',
    en: 'Please ask a staff member nearby.',
    ja: '近くの係員にお尋ねください。',
    ko: '가까운 직원에게 문의해 주세요.',
  },
  handoff: {
    zh: '好的，正在为您转人工；也可以到「{name}」找工作人员。',
    en: "Sure — I'll get a staff member. You can also go to {name}.",
    ja: 'かしこまりました。係員におつなぎします。「{name}」でもお尋ねいただけます。',
    ko: '네, 직원을 연결해 드릴게요. 「{name}」에서도 문의하실 수 있습니다.',
  },
  handoffNoDesk: {
    zh: '好的，正在为您转人工。',
    en: "Sure — I'll get a staff member.",
    ja: 'かしこまりました。係員におつなぎします。',
    ko: '네, 직원을 연결해 드릴게요.',
  },
}

/** 「也可以这样问」示例 */
export const SUGGESTIONS: Readonly<Record<GuideLang, readonly string[]>> = {
  zh: ['最近的厕所在哪', '带我去游客中心', '售票处怎么走', '坐轮椅怎么去出口'],
  en: [
    'Where is the nearest restroom?',
    'Take me to the visitor center',
    'How do I get to the exit?',
  ],
  ja: ['一番近いトイレはどこですか', '出口への行き方', '案内所に行きたい'],
  ko: ['가장 가까운 화장실은 어디예요?', '출구 가는 길', '안내소에 가고 싶어요'],
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''))
}
