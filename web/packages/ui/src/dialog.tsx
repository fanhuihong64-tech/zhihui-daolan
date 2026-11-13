import { X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog as D } from 'radix-ui'
import type { ReactElement, ReactNode } from 'react'
import { IconButton } from './button.tsx'
import { cx } from './lib/cx.ts'
import { useReturnFocus } from './lib/focus.ts'
import { usePresets } from './lib/motion.tsx'
import { icon } from './lib/styles.ts'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  /** 一句话说明后果（读屏会在标题后读出） */
  description?: ReactNode
  children?: ReactNode
  /** 底部操作区：从右到左依次是主操作、取消 */
  footer?: ReactNode
  /** 打开的触发元素（可选；也可以完全受控） */
  trigger?: ReactElement
  /**
   * 宽度档位：default 480 / wide 640 / fullscreen 平板与电脑同 wide，手机铺满整屏
   * （选位这类要在大底图上精确操作的内容，手机上按整页处理）。
   */
  width?: 'default' | 'wide' | 'fullscreen'
  /**
   * 叠在另一层弹层（抽屉 Sheet）之上打开时用：遮罩与框整体抬到 modal 与 popover 之间。
   * 默认层级里第二层遮罩（z-overlay 1100）盖不住第一层抽屉内容（z-modal 1200），
   * 抽屉不会被压暗、标题还露在弹窗上沿（R13）。抬层后仍低于 popover（1300）与 toast（1400），
   * 框内下拉与通知不受影响。
   */
  stacked?: boolean
  /** 阻止点遮罩关闭（有未保存内容时） */
  dismissible?: boolean
}

/**
 * 对话框：焦点锁在框内，Esc 关闭，关闭后焦点回到触发元素。
 * 进场淡入 + 上移 8px + 0.98 → 1；减弱动效时只淡入。
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  trigger,
  width = 'default',
  dismissible = true,
  stacked = false,
}: DialogProps) {
  const p = usePresets()
  const returnFocus = useReturnFocus()
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            {/* will-change-transform：遮罩单独成合成层统一混合。否则淡入结束后遮罩被并回页面瓦片，
                重绘过和没重绘的瓦片混合精度不同，会出现按 256px 瓦片分块的深浅色带 */}
            <D.Overlay asChild forceMount>
              <motion.div
                variants={p.overlay}
                initial="hidden"
                animate="visible"
                exit="exit"
                className={cx(
                  'fixed inset-0 bg-surface-overlay will-change-transform',
                  // 叠层弹窗（在另一个弹窗上再开一层）用令牌的叠层层级，压过普通弹窗、低于浮层
                  stacked ? 'z-(--zj-z-overlay-stacked)' : 'z-(--zj-z-overlay)',
                )}
              />
            </D.Overlay>
            <div
              className={cx(
                'pointer-events-none fixed inset-0 flex items-end justify-center p-4 tablet:items-center',
                width === 'fullscreen' && 'max-tablet:items-stretch max-tablet:p-0',
                stacked ? 'z-(--zj-z-modal-stacked)' : 'z-(--zj-z-modal)',
              )}
            >
              <D.Content
                asChild
                forceMount
                {...(trigger ? {} : returnFocus)}
                onPointerDownOutside={(e) => {
                  if (!dismissible) e.preventDefault()
                }}
              >
                <motion.div
                  variants={p.dialog}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className={cx(
                    'pointer-events-auto flex max-h-full w-full flex-col overflow-hidden rounded-panel border border-line-hairline bg-surface-card text-text-primary shadow-lg outline-hidden',
                    width === 'wide' || width === 'fullscreen'
                      ? 'max-w-(--zj-layout-dialog-wide)'
                      : 'max-w-(--zj-layout-dialog)',
                    width === 'fullscreen' &&
                      'max-tablet:max-h-none max-tablet:h-full max-tablet:max-w-none max-tablet:rounded-none max-tablet:border-0',
                  )}
                >
                  <div className="flex items-start justify-between gap-4 px-6 pt-6">
                    <div className="flex flex-col gap-1">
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
                  {children && <div className="min-h-0 overflow-y-auto px-6 pt-4">{children}</div>}
                  <div className="flex flex-wrap items-center justify-end gap-2 px-6 pt-6 pb-6">
                    {footer}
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

/** 对话框里的"取消"等关闭按钮：<DialogClose><Button>取消</Button></DialogClose> */
export const DialogClose = D.Close
