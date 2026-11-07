import { cx } from './lib/cx.ts'

export interface SkeletonProps {
  /** 宽度类名，如 w-1/2、w-full */
  className?: string
  shape?: 'line' | 'block' | 'circle'
}

/**
 * 骨架：静态的抬起面占位，不闪烁、不扫光（循环动画只会吸引注意力）。
 * 读屏忽略骨架，加载状态由外层容器的 aria-busy 表达。
 */
export function Skeleton({ className, shape = 'line' }: SkeletonProps) {
  return (
    <span
      aria-hidden
      data-testid="skeleton"
      className={cx(
        'block bg-surface-raised',
        shape === 'line' && 'h-3 rounded-tag',
        shape === 'block' && 'rounded-control',
        shape === 'circle' && 'rounded-round',
        className,
      )}
    />
  )
}

/** 列表加载占位：n 行，每行一个圆形 + 两行文字，宽度错落 */
export function SkeletonList({ rows = 3, label = '正在加载' }: { rows?: number; label?: string }) {
  const widths = ['w-1/2', 'w-2/3', 'w-1/3', 'w-3/4']
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex flex-col gap-4">
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 静态占位
        <div key={i} className="flex items-center gap-3">
          <Skeleton shape="circle" className="size-8 shrink-0" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className={widths[i % widths.length]} />
            <Skeleton className={cx('h-2', widths[(i + 2) % widths.length])} />
          </div>
        </div>
      ))}
    </div>
  )
}
