import { CircleAlert, CircleCheck, CircleMinus, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from './lib/cx.ts'
import { icon } from './lib/styles.ts'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const toneClass: Record<BadgeTone, string> = {
  neutral: 'bg-surface-raised text-text-secondary',
  accent: 'bg-accent-subtle text-accent-primary',
  success: 'bg-status-success-subtle text-status-success',
  warning: 'bg-status-warning-subtle text-status-warning',
  danger: 'bg-status-danger-subtle text-status-danger',
}

export interface BadgeProps {
  tone?: BadgeTone
  children: ReactNode
  className?: string
}

/** 徽标：浅底同色字，圆角 6；只放短词（版本、类型、计数） */
export function Badge({ tone = 'neutral', children, className }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex h-6 items-center gap-1 rounded-tag px-2 text-caption font-medium whitespace-nowrap',
        toneClass[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export type StatusKind = 'online' | 'offline' | 'warning' | 'fault'

const statusMeta: Record<StatusKind, { label: string; tone: string; icon: ReactNode }> = {
  online: {
    label: '在线',
    tone: 'text-status-success',
    icon: <CircleCheck {...icon} aria-hidden />,
  },
  offline: {
    label: '离线',
    tone: 'text-text-muted',
    icon: <CircleMinus {...icon} aria-hidden />,
  },
  warning: {
    label: '告警',
    tone: 'text-status-warning',
    icon: <TriangleAlert {...icon} aria-hidden />,
  },
  fault: {
    label: '故障',
    tone: 'text-status-danger',
    icon: <CircleAlert {...icon} aria-hidden />,
  },
}

export interface StatusProps {
  kind: StatusKind
  /** 覆盖默认文字（如"离线 3 小时"） */
  label?: ReactNode
  className?: string
}

/** 设备/任务状态：图标 + 文字，永远不只靠颜色 */
export function Status({ kind, label, className }: StatusProps) {
  const m = statusMeta[kind]
  return (
    <span
      data-status={kind}
      className={cx(
        'inline-flex items-center gap-1 text-small whitespace-nowrap',
        m.tone,
        className,
      )}
    >
      {m.icon}
      <span>{label ?? m.label}</span>
    </span>
  )
}
