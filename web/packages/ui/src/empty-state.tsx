import type { ReactNode } from 'react'
import { cx } from './lib/cx.ts'

export interface EmptyStateProps {
  /** lucide 图标（18px） */
  icon?: ReactNode
  title: string
  /** 一句话说明这里会出现什么、为什么现在是空的 */
  description?: ReactNode
  /** 下一步：主操作按钮 */
  action?: ReactNode
  /** 次要操作：文字链或次按钮 */
  secondaryAction?: ReactNode
  className?: string
}

/** 空状态：说明 + 下一步。不放插画、不写口号 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cx(
        'flex flex-col items-start gap-4 rounded-card border border-dashed border-line-strong p-6',
        className,
      )}
    >
      {icon && (
        <span className="flex size-8 items-center justify-center rounded-control bg-surface-raised text-text-secondary">
          {icon}
        </span>
      )}
      <div className="flex max-w-(--zj-layout-dialog) flex-col gap-1">
        <h3 className="text-body-large font-medium text-text-primary">{title}</h3>
        {description && <p className="text-balance text-body text-text-secondary">{description}</p>}
      </div>
      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  )
}
