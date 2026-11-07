import { RadioGroup as R } from 'radix-ui'
import { type ComponentPropsWithoutRef, forwardRef, type ReactNode, useId } from 'react'
import { cx } from './lib/cx.ts'
import { focusRing } from './lib/styles.ts'

export interface RadioOption {
  value: string
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
}

export interface RadioGroupProps extends Omit<ComponentPropsWithoutRef<typeof R.Root>, 'children'> {
  options: readonly RadioOption[]
}

/** 单选组：Tab 进入组，↑↓←→ 在选项间移动并选中 */
export const RadioGroup = forwardRef<HTMLDivElement, RadioGroupProps>(function RadioGroup(
  { options, className, orientation = 'vertical', ...rest },
  ref,
) {
  const base = useId()
  return (
    <R.Root
      ref={ref}
      orientation={orientation}
      className={cx(
        'flex gap-3',
        orientation === 'vertical' ? 'flex-col' : 'flex-row flex-wrap gap-6',
        className,
      )}
      {...rest}
    >
      {options.map((o) => {
        const id = `${base}-${o.value}`
        return (
          <div key={o.value} className={cx('flex items-start gap-2', o.disabled && 'opacity-50')}>
            <span className="flex h-(--zj-type-body-line-height) items-center">
              <R.Item
                id={id}
                value={o.value}
                disabled={o.disabled}
                className={cx(
                  focusRing,
                  'peer flex size-4 items-center justify-center rounded-round border border-line-strong bg-surface-card transition-colors hover:border-text-muted data-[state=checked]:border-surface-inverse disabled:cursor-not-allowed',
                )}
              >
                <R.Indicator className="block size-2 rounded-round bg-surface-inverse" />
              </R.Item>
            </span>
            <label htmlFor={id} className="flex flex-col text-body text-text-primary">
              {o.label}
              {o.description && <span className="text-small text-text-muted">{o.description}</span>}
            </label>
          </div>
        )
      })}
    </R.Root>
  )
})
