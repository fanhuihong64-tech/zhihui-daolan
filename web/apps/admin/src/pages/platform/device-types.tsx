import { useQueryClient } from '@tanstack/react-query'
import { DEFAULT_DEVICE_NAMING, type DeviceType, formatDeviceName } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, cx, Field, Input, icon, Select, Sheet, Tag, useToast } from '@zhijing/ui'
import { Plus } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { useDeviceTypes, usePlatformTemplates } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { Panel, screenText } from './shared.tsx'

/**
 * 平台总控 · 设备类型：平台维护、客户只读（项目可以隐藏不用的类型）。
 * 每类带默认屏幕规格、横竖屏与默认终端模板；新建设备位时先选类型，规格自动带出。
 */
export function PlatformDeviceTypesPage() {
  const session = useSession()
  const types = useDeviceTypes(undefined, true)
  const canManage = can(session, 'platform.tenant.manage')
  const [editing, setEditing] = useState<DeviceType | 'new' | null>(null)

  return (
    <Page
      title="设备类型"
      description="新建设备位时先选类型，屏幕规格、横竖屏和终端模板自动带出"
      actions={
        canManage ? (
          <Button
            size="sm"
            variant="primary"
            leading={<Plus {...icon} aria-hidden />}
            onClick={() => setEditing('new')}
          >
            新增类型
          </Button>
        ) : undefined
      }
    >
      {types.error ? (
        <LoadError error={types.error} onRetry={() => void types.refetch()} />
      ) : !types.data ? (
        <RowsSkeleton rows={4} />
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-4 tablet:grid-cols-2" aria-label="设备类型">
            {types.data.items.map((t) => (
              <li
                key={t.id}
                data-testid="zj-device-type"
                className={cx(
                  'flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6',
                  t.status === 'disabled' && 'opacity-60',
                )}
              >
                <div className="flex items-start gap-4">
                  <ScreenGlyph orientation={t.orientation} />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex items-center gap-2">
                      <span className="text-body-large font-medium text-text-primary">
                        {t.name}
                      </span>
                      {t.key === 'guide' && <Tag>默认</Tag>}
                      {t.status === 'disabled' && <Tag>已停用</Tag>}
                    </p>
                    <p className="text-small text-text-muted">{t.description || '—'}</p>
                  </div>
                  {canManage && (
                    <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                      修改
                    </Button>
                  )}
                </div>
                <dl className="flex flex-col gap-1 border-t border-line-hairline pt-3 text-small">
                  <div className="flex items-baseline gap-4">
                    <dt className="w-16 shrink-0 text-text-muted">默认规格</dt>
                    <dd className="min-w-0 text-text-secondary">
                      {screenText(t.screen, t.orientation)}
                    </dd>
                  </div>
                  <div className="flex items-baseline gap-4">
                    <dt className="w-16 shrink-0 text-text-muted">终端模板</dt>
                    <dd className="min-w-0 text-text-secondary">{t.templateName ?? '跟随项目'}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <NamingRule pattern={types.data.naming.pattern} canManage={canManage} />
        </>
      )}
      {canManage && editing && (
        <TypeSheet
          type={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => void types.refetch()}
        />
      )}
    </Page>
  )
}

/** 屏幕示意：按横竖屏画一个细线框，竖屏高、横屏宽 */
function ScreenGlyph({ orientation }: { orientation: 'portrait' | 'landscape' }) {
  return (
    <span aria-hidden className="flex size-12 shrink-0 items-center justify-center">
      <span
        className={cx(
          'rounded-tag border-2 border-line-strong',
          orientation === 'portrait' ? 'h-12 w-6' : 'h-6 w-12',
        )}
      />
    </span>
  )
}

const TOKENS = ['{项目简称}', '{位置}', '{类型}', '{序号}'] as const

function NamingRule({ pattern, canManage }: { pattern: string; canManage: boolean }) {
  const { toast } = useToast()
  const [value, setValue] = useState(pattern)
  const [busy, setBusy] = useState(false)
  useEffect(() => setValue(pattern), [pattern])
  const preview = formatDeviceName(value || DEFAULT_DEVICE_NAMING, {
    project: '韶山',
    location: '东门',
    type: '导览屏',
    seq: 1,
  })
  const invalid = !value.includes('{序号}')
  const save = async () => {
    setBusy(true)
    try {
      await api.deviceType.setNaming(
        { pattern: value.trim() },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      toast({
        title: '命名规则已保存',
        description: `新建设备位会按「${preview}」这样命名`,
        tone: 'success',
      })
    } catch (e) {
      const err = toUserFacingError(e)
      toast({ title: '没有保存', description: `${err.reason}。${err.action}`, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel title="设备命名规则" meta="新建设备位时自动起名，起好后仍可改">
      <div className="flex flex-col gap-4 px-4 pb-4 tablet:px-6 tablet:pb-6">
        <Field
          label="规则"
          hint={`可用占位符：${TOKENS.join(' ')}；必须带 {序号}`}
          error={invalid ? '必须带 {序号}，否则同一位置会重名' : undefined}
        >
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            readOnly={!canManage}
            className="font-mono"
          />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-small text-text-muted">
            示例：<span className="font-mono text-text-primary">{preview}</span>
          </p>
          {canManage && (
            <Button
              size="sm"
              variant="secondary"
              loading={busy}
              disabled={invalid || value.trim() === pattern}
              onClick={save}
            >
              保存规则
            </Button>
          )}
        </div>
      </div>
    </Panel>
  )
}

const ORIENTATIONS = [
  { value: 'portrait', label: '竖屏' },
  { value: 'landscape', label: '横屏' },
]

function TypeSheet({
  type,
  onClose,
  onSaved,
}: {
  type: DeviceType | null
  onClose: () => void
  onSaved: () => void
}) {
  const client = useQueryClient()
  const templates = usePlatformTemplates()
  const { toast } = useToast()
  const [form, setForm] = useState({
    name: type?.name ?? '',
    description: type?.description ?? '',
    inches: String(type?.screen.diagonalInches ?? 55),
    width: String(type?.screen.widthPx ?? 1080),
    height: String(type?.screen.heightPx ?? 1920),
    orientation: type?.orientation ?? 'portrait',
    templateId: type?.templateId ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e: FormEvent, status?: 'active' | 'disabled') => {
    e.preventDefault()
    const inches = Number(form.inches)
    const width = Number.parseInt(form.width, 10)
    const height = Number.parseInt(form.height, 10)
    if (!form.name.trim()) return setError('填写类型名称')
    if (!(inches > 0 && width > 0 && height > 0)) return setError('屏幕尺寸与分辨率要填正数')
    setError(null)
    setBusy(true)
    const screen = { widthPx: width, heightPx: height, densityDpi: null, diagonalInches: inches }
    const fields = {
      name: form.name.trim(),
      description: form.description.trim(),
      screen,
      orientation: form.orientation as 'portrait' | 'landscape',
      templateId: form.templateId || null,
    }
    try {
      const ctx = { context: { idempotencyKey: crypto.randomUUID() } }
      if (type)
        await api.deviceType.update(
          { id: type.id, expectedVersion: type.version, ...fields, ...(status ? { status } : {}) },
          ctx,
        )
      else await api.deviceType.create(fields, ctx)
      await client.invalidateQueries({ queryKey: ['deviceType'] })
      onSaved()
      toast({
        title: type ? `「${fields.name}」已保存` : `已新增「${fields.name}」`,
        tone: 'success',
      })
      onClose()
    } catch (err) {
      const e2 = toUserFacingError(err)
      setError(e2.key === 'NAME_TAKEN' ? '已有同名类型' : `${e2.reason}。${e2.action}`)
    } finally {
      setBusy(false)
    }
  }

  const templateOptions = [
    { value: '', label: '跟随项目' },
    ...(templates.data?.items ?? []).map((t) => ({ value: t.id, label: t.name })),
  ]

  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={type ? `修改「${type.name}」` : '新增设备类型'}
      description="改动只影响之后新建的设备位；已有设备位的规格不变。"
      footer={
        <div className="flex items-center justify-between gap-2">
          {type && type.key !== 'guide' ? (
            <Button
              size="md"
              variant="ghost"
              disabled={busy}
              onClick={(e) => submit(e, type.status === 'active' ? 'disabled' : 'active')}
            >
              {type.status === 'active' ? '停用' : '重新启用'}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button size="md" variant="secondary" onClick={onClose}>
              取消
            </Button>
            <Button size="md" variant="primary" type="submit" form="zj-device-type" loading={busy}>
              保存
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="zj-device-type"
        onSubmit={(e) => submit(e)}
        className="flex flex-col gap-4"
        noValidate
      >
        {error && (
          <p role="alert" className="text-small text-status-danger">
            {error}
          </p>
        )}
        <Field label="类型名称">
          <Input value={form.name} onChange={set('name')} maxLength={20} />
        </Field>
        <Field label="说明" optional>
          <Input value={form.description} onChange={set('description')} maxLength={80} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="尺寸（英寸）">
            <Input value={form.inches} onChange={set('inches')} inputMode="decimal" />
          </Field>
          <Field label="宽（像素）">
            <Input value={form.width} onChange={set('width')} inputMode="numeric" />
          </Field>
          <Field label="高（像素）">
            <Input value={form.height} onChange={set('height')} inputMode="numeric" />
          </Field>
        </div>
        <Field label="横竖屏">
          <Select
            options={ORIENTATIONS}
            value={form.orientation}
            onValueChange={(v) => setForm((f) => ({ ...f, orientation: v as 'portrait' }))}
          />
        </Field>
        <Field label="默认终端模板" hint="新设备位按这个模板显示，项目里仍可在终端定制改">
          <Select
            options={templateOptions}
            value={form.templateId}
            onValueChange={(v) => setForm((f) => ({ ...f, templateId: v }))}
          />
        </Field>
      </form>
    </Sheet>
  )
}
