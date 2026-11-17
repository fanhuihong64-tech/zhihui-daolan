import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import type { PlatformCustomerMember, PlatformProject } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Field, Input, Notice, Sheet, Skeleton, useToast } from '@zhijing/ui'
import { ChevronRight, Plus, Search, UserPlus } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { platformKeys, usePlatformProjects } from '../../api/queries.ts'
import { platformOnly } from '../../auth/apply-session.ts'
import { can, useSession } from '../../auth/session.tsx'
import { Card, ObjButton, Slot, Surface } from '../../objects/components.tsx'
import { useEnterUnit } from '../../shell/unit-bar.tsx'
import { formatMoment } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'

const icon = { size: 16, strokeWidth: 1.75 } as const

/**
 * 平台总控 · 一个客户：它的项目与管理员。
 * 客户开通后落在这里；唯一主按钮是「新建项目」，管理员为空时就地给「添加管理员」。
 */
export function PlatformCustomerPage() {
  const { id } = useParams({ strict: false }) as { id: string }
  const session = useSession()
  const client = useQueryClient()
  const { toast } = useToast()
  const { enter } = useEnterUnit()
  const canManage = can(session, 'platform.tenant.manage')
  const [projectOpen, setProjectOpen] = useState(false)
  const [attachOpen, setAttachOpen] = useState(false)
  const [adminOpen, setAdminOpen] = useState(false)
  const detail = useQuery({
    queryKey: ['platform', 'customer', id] as const,
    queryFn: () => api.platform.customer({ id }),
    enabled: platformOnly(client),
  })

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ['platform', 'customer', id] })
    void client.invalidateQueries({ queryKey: platformKeys.customers })
    void client.invalidateQueries({ queryKey: platformKeys.projects })
    void client.invalidateQueries({ queryKey: platformKeys.overview })
  }

  if (detail.error) {
    return (
      <Page title="客户">
        <LoadError error={detail.error} onRetry={() => void detail.refetch()} />
      </Page>
    )
  }
  if (!detail.data) {
    return (
      <Page title="客户">
        <RowsSkeleton rows={4} />
      </Page>
    )
  }

  const { customer, projects, members } = detail.data
  const admins = members.filter((m) => m.roleKey === 'tenant.admin')

  const openProject = async (project: PlatformProject) => {
    await enter(customer.id, { projectId: project.id })
  }

  return (
    <Page
      title={customer.name}
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>客户</span>
          <span className="font-mono text-small text-text-muted">{customer.slug}</span>
          <span>开通于 {formatMoment(customer.createdAt)}</span>
        </span>
      }
    >
      <div className="flex flex-col gap-8">
        <section aria-label="项目" className="flex flex-col gap-3">
          <h2 className="flex items-baseline gap-2 text-body-large font-medium text-text-primary">
            项目
            <span className="font-mono text-small font-regular text-text-muted">
              {projects.length}
            </span>
          </h2>
          <Slot id="customer-projects" filled={projects.length > 0}>
            <span className="zj-obj-slot__name">这个客户的项目</span>
            {projects.length === 0 ? (
              <span className="zj-obj-slot__body">这个客户还没有项目</span>
            ) : (
              <ul className="flex flex-col gap-2" aria-label={`${customer.name}的项目`}>
                {projects.map((p) => (
                  <li key={p.id}>
                    <Card className="zj-obj-card--row" onClick={() => void openProject(p)}>
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate text-body text-text-primary">{p.name}</span>
                          <span className="shrink-0 font-mono text-small text-text-muted">
                            {p.code}
                          </span>
                        </span>
                        <span className="truncate text-small text-text-secondary">
                          简称 {p.shortName ?? p.code} · 点位 {p.pois} · 设备 {p.devicesOnline}/
                          {p.devices}
                        </span>
                      </span>
                      <ChevronRight {...icon} aria-hidden className="shrink-0 text-text-muted" />
                    </Card>
                  </li>
                ))}
              </ul>
            )}
            {canManage && (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <ObjButton
                  variant="primary"
                  onPress={() => setAttachOpen(true)}
                  data-testid="zj-attach-project"
                >
                  挂上已有项目
                </ObjButton>
                <ObjButton
                  variant="secondary"
                  onPress={() => setProjectOpen(true)}
                  data-testid="zj-new-project"
                >
                  <Plus {...icon} aria-hidden />
                  新建项目
                </ObjButton>
              </span>
            )}
          </Slot>
        </section>

        <section aria-label="管理员" className="flex flex-col gap-3">
          <h2 className="flex items-baseline gap-2 text-body-large font-medium text-text-primary">
            管理员
            <span className="font-mono text-small font-regular text-text-muted">
              {admins.length}
            </span>
          </h2>
          {admins.length === 0 ? (
            <div className="py-4">
              <Surface className="flex flex-col items-start gap-4">
                <div className="flex flex-col gap-1">
                  <p className="text-body text-text-primary">还没有管理员</p>
                  <p className="text-small text-text-secondary">
                    账号建好后，这个客户才能自己登录管理项目。
                  </p>
                </div>
                {canManage && (
                  <ObjButton
                    variant="secondary"
                    size="sm"
                    onPress={() => setAdminOpen(true)}
                    data-testid="zj-add-admin"
                  >
                    <UserPlus {...icon} aria-hidden />
                    添加管理员
                  </ObjButton>
                )}
              </Surface>
            </div>
          ) : (
            <ul className="flex flex-col rounded-card border border-line-hairline">
              {admins.map((m) => (
                <AdminRow key={m.userId} member={m} />
              ))}
              {canManage && (
                <li className="flex justify-end border-t border-line-hairline px-4 py-2">
                  <ObjButton
                    variant="secondary"
                    size="sm"
                    onPress={() => setAdminOpen(true)}
                    data-testid="zj-add-admin"
                  >
                    <UserPlus {...icon} aria-hidden />
                    添加管理员
                  </ObjButton>
                </li>
              )}
            </ul>
          )}
        </section>
      </div>

      {canManage && (
        <>
          <CreateProjectSheet
            open={projectOpen}
            onOpenChange={setProjectOpen}
            customerId={customer.id}
            customerName={customer.name}
            onCreated={async (projectId) => {
              invalidate()
              setProjectOpen(false)
              await enter(customer.id, { projectId })
            }}
          />
          <AttachProjectsSheet
            open={attachOpen}
            onOpenChange={setAttachOpen}
            customerId={customer.id}
            customerName={customer.name}
            ownProjectIds={projects.map((p) => p.id)}
            onAttached={(n) => {
              invalidate()
              setAttachOpen(false)
              toast({
                title: n === 1 ? '项目已挂到这个客户名下' : `已挂上 ${n} 个项目`,
                tone: 'success',
              })
            }}
          />
          <AddAdminSheet
            open={adminOpen}
            onOpenChange={setAdminOpen}
            customerId={customer.id}
            onAdded={(account) => {
              invalidate()
              setAdminOpen(false)
              toast({ title: `已添加管理员 ${account}`, tone: 'success' })
            }}
          />
        </>
      )}
    </Page>
  )
}

function AdminRow({ member }: { member: PlatformCustomerMember }) {
  return (
    <li
      className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-hairline px-4 py-2 first:border-t-0"
      data-testid="zj-customer-admin"
    >
      <span className="text-body text-text-primary">{member.displayName || '管理员'}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-small text-text-muted">
        {member.account ?? '—'}
      </span>
      <span className="text-small text-text-secondary">{member.roleName}</span>
    </li>
  )
}

function CreateProjectSheet({
  open,
  onOpenChange,
  customerId,
  customerName,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  customerId: string
  customerName: string
  onCreated: (projectId: string) => Promise<void>
}) {
  const { toast } = useToast()
  const [name, setName] = useState(customerName)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setName(customerName)
      setError('')
    }
  }, [open, customerName])

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!name.trim()) {
      setError('填写项目名称')
      return
    }
    setBusy(true)
    try {
      const created = await api.platform.createCustomerProject(
        { id: customerId, name: name.trim(), kind: 'other' },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      toast({ title: `建好了「${created.name}」`, tone: 'success' })
      await onCreated(created.projectId)
    } catch (err) {
      const e = toUserFacingError(err)
      toast({ title: '没有建成', description: `${e.reason}。${e.action}`, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="新建项目"
      description="只填名称，短码和简称自动生成。"
      footer={
        <div className="flex justify-end gap-2">
          <ObjButton variant="secondary" onPress={() => onOpenChange(false)}>
            取消
          </ObjButton>
          <ObjButton variant="primary" loading={busy} onPress={() => void submit()}>
            建好这个项目
          </ObjButton>
        </div>
      }
    >
      <form id="zj-create-project" onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <Field label="项目名称" error={error || undefined}>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如：韶山红色记忆城"
            autoFocus
            maxLength={100}
          />
        </Field>
      </form>
    </Sheet>
  )
}

function AddAdminSheet({
  open,
  onOpenChange,
  customerId,
  onAdded,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  customerId: string
  onAdded: (account: string) => void
}) {
  const { toast } = useToast()
  const [account, setAccount] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ account: string; password: string } | null>(null)

  useEffect(() => {
    if (open) {
      setAccount('')
      setName('')
      setPassword('')
      setError('')
      setResult(null)
    }
  }, [open])

  const close = (next: boolean) => {
    if (!next && result) onAdded(result.account)
    onOpenChange(next)
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (!account.trim()) {
      setError('填写管理员手机号或邮箱')
      return
    }
    if (password && password.length < 12) {
      setError('密码至少 12 位，或者留空自动生成')
      return
    }
    setBusy(true)
    try {
      const created = await api.platform.createCustomerAdmin(
        {
          id: customerId,
          identifier: account.trim(),
          ...(name.trim() ? { displayName: name.trim() } : {}),
          ...(password ? { password } : {}),
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      if (created.generatedPassword) {
        setResult({ account: account.trim(), password: created.generatedPassword })
        return
      }
      onAdded(account.trim())
    } catch (err) {
      const e = toUserFacingError(err)
      if (e.key === 'NAME_TAKEN') setError('这个账号已经被其他单位用了')
      else toast({ title: '没有加成', description: `${e.reason}。${e.action}`, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.password)
      toast({ title: '密码已复制', tone: 'success' })
    } catch {
      toast({ title: '没能复制', description: '再按一次「复制密码」', tone: 'danger' })
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={close}
      title={result ? '管理员加好了' : '添加管理员'}
      description={result ? undefined : '已有账号只加进来，不会改它的密码。'}
      footer={
        result ? (
          <div className="flex justify-end">
            <ObjButton variant="primary" onPress={() => close(false)}>
              完成
            </ObjButton>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <ObjButton variant="secondary" onPress={() => close(false)}>
              取消
            </ObjButton>
            <ObjButton variant="primary" loading={busy} onPress={() => void submit()}>
              添加管理员
            </ObjButton>
          </div>
        )
      }
    >
      {result ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-body text-text-primary">{result.account}</p>
            <p className="text-small text-text-secondary">
              初始密码只显示这一次，请交给对方，登录后让对方改密。
            </p>
          </div>
          <p
            className="rounded-card border border-line-hairline bg-surface-raised px-4 py-4 font-mono text-headline tabular-nums text-text-primary"
            data-testid="zj-generated-password"
          >
            {result.password}
          </p>
          <div>
            <ObjButton variant="secondary" size="sm" onPress={() => void copy()}>
              复制密码
            </ObjButton>
          </div>
        </div>
      ) : (
        <form id="zj-add-admin" onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <Field label="管理员账号" error={error || undefined}>
            <Input
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              placeholder="手机号或邮箱"
              inputMode="email"
              autoFocus
            />
          </Field>
          <Field label="姓名" optional>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} />
          </Field>
          <Field label="初始密码" optional hint="留空自动生成 16 位密码">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
          </Field>
        </form>
      )}
    </Sheet>
  )
}

/**
 * 挂上已有项目：平台上的项目（别的客户、样板项目都可以）可搜索、可多选，
 * 选中后整份复制到这个客户名下，源项目不动。
 */
function AttachProjectsSheet({
  open,
  onOpenChange,
  customerId,
  customerName,
  ownProjectIds,
  onAttached,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  customerId: string
  customerName: string
  ownProjectIds: readonly string[]
  onAttached: (count: number) => void
}) {
  const { toast } = useToast()
  const projects = usePlatformProjects()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setQuery('')
      setPicked(new Set())
      setError('')
    }
  }, [open])

  const own = new Set(ownProjectIds)
  const candidates = (projects.data?.items ?? []).filter((p) => !own.has(p.id))
  const q = query.trim().toLowerCase()
  const listed = candidates.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.code.toLowerCase().includes(q) ||
      p.tenantName.toLowerCase().includes(q),
  )

  const toggle = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const submit = async () => {
    if (!picked.size) return
    setBusy(true)
    setError('')
    let done = 0
    try {
      for (const sourceProjectId of picked) {
        await api.platform.attachCustomerProject(
          { id: customerId, sourceProjectId },
          { context: { idempotencyKey: crypto.randomUUID() } },
        )
        done += 1
      }
      onAttached(done)
    } catch (err) {
      const e = toUserFacingError(err)
      // 已经挂上的保留（复制是一个个项目做的），这里说清成功几个、卡在哪个
      setError(`已挂上 ${done} 个，后面这个没挂成：${e.reason}。${e.action}`)
      if (done > 0) onAttached(done)
      else toast({ title: '没有挂上', description: `${e.reason}。${e.action}`, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="挂上已有项目"
      description={`把平台上的项目整份复制到「${customerName}」名下，原来的项目不动。`}
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-text-muted">
            {picked.size ? `选了 ${picked.size} 个` : '点项目选进来'}
          </span>
          <span className="flex items-center gap-2">
            <ObjButton variant="secondary" onPress={() => onOpenChange(false)}>
              取消
            </ObjButton>
            <ObjButton
              variant="primary"
              disabled={!picked.size}
              loading={busy}
              onPress={() => void submit()}
            >
              {picked.size > 1 ? `挂上 ${picked.size} 个项目` : '挂上这个项目'}
            </ObjButton>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Input
          aria-label="搜索项目"
          placeholder="项目名、短码或客户名"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          leading={<Search {...icon} aria-hidden />}
        />
        {error && <Notice tone="danger">{error}</Notice>}
        {projects.isPending ? (
          <div className="flex flex-col gap-2" aria-busy>
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : listed.length === 0 ? (
          <Surface className="flex flex-col gap-1">
            <p className="text-body text-text-primary">
              {candidates.length ? '没有匹配的项目' : '平台上还没有别的项目'}
            </p>
            <p className="text-small text-text-secondary">
              {candidates.length ? '换个词试试，或清空搜索' : '可以先用「新建项目」建一个'}
            </p>
          </Surface>
        ) : (
          <ul className="flex flex-col gap-2" aria-label="可挂的项目">
            {listed.map((p) => (
              <li key={p.id}>
                <Card
                  selected={picked.has(p.id)}
                  onClick={() => toggle(p.id)}
                  className="zj-obj-card--row"
                  data-testid={`zj-attach-source-${p.id}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate text-body text-text-primary">{p.name}</span>
                      <span className="shrink-0 font-mono text-small text-text-muted">
                        {p.code}
                      </span>
                    </span>
                    <span className="truncate text-small text-text-secondary">
                      {p.tenantName} · 点位 {p.pois} · 设备 {p.devices}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    data-picked={picked.has(p.id) ? '' : undefined}
                    className={
                      picked.has(p.id)
                        ? 'size-4 shrink-0 rounded-round bg-accent-fill'
                        : 'size-4 shrink-0 rounded-round border border-line-strong'
                    }
                  />
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  )
}
