import { Link } from '@tanstack/react-router'
import { cx, focusRing } from '@zhijing/ui'
import { ChevronRight } from 'lucide-react'
import { useProjectProgress } from '../api/queries.ts'
import { buildTodoItems } from './todo-filter.ts'

const keepP = (extra: Record<string, string> = {}) =>
  ((prev: Record<string, unknown>) => ({ p: prev.p, ...extra })) as never

/**
 * 待办提醒（A7 + R02/R30）：概览页与点位列表顶部常驻——缺照片、讲解未生成、
 * 没英文、类型待确认、有屏离线。每项是明显可点的条目（触控高 ≥44px），
 * 点一项跳到对应页并按行过滤（过滤键 todo，各页从路由 search 读）。
 */
export function TodoBar({
  projectId,
  offlineCount,
  className,
}: {
  projectId: string | undefined
  /** 有屏离线：概览页传设备离线数；空间页传设备位离线计数（见 space.tsx） */
  offlineCount?: number
  className?: string
}) {
  const progress = useProjectProgress(projectId)
  const items = buildTodoItems(progress.data, offlineCount)
  if (items.length === 0) return null
  return (
    <section
      className={cx(
        'flex flex-wrap items-center gap-2 rounded-card border border-line-hairline bg-surface-card px-4 py-3',
        className,
      )}
      aria-label="待办提醒"
    >
      <span className="text-small font-medium text-text-primary">待办</span>
      {items.map((item) => (
        <Link
          key={item.key}
          to={item.to}
          search={keepP(item.search)}
          data-todo={item.key}
          className={cx(
            focusRing,
            'inline-flex min-h-12 items-center gap-1 rounded-control border border-line-hairline px-3 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary',
          )}
        >
          {item.text}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ))}
    </section>
  )
}
