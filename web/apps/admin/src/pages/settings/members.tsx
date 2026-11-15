import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { Member, Role } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Badge,
  Button,
  type Column,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  icon,
  Menu,
  Select,
} from '@zhijing/ui'
import { Ellipsis, UserPlus, Users } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useStepUp } from '../../auth/step-up.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { formatTime, MEMBER_STATUS, scopeLabel } from './labels.ts'
import { ProjectScopePicker } from './role-scope.tsx'
import { needsProjectScope, scopeReady } from './role-scope-model.ts'
import { NoAccess, SettingsPage } from './settings-page.tsx'

const membersKey = ['member', 'list'] as const
export const rolesKey = ['role', 'list'] as const

export function useRoles(enabled = true) {
  return useQuery({
    queryKey: rolesKey,
    queryFn: async () => (await api.role.list()).items,
    enabled,
  })
}

function errorText(error: unknown): string {
  const e = toUserFacingError(error)
  return `${e.reason}。${e.action}`
}

function InviteDialog({
  open,
  onOpenChange,
  roles,
  run,
  initialRole,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  roles: Role[]
  run: <T>(fn: () => Promise<T>) => Promise<T>
  /** ⌘K「邀请一个编辑」带过来的角色 */
  initialRole?: string | undefined
}) {
  const client = useQueryClient()
  const [identifier, setIdentifier] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [roleKey, setRoleKey] = useState(initialRole ?? 'tenant.viewer')
  const [projectIds, setProjectIds] = useState<string[]>([])
  useEffect(() => {
    if (initialRole) setRoleKey(initialRole)
  }, [initialRole])
  const [error, setError] = useState<string | null>(null)
  const role = roles.find((r) => r.key === roleKey)
  const needsProjects = needsProjectScope(role)
  const ready = scopeReady(role, projectIds)
  const invite = useMutation({
    mutationFn: () =>
      run(() =>
        api.member.invite({
          identifier,
          displayName,
          roleKey,
          ...(needsProjects ? { dataScope: { kind: 'projects' as const, projectIds } } : {}),
        }),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: membersKey })
      setIdentifier('')
      setDisplayName('')
      setProjectIds([])
      onOpenChange(false)
    },
    onError: (e) => setError(errorText(e)),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    invite.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="邀请成员"
      description="对方会收到一次性链接，设置密码后即可登录"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="submit"
            form="zj-invite"
            loading={invite.isPending}
            disabled={!identifier.trim() || !displayName.trim() || !ready}
          >
            发送邀请
          </Button>
        </>
      }
    >
      <form id="zj-invite" onSubmit={submit} className="flex flex-col gap-4">
        <Field label="手机号或邮箱">
          <Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoFocus />
        </Field>
        <Field label="姓名">
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="角色" error={error ?? undefined}>
          <Select
            value={roleKey}
            onValueChange={setRoleKey}
            options={roles.map((r) => ({ value: r.key, label: r.name }))}
          />
        </Field>
        {needsProjects && (
          <ProjectScopePicker
            selected={projectIds}
            onToggle={(id, checked) =>
              setProjectIds((ids) => (checked ? [...ids, id] : ids.filter((x) => x !== id)))
            }
          />
        )}
      </form>
    </Dialog>
  )
}

function ChangeRoleDialog({
  member,
  onClose,
  roles,
  run,
  presetRole,
}: {
  member: Member | null
  onClose: () => void
  roles: Role[]
  run: <T>(fn: () => Promise<T>) => Promise<T>
  /** ⌘K「把张三设为编辑」带过来的目标角色：打开时已选好，仍需点保存 */
  presetRole?: string | undefined
}) {
  const client = useQueryClient()
  const [roleKey, setRoleKey] = useState<string | null>(null)
  const [projectIds, setProjectIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const value = roleKey ?? presetRole ?? member?.role.key ?? ''
  const role = roles.find((r) => r.key === value)
  const needsProjects = needsProjectScope(role)
  const ready = scopeReady(role, projectIds)
  useEffect(() => {
    if (!member) return
    setProjectIds(member.dataScope.kind === 'projects' ? member.dataScope.projectIds : [])
  }, [member])
  const save = useMutation({
    mutationFn: (m: Member) =>
      run(() =>
        api.member.updateRole({
          id: m.id,
          roleKey: value,
          expectedVersion: m.version,
          ...(needsProjects ? { dataScope: { kind: 'projects' as const, projectIds } } : {}),
        }),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: membersKey })
      setRoleKey(null)
      onClose()
    },
    onError: (e) => setError(errorText(e)),
  })
  return (
    <Dialog
      open={member !== null}
      onOpenChange={(o) => {
        if (!o) {
          setRoleKey(null)
          setError(null)
          onClose()
        }
      }}
      title="修改角色"
      description={member ? `${member.displayName} · ${member.email ?? member.phone ?? ''}` : ''}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            loading={save.isPending}
            disabled={!member || value === member.role.key || !ready}
            onClick={() => member && save.mutate(member)}
          >
            保存
          </Button>
        </>
      }
    >
      <Field label="角色" error={error ?? undefined}>
        <Select
          value={value}
          onValueChange={setRoleKey}
          options={roles.map((r) => ({ value: r.key, label: r.name }))}
        />
      </Field>
      {needsProjects && (
        <div className="mt-4">
          <ProjectScopePicker
            selected={projectIds}
            onToggle={(id, checked) =>
              setProjectIds((ids) => (checked ? [...ids, id] : ids.filter((x) => x !== id)))
            }
          />
        </div>
      )}
    </Dialog>
  )
}

function Members() {
  const session = useSession()
  const client = useQueryClient()
  const allowed = can(session, 'identity.member.read')
  const members = useQuery({
    queryKey: membersKey,
    queryFn: () => api.member.list({ limit: 100 }),
    enabled: allowed,
  })
  const roles = useRoles(can(session, 'identity.role.read'))
  const { run, dialog } = useStepUp()
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [presetRole, setPresetRole] = useState<string | undefined>()
  const search = useSearch({ strict: false }) as {
    member?: string
    role?: string
    invite?: string
    action?: string
  }
  const navigate = useNavigate()
  const handled = useRef(false)
  const disable = useMutation({
    mutationFn: (m: Member) =>
      run(() => api.member.disable({ id: m.id, expectedVersion: m.version })),
    onSuccess: () => void client.invalidateQueries({ queryKey: membersKey }),
    onError: (e) => setNotice(errorText(e)),
  })

  const canInvite = can(session, 'identity.member.invite') && !session.preview
  const canUpdate = can(session, 'identity.member.update') && !session.preview
  const canRemove = can(session, 'identity.member.remove') && !session.preview
  const items = members.data?.items ?? []

  // ⌘K 带来的意图（邀请、改角色、停用）：成员列表到手后执行一次，再把参数从地址栏清掉
  useEffect(() => {
    if (handled.current || !members.data) return
    if (!search.invite && !search.member) return
    handled.current = true
    const target = items.find((m) => m.id === search.member)
    if (search.invite && canInvite) setInviting(true)
    else if (target && search.action === 'disable' && canUpdate) disable.mutate(target)
    else if (target && canUpdate) {
      setPresetRole(search.role)
      setEditing(target)
    }
    void navigate({
      to: '.',
      search: ((prev: Record<string, unknown>) => ({
        p: prev.p,
      })) as never,
      replace: true,
    } as never)
  })

  const columns: Column<Member>[] = [
    {
      key: 'name',
      header: '成员',
      grow: 2,
      mobile: 'title',
      cell: (m) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-text-primary">
            {m.displayName}
            {m.userId === session.user.id && <span className="text-text-muted">（我）</span>}
          </span>
          <span className="truncate text-small text-text-muted">{m.email ?? m.phone}</span>
        </span>
      ),
    },
    // 列宽按内容最长的常见值配比：820 宽（平板）下角色名与登录时间不被截断
    { key: 'role', header: '角色', grow: 1.3, mobile: 'meta', cell: (m) => m.role.name },
    {
      key: 'scope',
      header: '数据范围',
      grow: 1.2,
      mobile: 'meta',
      cell: (m) => scopeLabel(m.dataScope),
    },
    {
      key: 'mfa',
      header: '双因素',
      grow: 0.9,
      mobile: 'hidden',
      cell: (m) => (m.twoFactorEnabled ? '已开启' : '未开启'),
    },
    {
      key: 'last',
      header: '最近登录',
      grow: 2,
      mono: true,
      mobile: 'hidden',
      cell: (m) => formatTime(m.lastLoginAt),
    },
    {
      key: 'status',
      header: '状态',
      grow: 0.9,
      mobile: 'trailing',
      cell: (m) => (
        <Badge
          tone={m.status === 'active' ? 'neutral' : m.status === 'invited' ? 'warning' : 'danger'}
        >
          {MEMBER_STATUS[m.status]}
        </Badge>
      ),
    },
    ...(canUpdate || canRemove
      ? [
          {
            key: 'actions',
            header: '操作',
            grow: 0.7,
            align: 'end' as const,
            mobile: 'hidden' as const,
            cell: (m: Member) =>
              m.userId === session.user.id || m.status === 'disabled' ? null : (
                <Menu
                  aria-label={`${m.displayName} 的操作`}
                  align="end"
                  items={[
                    ...(canUpdate ? [{ label: '修改角色', onSelect: () => setEditing(m) }] : []),
                    ...(canRemove ? [{ label: '停用', onSelect: () => disable.mutate(m) }] : []),
                  ]}
                  trigger={
                    <IconButton label="更多操作" size="sm">
                      <Ellipsis {...icon} aria-hidden />
                    </IconButton>
                  }
                />
              ),
          },
        ]
      : []),
  ]

  let body: ReactNode
  if (!allowed) body = <NoAccess />
  else if (members.isPending) body = <RowsSkeleton rows={2} />
  else if (members.isError)
    body = <LoadError error={members.error} onRetry={() => members.refetch()} />
  else if (items.length <= 1)
    body = (
      <div className="flex flex-col gap-6">
        <DataTable aria-label="成员" rows={items} columns={columns} getRowId={(m) => m.id} />
        <EmptyState
          icon={<Users {...icon} aria-hidden />}
          title="还没有其他成员"
          description="邀请同事后，在这里给每个人分配角色和数据范围"
        />
      </div>
    )
  else body = <DataTable aria-label="成员" rows={items} columns={columns} getRowId={(m) => m.id} />

  return (
    <SettingsPage
      tab="members"
      title="成员"
      description={
        <>
          {session.tenant.name} · 共 <span className="font-mono tabular-nums">{items.length}</span>{' '}
          人
        </>
      }
      actions={
        canInvite ? (
          <Button leading={<UserPlus {...icon} aria-hidden />} onClick={() => setInviting(true)}>
            邀请成员
          </Button>
        ) : undefined
      }
    >
      {notice && (
        <p role="alert" className="text-small text-status-danger">
          {notice}
        </p>
      )}
      {body}
      <InviteDialog
        open={inviting}
        onOpenChange={setInviting}
        roles={roles.data ?? []}
        run={run}
        initialRole={search.role}
      />
      <ChangeRoleDialog
        member={editing}
        onClose={() => {
          setEditing(null)
          setPresetRole(undefined)
        }}
        roles={roles.data ?? []}
        run={run}
        presetRole={presetRole}
      />
      {dialog}
    </SettingsPage>
  )
}

export { Members as SettingsMembers }
