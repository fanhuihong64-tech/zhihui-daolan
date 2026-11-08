import { duration, ease } from '@zhijing/motion'
import { cx, useReduceMotion } from '@zhijing/ui'
import { animate } from 'motion/react'
import { useEffect, useRef } from 'react'

const fmt = new Intl.NumberFormat('zh-CN')

/**
 * 数字变化时从旧值补间到新值（320ms，标准曲线）；第一次出现直接显示，不从 0 数上来。
 * 减弱动效时直接跳到新值。等宽数字，读屏读最终值。
 */
export function Count({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef(value)
  const reduce = useReduceMotion()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const from = shown.current
    if (from === value || reduce) {
      shown.current = value
      el.textContent = fmt.format(value)
      return
    }
    const controls = animate(from, value, {
      duration: duration.slow,
      ease,
      onUpdate: (v) => {
        shown.current = v
        el.textContent = fmt.format(Math.round(v))
      },
    })
    return () => controls.stop()
  }, [value, reduce])

  return (
    <span className={cx('font-mono tabular-nums', className)}>
      <span ref={ref} aria-hidden="true">
        {fmt.format(shown.current)}
      </span>
      <span className="sr-only">{fmt.format(value)}</span>
    </span>
  )
}
