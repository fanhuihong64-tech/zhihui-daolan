import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router'
import { Button, buttonClass, EmptyState, icon } from '@zhijing/ui'
import { RotateCw, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isStaleBuildError, reloadForNewBuild } from './stale-build.ts'

/**
 * 路由的错误页（替换路由库自带的英文 "Something went wrong!"）。在外壳的内容区里显示，侧栏照常可用。
 * - 页面包载入失败（发了新版本，旧标签页要的文件已不存在）：自动刷新一次载入新版本；刚刷新过就请人手动刷新。
 * - 其它错误：已由入口的错误上报记下，给「重试」与「回到工作台」。
 */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const stale = isStaleBuildError(error)
  const router = useRouter()
  // 先按"正在刷新"显示，避免刷新前闪一下错误文案
  const [reloading, setReloading] = useState(stale)
  useEffect(() => {
    if (stale) setReloading(reloadForNewBuild())
  }, [stale])

  const retry = () => {
    reset()
    void router.invalidate()
  }

  let body: React.ReactNode
  if (stale && reloading)
    body = (
      <EmptyState
        icon={<RotateCw {...icon} aria-hidden />}
        title="后台已更新，正在载入新版本"
        description="页面会自动刷新一次。"
      />
    )
  else if (stale)
    body = (
      <EmptyState
        icon={<RotateCw {...icon} aria-hidden />}
        title="这一页没能载入"
        description="后台刚发布了新版本，这个窗口还是旧版本。刷新页面后再打开这一页。"
        action={
          <Button
            size="sm"
            leading={<RotateCw {...icon} aria-hidden />}
            onClick={() => window.location.reload()}
          >
            刷新页面
          </Button>
        }
      />
    )
  else
    body = (
      <EmptyState
        icon={<TriangleAlert {...icon} aria-hidden />}
        title="这一页出错了"
        description="错误已自动上报。可以重试，或先回到工作台。"
        action={
          <Button size="sm" leading={<RotateCw {...icon} aria-hidden />} onClick={retry}>
            重试
          </Button>
        }
        secondaryAction={
          <Link
            to="/"
            search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
            className={buttonClass('secondary', 'sm')}
            onClick={reset}
          >
            回到工作台
          </Link>
        }
      />
    )

  return (
    <main
      role="alert"
      className="mx-auto flex max-w-(--zj-layout-content) flex-col p-4 tablet:p-6 desktop:px-8"
    >
      {body}
    </main>
  )
}
