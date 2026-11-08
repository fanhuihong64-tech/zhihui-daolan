import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { PlatformCustomer, PlatformProject } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  buttonClass,
  cx,
  EmptyState,
  Field,
  Input,
  icon,
  Sheet,
  Tag,
  useToast,
} from '@zhijing/ui'
import { Building2, Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { api } from '../../api/client.ts'
import { platformKeys, usePlatformCustomers, usePlatformProjects } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useEnterUnit } from '../../shell/unit-bar.tsx'
import { formatMoment } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'

/** 平台总控 · 客户与项目：每个客户一张卡，卡里列它的项目，点「进入」到项目工作区 */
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
          <Button
            size="sm"
            variant="primary"
            leading={<Plus {...icon} aria-hidden />}
            onClick={() => setCreating(true)}
          >
            开通客户
          </Button>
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
        <EmptyState
          icon={<Building2 {...icon} aria-hidden />}
          title="还没有客户"
          description="开通第一个客户：建单位、开管理员账号，顺手建它的第一个项目。"
          action={
            canManage ? (
              <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                开通客户
              </Button>
            ) : undefined
          }
        />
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
          <h2 className="truncate text-body-large font-medium text-text-primary">{c.name}</h2>
          <p className="truncate text-small text-text-muted">
            管理员 {c.adminAccount ?? '未设置'} · 成员 {c.members} · 设备{' '}
            <span className="font-mono tabular-nums">
              {c.devicesOnline}/{c.devices}
            </span>{' '}
            在线 · 开通于 {formatMoment(c.createdAt)}
          </p>
        </div>
        <button
          type="button"
          disabled={pending}
          onClick={() => onEnter()}
          className={cx(buttonClass('secondary', 'sm'), 'self-start tablet:self-auto')}
        >
          进入单位
        </button>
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
                  {p.pendingPublish && <Tag>待发布</Tag>}
                </p>
                <p className="truncate text-small text-text-muted">
                  简称 {p.shortName ?? '未设置'} · 点位 {p.pois} · 设备位 {p.slots} · 在线{' '}
                  {p.devicesOnline}/{p.devices}
                  {p.lastReleaseAt ? ` · 最近发布 ${formatMoment(p.lastReleaseAt)}` : ' · 未发布'}
                </p>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() => onEnter(p.id)}
                data-testid="zj-enter-project"
                className={cx(buttonClass('primary', 'sm'), 'shrink-0')}
              >
                进入项目
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
const CODE = /^[A-Z0-9-]{2,32}$/

function CreateCustomerSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [form, setForm] = useState({
    name: '',
    slug: '',
    admin: '',
    adminName: '',
    password: '',
    projectName: '',
    projectCode: '',
    shortName: '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const validate = () => {
    const out: Record<string, string> = {}
    if (!form.name.trim()) out.name = '填写单位全称'
    if (!SLUG.test(form.slug.trim())) out.slug = '小写字母、数字和连字符，如 shaoshan'
    if (!form.admin.trim()) out.admin = '填写管理员手机号或邮箱'
    if (!form.adminName.trim()) out.adminName = '填写管理员姓名'
    if (form.password.length < 12) out.password = '至少 12 位'
    const anyProject = form.projectName || form.projectCode || form.shortName
    if (anyProject) {
      if (!form.projectName.trim()) out.projectName = '填写项目名称'
      if (!CODE.test(form.projectCode.trim())) out.projectCode = '2–32 位大写字母、数字或连字符'
      if (!form.shortName.trim() || form.shortName.trim().length > 12)
        out.shortName = '1–12 个字，用于设备命名'
    }
    setErrors(out)
    return Object.keys(out).length === 0
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!validate()) return
    setBusy(true)
    try {
      const result = await api.platform.createCustomer(
        {
          name: form.name.trim(),
          slug: form.slug.trim(),
          features: ['release', 'voice'],
          admin: {
            identifier: form.admin.trim(),
            displayName: form.adminName.trim(),
            password: form.password,
          },
          ...(form.projectName
            ? {
                project: {
                  name: form.projectName.trim(),
                  code: form.projectCode.trim(),
                  shortName: form.shortName.trim(),
                  kind: 'other' as const,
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
      toast({
        title: `已开通「${result.customer.name}」`,
        description: result.adminCreated
          ? `管理员 ${form.admin.trim()} 可以用初始密码登录，首次登录后请改密`
          : `${form.admin.trim()} 已有账号，已加为管理员，密码没有改`,
        tone: 'success',
      })
      setForm({
        name: '',
        slug: '',
        admin: '',
        adminName: '',
        password: '',
        projectName: '',
        projectCode: '',
        shortName: '',
      })
      onOpenChange(false)
    } catch (err) {
      const e2 = toUserFacingError(err)
      if (e2.key === 'NAME_TAKEN') setErrors({ slug: '这个标识已经被其他客户用了' })
      else toast({ title: '没有开通', description: `${e2.reason}。${e2.action}`, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="开通客户"
      description="建客户单位并开通它的管理员账号；可以同时建第一个项目。"
      footer={
        <div className="flex justify-end gap-2">
          <Button size="md" variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="md"
            variant="primary"
            type="submit"
            form="zj-create-customer"
            loading={busy}
          >
            开通
          </Button>
        </div>
      }
    >
      <form id="zj-create-customer" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label="单位名称" error={errors.name}>
          <Input value={form.name} onChange={set('name')} placeholder="如：某某景区管理处" />
        </Field>
        <Field label="单位标识" hint="登录与地址里用，开通后不改" error={errors.slug}>
          <Input value={form.slug} onChange={set('slug')} placeholder="小写字母与连字符" />
        </Field>
        <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
          <Field label="管理员账号" hint="手机号或邮箱" error={errors.admin}>
            <Input value={form.admin} onChange={set('admin')} inputMode="email" />
          </Field>
          <Field label="管理员姓名" error={errors.adminName}>
            <Input value={form.adminName} onChange={set('adminName')} />
          </Field>
        </div>
        <Field label="初始密码" hint="至少 12 位；已有账号时不会改他的密码" error={errors.password}>
          <Input
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete="new-password"
          />
        </Field>
        <div className="flex flex-col gap-4 border-t border-line-hairline pt-4">
          <p className="text-small text-text-secondary">第一个项目（可以以后再建）</p>
          <Field label="项目名称" optional error={errors.projectName}>
            <Input value={form.projectName} onChange={set('projectName')} />
          </Field>
          <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2">
            <Field
              label="项目短码"
              hint="大写字母、数字、连字符"
              optional
              error={errors.projectCode}
            >
              <Input
                value={form.projectCode}
                onChange={(e) =>
                  setForm((f) => ({ ...f, projectCode: e.target.value.toUpperCase() }))
                }
              />
            </Field>
            <Field
              label="项目简称"
              hint="设备自动命名用，如「韶山」"
              optional
              error={errors.shortName}
            >
              <Input value={form.shortName} onChange={set('shortName')} maxLength={12} />
            </Field>
          </div>
        </div>
      </form>
    </Sheet>
  )
}
