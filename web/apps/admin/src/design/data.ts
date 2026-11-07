/**
 * 预览页用的示例数据：中文导览行业的合理场景，名称一律用中性的「示例…」，不编造真实地名与机构。
 * 全部确定性生成，不用随机数，保证视觉回归截图稳定。
 * 文案只用字体子集里的字（test/charset.test.ts 会检查）。
 */
import type { StatusKind } from '@zhijing/ui'

export interface Device {
  id: string
  spot: string
  project: string
  code: string
  status: StatusKind
  lastSeen: string
  version: string
}

const SPOTS = [
  ['示例交通枢纽', 'B2-东出口'],
  ['示例交通枢纽', 'B2-西出口'],
  ['示例交通枢纽', 'B1-换乘大厅'],
  ['示例交通枢纽', '北广场入口'],
  ['示例交通枢纽', '出站通道 3 号'],
  ['示例景区', '东门游客中心'],
  ['示例景区', '环湖步道 2 公里处'],
  ['示例景区', '码头售票处'],
  ['示例景区', '湖畔观景台'],
  ['示例展馆', '一层序厅'],
  ['示例展馆', '二层临展厅'],
  ['示例展馆', '东侧服务台'],
] as const

const STATUS: readonly StatusKind[] = [
  'online',
  'online',
  'online',
  'warning',
  'online',
  'online',
  'offline',
  'online',
  'online',
  'fault',
  'online',
  'online',
]

const LAST_SEEN = ['刚刚', '1 分钟前', '3 分钟前', '12 分钟前', '今天 09:12', '昨天 18:40']

// 设备码：8 位，去掉易混字符 0/O/1/I（见总纲 2.4）
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function deviceCode(i: number): string {
  let n = (i + 7) * 2654435761
  let out = ''
  for (let k = 0; k < 8; k++) {
    out += CODE_CHARS[n % CODE_CHARS.length]
    n = Math.floor(n / CODE_CHARS.length) + (k + 3) * 977
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`
}

export const devices: Device[] = Array.from({ length: 64 }, (_, i) => {
  const [project, spot] = SPOTS[i % SPOTS.length] ?? SPOTS[0]
  const round = Math.floor(i / SPOTS.length)
  const status = STATUS[i % STATUS.length] ?? 'online'
  return {
    id: `dev-${i + 1}`,
    spot: round === 0 ? spot : `${spot} · ${round + 1} 号屏`,
    project,
    code: deviceCode(i),
    status,
    lastSeen: status === 'offline' ? '昨天 18:40' : (LAST_SEEN[i % 4] ?? '刚刚'),
    version: `v${12 - (i % 3)}`,
  }
})

export const projectOptions = [
  { value: 'cd-hsr', label: '示例交通枢纽', meta: '48 台' },
  { value: 'sljq', label: '示例景区', meta: '36 台' },
  { value: 'cd-museum', label: '示例展馆', meta: '22 台' },
  { value: 'tyh', label: '示例园区', meta: '暂无设备', disabled: true },
]

export const spotOptions = [
  { value: 'b2e', label: 'B2-东出口', keywords: ['dck'], meta: '示例交通枢纽' },
  { value: 'b2w', label: 'B2-西出口', meta: '示例交通枢纽' },
  { value: 'b1', label: 'B1-换乘大厅', meta: '示例交通枢纽' },
  { value: 'demo-east', label: '东门游客中心', meta: '示例景区' },
  { value: 'demo-dock', label: '码头售票处', meta: '示例景区' },
  { value: 'museum-hall', label: '一层序厅', meta: '示例展馆' },
]

export const people = [
  { name: '示例经理', role: '项目经理' },
  { name: '实施组员', role: '实施工程师' },
  { name: '示例编辑', role: '内容编辑' },
  { name: 'Li Na', role: '运维' },
]
