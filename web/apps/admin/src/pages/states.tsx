import { toUserFacingError } from '@zhijing/sdk'
import { Button, EmptyState, icon, Skeleton } from '@zhijing/ui'
import { CloudOff, RotateCw } from 'lucide-react'

/** 写操作失败时的一句话：原因 + 下一步（界面不出现错误码） */
export function toUserMessage(error: unknown): string {
  const e = toUserFacingError(error)
  return e.status === 0 ? '连不上知径 API，稍后重试' : `${e.reason}：${e.action}`
}

/** 读接口失败：原因 + 下一步（界面不出现错误码） */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const e = toUserFacingError(error)
  const offline = e.status === 0
  return (
    <EmptyState
      icon={<CloudOff {...icon} aria-hidden />}
      title={offline ? '连不上知径 API' : e.reason}
      description={offline ? '确认 API 已启动（pnpm --filter @zhijing/api dev）后重试。' : e.action}
      action={
        <Button size="sm" leading={<RotateCw {...icon} aria-hidden />} onClick={onRetry}>
          重试
        </Button>
      }
    />
  )
}

/** 卡片里的占位行 */
export function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-hidden className="flex flex-col gap-4 px-4 py-4 tablet:px-6">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="w-1/2" />
          <Skeleton className="w-1/3" />
        </div>
      ))}
    </div>
  )
}
