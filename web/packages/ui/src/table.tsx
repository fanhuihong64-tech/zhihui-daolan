import { useVirtualizer } from '@tanstack/react-virtual'
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Checkbox } from './checkbox.tsx'
import { cx } from './lib/cx.ts'
import { useReduceMotion } from './lib/motion.tsx'
import { useBreakpoint } from './lib/use-media.ts'

export interface Column<T> {
  key: string
  header: string
  cell: (row: T) => ReactNode
  /** 列宽份数（fr），默认 1 */
  grow?: number
  /** 列最小宽度（CSS 长度）：容器再窄也不压到这个宽度以下，超了整表横向滚动（B1-1c） */
  minWidth?: string
  align?: 'start' | 'end'
  /** 等宽数字（编号、IP、版本、计数） */
  mono?: boolean
  /** 手机卡片里的位置：title 标题 · trailing 右上（状态）· meta 次行 · hidden 不显示。默认 meta */
  mobile?: 'title' | 'trailing' | 'meta' | 'hidden'
}

export interface DataTableProps<T> {
  rows: readonly T[]
  columns: readonly Column<T>[]
  getRowId: (row: T) => string
  'aria-label': string
  /** 多选：首列复选框，Space 选中当前行，Shift+↑↓ 扩选，Ctrl/⌘+A 全选，Esc 清空 */
  selectable?: boolean
  selected?: ReadonlySet<string>
  onSelectedChange?: (ids: Set<string>) => void
  /** Enter 或点击行时打开（通常是右侧属性面板） */
  onRowOpen?: (row: T) => void
  /** auto：手机宽度自动变卡片列表 */
  layout?: 'auto' | 'table' | 'cards'
  /** 滚动视口高度（类名），默认 400px */
  viewportClassName?: string
  empty?: ReactNode
  className?: string
}

const ROW_HEIGHT = 44
const CARD_HEIGHT = 76
/** 删除行在列表里多留一会儿（只为了 CSS 收起动画；与 styles.css 的 zj-row-out 时长对齐） */
const ROW_EXIT_MS = 200

interface GhostRow<T> {
  key: string
  id: string
  row: T
  top: number
}

/**
 * 数据表：只渲染可见行（@tanstack/react-virtual），整个表一个 Tab 停靠点，
 * ↑↓ Home End PageUp PageDown 移动当前行（aria-activedescendant），Enter 打开。
 */
export function DataTable<T>({
  rows,
  columns,
  getRowId,
  selectable = false,
  selected,
  onSelectedChange,
  onRowOpen,
  layout = 'auto',
  viewportClassName = 'max-h-(--zj-layout-sheet)',
  empty,
  className,
  ...aria
}: DataTableProps<T>) {
  const bp = useBreakpoint()
  const cards = layout === 'cards' || (layout === 'auto' && bp === 'mobile')
  const baseId = useId()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(0)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const [innerSelected, setInnerSelected] = useState<Set<string>>(new Set())
  const sel = selected ?? innerSelected
  const setSel = useCallback(
    (next: Set<string>) => {
      if (!selected) setInnerSelected(next)
      onSelectedChange?.(next)
    },
    [selected, onSelectedChange],
  )
  const ids = useMemo(() => rows.map(getRowId), [rows, getRowId])

  /**
   * 增删过渡（三·②）：列表在真实页面上会整批换数据（刷新、筛选、删除后重取）。
   * - 新出现的一行：CSS 的 @starting-style 给淡入 + 轻落，见 styles.css 的 .zj-table__row；
   * - 删掉的一行：在这里多留 200ms 当残影（zj-table__row--out 收起），其余行靠 transform 过渡滑到位，
   *   不会瞬间跳上去。减弱动效时不做残影，行与数据同时更新。
   */
  const reduceMotion = useReduceMotion()
  const [ghosts, setGhosts] = useState<GhostRow<T>[]>([])
  const ghostTimers = useRef<number[]>([])
  const prevRows = useRef<{ ids: string[]; rows: readonly T[]; cards: boolean } | null>(null)
  const ghostSeq = useRef(0)
  useEffect(() => {
    const prev = prevRows.current
    const now = new Set(ids)
    if (prev && !reduceMotion) {
      const gone = prev.ids
        .map((id, i) => ({
          id,
          row: prev.rows[i],
          top: i * (prev.cards ? CARD_HEIGHT : ROW_HEIGHT),
        }))
        .filter(
          (g): g is { id: string; row: T; top: number } => g.row !== undefined && !now.has(g.id),
        )
        .slice(-3)
      if (gone.length > 0) {
        ghostSeq.current += 1
        const batch = gone.map((g) => ({ ...g, key: `${g.id}-${ghostSeq.current}` }))
        setGhosts((cur) => [...cur, ...batch].slice(-3))
        const timer = window.setTimeout(() => {
          setGhosts((cur) => cur.filter((g) => !batch.some((b) => b.key === g.key)))
        }, ROW_EXIT_MS)
        ghostTimers.current.push(timer)
      }
    }
    prevRows.current = { ids, rows, cards }
  }, [ids, rows, cards, reduceMotion])
  useEffect(
    () => () => {
      for (const timer of ghostTimers.current) window.clearTimeout(timer)
    },
    [],
  )

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (cards ? CARD_HEIGHT : ROW_HEIGHT),
    // 行高缓存按 key 存：key 带上形态，卡片 ↔ 表格切换时不会沿用另一形态量过的高度
    //（首帧断点未定时可能先按卡片量过，残留会让表格行间出现大段空白）
    getItemKey: (i) => `${cards ? 'card' : 'row'}-${i}`,
    overscan: 8,
    initialRect: { width: 1024, height: 400 },
  })

  const rowId = (i: number) => `${baseId}-row-${i}`
  const visibleCols = columns
  const template = useMemo(() => {
    const parts = visibleCols.map((c) => `minmax(${c.minWidth ?? '0'}, ${c.grow ?? 1}fr)`)
    if (selectable) parts.unshift('var(--zj-control-lg)')
    return parts.join(' ')
  }, [visibleCols, selectable])
  const gridStyle: CSSProperties = { gridTemplateColumns: template }

  const moveTo = (i: number, extend: boolean) => {
    if (rows.length === 0) return
    const next = Math.max(0, Math.min(rows.length - 1, i))
    setActive(next)
    virtualizer.scrollToIndex(next, { align: 'auto' })
    if (extend && selectable) {
      const from = anchor ?? active
      if (anchor === null) setAnchor(active)
      const [a, b] = from < next ? [from, next] : [next, from]
      setSel(new Set([...sel, ...ids.slice(a, b + 1)]))
    } else {
      setAnchor(null)
    }
  }

  const toggle = (id: string) => {
    const next = new Set(sel)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSel(next)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 400) / ROW_HEIGHT) - 1)
    const handled = () => e.preventDefault()
    switch (e.key) {
      case 'ArrowDown':
        handled()
        moveTo(active + 1, e.shiftKey)
        break
      case 'ArrowUp':
        handled()
        moveTo(active - 1, e.shiftKey)
        break
      case 'Home':
        handled()
        moveTo(0, e.shiftKey)
        break
      case 'End':
        handled()
        moveTo(rows.length - 1, e.shiftKey)
        break
      case 'PageDown':
        handled()
        moveTo(active + page, e.shiftKey)
        break
      case 'PageUp':
        handled()
        moveTo(active - page, e.shiftKey)
        break
      case ' ':
        if (selectable && ids[active]) {
          handled()
          toggle(ids[active])
        }
        break
      case 'Enter': {
        const row = rows[active]
        if (row && onRowOpen) {
          handled()
          onRowOpen(row)
        }
        break
      }
      case 'a':
      case 'A':
        if (selectable && (e.metaKey || e.ctrlKey)) {
          handled()
          setSel(new Set(ids))
        }
        break
      case 'Escape':
        if (selectable && sel.size > 0) {
          handled()
          setSel(new Set())
        }
        break
    }
  }

  const onRowClick = (i: number, e: MouseEvent) => {
    setActive(i)
    const id = ids[i]
    if (selectable && id && (e.shiftKey || e.metaKey || e.ctrlKey)) {
      if (e.shiftKey) {
        const [a, b] = active < i ? [active, i] : [i, active]
        setSel(new Set([...sel, ...ids.slice(a, b + 1)]))
      } else toggle(id)
      return
    }
    const row = rows[i]
    if (row && onRowOpen) onRowOpen(row)
  }

  const allState: boolean | 'indeterminate' =
    sel.size === 0 ? false : sel.size === rows.length ? true : 'indeterminate'

  if (rows.length === 0 && empty) {
    return <div className={className}>{empty}</div>
  }

  const items = virtualizer.getVirtualItems()

  return (
    <div
      ref={scrollRef}
      role="grid"
      tabIndex={0}
      aria-label={aria['aria-label']}
      aria-rowcount={rows.length + (cards ? 0 : 1)}
      aria-colcount={columns.length + (selectable ? 1 : 0)}
      aria-multiselectable={selectable || undefined}
      aria-activedescendant={rows.length ? rowId(active) : undefined}
      data-layout={cards ? 'cards' : 'table'}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        if (e.target !== e.currentTarget) return
        let visible = true
        try {
          visible = e.currentTarget.matches(':focus-visible')
        } catch {}
        setKeyboardFocus(visible)
      }}
      onBlur={() => setKeyboardFocus(false)}
      className={cx(
        'relative overflow-auto rounded-card border border-line-hairline bg-surface-card outline-hidden',
        viewportClassName,
        className,
      )}
    >
      {!cards && (
        <div
          role="row"
          aria-rowindex={1}
          style={gridStyle}
          className="sticky top-0 z-(--zj-z-raised) grid h-(--zj-control-md) items-center border-b border-line-hairline bg-surface-card px-2 text-small text-text-muted"
        >
          {selectable && (
            <div role="columnheader" className="flex items-center justify-center">
              <Checkbox
                aria-label="全选"
                checked={allState}
                tabIndex={-1}
                onCheckedChange={() => setSel(allState === true ? new Set() : new Set(ids))}
              />
            </div>
          )}
          {columns.map((c) => (
            <div
              key={c.key}
              role="columnheader"
              title={c.header}
              className={cx('truncate px-2', c.align === 'end' && 'text-right')}
            >
              {c.header}
            </div>
          ))}
        </div>
      )}
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {items.map((v) => {
          const row = rows[v.index] as T
          const id = ids[v.index] as string
          const isSelected = sel.has(id)
          const isActive = v.index === active
          const common = {
            id: rowId(v.index),
            role: 'row',
            'aria-rowindex': v.index + (cards ? 1 : 2),
            'aria-selected': selectable ? isSelected : undefined,
            'data-active': isActive || undefined,
            'data-selected': isSelected || undefined,
            onClick: (e: MouseEvent) => onRowClick(v.index, e),
          } as const
          const ring =
            isActive &&
            keyboardFocus &&
            'outline-2 outline-solid -outline-offset-2 outline-focus-ring'
          const positioned: CSSProperties = { transform: `translateY(${v.start}px)` }
          if (cards) {
            return (
              <div
                key={id}
                {...common}
                data-index={v.index}
                ref={virtualizer.measureElement}
                style={positioned}
                className="zj-table__row absolute inset-x-0 top-0 p-2"
              >
                <div
                  className={cx(
                    'flex items-start gap-3 rounded-control border border-line-hairline p-3 transition-colors',
                    isSelected ? 'bg-surface-raised' : 'bg-surface-card hover:bg-surface-hover',
                    ring,
                  )}
                >
                  {selectable && (
                    <span
                      role="gridcell"
                      className="flex h-(--zj-type-body-line-height) items-center"
                    >
                      <Checkbox
                        aria-label="选择"
                        checked={isSelected}
                        tabIndex={-1}
                        onClick={(e) => e.stopPropagation()}
                        onCheckedChange={() => toggle(id)}
                      />
                    </span>
                  )}
                  <CardBody row={row} columns={columns} />
                </div>
              </div>
            )
          }
          return (
            <div
              key={id}
              {...common}
              style={{ ...positioned, ...gridStyle, height: ROW_HEIGHT }}
              className={cx(
                'zj-table__row absolute inset-x-0 top-0 grid cursor-default items-center border-b border-line-hairline px-2 text-body transition-colors',
                isSelected ? 'bg-surface-raised' : 'hover:bg-surface-hover',
                ring,
              )}
            >
              {selectable && (
                <div role="gridcell" className="flex items-center justify-center">
                  <Checkbox
                    aria-label="选择"
                    checked={isSelected}
                    tabIndex={-1}
                    onClick={(e) => e.stopPropagation()}
                    onCheckedChange={() => toggle(id)}
                  />
                </div>
              )}
              {columns.map((c) => (
                <div
                  key={c.key}
                  role="gridcell"
                  className={cx(
                    'flex min-w-0 items-center px-2',
                    c.align === 'end' && 'justify-end',
                    c.mono && 'font-mono text-small',
                  )}
                >
                  {cellContent(c.cell(row))}
                </div>
              ))}
            </div>
          )
        })}
        {ghosts.map((g) => (
          <div
            key={g.key}
            aria-hidden
            style={{
              ...(cards ? {} : { ...gridStyle, height: ROW_HEIGHT }),
              ...positioned(g.top),
            }}
            className={cx(
              'zj-table__row zj-table__row--out absolute inset-x-0 top-0',
              cards ? 'p-2' : 'grid items-center border-b border-line-hairline px-2 text-body',
            )}
          >
            {cards ? (
              <div className="flex items-start gap-3 rounded-control border border-line-hairline bg-surface-card p-3">
                <CardBody row={g.row} columns={columns} />
              </div>
            ) : (
              <>
                {selectable && <div />}
                {columns.map((c) => (
                  <div
                    key={c.key}
                    className={cx(
                      'flex min-w-0 items-center px-2',
                      c.align === 'end' && 'justify-end',
                      c.mono && 'font-mono text-small',
                    )}
                  >
                    {cellContent(c.cell(g.row))}
                  </div>
                ))}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 残影行只做定位：和真实行一样用 translateY 落在原来的位置 */
function positioned(top: number): CSSProperties {
  return { transform: `translateY(${top}px)` }
}

function CardBody<T>({ row, columns }: { row: T; columns: readonly Column<T>[] }) {
  const title = columns.find((c) => c.mobile === 'title') ?? columns[0]
  const trailing = columns.filter((c) => c.mobile === 'trailing')
  const meta = columns.filter(
    (c) => c !== title && c.mobile !== 'trailing' && c.mobile !== 'hidden',
  )
  return (
    <div role="gridcell" className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        {/* 标题不整段 truncate：纯文本标题由 cellContent 包成单行省略（效果同前）；
            元素标题（如设备名+状态徽标）自己管换行与截断，否则长名会在 flex 里被
            右侧 trailing 直接挤断、连省略号都出不来（G2） */}
        <span className="min-w-0 flex-1 text-body font-medium text-text-primary">
          {cellContent(title?.cell(row))}
        </span>
        {trailing.map((c) => (
          <span key={c.key} className="shrink-0">
            {c.cell(row)}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 text-small text-text-muted">
        {meta.map((c) => (
          <span key={c.key} className={cx('min-w-0 truncate', c.mono && 'font-mono')}>
            <span className="sr-only">{c.header}：</span>
            {c.cell(row)}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * 单元格内容：文字包一层 span 以便省略号截断；元素（状态、徽标）直接作为 flex 子项垂直居中，
 * 不再按基线对齐（行内块的基线和正文不一致，会比同行文字高出一截）。
 */
function cellContent(node: ReactNode): ReactNode {
  return typeof node === 'string' || typeof node === 'number' ? (
    <span className="min-w-0 truncate">{node}</span>
  ) : (
    node
  )
}
