import { PERMISSIONS } from '@zhijing/contract'
import { deviceNumberAliases, type EntityRecord, type IntentContext } from '../src/index.js'

/** 夹具：演示租户的真实项目「韶山市旅游区」（只有底图），其余用中性占位名 */
export const ENTITIES: EntityRecord[] = [
  { type: 'project', id: 'p-shaoshan', name: '韶山市旅游区', aliases: ['SHAOSHAN'] },
  { type: 'project', id: 'p-demo', name: '示例景区', aliases: ['DEMO'] },
  { type: 'space', id: 's-shaoshan', name: '韶山市旅游区', projectId: 'p-shaoshan' },
  { type: 'space', id: 's-demo', name: '示例景区一层', projectId: 'p-demo' },
  // 韶山底图上印着的地名（M2 编辑器里真实创建的点位）
  { type: 'poi', id: 'poi-memory', name: '韶山红色记忆城', projectId: 'p-shaoshan' },
  { type: 'poi', id: 'poi-military', name: '韶山军博园', projectId: 'p-shaoshan' },
  { type: 'poi', id: 'poi-visitor', name: '游客中心', projectId: 'p-demo' },
  { type: 'poi', id: 'poi-south', name: '南门入口', projectId: 'p-demo' },
  { type: 'device', id: 'd-east', name: '东门导览屏', aliases: ['ZJ0001'], projectId: 'p-demo' },
  { type: 'device', id: 'd-hall', name: '大厅一体机', aliases: ['ZJ0002'], projectId: 'p-demo' },
  {
    type: 'device',
    id: 'd-03',
    name: '停车场 03',
    aliases: deviceNumberAliases('停车场 03'),
    projectId: 'p-demo',
  },
  { type: 'member', id: 'm-zhang', name: '张三' },
  { type: 'member', id: 'm-li', name: '李四' },
  { type: 'role', id: 'tenant.editor', name: '内容编辑' },
  { type: 'role', id: 'tenant.viewer', name: '只读查看' },
]

/** 2026-11-08（周日）10:00 北京时间 */
export const NOW = new Date('2026-11-08T02:00:00.000Z')

export function ctx(overrides: Partial<IntentContext> = {}): IntentContext {
  return {
    now: NOW,
    timeZone: 'Asia/Shanghai',
    permissions: new Set(PERMISSIONS),
    currentProject: { type: 'project', id: 'p-demo', name: '示例景区' },
    currentSpace: { type: 'space', id: 's-demo', name: '示例景区一层' },
    entities: ENTITIES,
    ...overrides,
  }
}
