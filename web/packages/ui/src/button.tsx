import { LoaderCircle } from 'lucide-react'
import { type ButtonHTMLAttributes, forwardRef, type ReactNode } from 'react'
import { cx } from './lib/cx.ts'
import { focusRing, icon } from './lib/styles.ts'

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'dangerGhost'
export type ButtonSize = 'sm' | 'md' | 'lg'

const variantClass: Record<ButtonVariant, string> = {
  // 主操作：墨底白字（深色主题为宣纸底墨字）
  primary:
    'bg-(--zj-button-primary-bg) text-(--zj-button-primary-fg) hover:bg-(--zj-button-primary-hover-bg)',
  // 发布：朱砂底，只给"发布"这一类动作
  accent:
    'bg-(--zj-button-publish-bg) text-(--zj-button-publish-fg) hover:bg-(--zj-button-publish-hover-bg)',
  secondary:
    'bg-(--zj-button-secondary-bg) text-(--zj-button-secondary-fg) border border-(--zj-button-secondary-border) hover:bg-(--zj-button-secondary-hover-bg)',
  ghost: 'text-text-secondary hover:bg-surface-hover hover:text-text-primary',
  danger:
    'bg-(--zj-button-danger-bg) text-(--zj-button-danger-fg) hover:bg-(--zj-button-danger-hover-bg)',
  // 危险的幽灵按钮（S6 返工二）：删除设备位这类低频危险入口用——cx 只拼接不做
  // 冲突合并，调用方拿 className 盖 ghost 的文字色盖不住（样式表顺序说了算），
  // 必须由变体本身给危险色。
  dangerGhost: 'text-status-danger hover:bg-surface-hover hover:text-status-danger',
}

const sizeClass: Record<ButtonSize, string> = {
  sm: 'h-(--zj-control-sm) px-3 gap-2 text-small',
  md: 'h-(--zj-control-md) px-4 gap-2 text-body',
  lg: 'h-(--zj-control-lg) px-4 gap-2 text-body',
}

const iconSizeClass: Record<ButtonSize, string> = {
  sm: 'size-(--zj-control-sm)',
  md: 'size-(--zj-control-md)',
  lg: 'size-(--zj-control-lg)',
}

/**
 * 按压缩放用 CSS（active:scale-(--zj-scale-press)），不用 Motion 的 whileTap：
 * Motion 的按压手势会在键盘 Enter 时补发 pointerdown，叠加 Radix 触发器自己的键盘处理，
 * 菜单、弹出面板会"开了又关"。缩放值同样来自 token，减弱动效时 tokens.css 把它置为 1。
 */
const base =
  'zj-btn relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-control font-medium transition duration-(--zj-duration-base) ease-standard active:duration-(--zj-duration-press) active:scale-(--zj-scale-press) disabled:pointer-events-none disabled:not-aria-busy:opacity-50 aria-busy:cursor-progress'

/** 按钮外观的类名：给需要长得像按钮的链接用（<Link className={buttonClass('primary')}>） */
export function buttonClass(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md'): string {
  return cx(base, focusRing, variantClass[variant], sizeClass[size])
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  /** 加载中：保留宽度、显示转圈、禁止再次点击，读屏读作"忙碌" */
  loading?: boolean
  /** 文字前的图标（lucide 16px） */
  leading?: ReactNode
  /** 文字后的图标或快捷键 */
  trailing?: ReactNode
  children?: ReactNode
}

function Spinner() {
  return (
    <LoaderCircle {...icon} aria-hidden className="zj-spin absolute" data-testid="button-spinner" />
  )
}

/** 按钮：悬停改变面明度，按压缩放 0.98（大按钮 0.97；减弱动效时不缩放） */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    leading,
    trailing,
    disabled,
    className,
    children,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-variant={variant}
      className={cx(
        base,
        focusRing,
        variantClass[variant],
        sizeClass[size],
        size === 'lg' && 'active:scale-(--zj-scale-press-lg)',
        className,
      )}
      {...rest}
    >
      {loading && <Spinner />}
      <span className={cx('inline-flex items-center gap-2', loading && 'invisible')}>
        {leading}
        {children}
        {trailing}
      </span>
    </button>
  )
})

export interface IconButtonProps extends Omit<ButtonProps, 'leading' | 'trailing' | 'children'> {
  /** 必填：读屏与 Tooltip 用的名字 */
  label: string
  children: ReactNode
}

/** 只有图标的按钮：必须给 label（aria-label）；默认 ghost */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    variant = 'ghost',
    size = 'md',
    loading = false,
    className,
    children,
    disabled,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-variant={variant}
      className={cx(base, focusRing, variantClass[variant], iconSizeClass[size], className)}
      {...rest}
    >
      {loading ? <Spinner /> : children}
    </button>
  )
})
