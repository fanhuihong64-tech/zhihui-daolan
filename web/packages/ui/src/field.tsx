import { CircleAlert } from 'lucide-react'
import { Label } from 'radix-ui'
import {
  cloneElement,
  forwardRef,
  type InputHTMLAttributes,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type TextareaHTMLAttributes,
  useId,
} from 'react'
import { cx } from './lib/cx.ts'
import { controlSurface, focusRing, icon } from './lib/styles.ts'

export interface FieldProps {
  label: ReactNode
  /** 说明文字（弱文字） */
  hint?: ReactNode
  /** 错误信息：有值时控件 aria-invalid，并以图标 + 文字显示（不只靠颜色） */
  error?: ReactNode
  /** 可选字段在标签后注明 */
  optional?: boolean
  className?: string
  /** 一个表单控件；Field 会给它注入 id、aria-describedby、aria-invalid */
  children: ReactElement<Record<string, unknown>>
}

/** 表单字段：标签 + 控件 + 说明/错误，自动关联无障碍属性 */
export function Field({ label, hint, error, optional, className, children }: FieldProps) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })
    : children
  return (
    <div className={cx('flex flex-col gap-2', className)}>
      <Label.Root htmlFor={id} className="text-small font-medium text-text-primary">
        {label}
        {optional && <span className="ml-1 font-regular text-text-muted">（选填）</span>}
      </Label.Root>
      {control}
      {error ? (
        <p id={errorId} className="flex items-center gap-1 text-small text-status-danger">
          <CircleAlert {...icon} aria-hidden />
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-small text-text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'sm' | 'md' | 'lg'
  /** 输入框内左侧图标（如搜索） */
  leading?: ReactNode
  /** 输入框内右侧内容（单位、快捷键） */
  trailing?: ReactNode
  /**
   * 焦点指示（B1-1b）：ring = 边框外再加一圈焦点环（默认，表单里与其它控件一致）；
   * border = 只留边框一层，聚焦时边框变焦点色——行内编辑（如空间树改名）用，
   * 环 + 边框两层叠在一起像双层边框。
   */
  focusStyle?: 'ring' | 'border'
}

const inputHeight = {
  sm: 'h-(--zj-control-sm)',
  md: 'h-(--zj-control-md)',
  lg: 'h-(--zj-control-lg)',
} as const

/** 单行输入框 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = 'md', leading, trailing, focusStyle = 'ring', className, ...rest },
  ref,
) {
  if (!leading && !trailing) {
    return (
      <input
        ref={ref}
        className={cx(
          controlSurface,
          focusStyle === 'ring' ? focusRing : 'outline-hidden focus:border-focus-ring',
          inputHeight[size],
          'w-full min-w-0 px-3 text-body placeholder:text-(--zj-input-placeholder)',
          className,
        )}
        {...rest}
      />
    )
  }
  return (
    <div
      className={cx(
        controlSurface,
        inputHeight[size],
        'flex w-full min-w-0 items-center gap-2 px-3 has-[input[aria-invalid=true]]:border-status-danger has-[input:disabled]:opacity-50',
        focusStyle === 'ring'
          ? 'focus-within:outline-2 focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-focus-ring'
          : 'focus-within:border-focus-ring',
        className,
      )}
    >
      {leading && <span className="flex shrink-0 text-text-muted">{leading}</span>}
      <input
        ref={ref}
        className="h-full w-full min-w-0 bg-transparent text-body outline-hidden placeholder:text-(--zj-input-placeholder) disabled:cursor-not-allowed"
        {...rest}
      />
      {trailing && <span className="flex shrink-0 text-small text-text-muted">{trailing}</span>}
    </div>
  )
})

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>

/** 多行输入框：最少 3 行，可纵向拉伸 */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, rows = 3, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      className={cx(
        controlSurface,
        focusRing,
        'block w-full min-w-0 resize-y px-3 py-2 text-body placeholder:text-(--zj-input-placeholder)',
        className,
      )}
      {...rest}
    />
  )
})
