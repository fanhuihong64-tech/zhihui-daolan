import { Check, ChevronsUpDown } from 'lucide-react'
import { Popover } from 'radix-ui'
import { type KeyboardEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react'
import { cx } from './lib/cx.ts'
import { controlSurface, icon, menuItem, menuPanel } from './lib/styles.ts'

export interface ComboboxOption {
  value: string
  label: string
  /** 参与搜索但不显示的词（别名、编号） */
  keywords?: readonly string[]
  meta?: ReactNode
}

export interface ComboboxProps {
  options: readonly ComboboxOption[]
  value?: string | null
  onValueChange?: (value: string | null) => void
  placeholder?: string
  emptyText?: string
  disabled?: boolean
  id?: string
  className?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

/** 按标签与关键词过滤；忽略大小写与空白。TODO(M2)：中文拼音首字母匹配（如 sljq → 示例景区） */
export function filterOptions<T extends { label: string; keywords?: readonly string[] }>(
  options: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...options]
  return options.filter((o) =>
    [o.label, ...(o.keywords ?? [])].some((s) => s.toLowerCase().includes(q)),
  )
}

/**
 * 可输入搜索的选择框（WAI-ARIA combobox + listbox）：
 * 输入过滤，↑↓ 移动，Enter 选中，Esc 关闭并还原输入。
 */
export function Combobox({
  options,
  value = null,
  onValueChange,
  placeholder = '搜索',
  emptyText = '没有匹配项',
  disabled,
  id,
  className,
  ...aria
}: ComboboxProps) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const selected = options.find((o) => o.value === value) ?? null
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const filtered = useMemo(() => filterOptions(options, query), [options, query])
  const activeOption = open ? filtered[active] : undefined

  const show = () => {
    if (disabled) return
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    setQuery('')
    setActive(0)
  }
  const choose = (o: ComboboxOption) => {
    onValueChange?.(o.value)
    close()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (!open) show()
        else setActive((i) => Math.min(i + 1, filtered.length - 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setActive((i) => Math.max(i - 1, 0))
        break
      case 'Home':
        if (open) {
          e.preventDefault()
          setActive(0)
        }
        break
      case 'End':
        if (open) {
          e.preventDefault()
          setActive(Math.max(filtered.length - 1, 0))
        }
        break
      case 'Enter':
        if (open && activeOption) {
          e.preventDefault()
          choose(activeOption)
        }
        break
      case 'Escape':
        if (open) {
          e.preventDefault()
          close()
        }
        break
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={(o) => (o ? show() : close())}>
      <Popover.Anchor asChild>
        <div
          className={cx(
            controlSurface,
            'flex h-(--zj-control-md) w-full min-w-0 items-center gap-2 px-3 focus-within:outline-2 focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-focus-ring',
            disabled && 'pointer-events-none opacity-50',
            className,
          )}
        >
          <input
            ref={inputRef}
            id={id}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeOption ? `${listId}-${activeOption.value}` : undefined}
            {...aria}
            disabled={disabled}
            autoComplete="off"
            value={open ? query : (selected?.label ?? '')}
            placeholder={selected?.label ?? placeholder}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
              if (!open) show()
            }}
            onClick={show}
            onKeyDown={onKeyDown}
            className="h-full w-full min-w-0 bg-transparent text-body outline-hidden placeholder:text-(--zj-input-placeholder)"
          />
          <ChevronsUpDown {...icon} aria-hidden className="shrink-0 text-text-muted" />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (e.target instanceof Node && inputRef.current?.parentElement?.contains(e.target)) {
              e.preventDefault()
            }
          }}
          className={cx(
            menuPanel,
            'w-(--radix-popover-trigger-width) max-h-(--zj-layout-popover) overflow-y-auto',
          )}
        >
          <div role="listbox" id={listId} aria-label={aria['aria-label']}>
            {filtered.length === 0 ? (
              <p className="px-2 py-2 text-small text-text-muted">{emptyText}</p>
            ) : (
              filtered.map((o, i) => (
                <div
                  key={o.value}
                  id={`${listId}-${o.value}`}
                  role="option"
                  aria-selected={o.value === value}
                  data-highlighted={i === active ? '' : undefined}
                  onPointerMove={() => setActive(i)}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                  className={cx(menuItem, 'pr-8')}
                >
                  <span className="truncate">{o.label}</span>
                  {o.meta && <span className="ml-auto text-small text-text-muted">{o.meta}</span>}
                  {o.value === value && (
                    <Check {...icon} aria-hidden className="absolute right-2" />
                  )}
                </div>
              ))
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
