import { Switch as S } from 'radix-ui'
import { type ComponentPropsWithoutRef, forwardRef, type ReactNode, useId } from 'react'
import { cx } from './lib/cx.ts'
import { focusRing } from './lib/styles.ts'

export interface SwitchProps extends ComponentPropsWithoutRef<typeof S.Root> {
  label?: ReactNode
  description?: ReactNode
}

/** 开关：立即生效的设置用它（需要"保存"的用 Checkbox）。滑块用全局曲线平移，不弹跳 */
export const Switch = forwardRef<HTMLButtonElement, SwitchProps>(function Switch(
  { label, description, className, id, ...rest },
  ref,
) {
  const auto = useId()
  const switchId = id ?? auto
  const control = (
    <S.Root
      ref={ref}
      id={switchId}
      className={cx(
        focusRing,
        'peer inline-flex h-6 w-12 shrink-0 items-center rounded-round border border-line-strong bg-surface-raised p-1 transition-colors data-[state=checked]:border-surface-inverse data-[state=checked]:bg-surface-inverse disabled:cursor-not-allowed disabled:opacity-50',
        !label && className,
      )}
      {...rest}
    >
      <S.Thumb className="block size-4 rounded-round bg-text-muted shadow-sm transition duration-(--zj-duration-hover) ease-standard data-[state=checked]:translate-x-6 data-[state=checked]:bg-text-inverse" />
    </S.Root>
  )
  if (!label) return control
  return (
    <div className={cx('flex items-center justify-between gap-4', className)}>
      <label htmlFor={switchId} className="flex flex-col text-body text-text-primary">
        {label}
        {description && <span className="text-small text-text-muted">{description}</span>}
      </label>
      {control}
    </div>
  )
})
