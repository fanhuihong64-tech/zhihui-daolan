import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import type { PlatformCustomer, PlatformProject } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Field, Input, Sheet, useToast } from '@zhijing/ui'
import { Building2, ChevronRight, Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { api } from '../../api/client.ts'
import { platformKeys, usePlatformCustomers, usePlatformProjects } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { ObjButton } from '../../objects/components.tsx'
import { useEnterUnit } from '../../shell/unit-bar.tsx'
import { formatMoment } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'

const icon = { size: 16, strokeWidth: 1.75 } as const

/** 平台总控 · 客户与项目：每个客户一段，列出它的项目；点名字进客户页，点项目进项目 */
export function PlatformCustomersPage() {
  const session = useSession()
  const customers = usePlatformCustomers()
  const projects = usePlatformProjects()
  const search = useSearch({ strict: false }) as { create?: string }
  const navigate = useNavigate()
  const [creating, setCreating] = useState(search.create === '1')
  const { enter, pending } = useEnterUnit()
  const canManage = can(session, 'platform.tenant.manage')
  const byTenant = new Map<string, PlatformProject[]>()
  for (const p of projects.data?.items ?? []) {
    byTenant.set(p.tenantId, [...(byTenant.get(p.tenantId) ?? []), p])
  }
  const close = (open: boolean) => {
    setCreating(open)
    if (!open && search.create) void navigate({ to: '/platform/customers', replace: true } as never)
  }
  const error = customers.error ?? projects.error

  return (
    <Page
      title="客户与项目"
      description={
        customers.data
          ? `${customers.data.items.length} 家客户 · ${projects.data?.items.length ?? 0} 个项目`
          : '—'
      }
      actions={
        canManage ? (
          <ObjButton variant="primary" size="sm" onPress={() => setCreating(true)}>
            <Plus {...icon} aria-hidden />
            开通客户
          </ObjButton>
        ) : undefined
      }
    >
      {error ? (
        <LoadError
          error={error}
          onRetry={() => {
            void customers.refetch()
            void projects.refetch()
          }}
        />
      ) : !customers.data || !projects.data ? (
        <RowsSkeleton rows={5} />
      ) : customers.data.items.length === 0 ? (
        <div className="flex flex-col items-start gap-4 rounded-card border border-line-hairline bg-surface-card px-4 py-8 tablet:px-6">
          <Building2 {...icon} aria-hidden className="text-text-muted" />
          <div className="flex flex-col gap-1">
            <p className="text-body-large font-medium text-text-primary">还没有客户</p>
            <p className="text-small text-text-secondary">
              开通第一个客户只需要一个名字；管理员和项目可以以后再加。
            </p>
          </div>
          {canManage && (
            <ObjButton variant="primary" onPress={() => setCreating(true)}>
              开通客户
            </ObjButton>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-4" aria-label="客户">
          {customers.data.items.map((c) => (
            <CustomerCard
              key={c.id}
              customer={c}
              projects={byTenant.get(c.id) ?? []}
              pending={pending}
              onEnter={(projectId) => enter(c.id, projectId ? { projectId } : {})}
            />
          ))}
        </ul>
      )}
      {canManage && <CreateCustomerSheet open={creating} onOpenChange={close} />}
    </Page>
  )
}

function CustomerCard({
  customer: c,
  projects,
  pending,
  onEnter,
}: {
  customer: PlatformCustomer
  projects: PlatformProject[]
  pending: boolean
  onEnter: (projectId?: string) => void
}) {
  return (
    <li
      data-testid="zj-customer"
      className="flex flex-col rounded-card border border-line-hairline bg-surface-card"
    >
      <div className="flex flex-col gap-3 px-4 py-4 tablet:flex-row tablet:items-center tablet:px-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Link
            to="/platform/customers/$id"
            params={{ id: c.id }}
            className="truncate text-body-large font-medium text-text-primary underline-offset-4 hover:underline"
          >
            {c.name}
          </Link>
          <p className="truncate text-small text-text-muted">
            管理员 {c.adminAccount ?? '未设置'} · 成员 {c.members} · 设备{' '}
            <span className="font-mono tabular-nums">
              {c.devicesOnline}/{c.devices}
            </span>{' '}
            在线 · 开通于 {formatMoment(c.createdAt)}
          </p>
        </div>
        <ObjButton
          variant="secondary"
          size="sm"
          className="self-start tablet:self-auto"
          disabled={pending}
          onPress={() => onEnter()}
        >
          进入单位
        </ObjButton>
      </div>
      {projects.length === 0 ? (
        <p className="border-t border-line-hairline px-4 py-3 text-small text-text-muted tablet:px-6">
          还没有项目。
        </p>
      ) : (
        <ul aria-label={`${c.name}的项目`}>
          {projects.map((p) => (
            <li
              key={p.id}
              className="flex min-h-(--zj-layout-topbar) items-center gap-3 border-t border-line-hairline px-4 py-2 tablet:px-6"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-body text-text-primary">{p.name}</span>
                  <span className="shrink-0 font-mono text-small text-text-muted">{p.code}</span>
                  {p.pendingPublish && (
                    <span className="shrink-0 text-small text-accent-primary">待发布</span>
                  )}
                </p>
                <p className="truncate text-small text-text-muted">
                  简称 {p.shortName ?? p.code} · 点位 {p.pois} · 设备位 {p.slots} · 在线{' '}
                  {p.devicesOnline}/{p.devices}
                  {p.lastReleaseAt ? ` · 最近发布 ${formatMoment(p.lastReleaseAt)}` : ' · 未发布'}
                </p>
              </div>
              <ObjButton
                variant="secondary"
                size="sm"
                className="shrink-0"
                disabled={pending}
                onPress={() => onEnter(p.id)}
              >
                进入项目
              </ObjButton>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function CreateCustomerSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [admin, setAdmin] = useState({ account: '', displayName: '', password: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{
    customerId: string
    customerName: string
    account: string
    password: string
  } | null>(null)

  const reset = () => {
    setName('')
    setAdmin({ account: '', displayName: '', password: '' })
    setErrors({})
    setResult(null)
  }

  const goToCustomer = (customerId: string) => {
    void navigate({
      to: '/platform/customers/$id',
      params: { id: customerId },
    } as never)
  }

  const close = (next: boolean) => {
    if (!next && result) {
      const id = result.customerId
      reset()
      onOpenChange(false)
      goToCustomer(id)
      return
    }
    if (!next) reset()
    onOpenChange(next)
  }

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    const out: Record<string, string> = {}
    if (!name.trim()) out.name = '填写客户名称'
    if (admin.password && admin.password.length < 12) out.password = '至少 12 位，或者留空自动生成'
    setErrors(out)
    if (Object.keys(out).length > 0) return
    setBusy(true)
    try {
      const created = await api.platform.createCustomer(
        {
          name: name.trim(),
          features: ['release', 'voice'],
          ...(admin.account.trim()
            ? {
                admin: {
                  identifier: admin.account.trim(),
                  ...(admin.displayName.trim() ? { displayName: admin.displayName.trim() } : {}),
                  ...(admin.password ? { password: admin.password } : {}),
                },
              }
            : {}),
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      await Promise.all([
        client.invalidateQueries({ queryKey: platformKeys.customers }),
        client.invalidateQueries({ queryKey: platformKeys.projects }),
        client.invalidateQueries({ queryKey: platformKeys.overview }),
      ])
      const account = admin.account.trim()
      if (created.generatedPassword) {
        // 一次性密码页本身就是结果，不再弹提示挡住「去客户页」
        setResult({
          customerId: created.customer.id,
          customerName: created.customer.name,
          account,
          password: created.generatedPassword,
        })
        return
      }
      toast({
        title: `已开通「${created.customer.name}」`,
        description: account
          ? created.adminCreated
            ? `管理员 ${account} 可以登录了`
            : `${account} 已有账号，已加为管理员，密码没有改`
          : '管理员和项目可以以后再加',
        tone: 'success',
      })
      reset()
      onOpenChange(false)
      goToCustomer(created.customer.id)
    } catch (err) {
      const e = toUserFacingError(err)
      if (e.key === 'NAME_TAKEN' && e.data && (e.data as { field?: string }).field === 'slug')
        setErrors({ name: '这个名字对应的标识被占了，再试一次' })
      else toast({ title: '没有开通', description: `${e.reason}。${e.action}`, tone: 'danger' })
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
      title={result ? '客户开通了' : '开通客户'}
      description={result ? undefined : '建客户单位；管理员可以以后再加。'}
      footer={
        result ? (
          <div className="flex justify-end">
            <ObjButton variant="primary" onPress={() => close(false)}>
              去客户页
            </ObjButton>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <ObjButton variant="secondary" onPress={() => close(false)}>
              取消
            </ObjButton>
            <ObjButton variant="primary" loading={busy} onPress={() => void submit()}>
              开通这个客户
            </ObjButton>
          </div>
        )
      }
    >
      {result ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-body text-text-primary">
              {result.customerName} · {result.account}
            </p>
            <p className="text-small text-text-secondary">
              管理员的初始密码只显示这一次，请交给对方，登录后让对方改密。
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
        <form
          id="zj-create-customer"
          onSubmit={(e) => void submit(e)}
          className="flex flex-col gap-4"
        >
          <Field label="客户名称" error={errors.name}>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：某某景区管理处"
              autoFocus
              maxLength={100}
            />
          </Field>
          <details className="group border-t border-line-hairline pt-4">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-small text-text-secondary [&::-webkit-details-marker]:hidden">
              <ChevronRight
                {...icon}
                aria-hidden
                className="transition-transform duration-150 ease-(--zj-obj-ease) group-open:rotate-90 motion-reduce:transition-none"
              />
              管理员（可以以后加）
            </summary>
            <div className="flex flex-col gap-4 pt-4">
              <Field label="管理员账号" error={errors.admin}>
                <Input
                  value={admin.account}
                  onChange={(e) => setAdmin((a) => ({ ...a, account: e.target.value }))}
                  placeholder="手机号或邮箱"
                  inputMode="email"
                />
              </Field>
              <Field label="姓名" optional>
                <Input
                  value={admin.displayName}
                  onChange={(e) => setAdmin((a) => ({ ...a, displayName: e.target.value }))}
                  maxLength={50}
                />
              </Field>
              <Field
                label="初始密码"
                optional
                hint="留空自动生成 16 位密码"
                error={errors.password}
              >
                <Input
                  type="password"
                  value={admin.password}
                  onChange={(e) => setAdmin((a) => ({ ...a, password: e.target.value }))}
                  autoComplete="new-password"
                />
              </Field>
            </div>
          </details>
        </form>
      )}
    </Sheet>
  )
}
