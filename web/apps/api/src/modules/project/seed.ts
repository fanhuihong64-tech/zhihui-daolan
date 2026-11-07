import type { Project } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'

/** 演示租户 ID（固定值，便于本地调试；D3 由种子数据脚本写入数据库）。 */
export const DEMO_TENANT_ID = '019a5d00-0000-7000-8000-000000000001'

const NAMES = ['常德市博物馆', '柳叶湖旅游度假区', '湘雅常德医院', '常德高铁站', '桃花源景区']

/** 生成演示项目：按创建时间递增，每个间隔一小时。 */
export function seedProjects(
  count = 25,
  tenantId = DEMO_TENANT_ID,
  start = Date.UTC(2026, 0, 1),
): Project[] {
  return Array.from({ length: count }, (_, index) => {
    const createdAt = start + index * 3_600_000
    const iso = new Date(createdAt).toISOString()
    return {
      id: uuidv7(createdAt),
      tenantId,
      name: `${NAMES[index % NAMES.length]} ${Math.floor(index / NAMES.length) + 1} 期`,
      code: `DEMO-${String(index + 1).padStart(3, '0')}`,
      timeZone: 'Asia/Shanghai',
      status: index % 7 === 0 ? 'draft' : 'active',
      createdAt: iso,
      updatedAt: iso,
      version: 0,
    }
  })
}
