import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button, IconButton } from './button.tsx'
import { cx } from './lib/cx.ts'
import { usePresets } from './lib/motion.tsx'
import { useAnySheetOpen } from './lib/sheet-presence.ts'
import { icon } from './lib/styles.ts'

export type ToastTone = 'neutral' | 'success' | 'danger'

export interface ToastInput {
  title: string
  description?: string
  tone?: ToastTone
  /** 撤销：显示"撤销"按钮，点击后执行并关闭 */
  onUndo?: () => void
  /** 自动关闭（毫秒），默认 5000；带撤销的默认 8000；0 表示不自动关闭 */
  duration?: number
}

interface ToastItem extends ToastInput {
  id: number
}

interface ToastApi {
  toast: (input: ToastInput) => number
  dismiss: (id: number) => void
}

/** 同一文案在这个窗口内重复触发只保留一条（批量保存的乐观回包与通知各弹一次时去重） */
export const TOAST_DEDUPE_MS = 1500

const ToastContext = createContext<ToastApi | null>(null)

/** 发通知：const { toast } = useToast(); toast({ title: '已删除 3 个点位', onUndo }) */
export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) throw new Error('useToast 需要在 <ZjProvider> 内使用')
  return api
}

const toneIcon: Record<ToastTone, ReactNode> = {
  neutral: <Info {...icon} aria-hidden className="text-text-muted" />,
  success: <CircleCheck {...icon} aria-hidden className="text-status-success" />,
  danger: <CircleAlert {...icon} aria-hidden className="text-status-danger" />,
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const seq = useRef(0)
  /** 最近弹过的文案：同一条在 TOAST_DEDUPE_MS 内再来就不叠第二张 */
  const recent = useRef(new Map<string, { id: number; at: number }>())
  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id))
  }, [])
  const toast = useCallback((input: ToastInput) => {
    const now = Date.now()
    const key = `${input.title}\u0000${input.description ?? ''}`
    for (const [k, v] of recent.current) if (now - v.at >= TOAST_DEDUPE_MS) recent.current.delete(k)
    const last = recent.current.get(key)
    if (last) return last.id
    seq.current += 1
    const id = seq.current
    recent.current.set(key, { id, at: now })
    // 最多同时 3 条，新的在下
    setItems((list) => [...list.slice(-2), { ...input, id }])
    return id
  }, [])
  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss])
  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport items={items} onDismiss={dismiss} />
    </ToastContext.Provider>
  )
}

/**
 * 通知位置：手机档默认在底部导航之上；桌面档在右下。抽屉打开期间一律移到顶部/左上，
 * 任何提示条都不会压住抽屉底栏按钮。
 */
function ToastViewport({
  items,
  onDismiss,
}: {
  items: ToastItem[]
  onDismiss: (id: number) => void
}) {
  const sheetOpen = useAnySheetOpen()
  return (
    <section
      aria-label="通知"
      className={cx(
        'pointer-events-none fixed right-0 left-0 z-(--zj-z-toast) flex flex-col items-center gap-2 p-4',
        sheetOpen
          ? 'top-0 tablet:right-auto tablet:items-start'
          : 'bottom-(--zj-layout-bottom-nav) tablet:right-0 tablet:bottom-0 tablet:left-auto tablet:items-end tablet:p-6',
      )}
    >
      <AnimatePresence initial={false}>
        {items.map((t) => (
          <ToastCard key={t.id} item={t} onDismiss={() => onDismiss(t.id)} />
        ))}
      </AnimatePresence>
    </section>
  )
}

export interface ToastCardProps {
  item: ToastInput
  onDismiss?: () => void
  /** 静态展示（组件预览页）：不计时、不进场 */
  static?: boolean
  className?: string
}

/** 单条通知：读屏以 status 播报；悬停或聚焦时暂停计时；Esc 关闭 */
export function ToastCard({
  item,
  onDismiss,
  static: isStatic = false,
  className,
}: ToastCardProps) {
  const p = usePresets()
  const [paused, setPaused] = useState(false)
  const duration = item.duration ?? (item.onUndo ? 8000 : 5000)

  useEffect(() => {
    if (isStatic || paused || duration === 0 || !onDismiss) return
    const timer = setTimeout(onDismiss, duration)
    return () => clearTimeout(timer)
  }, [isStatic, paused, duration, onDismiss])

  return (
    <motion.div
      layout={!isStatic}
      variants={p.toast}
      initial={isStatic ? false : 'hidden'}
      animate="visible"
      exit="exit"
      role="status"
      aria-live="polite"
      aria-atomic
      tabIndex={-1}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onDismiss?.()
      }}
      className={cx(
        'pointer-events-auto flex w-full max-w-(--zj-layout-toast) items-start gap-3 rounded-card border border-line-hairline bg-surface-card p-3 text-text-primary shadow-lg outline-hidden',
        className,
      )}
    >
      <span className="flex h-(--zj-type-body-line-height) shrink-0 items-center">
        {toneIcon[item.tone ?? 'neutral']}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-body font-medium">{item.title}</p>
        {item.description && <p className="text-small text-text-secondary">{item.description}</p>}
      </div>
      {item.onUndo && (
        <Button
          size="sm"
          variant="secondary"
          className="-my-1"
          onClick={() => {
            item.onUndo?.()
            onDismiss?.()
          }}
        >
          撤销
        </Button>
      )}
      {onDismiss && (
        <IconButton label="关闭通知" size="sm" className="-my-1 -mr-1" onClick={onDismiss}>
          <X {...icon} aria-hidden />
        </IconButton>
      )}
    </motion.div>
  )
}
