import { Tooltip as T } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { Kbd } from './kbd.tsx'

export interface TooltipProps {
  content: ReactNode
  /** 快捷键提示，如 ['mod', 'K'] */
  shortcut?: readonly string[]
  side?: 'top' | 'right' | 'bottom' | 'left'
  /** 触发元素（必须能接收 ref 与焦点，如 Button、IconButton） */
  children: ReactElement
  open?: boolean
  defaultOpen?: boolean
}

/** 提示：悬停 400ms 或键盘聚焦时出现，Esc 关闭；墨底短句，不放可交互内容 */
export function Tooltip({
  content,
  shortcut,
  side = 'top',
  children,
  open,
  defaultOpen,
}: TooltipProps) {
  return (
    <T.Root open={open} defaultOpen={defaultOpen}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="zj-pop z-(--zj-z-tooltip) flex max-w-(--zj-layout-tooltip) items-center gap-2 rounded-tag bg-surface-inverse px-2 py-1 text-caption text-text-inverse"
        >
          {content}
          {shortcut && <Kbd keys={shortcut} tone="inverse" />}
        </T.Content>
      </T.Portal>
    </T.Root>
  )
}
