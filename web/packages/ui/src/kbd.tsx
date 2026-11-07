import { cx } from './lib/cx.ts'

const isMac = () =>
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

const SYMBOL: Record<string, string> = {
  shift: '⇧',
  alt: '⌥',
  enter: '↵',
  esc: 'Esc',
  space: '空格',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
}

/** 把 mod 显示为 ⌘（苹果）或 Ctrl（其他） */
export function keyLabel(key: string, mac = isMac()): string {
  const k = key.toLowerCase()
  if (k === 'mod') return mac ? '⌘' : 'Ctrl'
  if (k === 'alt' && !mac) return 'Alt'
  if (k === 'shift' && !mac) return 'Shift'
  return SYMBOL[k] ?? (key.length === 1 ? key.toUpperCase() : key)
}

export interface KbdProps {
  keys: readonly string[]
  /** inverse：放在墨底 Tooltip 里 */
  tone?: 'default' | 'inverse'
  className?: string
}

/** 键帽：等宽小字，细线描边；组合键逐个显示 */
export function Kbd({ keys, tone = 'default', className }: KbdProps) {
  const labels = keys.map((k) => keyLabel(k))
  return (
    <span className={cx('inline-flex items-center gap-1', className)}>
      <span className="sr-only">{labels.join(' + ')}</span>
      {labels.map((label, i) => (
        <kbd
          // biome-ignore lint/suspicious/noArrayIndexKey: 键序固定
          key={i}
          aria-hidden
          className={cx(
            'inline-flex items-center justify-center rounded-tag border px-1 font-mono text-caption',
            tone === 'inverse'
              ? 'h-4 min-w-4 border-text-inverse leading-none text-text-inverse opacity-80'
              : 'h-6 min-w-6 border-line-strong bg-surface-card text-text-secondary',
          )}
        >
          {label}
        </kbd>
      ))}
    </span>
  )
}
