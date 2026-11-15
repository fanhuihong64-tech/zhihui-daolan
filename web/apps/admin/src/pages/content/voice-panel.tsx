import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ProjectLanguage } from '@zhijing/contract'
import { Button, cx } from '@zhijing/ui'
import { api } from '../../api/client.ts'
import { ObjButton, objButtonAttrs } from '../../objects/components.tsx'
import { VoiceBatchPanel } from './voice-batch-panel.tsx'
import { useVoiceHealth } from './voice-jobs.ts'

/**
 * 讲解语音（批量页）：按「导入介绍表 → 一键生成 → 发布 → 终端离线播放」讲清流程；
 * 范围、语种、估算、进度与取消 / 重试在 VoiceBatchPanel 里。生成在后台跑，离开页面回来接着看进度。
 */
export function VoicePanel({
  projectId,
  languages,
  initialLang,
  onImport,
}: {
  projectId: string
  languages: readonly ProjectLanguage[]
  initialLang?: string | undefined
  onImport?: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <Flow onImport={onImport} />
      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start">
        <VoiceBatchPanel projectId={projectId} languages={languages} initialLang={initialLang} />
        <EdgeCard />
      </div>
    </div>
  )
}

/** 流程：导入 → 一键生成 → 发布 → 终端离线播放；中间不用逐条审核 */
function Flow({ onImport }: { onImport?: (() => void) | undefined }) {
  const steps = [
    {
      n: '1',
      title: '导入介绍表',
      text: '客户自己写的文字，导入即已审',
      action: onImport ? (
        <ObjButton variant="secondary" size="sm" onPress={onImport} className="self-start">
          去导入
        </ObjButton>
      ) : null,
    },
    { n: '2', title: '一键生成音频', text: 'Edge 朗读，每个点位每种语言一条', action: null },
    {
      n: '3',
      title: '发布',
      text: '文字与音频一起进内容包',
      action: (
        <Link
          to="/release"
          search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
          {...objButtonAttrs('secondary', 'self-start', 'sm')}
        >
          去发布
        </Link>
      ),
    },
    { n: '4', title: '终端离线播放', text: '终端下载到本地，断网也能听', action: null },
  ]
  return (
    <ol
      aria-label="讲解语音流程"
      className="grid grid-cols-2 gap-4 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6 desktop:grid-cols-4"
    >
      {steps.map((s) => (
        <li key={s.n} className="flex gap-3">
          <span className="font-mono text-title tabular-nums text-text-muted">{s.n}</span>
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-body text-text-primary">{s.title}</span>
            <span className="text-small text-text-secondary">{s.text}</span>
            {s.action}
          </span>
        </li>
      ))}
    </ol>
  )
}

/** Edge 朗读状态：可用 / 不可用 + 原因；本月合成量 */
function EdgeCard() {
  const health = useVoiceHealth()
  const status = useQuery({ queryKey: ['voice', 'status'], queryFn: () => api.voice.status({}) })
  const edge = status.data?.providers.find((p) => p.kind === 'edge-readaloud')
  const h = health.data
  return (
    <aside
      aria-label="Edge 朗读"
      className="flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6 desktop:w-(--zj-layout-sheet) desktop:shrink-0"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-title text-text-primary">Edge 朗读</span>
        <span
          className={cx(
            'inline-flex items-center gap-2 text-small',
            !h ? 'text-text-muted' : h.available ? 'text-status-success' : 'text-status-danger',
          )}
        >
          <span aria-hidden className="size-2 rounded-round bg-current" />
          {!h ? '检查中' : h.available ? '可用' : '不可用'}
        </span>
      </div>
      <p className="text-small text-text-secondary">
        {h && !h.available
          ? h.detail
          : '免费，不用注册账号，不计额度。微软的声音，每种语言有多种男女声可选'}
      </p>
      {h?.retryAt && (
        <span className="font-mono text-caption tabular-nums text-text-muted">
          {new Date(h.retryAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}{' '}
          自动重试
        </span>
      )}
      <dl className="grid grid-cols-2 gap-y-2 text-small">
        <dt className="text-text-muted">本月已合成</dt>
        <dd className="text-right font-mono tabular-nums text-text-primary">
          {edge ? `${edge.usage.chars.toLocaleString('zh-CN')} 字` : '—'}
        </dd>
        {h?.version && (
          <>
            <dt className="text-text-muted">朗读服务版本</dt>
            <dd className="text-right font-mono tabular-nums text-text-primary">{h.version}</dd>
          </>
        )}
      </dl>
      <Button
        size="sm"
        variant="ghost"
        loading={health.isFetching}
        onClick={() => void health.refetch()}
      >
        重新检查
      </Button>
    </aside>
  )
}
