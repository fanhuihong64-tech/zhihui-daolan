import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { SpeechTranslateProviderOption, SpeechTranslateStatus } from '@zhijing/contract'
import { Button, cx, Field, Input, Notice, Select, useToast } from '@zhijing/ui'
import { KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { toUserMessage } from '../states.tsx'

/** 朗读只写「Edge 朗读」；其他（按量计费的云端）朗读提供方不在界面显示品牌名 */
export function ttsName(kind: string) {
  return kind === 'edge-readaloud' ? 'Edge 朗读' : '已配置的朗读服务'
}

/** 界面只列免费可用的档（本地开源方案或免费接口）；付费云端档不显示，用户批准花钱前不接按量计费服务 */
export function visibleProviders(status: SpeechTranslateStatus) {
  return status.providers.filter((p) => p.free || p.local)
}

/** 当前生效的提供方名：免费档显示名字，付费云端档只说「云端档」不显示品牌 */
function activeName(status: SpeechTranslateStatus) {
  const a = status.active
  if (!a) return null
  return visibleProviders(status).some((p) => p.id === a.provider) ? a.label : '云端档'
}

/**
 * 实时翻译 → 常用短语页里的「语音翻译设置」区块（多语言与语音 §6.3、§6.4）。
 * 识别与翻译要另配提供方，朗读复用讲解音频的 Edge 朗读；没有提供方时一律用常用短语库，不报错。
 * 提供方只列免费档（常用短语库是内置兜底、本地档是私有化部署的开源方案），付费云端档不在界面出现。
 */
export function SpeechTranslateSettings() {
  const session = useSession()
  const canUse = can(session, 'ai.livetranslate.use')
  const canConfigure = can(session, 'ai.livetranslate.configure')
  const status = useQuery({
    queryKey: ['speech-translate', 'status'],
    queryFn: () => api.speechTranslate.status({}),
    enabled: canUse,
  })
  if (!canUse) return null
  const s = status.data
  const options = s ? visibleProviders(s) : []
  return (
    <section
      aria-label="语音翻译设置"
      className="flex flex-col gap-4 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-title text-text-primary">语音翻译设置</h2>
        <span className={cx('text-small', s?.ready ? 'text-status-success' : 'text-text-muted')}>
          {!s ? '—' : s.ready ? `正在用 ${activeName(s)}` : '未配置 · 用常用短语库'}
        </span>
      </div>
      <p className="text-small text-text-secondary">
        实时翻译分识别、翻译、朗读三段。朗读用讲解音频的 Edge
        朗读；识别与翻译要另配提供方。没有配置或提供方出错时，自动改用下面的常用短语库：按意图或相近说法匹配，给出各语种文字与预生成音频，不报错。
      </p>
      {s && <Stages status={s} />}
      {s?.config && !s.config.available && (
        <Notice tone="warning">之前配置的提供方在当前部署里没有了，翻译已改用常用短语库</Notice>
      )}
      {s && options.length === 0 && (
        <Notice tone="info">
          当前部署没有可选的识别与翻译提供方。私有化部署可接入本地开源方案（
          <span className="whitespace-nowrap">sherpa-onnx</span> 识别、
          <span className="whitespace-nowrap">Opus-MT</span> 翻译），接入后会出现在这里
        </Notice>
      )}
      {s &&
        options.length > 0 &&
        (canConfigure ? (
          <ProviderForm status={s} options={options} />
        ) : (
          <Notice tone="info">配置语音翻译提供方需要「客户管理员」角色</Notice>
        ))}
      {s?.config && !s.config.available && canConfigure && <RemoveButton />}
    </section>
  )
}

function Stages({ status }: { status: SpeechTranslateStatus }) {
  const caps = status.active?.capabilities
  const rows = [
    {
      label: '识别',
      value: caps?.recognize
        ? activeName(status)
        : status.ready
          ? '不支持，只能打字或点选'
          : '未配置',
    },
    { label: '翻译', value: caps?.translate ? activeName(status) : '未配置' },
    {
      label: '朗读',
      value: status.synthesizer.provider
        ? ttsName(status.synthesizer.provider)
        : '未配置，只出文字',
    },
  ]
  return (
    <dl className="grid grid-cols-1 gap-2 tablet:grid-cols-2 desktop:grid-cols-4">
      {rows.map((r) => (
        <div
          key={r.label}
          className="flex items-center justify-between gap-3 rounded-control border border-line-hairline px-3 py-2"
        >
          <dt className="text-small text-text-secondary">{r.label}</dt>
          <dd className="min-w-0 truncate text-small text-text-primary">{r.value}</dd>
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 rounded-control border border-line-hairline px-3 py-2">
        <dt className="text-small text-text-secondary">兜底</dt>
        <dd className="text-small text-text-primary">常用短语库</dd>
      </div>
    </dl>
  )
}

function RemoveButton() {
  const { toast } = useToast()
  const qc = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api.speechTranslate.remove({}),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['speech-translate'] })
      toast({ title: '已移除语音翻译提供方', description: '翻译改用常用短语库' })
    },
    onError: (e) => toast({ tone: 'danger', title: '没移除成功', description: toUserMessage(e) }),
  })
  return (
    <Button
      size="sm"
      variant="secondary"
      className="self-start"
      loading={remove.isPending}
      onClick={() => remove.mutate()}
    >
      移除配置
    </Button>
  )
}

function ProviderForm({
  status,
  options,
}: {
  status: SpeechTranslateStatus
  options: readonly SpeechTranslateProviderOption[]
}) {
  const { toast } = useToast()
  const qc = useQueryClient()
  // 已配置的若是不显示的付费档，表单当作未配置（不回显品牌与设置）
  const configured = status.config?.available ? status.config : null
  const config = configured && options.some((p) => p.id === configured.provider) ? configured : null
  const [providerId, setProviderId] = useState(config?.provider ?? options[0]?.id ?? '')
  const [values, setValues] = useState<Record<string, string>>(config?.options ?? {})
  const [key, setKey] = useState('')
  const [enabled, setEnabled] = useState(config?.enabled ?? true)
  useEffect(() => {
    if (config) {
      setProviderId(config.provider)
      setValues(config.options)
      setEnabled(config.enabled)
    }
  }, [config])
  const option: SpeechTranslateProviderOption | undefined = options.find((p) => p.id === providerId)
  const sameProvider = config?.provider === providerId
  const hasKey = sameProvider && Boolean(config?.keyLast4)
  const missing = (option?.fields ?? []).filter((f) =>
    f.kind === 'secret' ? f.required && !key && !hasKey : f.required && !values[f.key]?.trim(),
  )
  const save = useMutation({
    mutationFn: () =>
      api.speechTranslate.configure({
        provider: providerId,
        enabled,
        options: values,
        ...(key ? { key: key.trim() } : {}),
      }),
    onSuccess: async () => {
      setKey('')
      await qc.invalidateQueries({ queryKey: ['speech-translate'] })
      toast({ title: '已保存语音翻译提供方' })
    },
    onError: (e) => toast({ tone: 'danger', title: '没保存成功', description: toUserMessage(e) }),
  })
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(ev) => {
        ev.preventDefault()
        save.mutate()
      }}
    >
      <Field label="提供方">
        <Select
          options={options.map((p) => ({ value: p.id, label: p.label }))}
          value={providerId}
          onValueChange={(v) => {
            setProviderId(v)
            if (v !== config?.provider) setValues({})
          }}
        />
      </Field>
      {option && (
        <span className="text-caption text-text-muted">
          {option.description}
          {option.official ? '' : ' · 非官方接口'}
          {option.free ? ' · 免费' : ''}
          {option.local ? ' · 数据不出部署环境' : ''}
        </span>
      )}
      {option?.fields.map((f) =>
        f.kind === 'secret' ? (
          <Field
            key={f.key}
            label={f.label}
            hint={
              hasKey ? `已保存，末 4 位 ${config?.keyLast4}；不填则保留` : (f.hint ?? undefined)
            }
          >
            <Input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(ev) => setKey(ev.target.value)}
            />
          </Field>
        ) : (
          <Field key={f.key} label={f.label} hint={f.hint ?? undefined}>
            <Input
              type={f.kind === 'url' ? 'url' : 'text'}
              value={values[f.key] ?? ''}
              placeholder={f.placeholder ?? undefined}
              onChange={(ev) => setValues({ ...values, [f.key]: ev.target.value })}
            />
          </Field>
        ),
      )}
      <Field label="状态">
        <Select
          options={[
            { value: 'on', label: '启用' },
            { value: 'off', label: '停用（翻译用常用短语库）' },
          ]}
          value={enabled ? 'on' : 'off'}
          onValueChange={(v) => setEnabled(v === 'on')}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="secondary"
          leading={<KeyRound className="size-4" aria-hidden />}
          disabled={!option || missing.length > 0}
          loading={save.isPending}
        >
          保存
        </Button>
        {status.config && <RemoveButton />}
      </div>
    </form>
  )
}
