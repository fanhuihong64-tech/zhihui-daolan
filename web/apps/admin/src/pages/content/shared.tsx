import type { ContentMatrix, PoiText } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { cx, icon } from '@zhijing/ui'
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Clock,
  Cpu,
  Lock,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { ReactNode } from 'react'

export type Cell = ContentMatrix['rows'][number]['cells'][string]

export const STATUS_META: Record<
  PoiText['status'],
  { label: string; tone: string; icon: ReactNode }
> = {
  draft: { label: '草稿', tone: 'text-text-muted', icon: <CircleDashed {...icon} aria-hidden /> },
  machine: { label: '机器译稿待审', tone: 'text-status-info', icon: <Cpu {...icon} aria-hidden /> },
  review: { label: '待审', tone: 'text-status-warning', icon: <CircleDot {...icon} aria-hidden /> },
  approved: {
    label: '已审',
    tone: 'text-status-success',
    icon: <CircleCheck {...icon} aria-hidden />,
  },
  locked: { label: '已锁定', tone: 'text-text-secondary', icon: <Lock {...icon} aria-hidden /> },
}

export const AUDIO_META: Record<
  Cell['audio']['status'],
  { label: string; tone: string; icon: ReactNode }
> = {
  ready: { label: '可播放', tone: 'text-text-secondary', icon: <Volume2 {...icon} aria-hidden /> },
  locked: {
    label: '音频已锁定',
    tone: 'text-text-secondary',
    icon: <Lock {...icon} aria-hidden />,
  },
  stale: {
    label: '稿已变，音频过期',
    tone: 'text-status-warning',
    icon: <RefreshCw {...icon} aria-hidden />,
  },
  missing: { label: '缺音频', tone: 'text-text-muted', icon: <VolumeX {...icon} aria-hidden /> },
  generating: { label: '生成中', tone: 'text-status-info', icon: <Clock {...icon} aria-hidden /> },
  failed: {
    label: '生成失败',
    tone: 'text-status-danger',
    icon: <CircleAlert {...icon} aria-hidden />,
  },
}

/** 状态：图标 + 文字，不只靠颜色 */
export function StatusLabel({
  meta,
  compact,
}: {
  meta: { label: string; tone: string; icon: ReactNode }
  compact?: boolean
}) {
  return (
    <span
      className={cx('inline-flex items-center gap-1 text-caption', meta.tone)}
      title={meta.label}
    >
      {meta.icon}
      {compact ? <span className="sr-only">{meta.label}</span> : meta.label}
    </span>
  )
}

export function langName(lang: string, displayName?: string) {
  const zh = languageLabel(lang)
  return displayName && displayName !== zh ? `${zh} · ${displayName}` : zh
}

/** 毫秒 → 「1 分 05 秒」/「42 秒」 */
export function formatDuration(ms: number | null | undefined) {
  if (ms == null) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} 秒`
  return `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒`
}

export function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-caption text-text-muted">{label}</span>
      <span className={cx('font-mono text-title tabular-nums', tone ?? 'text-text-primary')}>
        {value}
      </span>
      {hint && <span className="text-caption text-text-muted">{hint}</span>}
    </div>
  )
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}
