import type { PoiIconKey, PoiType, TerminalCategoryKey } from '@zhijing/contract'
import { CATEGORY_META } from './model.ts'

/** 首页分类的选择项（定制里存的就是这一份：键 = 项目点位类型 ID；老项目是六个平台默认键） */
export interface CategoryChoice {
  key: string
  enabled: boolean
  name: string | null
}

/** 界面上的一行：项目分类 / 老平台分类的名称、图标与点位数 */
export interface CategoryRowView {
  key: string
  name: string
  iconKey: PoiIconKey
  count: number
  enabled: boolean
  /** true = 老平台默认分类（项目里还没有对应分类时只读展示） */
  legacy: boolean
}

/** 老平台默认分类的语义别名：同名 / 同图标 / 语义相近的项目分类都算映射上 */
const LEGACY_ALIASES: Record<TerminalCategoryKey, readonly string[]> = {
  scenic: ['景点', '景区', '风景'],
  venue: ['场馆', '展馆', '纪念馆', '博物馆'],
  service: ['服务', '游客中心', '问询', '售票', '医疗'],
  toilet: ['厕所', '卫生间', '洗手间'],
  food: ['餐饮', '购物', '商店', '餐厅'],
  transport: ['出入口', '交通', '公交', '停车'],
}

const LEGACY_ICONS: Record<TerminalCategoryKey, readonly string[]> = {
  scenic: ['ic_poi_scenic', 'ic_poi_viewpoint', 'ic_poi_photo'],
  venue: ['ic_poi_exhibition', 'ic_poi_memorial'],
  service: ['ic_poi_visitor_center', 'ic_poi_info', 'ic_poi_ticket', 'ic_poi_medical'],
  toilet: ['ic_poi_toilet', 'ic_poi_toilet_accessible', 'ic_poi_nursery'],
  food: ['ic_poi_food', 'ic_poi_shop', 'ic_poi_water', 'ic_poi_rest', 'ic_poi_charging'],
  transport: ['ic_poi_entrance', 'ic_poi_parking', 'ic_poi_bus', 'ic_poi_accessible'],
}

const LEGACY_KEYS = Object.keys(CATEGORY_META) as TerminalCategoryKey[]

const isLegacy = (key: string): key is TerminalCategoryKey =>
  (LEGACY_KEYS as string[]).includes(key)

/**
 * 把定制里的分类选择与项目当前的点位类型对齐：
 * - 项目类型按 poi_types.sort 排；
 * - 老项目的六个平台默认键按名称 / 图标 / 语义映射到项目类型，映射不到的不显示；
 * - 项目里新建、定制里还没提过的类型自动补在后面；没有点位的默认关，但列出来。
 */
export function categoryRows(
  choice: readonly CategoryChoice[],
  types: readonly PoiType[],
): CategoryRowView[] {
  if (types.length === 0) {
    // 还没有分类：保留老平台六个默认项，行为与以前一致
    return LEGACY_KEYS.map((key) => {
      const selected = choice.find((c) => c.key === key)
      return {
        key,
        name: CATEGORY_META[key]?.name ?? key,
        iconKey: (CATEGORY_META[key]?.icon ?? 'ic_poi_scenic') as PoiIconKey,
        count: 0,
        enabled: selected?.enabled ?? true,
        legacy: true,
      }
    })
  }
  const ordered = [...types].sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id))
  const byKey = new Map(ordered.map((t) => [t.id, t] as const))
  const rows: CategoryRowView[] = []
  const seen = new Set<string>()
  const used = new Set<string>()

  const rowOf = (t: PoiType, enabled: boolean): CategoryRowView => ({
    key: t.id,
    name: t.name.zh,
    iconKey: t.iconKey ?? 'ic_poi_scenic',
    count: t.poiCount,
    enabled,
    legacy: false,
  })

  for (const c of choice) {
    if (byKey.has(c.key)) {
      if (seen.has(c.key)) continue
      seen.add(c.key)
      rows.push(rowOf(byKey.get(c.key) as PoiType, c.enabled))
      continue
    }
    if (!isLegacy(c.key)) continue
    const aliases = [CATEGORY_META[c.key]?.name, ...LEGACY_ALIASES[c.key]].filter(Boolean) as string[]
    const icons = LEGACY_ICONS[c.key]
    const match = ordered.find((t) => {
      if (used.has(t.id)) return false
      if (t.iconKey && icons.includes(t.iconKey)) return true
      const name = t.name.zh.trim()
      return aliases.some((a) => name === a || name.includes(a) || a.includes(name))
    })
    if (!match) continue
    used.add(match.id)
    seen.add(match.id)
    rows.push(rowOf(match, c.enabled))
  }

  for (const t of ordered) {
    if (seen.has(t.id)) continue
    seen.add(t.id)
    rows.push(rowOf(t, t.poiCount > 0))
  }
  return rows
}

/** 界面行 → 定制里保存的选择（只存键、开关；名称与图标始终取项目分类） */
export function categoryChoices(rows: readonly CategoryRowView[]): CategoryChoice[] {
  return rows.map((r) => ({ key: r.key, enabled: r.enabled, name: null }))
}
