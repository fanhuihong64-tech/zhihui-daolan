import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { stickyScrollPaddingTop } from './preview-model.ts'

/** 吸顶预览块高写入滚动容器的 CSS 变量名（C01） */
export const PREVIEW_STICKY_HEIGHT_VAR = '--zj-preview-sticky-h'

/**
 * 吸顶预览外壳（B13 吸顶 + C01 防遮挡）：块本身 sticky 吸顶常驻；同时用
 * ResizeObserver 量块底边在滚动口内的实际位置，把父滚动容器需要的
 * scroll-padding-top 写进容器的 CSS 变量 --zj-preview-sticky-h 并让
 * scrollPaddingTop 引用它。
 * 这样编辑列里的控件被键盘聚焦或 scrollIntoView 时停在吸顶块下方，不被
 * 预览盖住（@narration 曾因此点不到「更新」按钮）；折叠/展开、横竖屏切换
 * 引起块高变化时 RO 即时跟着改。
 *
 * 前提：本元素的父元素就是滚动容器——桌面是编辑列 aside 本人，平板是
 * Sheet 的内部滚动区（children 的直父级），两处结构都满足。
 * 卸载时清掉写到容器上的样式，避免容器被复用时残留 padding。
 */
export function StickyPreviewShell({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const container = el?.parentElement
    if (!el || !container) return
    const apply = () => {
      // 直接量外壳底边相对滚动容器顶边的位置：外壳是首子元素且顶锚吸顶，
      // 自然位与吸顶位下这个差值不变，正是吸顶后盖住内容的高度。不按
      // 「块高 + 负 top」推导——容器内边距与负 top 抵消时推导会少算（C01 复验实测）。
      const px = stickyScrollPaddingTop(
        el.getBoundingClientRect().bottom,
        container.getBoundingClientRect().top,
      )
      container.style.setProperty(PREVIEW_STICKY_HEIGHT_VAR, `${px}px`)
      container.style.scrollPaddingTop = `var(${PREVIEW_STICKY_HEIGHT_VAR})`
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => {
      ro.disconnect()
      container.style.scrollPaddingTop = ''
      container.style.removeProperty(PREVIEW_STICKY_HEIGHT_VAR)
    }
  }, [])
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}
