import { useQueryClient } from '@tanstack/react-query'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, Field, Input, icon, Select, Sheet, Tag, useToast } from '@zhijing/ui'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { api } from '../../api/client.ts'
import { platformKeys, usePlatformTemplates } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { formatMoment } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'

const BASES = [
  { value: 'map-dark', label: '地图优先 · 黛蓝深色' },
  { value: 'day-light', label: '日间浅色 · 室内' },
  { value: 'large-access', label: '大字无障碍' },
  { value: 'list-park', label: '列表为主 · 点位多的园区' },
] as const

/**
 * 平台总控 · 模板库：终端定制的「模板」层。内置模板随版本走；自建模板基于一个内置模板另存，
 * 设备类型可以把它当默认模板。
 */
export function PlatformTemplatesPage() {
  const session = useSession()
  const templates = usePlatformTemplates()
  const canManage = can(session, 'platform.tenant.manage')
  const [creating, setCreating] = useState(false)
  const baseName = (id: string | null) => BASES.find((b) => b.value === id)?.label ?? id

  return (
    <Page
      title="模板库"
      description="终端外观的起点：项目在「终端定制」里选模板，再按需覆盖"
      actions={
        canManage ? (
          <Button
            size="sm"
            variant="primary"
            leading={<Plus {...icon} aria-hidden />}
            onClick={() => setCreating(true)}
          >
            新建模板
          </Button>
        ) : undefined
      }
    >
      {templates.error ? (
        <LoadError error={templates.error} onRetry={() => void templates.refetch()} />
      ) : !templates.data ? (
        <RowsSkeleton rows={4} />
      ) : (
        <ul
          aria-label="终端模板"
          className="flex flex-col rounded-card border border-line-hairline bg-surface-card"
        >
          {templates.data.items.map((t, i) => (
            <li
              key={t.id}
              data-testid="zj-template"
              className={`flex min-h-16 items-center gap-4 px-4 py-3 tablet:px-6 ${i > 0 ? 'border-t border-line-hairline' : ''}`}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-body text-text-primary">{t.name}</span>
                  <Tag>{t.builtIn ? '内置' : '自建'}</Tag>
                </p>
                <p className="truncate text-small text-text-muted">
                  {t.description ||
                    (t.baseTemplateId ? `基于「${baseName(t.baseTemplateId)}」` : '—')}
                  {!t.builtIn && t.createdAt ? ` · ${formatMoment(t.createdAt)}` : ''}
                </p>
              </div>
              <p className="hidden shrink-0 text-small text-text-muted tablet:block">
                {t.usedByTypes.length ? `默认用于 ${t.usedByTypes.join('、')}` : '没有类型默认用它'}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canManage && <CreateTemplateSheet open={creating} onOpenChange={setCreating} />}
    </Page>
  )
}

function CreateTemplateSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [base, setBase] = useState<string>('map-dark')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return setError('填写模板名称')
    setBusy(true)
    setError(null)
    try {
      await api.platform.createTemplate(
        {
          name: name.trim(),
          description: description.trim(),
          baseTemplateId: base as (typeof BASES)[number]['value'],
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      await client.invalidateQueries({ queryKey: platformKeys.templates })
      toast({ title: `已新建「${name.trim()}」`, tone: 'success' })
      setName('')
      setDescription('')
      onOpenChange(false)
    } catch (err) {
      const e2 = toUserFacingError(err)
      setError(e2.key === 'NAME_TAKEN' ? '已有同名模板' : `${e2.reason}。${e2.action}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="新建模板"
      description="基于一个内置模板另存一份，起个好认的名字（如「红色教育基地 · 竖屏」）。"
      footer={
        <div className="flex justify-end gap-2">
          <Button size="md" variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="md"
            variant="primary"
            type="submit"
            form="zj-create-template"
            loading={busy}
          >
            新建
          </Button>
        </div>
      }
    >
      <form id="zj-create-template" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error && (
          <p role="alert" className="text-small text-status-danger">
            {error}
          </p>
        )}
        <Field label="模板名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </Field>
        <Field label="基于">
          <Select options={[...BASES]} value={base} onValueChange={setBase} />
        </Field>
        <Field label="说明" optional>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={120}
          />
        </Field>
      </form>
    </Sheet>
  )
}
