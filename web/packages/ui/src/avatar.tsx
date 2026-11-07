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

const HAN = /\p{Script=Han}/u
const LETTER = /\p{L}/u

/**
 * 头像的缩写。
 * - 含汉字：取第一个汉字（人名是姓，"开发管理员"这类称呼是首字），一个字在小圆里最清楚；
 *   以前取后两字，"开发管理员"会显示成"理员"
 * - 西文：取前两个词的首字母（Li Na → LN），只有一个词取一个（zaaaki → Z）；跳过开头的数字与符号
 * - 都没有：?
 */
export function initials(name: string): string {
  const n = name.trim()
  const han = [...n].find((ch) => HAN.test(ch))
  if (han) return han
  const letters = n
    .split(/[\s._@-]+/)
    .map((part) => [...part].find((ch) => LETTER.test(ch)))
    .filter((ch): ch is string => Boolean(ch))
  if (letters.length === 0) return '?'
  return letters
    .slice(0, 2)
    .map((ch) => ch.toUpperCase())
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
        {size === 'sm' ? [...initials(name)][0] : initials(name)}
      </A.Fallback>
    </A.Root>
  )
}
