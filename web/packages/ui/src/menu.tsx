import { Check, ChevronRight } from 'lucide-react'
import { ContextMenu as CM, DropdownMenu as DM } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { Kbd } from './kbd.tsx'
import { cx } from './lib/cx.ts'
import { icon, menuItem, menuPanel } from './lib/styles.ts'

export type MenuEntry =
  | {
      type?: 'item'
      label: string
      icon?: ReactNode
      shortcut?: readonly string[]
      /** 危险操作：红色文字 + 图标，不只靠颜色 */
      danger?: boolean
      disabled?: boolean
      onSelect?: () => void
    }
  | { type: 'checkbox'; label: string; checked: boolean; onCheckedChange?: (v: boolean) => void }
  | { type: 'separator' }
  | { type: 'label'; label: string }
  | { type: 'submenu'; label: string; icon?: ReactNode; items: readonly MenuEntry[] }

type Parts = typeof DM | typeof CM

function entries(Parts: Parts, items: readonly MenuEntry[]): ReactNode {
  return items.map((entry, i) => {
    const key = `${entry.type ?? 'item'}-${'label' in entry ? entry.label : i}`
    switch (entry.type) {
      case 'separator':
        return <Parts.Separator key={key} className="-mx-1 my-1 h-px bg-line-hairline" />
      case 'label':
        return (
          <Parts.Label key={key} className="px-2 pt-2 pb-1 text-caption text-text-muted">
            {entry.label}
          </Parts.Label>
        )
      case 'checkbox':
        return (
          <Parts.CheckboxItem
            key={key}
            checked={entry.checked}
            onCheckedChange={entry.onCheckedChange}
            className={cx(menuItem, 'pl-8')}
          >
            <Parts.ItemIndicator className="absolute left-2 flex">
              <Check {...icon} aria-hidden />
            </Parts.ItemIndicator>
            {entry.label}
          </Parts.CheckboxItem>
        )
      case 'submenu':
        return (
          <Parts.Sub key={key}>
            <Parts.SubTrigger className={cx(menuItem, 'data-[state=open]:bg-surface-hover')}>
              {entry.icon}
              {entry.label}
              <ChevronRight {...icon} aria-hidden className="ml-auto" />
            </Parts.SubTrigger>
            <Parts.Portal>
              <Parts.SubContent sideOffset={4} className={menuPanel}>
                {entries(Parts, entry.items)}
              </Parts.SubContent>
            </Parts.Portal>
          </Parts.Sub>
        )
      default:
        return (
          <Parts.Item
            key={key}
            disabled={entry.disabled}
            onSelect={entry.onSelect}
            data-danger={entry.danger || undefined}
            className={cx(
              menuItem,
              entry.danger && 'text-status-danger [&_svg]:text-status-danger',
            )}
          >
            {entry.icon}
            <span className="truncate">{entry.label}</span>
            {entry.shortcut && <Kbd keys={entry.shortcut} className="ml-auto pl-4" />}
          </Parts.Item>
        )
    }
  })
}

export interface MenuProps {
  /** 触发元素（Button、IconButton） */
  trigger: ReactElement
  items: readonly MenuEntry[]
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'right' | 'bottom' | 'left'
  /** 菜单的无障碍名称（默认取触发元素） */
  'aria-label'?: string
}

/** 下拉菜单：Enter/Space/↓ 打开，↑↓ 移动，输入首字母跳转，→ 打开子菜单，Esc 关闭 */
export function Menu({ trigger, items, align = 'start', side = 'bottom', ...aria }: MenuProps) {
  return (
    <DM.Root>
      <DM.Trigger asChild>{trigger}</DM.Trigger>
      <DM.Portal>
        <DM.Content
          {...aria}
          // 给了 aria-label 就不再用触发按钮的文字命名菜单（Radix 默认 aria-labelledby 指向触发器）
          {...(aria['aria-label'] ? { 'aria-labelledby': undefined } : {})}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          className={menuPanel}
        >
          {entries(DM, items)}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

export interface ContextMenuProps {
  /** 右键（或长按、Shift+F10）的目标区域 */
  children: ReactNode
  items: readonly MenuEntry[]
  className?: string
  'aria-label'?: string
}

/** 右键菜单：与 Menu 同一套外观与键盘行为 */
export function ContextMenu({ children, items, className, ...aria }: ContextMenuProps) {
  return (
    <CM.Root>
      <CM.Trigger asChild>
        <div className={className}>{children}</div>
      </CM.Trigger>
      <CM.Portal>
        <CM.Content
          {...aria}
          {...(aria['aria-label'] ? { 'aria-labelledby': undefined } : {})}
          collisionPadding={8}
          className={menuPanel}
        >
          {entries(CM, items)}
        </CM.Content>
      </CM.Portal>
    </CM.Root>
  )
}
