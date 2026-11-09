import { Check, ChevronDown } from 'lucide-react'
import { Select as S } from 'radix-ui'
import { forwardRef, type ReactNode } from 'react'
import { cx } from './lib/cx.ts'
import { controlSurface, focusRing, icon, menuItem, menuPanel } from './lib/styles.ts'

export interface SelectOption {
  value: string
  label: string
  /** 右侧弱文字（如设备数） */
  meta?: ReactNode
  disabled?: boolean
}

export interface SelectProps {
  options: readonly SelectOption[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  placeholder?: string
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg'
  id?: string
  name?: string
  className?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

const height = {
  sm: 'h-(--zj-control-sm)',
  md: 'h-(--zj-control-md)',
  lg: 'h-(--zj-control-lg)',
} as const

/** 下拉选择：键盘 ↑↓ 选择、输入首字母跳转、Esc 关闭（Radix Select 行为） */
export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(
  {
    options,
    value,
    defaultValue,
    onValueChange,
    placeholder = '请选择',
    disabled,
    size = 'md',
    id,
    name,
    className,
    ...aria
  },
  ref,
) {
  return (
    <S.Root
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange}
      disabled={disabled}
      name={name}
    >
      <S.Trigger
        ref={ref}
        id={id}
        {...aria}
        className={cx(
          controlSurface,
          focusRing,
          height[size],
          'inline-flex w-full min-w-0 items-center justify-between gap-2 px-3 text-body data-[placeholder]:text-(--zj-input-placeholder)',
          className,
        )}
      >
        <span className="truncate">
          <S.Value placeholder={placeholder} />
        </span>
        <S.Icon className="flex shrink-0 text-text-muted">
          <ChevronDown {...icon} aria-hidden />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={4}
          className={cx(
            menuPanel,
            'max-h-(--radix-select-content-available-height) w-(--radix-select-trigger-width) overflow-hidden',
          )}
        >
          <S.Viewport>
            {options.map((o) => (
              <S.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                // 带说明的选项：名字不折行，说明可折行，行高随内容（定高会让折行文字叠到下一项上）
                className={cx(
                  menuItem,
                  'pr-8',
                  o.meta ? 'h-auto min-h-(--zj-control-sm) py-1' : undefined,
                )}
              >
                <span className={o.meta ? 'shrink-0 whitespace-nowrap' : undefined}>
                  <S.ItemText>{o.label}</S.ItemText>
                </span>
                {o.meta && (
                  <span className="ml-auto min-w-0 text-right text-small text-text-muted">
                    {o.meta}
                  </span>
                )}
                <S.ItemIndicator className="absolute right-2 flex items-center">
                  <Check {...icon} aria-hidden />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  )
})
