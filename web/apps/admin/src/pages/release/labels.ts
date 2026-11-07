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
