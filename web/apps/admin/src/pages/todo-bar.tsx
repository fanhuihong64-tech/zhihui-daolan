import { Link } from '@tanstack/react-router'
import { cx, focusRing } from '@zhijing/ui'
import { useProjectProgress } from '../api/queries.ts'

const keepP = (extra: Record<string, string> = {}) =>
  ((prev: Record<string, unknown>) => ({ p: prev.p, ...extra })) as never

/**
 * 待办提醒（A7）：管理员首页与点位列表顶部常驻——缺照片、讲解未生成、
 * 没英文、类型待确认、有屏离线，点一项跳到对应的地方处理。
 */
export function TodoBar({
  projectId,
  offlineCount,
  className,
}: {
  projectId: string | undefined
  /** 有屏离线只在概览页有现成数据时传 */
  offlineCount?: number
  className?: string
}) {
  const progress = useProjectProgress(projectId)
  const p = progress.data
  if (!p && !offlineCount) return null
  const missingAudio = p ? Math.max(0, p.pois - p.poisWithAudio) : 0
  const items: {
    key: string
    text: string
    to: '/space' | '/content' | '/devices'
    search?: Record<string, string>
  }[] = [
    ...(p && p.poisMissingPhoto > 0
      ? [{ key: 'photo', text: `${p.poisMissingPhoto} 个点位缺照片`, to: '/space' as const }]
      : []),
    ...(missingAudio > 0
      ? [{ key: 'audio', text: `${missingAudio} 个点位讲解未生成`, to: '/content' as const }]
      : []),
    ...(p && p.poisMissingEn > 0
      ? [{ key: 'en', text: `${p.poisMissingEn} 个点位没英文`, to: '/content' as const }]
      : []),
    ...(p && p.poisTypeUnconfirmed > 0
      ? [
          {
            key: 'type',
            text: `${p.poisTypeUnconfirmed} 个点位类型待确认`,
            to: '/space' as const,
            search: { todo: 'type' },
          },
        ]
      : []),
    ...(offlineCount
      ? [{ key: 'offline', text: `${offlineCount} 台屏离线`, to: '/devices' as const }]
      : []),
  ]
  if (items.length === 0) return null
  return (
    <div
      role="region"
      className={cx(
        'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line-hairline bg-surface-card px-4 py-3',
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
          className={cx(
            focusRing,
            'text-small text-text-secondary underline-offset-4 transition-colors hover:text-text-primary hover:underline',
          )}
        >
          {item.text}
        </Link>
      ))}
    </div>
  )
}
