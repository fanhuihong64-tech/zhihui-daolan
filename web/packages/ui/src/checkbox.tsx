import { Check, Minus } from 'lucide-react'
import { Checkbox as C } from 'radix-ui'
import { type ComponentPropsWithoutRef, forwardRef, type ReactNode, useId } from 'react'
import { cx } from './lib/cx.ts'
import { focusRing } from './lib/styles.ts'

export interface CheckboxProps extends ComponentPropsWithoutRef<typeof C.Root> {
  /** 旁边的文字；不给时必须传 aria-label */
  label?: ReactNode
  description?: ReactNode
}

/** 复选框：选中为墨底，半选显示横线；Space 切换 */
export const Checkbox = forwardRef<HTMLButtonElement, CheckboxProps>(function Checkbox(
  { label, description, className, id, ...rest },
  ref,
) {
  const auto = useId()
  const boxId = id ?? auto
  const box = (
    <C.Root
      ref={ref}
      id={boxId}
      className={cx(
        focusRing,
        'peer flex size-4 shrink-0 items-center justify-center rounded-tag border border-line-strong bg-surface-card text-text-inverse transition-colors hover:border-text-muted data-[state=checked]:border-surface-inverse data-[state=checked]:bg-surface-inverse data-[state=indeterminate]:border-surface-inverse data-[state=indeterminate]:bg-surface-inverse disabled:cursor-not-allowed',
        !label && 'disabled:opacity-50',
        !label && className,
      )}
      {...rest}
    >
      <C.Indicator className="flex">
        {rest.checked === 'indeterminate' ? (
          <Minus size={12} strokeWidth={2} aria-hidden />
        ) : (
          <Check size={12} strokeWidth={2} aria-hidden />
        )}
      </C.Indicator>
    </C.Root>
  )
  if (!label) return box
  return (
    <div className={cx('flex items-start gap-2', rest.disabled && 'opacity-50', className)}>
      <span className="flex h-(--zj-type-body-line-height) items-center">{box}</span>
      <label htmlFor={boxId} className="flex flex-col text-body text-text-primary">
        {label}
        {description && <span className="text-small text-text-muted">{description}</span>}
      </label>
    </div>
  )
})
