import {
  PERMISSIONS,
  type Permission,
  permissionCatalog,
  permissionModule,
  type Role,
} from '@zhijing/contract'
import { Button, EmptyState, icon, Select, useBreakpoint } from '@zhijing/ui'
import { Check, Eye, ShieldCheck } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { can, usePreview, useSession } from '../../auth/session.tsx'
import { withPreviewData } from '../shell.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { SCOPE_LABELS } from './labels.ts'
import { useRoles } from './members.tsx'
import { NoAccess, SettingsPage } from './settings-page.tsx'

const MODULE_LABELS: Record<string, string> = {
  identity: '组织与成员',
  platform: '平台',
  agent: '代理商',
  project: '项目',
  space: '空间与点位',
  device: '设备',
  content: '内容',
  release: '发布',
  ops: '运维',
}

/** 权限点按模块分组；只列这些角色里至少一个拥有的（套餐外的整组不出现） */
function groupPermissions(roles: Role[]) {
  const present = new Set<Permission>(roles.flatMap((r) => r.permissions))
  const groups = new Map<string, Permission[]>()
  for (const p of PERMISSIONS) {
    if (!present.has(p)) continue
    const module = permissionModule(p)
    groups.set(module, [...(groups.get(module) ?? []), p])
  }
  return [...groups.entries()]
}

function Granted({ yes }: { yes: boolean }) {
  return yes ? (
    <Check {...icon} role="img" aria-label="有" className="mx-auto text-text-primary" />
  ) : (
    <span className="block text-center text-text-muted">
      <span aria-hidden>—</span>
      <span className="sr-only">无</span>
    </span>
  )
}

/** 桌面：权限矩阵（只读）。行是权限点，列是角色。 */
function Matrix({ roles }: { roles: Role[] }) {
  const groups = groupPermissions(roles)
  return (
    <div className="overflow-auto rounded-card border border-line-hairline bg-surface-card">
      <table className="w-full border-collapse text-small">
        <thead>
          <tr className="border-b border-line-hairline">
            <th
              scope="col"
              className="sticky left-0 bg-surface-card px-4 py-3 text-left font-medium text-text-secondary"
            >
              权限点
            </th>
            {roles.map((r) => (
              <th
                key={r.key}
                scope="col"
                className="px-3 py-3 text-center font-medium whitespace-nowrap text-text-secondary"
              >
                {r.name}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map(([module, permissions]) => (
          <tbody key={module}>
            <tr className="border-t border-line-hairline">
              <th
                scope="rowgroup"
                colSpan={roles.length + 1}
                className="sticky left-0 bg-surface-raised px-4 py-2 text-left font-medium text-text-primary"
              >
                {MODULE_LABELS[module] ?? module}
              </th>
            </tr>
            {permissions.map((p) => (
              <tr key={p} className="border-t border-line-hairline">
                <th
                  scope="row"
                  className="sticky left-0 bg-surface-card px-4 py-2 text-left font-regular whitespace-nowrap"
                >
                  <span className="block text-text-primary">{permissionCatalog[p]}</span>
                  <span className="block font-mono text-caption text-text-muted">{p}</span>
                </th>
                {roles.map((r) => (
                  <td key={r.key} className="px-3 py-2">
                    <Granted yes={r.permissions.includes(p)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  )
}

/** 手机与平板：先选角色，再看它的权限点清单。 */
function RoleDetail({ role }: { role: Role }) {
  const groups = groupPermissions([role])
  return (
    <div className="flex flex-col gap-4 rounded-card border border-line-hairline bg-surface-card p-4">
      <div className="flex flex-col gap-1">
        <p className="text-body font-medium text-text-primary">{role.name}</p>
        <p className="text-small text-text-secondary">{role.description}</p>
        <p className="text-small text-text-muted">
          默认数据范围：{SCOPE_LABELS[role.defaultScope]} · 成员{' '}
          <span className="font-mono tabular-nums">{role.memberCount}</span> 人
        </p>
      </div>
      {groups.map(([module, permissions]) => (
        <div key={module} className="flex flex-col gap-2">
          <p className="text-small font-medium text-text-secondary">
            {MODULE_LABELS[module] ?? module}
          </p>
          <ul className="flex flex-col gap-1">
            {permissions.map((p) => (
              <li key={p} className="flex items-start gap-2 text-small text-text-primary">
                <Check {...icon} aria-hidden className="mt-1 shrink-0 text-text-muted" />
                {permissionCatalog[p]}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function Roles() {
  const session = useSession()
  const allowed = can(session, 'identity.role.read')
  const roles = useRoles(allowed)
  const { start } = usePreview()
  const desktop = useBreakpoint() === 'desktop'
  const items = roles.data ?? []
  const [selected, setSelected] = useState<string | null>(null)
  const current = items.find((r) => r.key === selected) ?? items[0]
  const canPreview = can(session, 'identity.role.preview') && !session.preview

  let body: ReactNode
  if (!allowed) body = <NoAccess />
  else if (roles.isPending) body = <RowsSkeleton rows={4} />
  else if (roles.isError) body = <LoadError error={roles.error} onRetry={() => roles.refetch()} />
  else if (items.length === 0)
    body = <EmptyState icon={<ShieldCheck {...icon} aria-hidden />} title="没有可用的角色" />
  else
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-3">
          <div className="w-full tablet:w-(--zj-layout-menu)">
            <Select
              aria-label="角色"
              value={current?.key}
              onValueChange={setSelected}
              options={items.map((r) => ({
                value: r.key,
                label: r.name,
                meta: `${r.memberCount} 人`,
              }))}
            />
          </div>
          {canPreview && current && (
            <Button
              variant="secondary"
              leading={<Eye {...icon} aria-hidden />}
              loading={start.isPending}
              onClick={() => start.mutate(current.key)}
            >
              以这个角色的视角查看
            </Button>
          )}
        </div>
        {desktop ? <Matrix roles={items} /> : current && <RoleDetail role={current} />}
      </div>
    )

  return (
    <SettingsPage
      tab="roles"
      title="角色与权限"
      description="内置角色随套餐生效，未开通的功能包不出现在矩阵里"
    >
      {body}
    </SettingsPage>
  )
}

export const SettingsRoles = withPreviewData(Roles)
