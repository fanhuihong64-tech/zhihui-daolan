import type { Project } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { DEMO_TENANT } from '@zhijing/db'

/** 演示租户 ID（与数据库种子数据同一个，见 @zhijing/db 的 DEMO_TENANT）。 */
export const DEMO_TENANT_ID: string = DEMO_TENANT.id

const NAMES = ['示例展馆', '示例度假区', '示例医院', '示例交通枢纽', '示例园区']

/** 内存版占位项目（仅单元测试使用）：按创建时间递增，每个间隔一小时。 */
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
      kind: 'other',
      address: null,
      center: null,
      languages: ['zh'],
      shortName: null,
      hiddenDeviceTypes: [],
      createdAt: iso,
      updatedAt: iso,
      version: 0,
    }
  })
}
