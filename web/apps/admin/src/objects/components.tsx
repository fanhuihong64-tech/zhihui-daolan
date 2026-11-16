import { ChevronDown } from 'lucide-react'
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  forwardRef,
  type InputHTMLAttributes,
  type MouseEvent,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import './tokens.css'
import './components.css'
import './layout.css'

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
      disabled={disabled || resolved === 'disabled'}
      aria-disabled={resolved === 'disabled' ? true : undefined}
      onClick={resolved === 'disabled' ? undefined : onClick}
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

/**
 * 链接要长得像按钮时用（站内导航仍是 <a>，能新开标签）：
 * `<Link {...objButtonAttrs('primary')} to="/devices">建设备位</Link>`
 */
export function objButtonAttrs(
  variant: ButtonVariant = 'secondary',
  extra?: string,
  size: 'sm' | 'md' = 'md',
) {
  return { className: cx('zj-obj-btn', extra), 'data-variant': variant, 'data-size': size } as const
}

/** 整行都能点开的卡片（设备行、项目行）：链接用，悬停态由 CSS :hover 给 */
export function cardAttrs(options?: { row?: boolean; accent?: boolean; extra?: string }) {
  return {
    className: cx('zj-obj-card', options?.row && 'zj-obj-card--row', options?.extra),
    ...(options?.accent ? { 'data-accent': '' } : {}),
  } as const
}

/** 按住满 1 秒后交给调用方的事件：按下时就把事件关键信息固化下来（React 事件在派发结束后 currentTarget 会清空） */
export interface ObjButtonHeldEvent {
  nativeEvent: Event
  currentTarget: EventTarget | null
  target: EventTarget | null
  defaultPrevented: boolean
  preventDefault: () => void
  stopPropagation: () => void
  isDefaultPrevented: () => boolean
  isPropagationStopped: () => boolean
}

export interface ObjButtonProps
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'onClick' | 'className' | 'children' | 'disabled' | 'type' | 'aria-label' | 'title'
  > {
  variant?: ButtonVariant
  state?: ObjectState
  disabled?: boolean
  /** 主 / 次按钮点击即执行；危险按钮按住 holdMs 后执行，并带回按下时的事件快照 */
  onPress?: (event?: ObjButtonHeldEvent) => void
  /** 兼容旧调用：执行后仍把原生事件交给调用方 */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  /** 忙时保持宽度、转圈、不可再点 */
  loading?: boolean
  holdMs?: number
  /** 只有图标的按钮必填 */
  ariaLabel?: string
  title?: string
  /** 顶栏与行内用的小号，仍带厚度 */
  size?: 'sm' | 'md'
  className?: string
  children?: ReactNode
}

/** 把 React 事件的当前状态固化成普通对象：派发结束后 currentTarget 会清空，按住 1 秒才能用 */
function heldEventOf(
  event: ReactPointerEvent<HTMLButtonElement> | ReactKeyboardEvent<HTMLButtonElement>,
): ObjButtonHeldEvent {
  let prevented = event.defaultPrevented
  return {
    nativeEvent: event.nativeEvent,
    currentTarget: event.currentTarget,
    target: event.target,
    get defaultPrevented() {
      return prevented
    },
    preventDefault: () => {
      prevented = true
      event.preventDefault()
    },
    stopPropagation: () => event.stopPropagation(),
    isDefaultPrevented: () => prevented,
    isPropagationStopped: () => false,
  }
}

export function ObjButton({
  variant = 'secondary',
  state,
  disabled,
  onPress,
  onClick,
  loading,
  holdMs = 1000,
  ariaLabel,
  title,
  size = 'md',
  className,
  children,
  onPointerEnter: onPointerEnterProp,
  onPointerLeave: onPointerLeaveProp,
  onPointerDown: onPointerDownProp,
  onPointerUp: onPointerUpProp,
  onPointerCancel: onPointerCancelProp,
  onKeyDown: onKeyDownProp,
  onKeyUp: onKeyUpProp,
  onBlur: onBlurProp,
  ...rest
}: ObjButtonProps) {
  const [hover, setHover] = useState(false)
  const [active, setActive] = useState(false)
  const [holding, setHolding] = useState(false)
  const timer = useRef<number | null>(null)
  /** 按住是从哪次指针 / 键盘事件开始的：满 1 秒后原样交给调用方，onClick 仍能拿到事件 */
  const heldEvent = useRef<ObjButtonHeldEvent | undefined>(undefined)
  /** 指针 / 键盘各自是否还按着：弹窗抢焦点导致的 blur 不能取消指针按住 */
  const pointerHeld = useRef(false)
  const keyHeld = useRef(false)
  const danger = variant === 'danger'
  const off = disabled || loading || state === 'disabled'

  const stopHold = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    heldEvent.current = undefined
    pointerHeld.current = false
    keyHeld.current = false
    setHolding(false)
  }

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )

  const live = off ? 'disabled' : active ? 'active' : hover ? 'hover' : undefined
  const resolved = state ?? live

  const press = (
    event: ReactPointerEvent<HTMLButtonElement> | ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    if (off) return
    setActive(true)
    if (!danger) return
    // 已经在计时：忽略键盘重复、重复 pointerdown，避免进度反复从头开始
    if (timer.current !== null) return
    heldEvent.current = heldEventOf(event)
    if ('pointerId' in event) pointerHeld.current = true
    else keyHeld.current = true
    setHolding(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      const held = heldEvent.current
      heldEvent.current = undefined
      pointerHeld.current = false
      keyHeld.current = false
      setHolding(false)
      setActive(false)
      onPress?.(held)
    }, holdMs)
  }

  /** 松开一种输入后结算：指针和键盘都松了才真的取消按住 */
  const settle = () => {
    setActive(false)
    if (!danger) return
    if (pointerHeld.current || keyHeld.current) return
    stopHold()
  }

  /**
   * 调用方（含 Radix Menu/Popover/Tooltip 通过 Slot 注入）的同名处理器先跑，
   * 它 preventDefault 了就不再走内置逻辑；否则两边都执行，不会互相盖掉。
   */
  const handlePointerEnter = (event: ReactPointerEvent<HTMLButtonElement>) => {
    onPointerEnterProp?.(event)
    if (event.defaultPrevented) return
    setHover(true)
  }
  const handlePointerLeave = (event: ReactPointerEvent<HTMLButtonElement>) => {
    onPointerLeaveProp?.(event)
    if (event.defaultPrevented) return
    setHover(false)
    pointerHeld.current = false
    settle()
  }
  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    onPointerDownProp?.(event)
    if (event.defaultPrevented) return
    press(event)
  }
  const handlePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    onPointerUpProp?.(event)
    if (event.defaultPrevented) return
    pointerHeld.current = false
    settle()
  }
  const handlePointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    onPointerCancelProp?.(event)
    if (event.defaultPrevented) return
    pointerHeld.current = false
    settle()
  }
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    onKeyDownProp?.(event)
    if (event.defaultPrevented || !danger) return
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (event.repeat) return
    press(event)
  }
  const handleKeyUp = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    onKeyUpProp?.(event)
    if (event.defaultPrevented || !danger) return
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    keyHeld.current = false
    settle()
  }
  const handleBlur = (event: ReactFocusEvent<HTMLButtonElement>) => {
    onBlurProp?.(event)
    if (event.defaultPrevented || !danger) return
    // 抽屉 / 对话框（Radix FocusScope）会在 pointerdown 后抢一次焦点：
    // 指针还按着就不算取消，否则嵌套弹窗里的按住永远到不了 1 秒。
    if (pointerHeld.current) return
    if (!keyHeld.current) return
    const next = event.relatedTarget
    if (next instanceof Node && event.currentTarget.contains(next)) return
    keyHeld.current = false
    stopHold()
  }

  return (
    <button
      type="button"
      className={cx('zj-obj-btn', className)}
      data-variant={variant}
      data-state={resolved}
      data-holding={holding ? 'true' : undefined}
      data-size={size}
      disabled={off}
      aria-disabled={resolved === 'disabled' ? true : undefined}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      title={title}
      style={danger ? ({ '--zj-obj-hold': `${holdMs}ms` } as CSSProperties) : undefined}
      {...rest}
      onClick={(event) => {
        if (danger || off) return
        onPress?.()
        onClick?.(event)
      }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleBlur}
    >
      {loading ? <span className="zj-obj-btn__spinner" aria-hidden="true" /> : null}
      <span className="zj-obj-btn__content" data-hidden={loading ? '' : undefined}>
        {children}
      </span>
      {danger && !off ? (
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
      aria-disabled={resolved === 'disabled' ? true : undefined}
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
      aria-disabled={resolved === 'disabled' ? true : undefined}
    >
      <svg className="zj-obj-slot__outline" aria-hidden="true">
        <rect width="100%" height="100%" rx="15" />
      </svg>
      {children}
    </div>
  )
}

/* ── 纸面面板：只能看的成组内容，没有影、没有圆角，靠一条上线与留白分组 ─── */

export interface PanelProps {
  title?: string
  meta?: ReactNode
  action?: ReactNode
  /** 读屏用的区块名（标题之外另有说法时给） */
  label?: string
  className?: string
  children: ReactNode
}

export function Panel({ title, meta, action, label, className, children }: PanelProps) {
  return (
    <section className={cx('zj-obj-panel', className)} aria-label={label ?? title}>
      {(title || action) && (
        <header className="zj-obj-panel__head">
          <div className="zj-obj-panel__titles">
            {title && <h2 className="zj-obj-panel__title">{title}</h2>}
            {meta && <p className="zj-obj-panel__meta">{meta}</p>}
          </div>
          {action}
        </header>
      )}
      <div className="zj-obj-panel__body">{children}</div>
    </section>
  )
}

/* ── 输入凹槽：能填进来的浅凹底 + 圆头虚线；聚焦时虚线变实线、底色抬亮 ─── */

export interface FieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'size' | 'aria-label'> {
  /** 读屏名，也用于极窄时收成图标后的提示 */
  label: string
  icon?: ReactNode
  className?: string
}

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, icon, className, value, onFocus, onBlur, ...rest },
  ref,
) {
  const [focused, setFocused] = useState(false)
  const filled = value !== undefined && String(value).length > 0
  return (
    <label
      className={cx('zj-obj-field', className)}
      data-state={focused ? 'over' : undefined}
      data-filled={filled ? '' : undefined}
    >
      {icon && <span className="zj-obj-field__icon">{icon}</span>}
      <span className="zj-obj-field__label">{label}</span>
      <input
        ref={ref}
        className="zj-obj-field__input"
        value={value}
        onFocus={(event) => {
          setFocused(true)
          onFocus?.(event)
        }}
        onBlur={(event) => {
          setFocused(false)
          onBlur?.(event)
        }}
        {...rest}
      />
    </label>
  )
})

/* ── 下拉选择：一个凹槽加一个箭头，选的是「哪一类」，不是一排页签 ───── */

export interface ObjSelectProps {
  label: string
  value: string
  onValueChange: (value: string) => void
  items: ReadonlyArray<{ value: string; label: string }>
  className?: string
}

export function ObjSelect({ label, value, onValueChange, items, className }: ObjSelectProps) {
  return (
    <label className={cx('zj-obj-select', className)}>
      <span className="zj-obj-field__label">{label}</span>
      <select
        className="zj-obj-select__input"
        value={value}
        aria-label={label}
        onChange={(event) => onValueChange(event.target.value)}
      >
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
      <ChevronDown className="zj-obj-select__chevron" aria-hidden />
    </label>
  )
}

/* ── 选中件：切换视图 / 筛选，只切不执行（和按钮的「按下就执行」分开） ─── */

export interface ChoiceProps {
  selected?: boolean
  onSelect: () => void
  /** tab 时给出 tablist 里的角色，否则按「切换」读 */
  role?: 'tab'
  className?: string
  children: ReactNode
}

export function Choice({ selected, onSelect, role, className, children }: ChoiceProps) {
  const shared = {
    className: cx('zj-obj-choice', className),
    'data-state': selected ? 'selected' : undefined,
    onClick: onSelect,
  }
  if (role === 'tab') {
    return (
      <button type="button" role="tab" aria-selected={Boolean(selected)} {...shared}>
        {children}
      </button>
    )
  }
  return (
    <button type="button" aria-pressed={Boolean(selected)} {...shared}>
      {children}
    </button>
  )
}

/* ── 状态记号：实心=在线，空心=没心跳，警告色实心=有告警（形状先分，颜色再补） ─── */

export type MarkKind = 'online' | 'offline' | 'warning' | 'fault' | 'pending' | 'retired'

const MARK_LABEL: Record<MarkKind, string> = {
  online: '在线',
  offline: '离线',
  warning: '告警',
  fault: '故障',
  pending: '待安装',
  retired: '已退役',
}

export function StatusMark({ kind, label }: { kind: MarkKind; label?: string }) {
  return (
    <span className="zj-obj-mark" data-kind={kind}>
      <span className="zj-obj-mark__dot" aria-hidden="true" />
      <span className="zj-obj-mark__label">{label ?? MARK_LABEL[kind]}</span>
    </span>
  )
}

/* ── 空状态：一个空凹槽 + 一个动词按钮，形状就是说明 ─────────────────── */

export function EmptySlot({
  title,
  className,
  children,
}: {
  title: string
  className?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <Slot id={`empty-${id}`} className={cx('zj-obj-empty', className)}>
      <span className="zj-obj-slot__name">{title}</span>
      <span className="zj-obj-slot__body">{children}</span>
    </Slot>
  )
}

/* ── 流程记号 ─────────────────────────────────────────────────── */

export type StepStatus = 'done' | 'current' | 'todo'

export function StepDot({ status, className }: { status: StepStatus; className?: string }) {
  return <span className={cx('zj-obj-step', className)} data-status={status} aria-hidden="true" />
}
