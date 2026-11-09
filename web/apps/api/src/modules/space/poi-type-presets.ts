import { poiTypes, type Transaction } from '@zhijing/db'

/**
 * 预置常用类型（点位简化 A4）：新建项目时种下，管理员可改可删；
 * 图标用内置线性图标位，名称关键词与 core 的猜类型规则对得上。
 */
export const PRESET_POI_TYPES: readonly { name: string; iconKey: string }[] = [
  { name: '景点', iconKey: 'ic_poi_scenic' },
  { name: '展馆', iconKey: 'ic_poi_exhibition' },
  { name: '纪念馆', iconKey: 'ic_poi_memorial' },
  { name: '游客中心', iconKey: 'ic_poi_visitor_center' },
  { name: '售票处', iconKey: 'ic_poi_ticket' },
  { name: '卫生间', iconKey: 'ic_poi_toilet' },
  { name: '停车场', iconKey: 'ic_poi_parking' },
  { name: '出入口', iconKey: 'ic_poi_entrance' },
  { name: '餐饮', iconKey: 'ic_poi_food' },
  { name: '购物', iconKey: 'ic_poi_shop' },
  { name: '医务室', iconKey: 'ic_poi_medical' },
  { name: '休息区', iconKey: 'ic_poi_rest' },
  { name: '观景台', iconKey: 'ic_poi_viewpoint' },
]

/** 在建项目的同一事务里种预置类型（sort 按清单顺序） */
export async function seedPresetPoiTypes(
  tx: Transaction,
  tenantId: string,
  projectId: string,
): Promise<void> {
  await tx.insert(poiTypes).values(
    PRESET_POI_TYPES.map((t, i) => ({
      tenantId,
      projectId,
      name: { zh: t.name },
      iconKey: t.iconKey,
      sort: (i + 1) * 10,
    })),
  )
}
