/**
 * 终端预览里被多处共用的小件（从 terminal.tsx 抽出来，行为不变）：
 * - ic：终端设计单位下的图标尺寸；
 * - Press：带 data-hit 的可按元素（调试面板据此显示最近一次点击命中了什么）。
 */
import { cx } from '@zhijing/ui'
import type { CSSProperties, ReactNode } from 'react'

export const ic = (n: number, u: number) => ({
  size: n * u,
  strokeWidth: 1.75,
  'aria-hidden': true,
})

export function Press({
  hit,
  onClick,
  disabled,
  className,
  style,
  children,
  label,
  testId,
  pressed,
}: {
  hit: string
  onClick?: (() => void) | undefined
  disabled?: boolean
  className?: string
  style?: CSSProperties
  children: ReactNode
  label?: string
  testId?: string
  pressed?: boolean
}) {
  return (
    <button
      type="button"
      className={cx('zj-dp-press', className)}
      style={style}
      data-hit={hit}
      data-testid={testId}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled || !onClick}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
