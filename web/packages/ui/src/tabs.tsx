import { motion } from 'motion/react'
import { Tabs as T } from 'radix-ui'
import { type ReactNode, useId, useState } from 'react'
import { cx } from './lib/cx.ts'
import { usePresets } from './lib/motion.tsx'
import { focusRing } from './lib/styles.ts'

export interface TabItem {
  value: string
  label: ReactNode
  /** 标签后的计数（等宽弱文字） */
  count?: number
  content?: ReactNode
  disabled?: boolean
}

export interface TabsProps {
  items: readonly TabItem[]
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  /** 标签栏的无障碍名称 */
  'aria-label': string
  className?: string
}

/**
 * 标签页：←→ 切换（Radix），选中指示是一条朱砂细线，用共享元素（layoutId）在标签间滑动；
 * 减弱动效时直接淡入到新位置。
 */
export function Tabs({ items, value, defaultValue, onValueChange, className, ...aria }: TabsProps) {
  const layoutId = useId()
  const p = usePresets()
  const [inner, setInner] = useState(defaultValue ?? items[0]?.value ?? '')
  const current = value ?? inner
  const change = (v: string) => {
    if (value === undefined) setInner(v)
    onValueChange?.(v)
  }
  return (
    <T.Root value={current} onValueChange={change} className={cx('flex flex-col', className)}>
      <T.List
        {...aria}
        className="relative flex h-(--zj-control-lg) items-stretch gap-4 border-b border-line-hairline"
      >
        {items.map((item) => {
          const selected = item.value === current
          return (
            <T.Trigger
              key={item.value}
              value={item.value}
              disabled={item.disabled}
              className={cx(
                focusRing,
                'relative inline-flex items-center gap-2 rounded-tag text-body text-text-secondary transition-colors hover:text-text-primary data-[state=active]:text-text-primary disabled:opacity-50',
              )}
            >
              {item.label}
              {item.count !== undefined && (
                <span className="font-mono text-caption text-text-muted">{item.count}</span>
              )}
              {selected && (
                <motion.span
                  layoutId={layoutId}
                  transition={p.layout}
                  aria-hidden
                  data-testid="tabs-indicator"
                  className="absolute inset-x-0 -bottom-px border-b-2 border-(--zj-nav-item-selected-indicator)"
                />
              )}
            </T.Trigger>
          )
        })}
      </T.List>
      {items.map((item) =>
        item.content === undefined ? null : (
          <T.Content key={item.value} value={item.value} className={cx(focusRing, 'pt-4')}>
            {item.content}
          </T.Content>
        ),
      )}
    </T.Root>
  )
}
