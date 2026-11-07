import { X } from 'lucide-react'
import { Popover as P } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { IconButton } from './button.tsx'
import { cx } from './lib/cx.ts'
import { floatingSurface, icon } from './lib/styles.ts'

export interface PopoverProps {
  /** 触发元素（Button 等） */
  trigger: ReactElement
  /** 面板标题：同时作为对话的无障碍名称 */
  title?: ReactNode
  children: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
}

/** 弹出面板：点击触发，焦点移入面板，Esc 或点外部关闭，焦点回到触发元素 */
export function Popover({
  trigger,
  title,
  children,
  side = 'bottom',
  align = 'start',
  open,
  defaultOpen,
  onOpenChange,
  className,
}: PopoverProps) {
  return (
    <P.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label={typeof title === 'string' ? title : undefined}
          className={cx(
            floatingSurface,
            'z-(--zj-z-popover) w-(--zj-layout-popover) rounded-panel p-4',
            'outline-hidden',
            className,
          )}
        >
          {title && (
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-body font-medium text-text-primary">{title}</p>
              <P.Close asChild>
                <IconButton label="关闭" size="sm" className="-mr-2">
                  <X {...icon} aria-hidden />
                </IconButton>
              </P.Close>
            </div>
          )}
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  )
}
