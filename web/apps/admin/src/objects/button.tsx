import type { ButtonProps } from '@zhijing/ui'
import type { MouseEvent } from 'react'
import { type ButtonVariant, ObjButton, type ObjButtonHeldEvent } from './components.tsx'

/**
 * 物件版按钮：参数与 @zhijing/ui 的 Button 同名同义，外观只有主 / 次 / 危险三种。
 * 旧页面的按钮一处换导入就能落到物件基件上；ghost 也就是「次要的小按钮」，
 * 不再有第五种长相——一种外观只表示一种用法。危险动作一律要按住 1 秒。
 */
const VARIANT: Record<NonNullable<ButtonProps['variant']>, ButtonVariant> = {
  primary: 'primary',
  accent: 'primary',
  secondary: 'secondary',
  ghost: 'secondary',
  danger: 'danger',
  dangerGhost: 'danger',
}

const SIZE = { sm: 'sm', md: 'md', lg: 'md' } as const

/**
 * 危险按钮按住满 1 秒后没有原生 click 可传：用触发按住的指针 / 键盘事件顶上，
 * 调用方的 onClick 仍能拿到 preventDefault / stopPropagation / currentTarget。
 * 万一没有事件（理论上不会），给一个最小可用对象，避免读到 undefined 报错。
 */
function heldClickEvent(event: ObjButtonHeldEvent | undefined): MouseEvent<HTMLButtonElement> {
  if (event) return event as unknown as MouseEvent<HTMLButtonElement>
  const native = new window.MouseEvent('click', { bubbles: true, cancelable: true })
  let prevented = false
  return {
    nativeEvent: native,
    target: null,
    currentTarget: null,
    preventDefault: () => {
      prevented = true
      native.preventDefault()
    },
    stopPropagation: () => {},
    isDefaultPrevented: () => prevented,
    isPropagationStopped: () => false,
    get defaultPrevented() {
      return prevented
    },
  } as unknown as MouseEvent<HTMLButtonElement>
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  leading,
  trailing,
  disabled,
  className,
  children,
  type: _type,
  onClick,
  ...rest
}: ButtonProps) {
  const mapped = VARIANT[variant]
  return (
    <ObjButton
      variant={mapped}
      size={SIZE[size]}
      loading={loading}
      disabled={disabled}
      className={className}
      {...rest}
      {...(mapped === 'danger'
        ? { onPress: (event?: ObjButtonHeldEvent) => onClick?.(heldClickEvent(event)) }
        : { onClick })}
    >
      {leading}
      {children}
      {trailing}
    </ObjButton>
  )
}
