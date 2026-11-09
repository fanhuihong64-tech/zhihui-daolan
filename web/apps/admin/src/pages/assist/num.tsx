import { cx } from '@zhijing/ui'

/**
 * 数字用 Geist Mono 等宽、汉字单位保持正文字体：「1 分 05 秒」「今天 00:20 · 补发」。
 * 整段都用等宽字体时汉字会被撑开（「1 分 05 秒」变稀），所以只包数字。
 */
export function Num({ children, className }: { children: string; className?: string }) {
  const parts = children.split(/(\d+(?:[.:/]\d+)*)/)
  return (
    <span className={className}>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <span key={i} className={cx('font-mono tabular-nums')}>
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </span>
  )
}
