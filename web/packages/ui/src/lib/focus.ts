import { useRef } from 'react'

/**
 * 受控打开（没有 Trigger）的对话框、抽屉、命令面板：Radix 关闭时只把焦点还给 Trigger，
 * 没有 Trigger 就丢到 body。这里在打开时记下当时的焦点元素，关闭时还回去。
 */
export function useReturnFocus() {
  const previous = useRef<HTMLElement | null>(null)
  return {
    onOpenAutoFocus: () => {
      const el = document.activeElement
      previous.current = el instanceof HTMLElement && el !== document.body ? el : null
    },
    onCloseAutoFocus: (event: Event) => {
      const el = previous.current
      if (el?.isConnected) {
        event.preventDefault()
        el.focus({ preventScroll: true })
      }
      previous.current = null
    },
  }
}
