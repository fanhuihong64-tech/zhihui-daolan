import { Link } from '@tanstack/react-router'
import { cx } from '@zhijing/ui'
import type { ReactNode } from 'react'

/** 平台页之间跳转（不带项目参数） */
export function PlatformLink({
  to,
  children,
  className,
}: {
  to:
    | '/platform'
    | '/platform/customers'
    | '/platform/devices'
    | '/platform/device-types'
    | '/platform/templates'
    | '/platform/system'
  children: ReactNode
  className?: string
}) {
  return (
    <Link
      to={to}
      className={cx(
        'text-small text-text-secondary underline-offset-4 hover:text-text-primary hover:underline',
        className,
      )}
    >
      {children}
    </Link>
  )
}

/** 指标格：标签、数字（等宽）、单位、说明。关键数字（离线告警等）可用朱砂强调。 */
export function Metric({
  label,
  value,
  unit,
  note,
  emphasis = false,
}: {
  label: string
  value: ReactNode
  unit?: ReactNode
  note?: ReactNode
  emphasis?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 p-4 tablet:p-6">
      <p className="text-small text-text-secondary">{label}</p>
      <p className="flex items-baseline gap-1 font-mono tabular-nums">
        <span
          className={cx(
            'text-headline tablet:text-display',
            emphasis ? 'text-accent-primary' : 'text-text-primary',
          )}
        >
          {value}
        </span>
        {unit && <span className="text-body text-text-muted">{unit}</span>}
      </p>
      {note && <p className="text-small text-text-muted tablet:truncate">{note}</p>}
    </div>
  )
}

/** 卡片容器：标题行 + 内容 */
export function Panel({
  title,
  meta,
  action,
  children,
  className,
}: {
  title: string
  meta?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label={title}
      className={cx(
        'flex min-w-0 flex-col rounded-card border border-line-hairline bg-surface-card',
        className,
      )}
    >
      <header className="flex min-h-12 shrink-0 items-center justify-between gap-3 px-4 pt-1 tablet:px-6">
        <h2 className="flex min-w-0 items-baseline gap-2 text-body-large font-medium text-text-primary">
          {title}
          {meta !== undefined && (
            <span className="text-small font-regular text-text-muted">{meta}</span>
          )}
        </h2>
        {action}
      </header>
      {children}
    </section>
  )
}

/** 一行「名称 — 值」 */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-(--zj-control-lg) items-center justify-between gap-4 border-t border-line-hairline px-4 py-2 tablet:px-6">
      <span className="shrink-0 text-small text-text-secondary">{label}</span>
      <span className="min-w-0 text-right text-body text-text-primary">{children}</span>
    </div>
  )
}

/** 屏幕规格的人话：55 英寸 · 1080×1920 · 竖屏 */
export function screenText(
  screen: { widthPx: number; heightPx: number; diagonalInches: number | null },
  orientation?: 'portrait' | 'landscape' | 'auto',
): string {
  const parts = [
    screen.diagonalInches ? `${screen.diagonalInches} 英寸` : null,
    `${screen.widthPx}×${screen.heightPx}`,
    orientation === 'portrait' ? '竖屏' : orientation === 'landscape' ? '横屏' : null,
  ]
  return parts.filter(Boolean).join(' · ')
}
