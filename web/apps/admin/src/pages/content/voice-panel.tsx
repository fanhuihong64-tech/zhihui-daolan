import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectLanguage, TtsJob } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { Button, cx, Field, focusRing, Input, Notice, Select, useToast } from '@zhijing/ui'
import { AudioLines, KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { toUserMessage } from '../states.tsx'
import { contentKeys } from './matrix.tsx'
import { Figure } from './shared.tsx'
import { SpeechTranslateCard } from './speech-translate-card.tsx'

const MODES = [
  { value: 'missing', label: '缺音频的' },
  { value: 'stale', label: '稿已变、音频过期的' },
  { value: 'all', label: '缺的和过期的' },
] as const

/** 语音面板：提供方与额度、范围与估算、批量生成与进度；未配置时说明怎么开通，其余功能不受影响 */
export function VoicePanel({
  projectId,
  languages,
  initialLang,
}: {
  projectId: string
  languages: readonly ProjectLanguage[]
  initialLang?: string | undefined
}) {
  const session = useSession()
  const { toast } = useToast()
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['voice', 'status'], queryFn: () => api.voice.status({}) })
  const [langs, setLangs] = useState<string[]>(
    initialLang ? [initialLang] : languages.filter((l) => l.enabled).map((l) => l.lang),
  )
  const [mode, setMode] = useState<'missing' | 'stale' | 'all'>('all')
  const [job, setJob] = useState<TtsJob | null>(null)
  useEffect(() => {
    if (initialLang) setLangs([initialLang])
  }, [initialLang])
  const scope = { projectId, mode, langs }
  const estimate = useQuery({
    queryKey: ['voice', 'estimate', scope],
    queryFn: () => api.voice.estimate(scope),
  })
  const generate = useMutation({
    mutationFn: () => api.voice.generate(scope),
    onSuccess: (r) => {
      if (r.outcome === 'unconfigured')
        toast({
          title: '还没有配置语音提供方',
          description: '启用 Edge 朗读边车，或按右侧步骤填好 Azure 语音密钥后再生成',
        })
      else if (r.outcome === 'nothing') toast({ title: '这个范围里没有要生成的' })
      else setJob(r.job)
    },
    onError: (e) => toast({ tone: 'danger', title: '没开始生成', description: toUserMessage(e) }),
  })
  // 进度：SSE（oRPC 事件流），关掉页面再打开从库里接着读
  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'paused_quota') return
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const next of await api.voice.progress(
          { id: job.id },
          { signal: controller.signal },
        )) {
          setJob(next)
          if (next.status === 'done')
            await qc.invalidateQueries({ queryKey: contentKeys.matrix(projectId) })
        }
      } catch {}
    })()
    return () => controller.abort()
  }, [job?.id, job?.status, job, projectId, qc])

  const azure = status.data?.providers.find((p) => p.kind === 'azure-speech')
  const edge = status.data?.providers.find((p) => p.kind === 'edge-readaloud')
  const active = status.data?.active ?? null
  const ready = status.data?.ready ?? false
  const e = estimate.data
  const ratio = azure ? Math.min(1, azure.usage.ratio) : 0
  const metered = Boolean(e && e.freeChars > 0)
  const select = useMutation({
    mutationFn: (kind: 'azure-speech' | 'edge-readaloud') => api.voice.select({ kind }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['voice'] })
      toast({ title: '已切换语音提供方', description: '已生成的音频照常可用，会显示为可更新' })
    },
    onError: (err) =>
      toast({ tone: 'danger', title: '没切换成功', description: toUserMessage(err) }),
  })
  const canProvider = can(session, 'content.voice.provider')
  return (
    <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start">
      <section
        aria-label="生成讲解音频"
        className="flex min-w-0 flex-1 flex-col gap-6 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6"
      >
        <div className="flex flex-col gap-2">
          <span className="text-small text-text-muted">语种</span>
          {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
          <div className="flex flex-wrap gap-2" role="group" aria-label="语种">
            {languages
              .filter((l) => l.enabled)
              .map((l) => {
                const on = langs.includes(l.lang)
                return (
                  <button
                    key={l.lang}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setLangs(on ? langs.filter((x) => x !== l.lang) : [...langs, l.lang])
                    }
                    className={cx(
                      focusRing,
                      'h-(--zj-control-sm) rounded-control border px-3 text-small transition-colors',
                      on
                        ? 'border-text-primary bg-surface-inverse text-text-inverse'
                        : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                    )}
                  >
                    {languageLabel(l.lang)}
                    {l.voice && (
                      <span className="ml-2 font-mono text-caption opacity-70">{l.voice}</span>
                    )}
                  </button>
                )
              })}
          </div>
        </div>
        <Field label="范围">
          <Select
            options={MODES.map((m) => ({ ...m }))}
            value={mode}
            onValueChange={(v) => setMode(v as typeof mode)}
            className="w-(--zj-layout-tooltip)"
          />
        </Field>
        <div className="grid grid-cols-2 gap-4 tablet:grid-cols-4">
          <Figure label="范围内" value={e?.items ?? '—'} hint="条讲解稿" />
          <Figure
            label="实际要合成"
            value={e?.toSynthesize ?? '—'}
            hint={e ? `去重复用 ${e.deduped} 条` : undefined}
          />
          <Figure label="预计字符" value={e ? e.chars.toLocaleString('zh-CN') : '—'} />
          {metered || !e ? (
            <Figure
              label="本月免费额度剩余"
              value={e ? Math.max(0, e.freeChars - e.usedChars).toLocaleString('zh-CN') : '—'}
              tone={e?.wouldExceed ? 'text-status-warning' : undefined}
              hint={e?.wouldExceed ? '这一批会超出免费额度' : undefined}
            />
          ) : (
            <Figure label="费用" value="免费" hint="Edge 朗读不计额度" />
          )}
        </div>
        {job && (
          <div className="flex flex-col gap-2" aria-live="polite">
            <div className="h-1 overflow-hidden rounded-round bg-surface-raised">
              <div
                className="h-full origin-left bg-text-primary transition-transform"
                style={{
                  transform: `scaleX(${job.total ? (job.done + job.skipped + job.failed) / job.total : 0})`,
                }}
              />
            </div>
            <span className="font-mono text-caption text-text-muted tabular-nums">
              完成 {job.done} · 复用 {job.skipped} · 失败 {job.failed} / 共 {job.total}
              {job.status === 'paused_quota' && (
                <span className="ml-2 text-status-warning">额度用完，已暂停</span>
              )}
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            leading={<AudioLines className="size-4" aria-hidden />}
            disabled={
              !ready || !langs.length || !e?.items || !can(session, 'content.voice.generate')
            }
            loading={generate.isPending}
            onClick={() => generate.mutate()}
          >
            {e?.items ? `生成 ${e.items} 条讲解音频` : '生成讲解音频'}
          </Button>
          {!ready && <span className="text-small text-text-muted">配置语音提供方后可用</span>}
        </div>
      </section>

      <aside
        aria-label="语音提供方"
        className="flex flex-col gap-4 desktop:w-(--zj-layout-sheet) desktop:shrink-0 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6"
      >
        <div className="flex items-center justify-between">
          <span className="text-title text-text-primary">语音提供方</span>
          <span className={cx('text-small', ready ? 'text-status-success' : 'text-text-muted')}>
            {active === 'edge-readaloud'
              ? '正在用 Edge 朗读'
              : active === 'azure-speech'
                ? '正在用 Azure 语音'
                : '未配置'}
          </span>
        </div>
        <div className="flex flex-col gap-2 rounded-control border border-line-hairline p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-small text-text-primary">Edge 朗读</span>
            <span className="text-caption text-text-muted">免费 · 非官方接口</span>
          </div>
          <span className="text-caption text-text-muted">
            {edge?.configured
              ? '声音与 Azure 同名，不用注册账号。微软改接口时可能临时失效，升级边车即可恢复'
              : '部署时未启用 Edge 朗读边车（TTS_EDGE_URL）'}
          </span>
          {edge?.configured && edge.usage.requests > 0 && (
            <span className="font-mono text-caption text-text-muted tabular-nums">
              {edge.usage.period} 已合成 {edge.usage.chars.toLocaleString('zh-CN')} 字符
            </span>
          )}
          {edge?.configured && azure?.configured && canProvider && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={active === 'edge-readaloud' ? 'primary' : 'secondary'}
                disabled={active === 'edge-readaloud'}
                loading={select.isPending && select.variables === 'edge-readaloud'}
                onClick={() => select.mutate('edge-readaloud')}
              >
                {active === 'edge-readaloud' ? '使用中' : '改用 Edge 朗读'}
              </Button>
              <Button
                size="sm"
                variant={active === 'azure-speech' ? 'primary' : 'secondary'}
                disabled={active === 'azure-speech'}
                loading={select.isPending && select.variables === 'azure-speech'}
                onClick={() => select.mutate('azure-speech')}
              >
                {active === 'azure-speech' ? '使用中' : '改用 Azure 语音'}
              </Button>
            </div>
          )}
        </div>
        <span className="text-small text-text-primary">Azure 语音（可选 · 官方接口）</span>
        {azure?.configured ? (
          <div className="flex flex-col gap-3">
            <span className="text-small text-text-secondary">
              {azure.cloud === 'china' ? 'Azure 中国（世纪互联）' : 'Azure 国际版'} · 区域{' '}
              <span className="font-mono">{azure.region}</span> · 密钥末 4 位{' '}
              <span className="font-mono">{azure.keyLast4}</span>
            </span>
            <div className="flex flex-col gap-1">
              <div className="h-1 overflow-hidden rounded-round bg-surface-raised">
                <div
                  className={cx(
                    'h-full',
                    ratio >= azure.alertRatio ? 'bg-status-warning' : 'bg-text-secondary',
                  )}
                  style={{ width: `${ratio * 100}%` }}
                />
              </div>
              <span className="font-mono text-caption text-text-muted tabular-nums">
                {azure.usage.period} 已用 {azure.usage.chars.toLocaleString('zh-CN')} /{' '}
                {azure.monthlyFreeChars.toLocaleString('zh-CN')} 字符
                {ratio >= azure.alertRatio && '，已过预警线'}
              </span>
            </div>
          </div>
        ) : (
          <ol className="flex list-decimal flex-col gap-2 pl-6 text-small text-text-secondary">
            <li>
              在 Azure 门户创建「语音服务」资源，定价层选免费 F0（每月 50 万字符神经网络语音合成）
            </li>
            <li>在资源的「密钥和终结点」页复制一个密钥和区域（如 eastasia）</li>
            <li>
              中国大陆项目可选 Azure 中国（世纪互联，区域如
              chinaeast2，需企业主体）；两朵云的账号与密钥不通用
            </li>
            <li>填到下面。密钥只存密文，之后只显示末 4 位</li>
          </ol>
        )}
        {canProvider ? (
          <ProviderForm configured={Boolean(azure?.configured)} />
        ) : (
          <Notice tone="info">配置提供方需要「客户管理员」角色</Notice>
        )}
        <p className="text-caption text-text-muted">
          部署了 Edge 朗读边车时默认用 Edge；Azure 需要 Azure
          账号（注册要外币卡），配置后可在上面切换
        </p>
        <SpeechTranslateCard />
      </aside>
    </div>
  )
}

function ProviderForm({ configured }: { configured: boolean }) {
  const [cloud, setCloud] = useState<'global' | 'china'>('global')
  const [region, setRegion] = useState('')
  const [key, setKey] = useState('')
  const { toast } = useToast()
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: () =>
      api.voice.configure({
        cloud,
        region: region.trim(),
        ...(key ? { key: key.trim() } : {}),
        enabled: true,
        monthlyFreeChars: 500_000,
        alertRatio: 0.8,
      }),
    onSuccess: async () => {
      setKey('')
      await qc.invalidateQueries({ queryKey: ['voice'] })
      toast({ title: '已保存语音提供方' })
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
      <Field label="云">
        <Select
          options={[
            { value: 'global', label: 'Azure 国际版' },
            { value: 'china', label: 'Azure 中国（世纪互联）' },
          ]}
          value={cloud}
          onValueChange={(v) => setCloud(v as typeof cloud)}
        />
      </Field>
      <Field label="区域">
        <Input
          value={region}
          placeholder={cloud === 'china' ? 'chinaeast2' : 'eastasia'}
          onChange={(ev) => setRegion(ev.target.value)}
        />
      </Field>
      <Field label="密钥" hint={configured ? '不填则保留原密钥' : undefined}>
        <Input
          type="password"
          autoComplete="off"
          value={key}
          onChange={(ev) => setKey(ev.target.value)}
        />
      </Field>
      <Button
        type="submit"
        variant="secondary"
        leading={<KeyRound className="size-4" aria-hidden />}
        disabled={!/^[a-z0-9]{3,30}$/.test(region.trim()) || (!configured && key.length < 16)}
        loading={save.isPending}
      >
        保存
      </Button>
    </form>
  )
}
