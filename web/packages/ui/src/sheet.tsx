import { X } from 'lucide-react'
import { AnimatePresence, motion, type PanInfo, useDragControls } from 'motion/react'
import { Dialog as D } from 'radix-ui'
import type { PointerEvent, ReactElement, ReactNode } from 'react'
import { useEffect } from 'react'
import { IconButton } from './button.tsx'
import { cx } from './lib/cx.ts'
import { useReturnFocus } from './lib/focus.ts'
import { usePresets, useReduceMotion } from './lib/motion.tsx'
import { setSheetPresent } from './lib/sheet-presence.ts'
import { icon } from './lib/styles.ts'
import { useBreakpoint } from './lib/use-media.ts'

export interface SheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  trigger?: ReactElement
  /** 强制方向；默认按断点：PC/平板右侧，手机底部 */
  side?: 'right' | 'bottom'
  /** 头部下方是否画一条细线；默认不画，保持既有 Sheet 的用法 */
  headerDivider?: boolean
}

/** 下拉超过这个距离（px）或速度（px/s）就关闭底部抽屉 */
export const SHEET_DISMISS_OFFSET = 120
export const SHEET_DISMISS_VELOCITY = 500

export function shouldDismissSheet(info: Pick<PanInfo, 'offset' | 'velocity'>): boolean {
  return info.offset.y > SHEET_DISMISS_OFFSET || info.velocity.y > SHEET_DISMISS_VELOCITY
}

/**
 * 属性面板 / 抽屉：PC 与平板从右侧滑入（宽 400），手机从底部升起，可按住把手下拉关闭。
 * 面板进出用弹簧（panel：阻尼比约 0.97，基本无过冲）；减弱动效时只淡入淡出、不能拖拽。
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  trigger,
  side,
  headerDivider = false,
}: SheetProps) {
  const p = usePresets()
  const returnFocus = useReturnFocus()
  const bp = useBreakpoint()
  const placement = side ?? (bp === 'mobile' ? 'bottom' : 'right')
  const bottom = placement === 'bottom'
  const drag = useDragControls()
  const reduce = useReduceMotion()

  // 抽屉打开期间让通知避开底栏（见 toast.tsx 的 ToastViewport）
  useEffect(() => {
    if (!open) return
    setSheetPresent(true)
    return () => setSheetPresent(false)
  }, [open])

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (shouldDismissSheet(info)) onOpenChange(false)
  }

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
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
            <D.Content asChild forceMount {...(trigger ? {} : returnFocus)}>
              <motion.div
                data-side={placement}
                variants={bottom ? p.sheetBottom : p.sheetRight}
                initial="hidden"
                animate="visible"
                exit="exit"
                drag={bottom && !reduce ? 'y' : false}
                dragListener={false}
                dragControls={drag}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0, bottom: 0.6 }}
                onDragEnd={onDragEnd}
                className={cx(
                  'fixed z-(--zj-z-modal) flex flex-col border-line-hairline bg-surface-card text-text-primary shadow-lg outline-hidden',
                  bottom
                    ? 'zj-sheet-bottom inset-x-0 bottom-0 rounded-t-panel border-t'
                    : 'inset-y-0 right-0 w-full max-w-(--zj-layout-sheet) border-l',
                )}
              >
                {bottom && (
                  <div
                    className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
                    onPointerDown={(e: PointerEvent) => drag.start(e)}
                    aria-hidden
                    data-testid="sheet-handle"
                  >
                    <span className="h-1 w-8 rounded-round bg-line-strong" />
                  </div>
                )}
                <div
                  data-sheet-header=""
                  data-divider={headerDivider ? 'true' : undefined}
                  className={cx(
                    'flex items-start justify-between gap-4 px-6',
                    bottom ? 'pt-2' : 'pt-6',
                    headerDivider && 'border-b border-line-hairline pb-3',
                  )}
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <D.Title className="text-title font-medium">{title}</D.Title>
                    {description ? (
                      <D.Description className="text-body text-text-secondary">
                        {description}
                      </D.Description>
                    ) : (
                      <D.Description className="sr-only">{title}</D.Description>
                    )}
                  </div>
                  <D.Close asChild>
                    <IconButton label="关闭" size="sm" className="-mt-1 -mr-2">
                      <X {...icon} aria-hidden />
                    </IconButton>
                  </D.Close>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
                {footer && (
                  <div className="flex items-center justify-end gap-2 border-t border-line-hairline px-6 py-4">
                    {footer}
                  </div>
                )}
              </motion.div>
            </D.Content>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  )
}
