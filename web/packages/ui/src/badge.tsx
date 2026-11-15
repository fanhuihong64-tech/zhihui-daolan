import { CircleAlert, CircleCheck, CircleMinus, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from './lib/cx.ts'
import { icon } from './lib/styles.ts'

export type BadgeTone = 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger'

/** 状态徽标走组件层 badge.*（成功石绿、警告藤黄、危险胭脂、信息石青）；accent 只给"当前""已选"这类朱砂语义 */
const toneClass: Record<BadgeTone, string> = {
  neutral: 'bg-(--zj-badge-neutral-bg) text-(--zj-badge-neutral-fg)',
  accent: 'bg-accent-subtle text-accent-primary',
  info: 'bg-(--zj-badge-info-bg) text-(--zj-badge-info-fg)',
  success: 'bg-(--zj-badge-success-bg) text-(--zj-badge-success-fg)',
  warning: 'bg-(--zj-badge-warning-bg) text-(--zj-badge-warning-fg)',
  danger: 'bg-(--zj-badge-danger-bg) text-(--zj-badge-danger-fg)',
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
  /**
   * 字号档（T3 返工三）：默认 small。cx 是纯拼接不做冲突合并，调用方
   * 不能靠 className 再叠一个字号类去覆盖——那种写法两种字号同时在场、
   * 谁生效看样式表顺序（设备页页头实测被压回 13px）。要正文字号显式传 body。
   */
  size?: 'small' | 'body'
  className?: string
}

/** 设备/任务状态：图标 + 文字，永远不只靠颜色 */
export function Status({ kind, label, size = 'small', className }: StatusProps) {
  const m = statusMeta[kind]
  return (
    <span
      data-status={kind}
      className={cx(
        'inline-flex items-center gap-1 whitespace-nowrap',
        size === 'body' ? 'text-body' : 'text-small',
        m.tone,
        className,
      )}
    >
      {m.icon}
      <span>{label ?? m.label}</span>
    </span>
  )
}

/* ---------- 标签 ---------- */

export type TagColor =
  | 'cinnabar'
  | 'ochre'
  | 'gamboge'
  | 'malachite'
  | 'azurite'
  | 'sky'
  | 'rouge'
  | 'ink'

/** 标签 8 色的中文名（矿物颜料），给色板与无障碍说明用 */
export const TAG_COLORS: readonly { value: TagColor; label: string }[] = [
  { value: 'cinnabar', label: '朱砂' },
  { value: 'ochre', label: '赭石' },
  { value: 'gamboge', label: '藤黄' },
  { value: 'malachite', label: '石绿' },
  { value: 'azurite', label: '石青' },
  { value: 'sky', label: '天青' },
  { value: 'rouge', label: '胭脂' },
  { value: 'ink', label: '墨' },
]

// 类名要写全，Tailwind 才扫得到
const tagClass: Record<TagColor, { box: string; dot: string }> = {
  cinnabar: {
    box: 'bg-(--zj-tag-chip-cinnabar-bg) text-(--zj-tag-chip-cinnabar-fg)',
    dot: 'bg-(--zj-tag-chip-cinnabar-dot)',
  },
  ochre: {
    box: 'bg-(--zj-tag-chip-ochre-bg) text-(--zj-tag-chip-ochre-fg)',
    dot: 'bg-(--zj-tag-chip-ochre-dot)',
  },
  gamboge: {
    box: 'bg-(--zj-tag-chip-gamboge-bg) text-(--zj-tag-chip-gamboge-fg)',
    dot: 'bg-(--zj-tag-chip-gamboge-dot)',
  },
  malachite: {
    box: 'bg-(--zj-tag-chip-malachite-bg) text-(--zj-tag-chip-malachite-fg)',
    dot: 'bg-(--zj-tag-chip-malachite-dot)',
  },
  azurite: {
    box: 'bg-(--zj-tag-chip-azurite-bg) text-(--zj-tag-chip-azurite-fg)',
    dot: 'bg-(--zj-tag-chip-azurite-dot)',
  },
  sky: {
    box: 'bg-(--zj-tag-chip-sky-bg) text-(--zj-tag-chip-sky-fg)',
    dot: 'bg-(--zj-tag-chip-sky-dot)',
  },
  rouge: {
    box: 'bg-(--zj-tag-chip-rouge-bg) text-(--zj-tag-chip-rouge-fg)',
    dot: 'bg-(--zj-tag-chip-rouge-dot)',
  },
  ink: {
    box: 'bg-(--zj-tag-chip-ink-bg) text-(--zj-tag-chip-ink-fg)',
    dot: 'bg-(--zj-tag-chip-ink-dot)',
  },
}

export interface TagProps {
  color?: TagColor
  children: ReactNode
  className?: string
}

/** 标签（项目、类别、分组）：色点 + 浅底同色加深字。颜色只帮助区分，意思由文字承担 */
export function Tag({ color = 'ink', children, className }: TagProps) {
  const c = tagClass[color]
  return (
    <span
      data-tag={color}
      className={cx(
        'inline-flex h-6 items-center gap-1 rounded-tag px-2 text-caption font-medium whitespace-nowrap',
        c.box,
        className,
      )}
    >
      <span aria-hidden className={cx('size-2 shrink-0 rounded-round', c.dot)} />
      {children}
    </span>
  )
}

/* ---------- 提示条 ---------- */

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger'

const noticeMeta: Record<NoticeTone, { box: string; icon: ReactNode }> = {
  info: {
    box: 'bg-status-info-subtle [&>svg]:text-status-info',
    icon: <Info {...icon} aria-hidden />,
  },
  success: {
    box: 'bg-status-success-subtle [&>svg]:text-status-success',
    icon: <CircleCheck {...icon} aria-hidden />,
  },
  warning: {
    box: 'bg-status-warning-subtle [&>svg]:text-status-warning',
    icon: <TriangleAlert {...icon} aria-hidden />,
  },
  danger: {
    box: 'bg-status-danger-subtle [&>svg]:text-status-danger',
    icon: <CircleAlert {...icon} aria-hidden />,
  },
}

export interface NoticeProps {
  tone?: NoticeTone
  /** 一句话说明；需要时第二行放下一步 */
  children: ReactNode
  /** 右侧的操作（按钮或链接） */
  action?: ReactNode
  className?: string
}

/**
 * 页内提示条：浅色状态底 + 同色图标 + 主文字（不用彩色字铺满一段，读起来累）。
 * 危险与警告用 role="alert"，其余 role="status"。
 */
export function Notice({ tone = 'info', children, action, className }: NoticeProps) {
  const m = noticeMeta[tone]
  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      data-tone={tone}
      className={cx(
        'flex items-start gap-2 rounded-control px-3 py-2 text-small text-text-primary [&>svg]:h-(--zj-type-small-line-height) [&>svg]:shrink-0',
        m.box,
        className,
      )}
    >
      {m.icon}
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}
