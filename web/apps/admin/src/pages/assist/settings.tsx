import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type AssistSettings, type Project, rescuePhoneSchema } from '@zhijing/contract'
import { Button, Checkbox, Field, Input, Notice, useToast } from '@zhijing/ui'
import { type ReactNode, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-2 py-4 tablet:grid-cols-4 tablet:gap-4">
      <div className="flex flex-col gap-1">
        <span className="text-small text-text-primary">{label}</span>
        {hint && <span className="text-caption text-text-muted">{hint}</span>}
      </div>
      <div className="min-w-0 tablet:col-span-3">{children}</div>
    </div>
  )
}

function Recipients({
  candidates,
  value,
  onChange,
  disabled,
  emptyMeans,
  label,
}: {
  candidates: AssistSettings['candidates']
  value: string[]
  onChange: (ids: string[]) => void
  disabled: boolean
  emptyMeans: string
  label: string
}) {
  if (candidates.length === 0)
    return (
      <p className="text-small text-text-muted">
        本项目还没有成员有「接收现场求助告警」权限：在 设置 → 角色与权限 里给值班角色开通
      </p>
    )
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="sr-only">{label}</legend>
      {candidates.map((c) => (
        <Checkbox
          key={c.userId}
          label={c.name ?? c.identifier ?? '未命名成员'}
          description={c.name && c.identifier ? c.identifier : undefined}
          checked={value.includes(c.userId)}
          disabled={disabled}
          onCheckedChange={(on) =>
            onChange(on ? [...value, c.userId] : value.filter((id) => id !== c.userId))
          }
        />
      ))}
      <p className="text-caption text-text-muted">
        {value.length === 0 ? emptyMeans : `已选 ${value.length} 人`}
      </p>
    </fieldset>
  )
}

/**
 * 项目求助设置：景区救援电话（随下一次发布进内容包，终端身体不适时与 120 同屏显示、断网时常显）、
 * 首批通知人与 60 秒无人接时追加通知的人。短信、微信只留接口，未接入付费服务。
 */
export function AssistSettingsPanel({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const settings = useQuery({
    queryKey: ['assist', 'settings', project.id],
    queryFn: () => api.assist.settings({ projectId: project.id }),
  })
  const [phone, setPhone] = useState('')
  const [primary, setPrimary] = useState<string[]>([])
  const [escalation, setEscalation] = useState<string[]>([])
  const [phoneError, setPhoneError] = useState<string | null>(null)
  useEffect(() => {
    if (!settings.data) return
    setPhone(settings.data.rescuePhone ?? '')
    setPrimary(settings.data.primaryUserIds)
    setEscalation(settings.data.escalationUserIds)
  }, [settings.data])

  const save = useMutation({
    mutationFn: (s: AssistSettings) =>
      api.assist.saveSettings(
        {
          projectId: project.id,
          rescuePhone: phone.trim() ? phone.trim() : null,
          primaryUserIds: primary,
          escalationUserIds: escalation,
          expectedVersion: s.version,
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      ),
    onSuccess: (next) => {
      client.setQueryData(['assist', 'settings', project.id], next)
      toast({
        title: '求助设置已保存',
        description: '救援电话随下一次发布进内容包，终端更新后生效',
        tone: 'success',
      })
    },
    onError: (e) => toast({ title: '没有保存', description: toUserMessage(e), tone: 'danger' }),
  })

  if (settings.isPending) return <RowsSkeleton rows={3} />
  if (settings.isError)
    return <LoadError error={settings.error} onRetry={() => settings.refetch()} />
  const s = settings.data
  const submit = () => {
    if (phone.trim()) {
      const ok = rescuePhoneSchema.safeParse(phone)
      if (!ok.success) {
        setPhoneError('只能填数字、空格和 + - ( )，3 到 32 位')
        return
      }
    }
    setPhoneError(null)
    save.mutate(s)
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {!canEdit && (
        <Notice tone="info">
          当前角色只能查看；修改需要「设置项目的景区救援电话与求助通知接收人」权限
        </Notice>
      )}
      <div className="divide-y divide-line-hairline rounded-card border border-line-hairline bg-surface-card px-4 tablet:px-6">
        <Row label="景区救援电话" hint={`${project.name} · 随下一次发布下发到终端`}>
          <Field
            label="救援电话"
            hint="游客选「身体不适」时与 120 同屏显示；终端断网时常显"
            error={phoneError ?? undefined}
            optional
          >
            <Input
              value={phone}
              inputMode="tel"
              disabled={!canEdit}
              onChange={(e) => setPhone(e.target.value)}
              className="tablet:max-w-(--zj-layout-popover)"
            />
          </Field>
        </Row>
        <Row label="首批通知人" hint="有人求助时立即弹窗响铃">
          <Recipients
            label="首批通知人"
            candidates={s.candidates}
            value={primary}
            onChange={setPrimary}
            disabled={!canEdit}
            emptyMeans="没选人：通知本项目全部有处理权限的成员"
          />
        </Row>
        <Row label="超时追加通知" hint="60 秒无人接单时再通知">
          <Recipients
            label="超时追加通知"
            candidates={s.candidates}
            value={escalation}
            onChange={setEscalation}
            disabled={!canEdit}
            emptyMeans="没选人：追加通知全部有处理权限的成员"
          />
        </Row>
        <Row label="通知方式">
          <p className="text-small text-text-secondary">
            后台弹窗与响铃（已启用）。短信、微信只留了接口，没有接入付费服务。
          </p>
        </Row>
      </div>
      {canEdit && (
        <Button type="submit" variant="primary" className="self-start" loading={save.isPending}>
          保存求助设置
        </Button>
      )}
    </form>
  )
}
