import { CornerDownLeft, Search } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog as D } from 'radix-ui'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { filterOptions } from './combobox.tsx'
import { Kbd } from './kbd.tsx'
import { cx } from './lib/cx.ts'
import { useReturnFocus } from './lib/focus.ts'
import { usePresets } from './lib/motion.tsx'
import { icon } from './lib/styles.ts'

export interface Command {
  id: string
  label: string
  /** 分组名（导航、操作、设置…） */
  group: string
  icon?: ReactNode
  /** 参与搜索的别名、编号。TODO(M2)：自动生成拼音首字母（如 sljq → 示例景区） */
  keywords?: readonly string[]
  shortcut?: readonly string[]
  /** 右侧弱文字（所属项目等） */
  meta?: string
  onSelect: () => void
}

export interface CommandPaletteProps {
  commands: readonly Command[]
  open: boolean
  onOpenChange: (open: boolean) => void
  placeholder?: string
}

/** 全局 ⌘K / Ctrl+K：在 document 上监听，切换打开状态 */
export function useCommandPaletteHotkey(onToggle: () => void): void {
  const ref = useRef(onToggle)
  ref.current = onToggle
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        ref.current()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** 命令面板：输入过滤，↑↓ 移动，Enter 执行，Esc 关闭；结果按分组列出 */
export function CommandPalette({
  commands,
  open,
  onOpenChange,
  placeholder = '搜索项目、点位、设备或命令',
}: CommandPaletteProps) {
  const p = usePresets()
  const returnFocus = useReturnFocus()
  const listId = useId()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const results = useMemo(() => filterOptions(commands, query), [commands, query])
  const groups = useMemo(() => {
    const map = new Map<string, Command[]>()
    for (const c of results) map.set(c.group, [...(map.get(c.group) ?? []), c])
    return [...map.entries()]
  }, [results])
  // 分组后的顺序就是键盘顺序
  const ordered = useMemo(() => groups.flatMap(([, list]) => list), [groups])
  const current = ordered[active]

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActive(0)
    }
  }, [open])

  useEffect(() => {
    if (current)
      document.getElementById(`${listId}-${current.id}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [current, listId])

  const run = (c: Command) => {
    onOpenChange(false)
    c.onSelect()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (ordered.length ? (i + 1) % ordered.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (ordered.length ? (i - 1 + ordered.length) % ordered.length : 0))
    } else if (e.key === 'Enter' && current) {
      e.preventDefault()
      run(current)
    }
  }

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            <D.Overlay asChild forceMount>
              <motion.div
                variants={p.overlay}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="fixed inset-0 z-(--zj-z-overlay) bg-surface-overlay will-change-transform"
              />
            </D.Overlay>
            <div className="pointer-events-none fixed inset-0 z-(--zj-z-modal) flex justify-center px-4 pt-16 tablet:pt-24">
              <D.Content asChild forceMount aria-describedby={undefined} {...returnFocus}>
                <motion.div
                  variants={p.dialog}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="pointer-events-auto flex h-fit max-h-(--zj-layout-dialog) w-full max-w-(--zj-layout-palette) flex-col overflow-hidden rounded-panel border border-line-hairline bg-surface-card text-text-primary shadow-lg outline-hidden"
                >
                  <D.Title className="sr-only">命令面板</D.Title>
                  <div className="flex h-(--zj-control-lg) shrink-0 items-center gap-3 border-b border-line-hairline px-4">
                    <Search {...icon} aria-hidden className="shrink-0 text-text-muted" />
                    <input
                      role="combobox"
                      aria-expanded
                      aria-controls={listId}
                      aria-autocomplete="list"
                      aria-label="搜索命令"
                      aria-activedescendant={current ? `${listId}-${current.id}` : undefined}
                      value={query}
                      placeholder={placeholder}
                      onChange={(e) => {
                        setQuery(e.target.value)
                        setActive(0)
                      }}
                      onKeyDown={onKeyDown}
                      className="h-full w-full min-w-0 bg-transparent text-body-large outline-hidden placeholder:text-text-muted"
                    />
                    <Kbd keys={['esc']} />
                  </div>
                  <div
                    role="listbox"
                    id={listId}
                    aria-label="命令"
                    className="min-h-0 overflow-y-auto p-2"
                  >
                    {ordered.length === 0 && (
                      <p className="px-2 py-6 text-center text-body text-text-muted">
                        没有找到"{query}"
                      </p>
                    )}
                    {groups.map(([group, list]) => (
                      <div key={group} role="group" aria-label={group} className="pb-2 last:pb-0">
                        <p className="px-2 pt-2 pb-1 text-caption text-text-muted">{group}</p>
                        {list.map((c) => {
                          const isActive = c === current
                          return (
                            <div
                              key={c.id}
                              id={`${listId}-${c.id}`}
                              role="option"
                              aria-selected={isActive}
                              onPointerMove={() => setActive(ordered.indexOf(c))}
                              onClick={() => run(c)}
                              className={cx(
                                'flex h-(--zj-control-lg) cursor-default items-center gap-3 rounded-control px-2 text-body transition-colors [&_svg]:shrink-0',
                                isActive
                                  ? 'bg-surface-hover text-text-primary'
                                  : 'text-text-secondary',
                              )}
                            >
                              <span className="flex text-text-muted">{c.icon}</span>
                              <span className="min-w-0 truncate">{c.label}</span>
                              {c.meta && (
                                <span className="ml-auto shrink-0 text-small text-text-muted">
                                  {c.meta}
                                </span>
                              )}
                              {c.shortcut ? (
                                <Kbd keys={c.shortcut} className={c.meta ? '' : 'ml-auto'} />
                              ) : (
                                isActive && (
                                  <CornerDownLeft
                                    {...icon}
                                    aria-hidden
                                    className={cx('text-text-muted', !c.meta && 'ml-auto')}
                                  />
                                )
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                </motion.div>
              </D.Content>
            </div>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  )
}
