import {
  type Release,
  type Rollout,
  type RolloutTarget,
  type RolloutTargetStatus,
  SYNC_ERROR_TEXT,
} from '@zhijing/contract'

/** 版本生成阶段 → 人话 */
export const STAGE_LABEL: Record<string, string> = {
  collect: '收集内容',
  full: '打包与签名',
  delta: '生成差分包',
}

export const TARGET_STATUS_LABEL: Record<RolloutTargetStatus, string> = {
  pending: '待下发',
  queued: '已排队',
  downloading: '下载中',
  verifying: '校验中',
  waiting_idle: '等空闲切换',
  switching: '切换中',
  active: '已切换',
  failed: '失败',
  cancelled: '已取消',
  superseded: '已被接替',
}

/**
 * 下发页的统一进度口径（B3-5）：把指令与回执的细状态收成游客和运营都看得懂的四档——
 * 未轮到 / 待送达 / 已通知 / 下载中 / 待切换 / 已应用。失败与取消照旧单列。
 */
export type TargetStage =
  | 'pending'
  | 'delivering'
  | 'notified'
  | 'downloading'
  | 'waiting'
  | 'active'
  | 'failed'
  | 'cancelled'

export const TARGET_STAGE_LABEL: Record<TargetStage, string> = {
  pending: '未轮到',
  delivering: '待送达',
  notified: '已通知',
  downloading: '下载中',
  waiting: '待切换',
  active: '已应用',
  failed: '失败',
  cancelled: '已取消',
}

export function targetStage(
  t: Pick<RolloutTarget, 'status' | 'deliveredAt' | 'notifiedAt' | 'noticeShownAt'>,
): TargetStage {
  switch (t.status) {
    case 'pending':
      return 'pending'
    case 'queued':
      return t.deliveredAt || t.notifiedAt || t.noticeShownAt ? 'notified' : 'delivering'
    case 'downloading':
    case 'verifying':
      return 'downloading'
    case 'waiting_idle':
    case 'switching':
      return 'waiting'
    case 'active':
      return 'active'
    case 'failed':
      return 'failed'
    default:
      return 'cancelled'
  }
}

/** 「已通知」的解释：离线设备上线后才会送达，别让人以为点了没反应 */
export function stageHint(t: RolloutTarget): string | null {
  const stage = targetStage(t)
  if (stage === 'delivering' && !t.online) return '设备离线，上线后送达'
  if (stage === 'notified' && t.noticeShownAt) return '终端已显示更新提示'
  return null
}

export const ROLLOUT_STATUS_LABEL: Record<Rollout['status'], string> = {
  scheduled: '等待开始',
  running: '进行中',
  paused: '已暂停',
  completed: '已完成',
  cancelled: '已取消',
}

export const VIA_LABEL = { delta: '差分', full: '完整包', none: '本地切换' } as const

const kb = 1024
const mb = kb * 1024
/** 21.6 KB · 3.4 MB · 1.2 GB */
export function formatBytes(n: number): string {
  if (n < kb) return `${n} B`
  if (n < mb) return `${(n / kb).toFixed(n < 10 * kb ? 1 : 0)} KB`
  if (n < 1024 * mb) return `${(n / mb).toFixed(n < 10 * mb ? 1 : 0)} MB`
  return `${(n / (1024 * mb)).toFixed(1)} GB`
}

/** 回执错误 → 原因与下一步；终端带的原话放在后面 */
export function failureText(t: Pick<RolloutTarget, 'errorCode' | 'errorMessage'>): string {
  const known = t.errorCode ? SYNC_ERROR_TEXT[t.errorCode] : undefined
  if (known) return known
  return t.errorMessage ?? '终端没有给出原因'
}

export function strategyText(r: Rollout): string {
  const sw = r.switchWhen === 'idle' ? '，等空闲时切换' : ''
  if (r.strategy === 'staged' && r.batchPercent)
    return `分 ${r.batches} 批（每批约 ${r.batchPercent}%，失败超过 ${r.failureThreshold}% 自动暂停）${sw}`
  if (r.strategy === 'scheduled' && r.scheduledAt) return `定时开始${sw}`
  return `立即${sw}`
}

/** 版本里「当前在用」的那个：有设备在跑的版本里序号最大的；都没有时为 undefined */
export function currentRelease(releases: readonly Release[]): Release | undefined {
  return releases.filter((r) => r.activeDevices > 0).sort((a, b) => b.seq - a.seq)[0]
}
