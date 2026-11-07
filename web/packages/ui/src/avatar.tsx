import { Avatar as A } from 'radix-ui'
import { cx } from './lib/cx.ts'

export interface AvatarProps {
  name: string
  src?: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const sizeClass = {
  sm: 'size-6 text-caption',
  md: 'size-8 text-small',
  lg: 'size-12 text-body-large',
} as const

/** 头像的缩写：中文取姓名后两字，西文取首字母（最多两个） */
export function initials(name: string): string {
  const n = name.trim()
  if (!n) return '?'
  if (/[\u4e00-\u9fff]/.test(n)) return [...n].slice(-2).join('')
  const parts = n.split(/\s+/).filter(Boolean)
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}

/** 头像：图片加载失败或没有图片时显示姓名缩写 */
export function Avatar({ name, src, size = 'md', className }: AvatarProps) {
  return (
    <A.Root
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-round border border-line-hairline bg-surface-raised align-middle',
        sizeClass[size],
        className,
      )}
    >
      {src && <A.Image src={src} alt={name} className="size-full object-cover" />}
      <A.Fallback
        delayMs={src ? 400 : undefined}
        aria-label={name}
        role="img"
        className="font-medium text-text-secondary"
      >
        {size === 'sm' ? initials(name).slice(-1) : initials(name)}
      </A.Fallback>
    </A.Root>
  )
}
