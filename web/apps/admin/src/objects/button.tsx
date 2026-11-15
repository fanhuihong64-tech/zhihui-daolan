import type { ButtonProps } from '@zhijing/ui'
import { type ButtonVariant, ObjButton } from './components.tsx'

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
  ...rest
}: ButtonProps) {
  return (
    <ObjButton
      variant={VARIANT[variant]}
      size={SIZE[size]}
      loading={loading}
      disabled={disabled}
      className={className}
      {...rest}
    >
      {leading}
      {children}
      {trailing}
    </ObjButton>
  )
}
