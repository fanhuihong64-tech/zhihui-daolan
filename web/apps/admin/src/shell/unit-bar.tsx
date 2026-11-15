import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { toUserFacingError } from '@zhijing/sdk'
import { cx, focusRing, icon, Menu, useToast } from '@zhijing/ui'
import { ArrowLeft, ArrowLeftRight, Check, ChevronsUpDown, Gauge } from 'lucide-react'
import { authApi } from '../api/auth-client.ts'
import { levelTarget } from '../auth/access.ts'
import { enterProjectFlow } from '../auth/access-switch.ts'
import { applySession, sessionKey } from '../auth/apply-session.ts'
import { useSession, useSwitchTenant } from '../auth/session.tsx'
import { isPlatformSession } from './nav.ts'

/**
 * 进入某个单位（会话切到该租户）后按返回会话的 access 重新决定落地层：
 * 系统账号落到系统首页，只有项目级权限的账号落到自己的项目；不保留旧项目。
 * 给了 projectId 时再调 enter-project 进那个项目、落到它的首页。
 * 平台成员进入自己不是成员的客户单位 = 代客户操作（服务端审计 auth.tenant.entered）。
 */
export function useEnterUnit() {
  const switchTenant = useSwitchTenant()
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const enter = async (tenantId: string, opts: { projectId?: string } = {}) => {
    try {
      const session = await switchTenant.mutateAsync(tenantId)
      if (opts.projectId) {
        await enterProjectFlow(opts.projectId, {
          enterProject: (projectId) => authApi.enterProject({ projectId }),
          apply: (next) => applySession(client, next),
          refresh: () => client.invalidateQueries({ queryKey: sessionKey }),
          notify: ({ title, description }) => toast({ title, description, tone: 'danger' }),
          go: (target) => void navigate({ to: target.to, search: target.search } as never),
        })
        return
      }
      const target = levelTarget(session)
      void navigate(
        (target.kind === 'empty' ? { to: '/' } : { to: target.to, search: target.search }) as never,
      )
    } catch (e) {
      const err = toUserFacingError(e)
      toast({
        title: '没能进入这个单位',
        description: `${err.reason}。${err.action}`,
        tone: 'danger',
      })
      void client.invalidateQueries({ queryKey: sessionKey })
    }
  }
  return { enter, pending: switchTenant.isPending }
}

/**
 * 顶栏左侧的「身份条」：平台总控里显示「平台总控」；进入客户单位后显示「正在管理：<单位名>」，
 * 单位名可点开切换单位，平台成员另有「返回总控」。
 */
export function UnitBar({ compact }: { compact: boolean }) {
  const session = useSession()
  const { enter, pending } = useEnterUnit()

  if (isPlatformSession(session)) {
    return (
      <div className="flex min-w-0 items-center gap-2" data-testid="zj-unit-bar">
        <Gauge {...icon} aria-hidden className="shrink-0 text-text-muted" />
        <span className="truncate text-body font-medium text-text-primary">平台总控</span>
      </div>
    )
  }

  // 手机档顶栏放不下单位名，与其截成「演…」，不如不显示：当前项目在项目选择器里，
  // 换单位可在项目一览或更多面板里做
  if (compact) return null

  const others = session.tenants.filter((t) => t.id !== session.tenant.id && t.kind !== 'platform')
  const platform = session.platform
  const backToConsole = platform ? () => enter(platform.tenantId) : undefined
  const items = [
    { type: 'label' as const, label: '切换单位' },
    {
      label: session.tenant.name,
      icon: <Check {...icon} aria-hidden className="text-accent-primary" />,
      onSelect: () => {},
    },
    ...others.map((t) => ({
      label: t.name,
      icon: <ArrowLeftRight {...icon} aria-hidden />,
      onSelect: () => enter(t.id),
    })),
    ...(backToConsole
      ? [
          { type: 'separator' as const },
          {
            label: '返回平台总控',
            icon: <Gauge {...icon} aria-hidden />,
            onSelect: backToConsole,
          },
        ]
      : []),
  ]
  const switchable = others.length > 0 || Boolean(backToConsole)

  return (
    <div className="flex min-w-0 items-center gap-1" data-testid="zj-unit-bar">
      {platform && !compact && (
        <button
          type="button"
          onClick={backToConsole}
          disabled={pending}
          data-testid="zj-back-to-console"
          className={cx(
            focusRing,
            'inline-flex h-(--zj-control-sm) shrink-0 items-center gap-1 rounded-control px-2 text-small text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary',
          )}
        >
          <ArrowLeft {...icon} aria-hidden />
          返回总控
        </button>
      )}
      {platform && !compact && (
        <span aria-hidden className="mx-1 h-4 border-l border-line-hairline" />
      )}
      {!compact && <span className="shrink-0 text-small text-text-muted">正在管理</span>}
      {switchable ? (
        <Menu
          aria-label="切换单位"
          items={items}
          trigger={
            <button
              type="button"
              data-testid="zj-unit-switcher"
              aria-label={`正在管理：${session.tenant.name}，切换单位`}
              className={cx(
                focusRing,
                'inline-flex h-(--zj-control-sm) min-w-0 items-center gap-1 rounded-control px-2 text-body font-medium text-text-primary transition-colors hover:bg-surface-hover',
              )}
            >
              <span className="max-w-(--zj-layout-menu) truncate">{session.tenant.name}</span>
              <ChevronsUpDown {...icon} aria-hidden className="shrink-0 text-text-muted" />
            </button>
          }
        />
      ) : (
        <span className="max-w-(--zj-layout-menu) truncate px-2 text-body font-medium text-text-primary">
          {session.tenant.name}
        </span>
      )}
      <span aria-hidden className="mx-1 h-4 border-l border-line-hairline" />
    </div>
  )
}
