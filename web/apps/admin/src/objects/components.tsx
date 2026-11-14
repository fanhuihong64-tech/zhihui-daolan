import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react'
import './tokens.css'
import './components.css'

/**
 * 五种物件与 StepDot 的基件。外观只认 data-state：
 * - 状态可以由 props 强制（样板页并排展示），也可以由指针交互自己得出；
 * - 拖动用原生 pointer 事件 + 指针捕获，拖到哪个凹槽用命中测试判断，不加依赖。
 */

export type ObjectState = 'hover' | 'active' | 'disabled' | 'selected' | 'over'

const DRAG_EVENT = 'zj-object-drag'
export const SLOT_ATTR = 'data-zj-slot'

export interface DragDetail {
  id: string
  slot: string | null
}

const cx = (...parts: Array<string | false | null | undefined>) =>
  parts.filter((part): part is string => Boolean(part)).join(' ')

function announce(detail: DragDetail) {
  window.dispatchEvent(new CustomEvent<DragDetail>(DRAG_EVENT, { detail }))
}

/** 指针下的凹槽（拖起时抓手件已经让开指针，命中不会落回自己） */
export function slotAt(x: number, y: number): string | null {
  const hit = document.elementFromPoint?.(x, y)
  const slot = hit instanceof Element ? hit.closest<HTMLElement>(`[${SLOT_ATTR}]`) : null
  return slot?.getAttribute(SLOT_ATTR) ?? null
}

/* ── 纸面 ─────────────────────────────────────────────────────── */

export interface SurfaceProps {
  state?: ObjectState
  className?: string
  children?: ReactNode
}

export function Surface({ state, className, children }: SurfaceProps) {
  return (
    <div className={cx('zj-obj-surface', className)} data-state={state}>
      {children}
    </div>
  )
}

/* ── 卡片 ─────────────────────────────────────────────────────── */

export interface CardProps {
  state?: ObjectState
  selected?: boolean
  disabled?: boolean
  /** 重点卡：晨光渐变 1px 描边 */
  accent?: boolean
  onClick?: () => void
  className?: string
  children?: ReactNode
}

export function Card({
  state,
  selected,
  disabled,
  accent,
  onClick,
  className,
  children,
}: CardProps) {
  const [hover, setHover] = useState(false)
  const [active, setActive] = useState(false)
  const live = disabled
    ? 'disabled'
    : active
      ? 'active'
      : selected
        ? 'selected'
        : hover
          ? 'hover'
          : undefined
  const resolved = state ?? live
  return (
    <button
      type="button"
      className={cx('zj-obj-card', className)}
      data-state={resolved}
      data-accent={accent ? '' : undefined}
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => {
        setHover(false)
        setActive(false)
      }}
      onPointerDown={() => setActive(true)}
      onPointerUp={() => setActive(false)}
    >
      {children}
    </button>
  )
}

/* ── 按钮 ─────────────────────────────────────────────────────── */

export type ButtonVariant = 'primary' | 'secondary' | 'danger'

export interface ObjButtonProps {
  variant?: ButtonVariant
  state?: ObjectState
  disabled?: boolean
  /** 主 / 次按钮点击即执行；危险按钮按住 holdMs 后执行 */
  onPress?: () => void
  holdMs?: number
  className?: string
  children?: ReactNode
}

export function ObjButton({
  variant = 'secondary',
  state,
  disabled,
  onPress,
  holdMs = 1000,
  className,
  children,
}: ObjButtonProps) {
  const [hover, setHover] = useState(false)
  const [active, setActive] = useState(false)
  const [holding, setHolding] = useState(false)
  const timer = useRef<number | null>(null)
  const danger = variant === 'danger'

  const stopHold = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    setHolding(false)
  }

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  const live = disabled ? 'disabled' : active ? 'active' : hover ? 'hover' : undefined
  const resolved = state ?? live

  const press = () => {
    if (disabled) return
    setActive(true)
    if (!danger) return
    stopHold()
    setHolding(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setHolding(false)
      setActive(false)
      onPress?.()
    }, holdMs)
  }

  const release = () => {
    setActive(false)
    if (danger) stopHold()
  }

  return (
    <button
      type="button"
      className={cx('zj-obj-btn', className)}
      data-variant={variant}
      data-state={resolved}
      data-holding={holding ? 'true' : undefined}
      disabled={disabled}
      style={danger ? ({ '--zj-obj-hold': `${holdMs}ms` } as CSSProperties) : undefined}
      onClick={danger || disabled ? undefined : onPress}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => {
        setHover(false)
        release()
      }}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
    >
      {children}
      {danger ? (
        <span className="zj-obj-btn__hold" aria-hidden="true">
          <span className="zj-obj-btn__hold-fill" />
        </span>
      ) : null}
    </button>
  )
}

/* ── 抓手件 ───────────────────────────────────────────────────── */

export interface GripProps {
  id: string
  state?: ObjectState
  disabled?: boolean
  /** 松手落在凹槽上时带回凹槽的 id */
  onDrop?: (slot: string) => void
  className?: string
  children?: ReactNode
}

export function Grip({ id, state, disabled, onDrop, className, children }: GripProps) {
  const [hover, setHover] = useState(false)
  const [dragging, setDragging] = useState(false)
  const node = useRef<HTMLDivElement>(null)
  const from = useRef<{ x: number; y: number } | null>(null)

  const reset = () => {
    from.current = null
    setDragging(false)
    node.current?.style.removeProperty('--zj-drag-x')
    node.current?.style.removeProperty('--zj-drag-y')
  }

  const begin = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || state === 'disabled') return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    from.current = { x: event.clientX, y: event.clientY }
    setDragging(true)
    announce({ id, slot: null })
  }

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = from.current
    if (!start) return
    const style = node.current?.style
    style?.setProperty('--zj-drag-x', `${event.clientX - start.x}px`)
    style?.setProperty('--zj-drag-y', `${event.clientY - start.y}px`)
    announce({ id, slot: slotAt(event.clientX, event.clientY) })
  }

  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!from.current) return
    const slot = slotAt(event.clientX, event.clientY)
    reset()
    announce({ id, slot: null })
    if (slot) onDrop?.(slot)
  }

  const cancel = () => {
    reset()
    announce({ id, slot: null })
  }

  const live = disabled ? 'disabled' : dragging ? 'active' : hover ? 'hover' : undefined
  const resolved = state ?? live

  return (
    <div
      ref={node}
      className={cx('zj-obj-grip', className)}
      data-state={resolved}
      data-dragging={dragging ? '' : undefined}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={cancel}
    >
      <span className="zj-obj-grip__handle" aria-hidden="true">
        <svg width="14" height="20" viewBox="0 0 14 20" aria-hidden="true" focusable="false">
          <path
            d="M1 5h12M1 10h12M1 15h12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="zj-obj-grip__label">{children}</span>
    </div>
  )
}

/* ── 凹槽 ─────────────────────────────────────────────────────── */

export interface SlotProps {
  id: string
  state?: ObjectState
  disabled?: boolean
  filled?: boolean
  className?: string
  children?: ReactNode
}

export function Slot({ id, state, disabled, filled, className, children }: SlotProps) {
  const [over, setOver] = useState(false)

  useEffect(() => {
    const onDrag = (event: Event) => {
      setOver((event as CustomEvent<DragDetail>).detail?.slot === id)
    }
    window.addEventListener(DRAG_EVENT, onDrag)
    return () => window.removeEventListener(DRAG_EVENT, onDrag)
  }, [id])

  const resolved = state ?? (disabled ? 'disabled' : over ? 'over' : undefined)

  return (
    <div
      className={cx('zj-obj-slot', className)}
      data-state={resolved}
      data-filled={filled ? '' : undefined}
      data-zj-slot={id}
    >
      <svg className="zj-obj-slot__outline" aria-hidden="true">
        <rect width="100%" height="100%" rx="15" />
      </svg>
      {children}
    </div>
  )
}

/* ── 流程记号 ─────────────────────────────────────────────────── */

export type StepStatus = 'done' | 'current' | 'todo'

export function StepDot({ status, className }: { status: StepStatus; className?: string }) {
  return <span className={cx('zj-obj-step', className)} data-status={status} aria-hidden="true" />
}
