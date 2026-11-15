import { cx, focusRing } from '@zhijing/ui'
import { RadioGroup as R } from 'radix-ui'

export interface SegmentOption<T extends string> {
  value: T
  label: string
}

/**
 * 分段选择（三五个互斥选项并排）：单选组语义（Radix），Tab 进组、←→ 在选项间移动并选中。
 * 选中项是抬起的卡片面 + 细阴影，不用强调色（强调色留给发布、当前层与「您在这里」）。
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled,
  className,
  testId,
  ...aria
}: {
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
  testId?: string
  'aria-label'?: string
  'aria-labelledby'?: string
}) {
  return (
    <R.Root
      {...aria}
      value={value}
      onValueChange={(v) => onChange(v as T)}
      disabled={disabled}
      orientation="horizontal"
      data-testid={testId}
      className={cx(
        'flex min-w-0 gap-1 rounded-control bg-surface-raised p-1',
        disabled && 'zj-obj-flat-disabled',
        className,
      )}
    >
      {options.map((o) => (
        <R.Item
          key={o.value}
          value={o.value}
          className={cx(
            focusRing,
            'h-(--zj-control-sm) min-w-0 flex-1 truncate rounded-tag px-2 text-small transition-colors',
            disabled
              ? 'cursor-not-allowed text-(--zj-obj-disabled-ink)'
              : 'text-text-secondary hover:text-text-primary data-[state=checked]:bg-surface-card data-[state=checked]:font-medium data-[state=checked]:text-text-primary data-[state=checked]:shadow-sm',
          )}
        >
          {o.label}
        </R.Item>
      ))}
    </R.Root>
  )
}
