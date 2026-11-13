import { Link } from '@tanstack/react-router'
import { cx, focusRing, Notice } from '@zhijing/ui'
import { useTenantHealth } from '../../api/brain.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useCurrentProject } from '../../shell/project.ts'

/**
 * 概览页的运行提醒（B3-4）：只列与自己项目有关的两项——下发卡住、路网重算失败。
 * 一切正常时不出现，不占版面。平台级检查只在平台总控 → 系统里看。
 */
export function TenantHealthBar() {
  const session = useSession()
  const current = useCurrentProject()
  const enabled =
    Boolean(current.project) &&
    can(session, 'device.slot.manage') &&
    can(session, 'space.route.manage')
  const health = useTenantHealth(enabled)
  const issues = (health.data?.items ?? []).filter((item) => item.status !== 'ok')
  if (!enabled || issues.length === 0) return null
  const keepP = (prev: Record<string, unknown>) => ({ p: prev.p }) as never
  return (
    <Notice
      tone="warning"
      action={
        <Link
          to={issues[0]?.link === '/release' ? '/release' : '/space'}
          search={keepP}
          className={cx(
            focusRing,
            'text-small whitespace-nowrap underline-offset-4 hover:underline',
          )}
        >
          去处理
        </Link>
      }
    >
      <span className="flex flex-col gap-1">
        {issues.map((item) => (
          <span key={item.key}>
            {item.name}：{item.message}
          </span>
        ))}
      </span>
    </Notice>
  )
}
