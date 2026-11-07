import { cx, focusRing, usePresets } from '@zhijing/ui'
import { motion } from 'motion/react'
import { ToggleGroup } from 'radix-ui'
import { type ReactNode, useId } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  icon?: ReactNode
}

/** 分段选择（主题切换用）：抬起面轨道，选中项是卡片面，用共享元素滑过去 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  'aria-label': ariaLabel,
}: {
  value: T
  options: readonly SegmentedOption<T>[]
  onChange: (v: T) => void
  'aria-label': string
}) {
  const id = useId()
  const p = usePresets()
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      aria-label={ariaLabel}
      className="inline-flex h-(--zj-control-md) items-center gap-1 rounded-control border border-line-hairline bg-surface-raised p-1"
    >
      {options.map((o) => {
        const selected = o.value === value
        return (
          <ToggleGroup.Item
            key={o.value}
            value={o.value}
            aria-label={typeof o.label === 'string' ? o.label : undefined}
            className={cx(
              focusRing,
              'relative inline-flex h-full items-center gap-2 rounded-tag px-2 text-small transition-colors',
              selected ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary',
            )}
          >
            {selected && (
              <motion.span
                layoutId={id}
                transition={p.layout}
                aria-hidden
                className="absolute inset-0 rounded-tag border border-line-hairline bg-surface-card shadow-sm"
              />
            )}
            <span className="relative inline-flex items-center gap-2">
              {o.icon}
              <span className="hidden tablet:inline">{o.label}</span>
            </span>
          </ToggleGroup.Item>
        )
      })}
    </ToggleGroup.Root>
  )
}
