/** 实时通道的纯策略（无浏览器依赖，便于单测）。 */

/** 断线重连：1s 起指数退避，上限 30s，带 ±20% 抖动，避免同时断线的页面一起重连 */
export function backoffMs(attempt: number, random = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** attempt)
  return Math.round(base * (0.8 + random() * 0.4))
}

/** 领域事件 → 要失效的查询（精确失效，不整页刷新） */
export function keysForEvent(type: string): (readonly unknown[])[] {
  if (type.startsWith('identity.member.')) return [['member'], ['audit']]
  if (type.startsWith('identity.role.')) return [['role'], ['member'], ['audit']]
  if (type.startsWith('project.')) return [['project']]
  // 设备：上下线、激活、健康、设备位与指令回执；列表保留旧数据刷新，不闪
  if (type.startsWith('device.command.')) return [['deviceCommand']]
  if (type === 'device.slot.updated') return [['deviceSlot']]
  if (type.startsWith('device.unit.')) return [['device'], ['deviceSlot'], ['rollout', 'get']]
  // 现场求助：弹窗（进行中列表）、求助记录与统计
  if (type.startsWith('assist.')) return [['assist']]
  // 素材：缩略图在后台生成完（B4-1），卡片自己从「正在生成」换成真图
  if (type === 'media.asset.derived') return [['media']]
  // 发布：版本生成阶段、下发每台设备的进度
  if (type === 'release.version.updated') return [['release']]
  if (type === 'release.rollout.updated') return [['rollout'], ['release', 'list']]
  return []
}
