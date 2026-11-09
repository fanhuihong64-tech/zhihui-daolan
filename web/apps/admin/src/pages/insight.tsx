import { useMutation } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button, buttonClass, cx, EmptyState, Input, icon, Select } from '@zhijing/ui'
import { ChartLine, Download } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../api/client.ts'
import {
  useDeviceSlots,
  useInsightOverview,
  useInsightSlots,
  useInsightTopPois,
  useInsightTrend,
} from '../api/queries.ts'
import { useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { Segmented } from './customize/segmented.tsx'
import {
  barRatio,
  formatDuration,
  formatRate,
  presetRange,
  type RangePreset,
  validRange,
} from './insight-data.ts'
import { Page } from './page.tsx'
import { LoadError } from './states.tsx'

type PresetKey = RangePreset | 'custom'

const PRESET_OPTIONS = [
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'custom', label: '自定义' },
] as const

export function InsightPage() {
  const { project } = useCurrentProject()
  const session = useSession()
  const canExport = session.permissions.includes('insight.stats.export')
  const tz = project?.timeZone ?? 'Asia/Shanghai'

  const [preset, setPreset] = useState<PresetKey>('7d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [slotId, setSlotId] = useState<string | null>(null)

  const range = useMemo(() => {
    if (preset === 'custom') {
      return validRange(customFrom, customTo)
        ? { from: customFrom, to: customTo }
        : presetRange('7d', tz)
    }
    return presetRange(preset, tz)
  }, [preset, customFrom, customTo, tz])

  const projectId = project?.id
  const slotsQuery = useDeviceSlots(projectId)
  const overview = useInsightOverview(projectId, range, slotId)
  const trendDay = useInsightTrend(projectId, range, slotId, 'day')
  const trendHour = useInsightTrend(projectId, range, null, 'hour')
  const topPois = useInsightTopPois(projectId, range, slotId)
  const slotsCompare = useInsightSlots(projectId, range)

  const exportCsv = useMutation({
    mutationFn: () => api.insight.exportCsv({ projectId: projectId as string, ...range, slotId }),
    onSuccess: (out) => {
      const url = URL.createObjectURL(new Blob([out.csv], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = out.filename
      a.click()
      URL.revokeObjectURL(url)
    },
  })

  const o = overview.data
  const isEmpty =
    o !== undefined &&
    o.sessions === 0 &&
    o.poiOpens === 0 &&
    o.narrationPlays === 0 &&
    o.routes === 0 &&
    o.qrHandoffs === 0

  return (
    <Page
      title="数据"
      description={project?.name ?? '—'}
      actions={
        canExport ? (
          <Button
            variant="secondary"
            size="sm"
            leading={<Download className="size-4" aria-hidden />}
            loading={exportCsv.isPending}
            disabled={!projectId}
            onClick={() => exportCsv.mutate()}
          >
            导出 CSV
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<PresetKey>
          className="w-full tablet:w-(--zj-layout-popover)"
          aria-label="时间范围"
          options={PRESET_OPTIONS}
          value={preset}
          onChange={setPreset}
        />
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="开始日期"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
            <span className="text-text-muted">至</span>
            <Input
              type="date"
              aria-label="结束日期"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          </div>
        )}
        <div className="w-full tablet:w-(--zj-layout-popover)">
          <Select
            aria-label="设备位"
            value={slotId ?? ''}
            onValueChange={(v) => setSlotId(v === '' ? null : v)}
            placeholder="全部设备位"
            options={[
              { value: '', label: '全部设备位' },
              ...(slotsQuery.data ?? []).map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </div>
        <span className="text-small text-text-muted">
          {range.from} 至 {range.to}（项目时区 {tz}）
        </span>
      </div>

      {overview.isError ? (
        <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
      ) : isEmpty ? (
        <EmptyState
          icon={<ChartLine {...icon} aria-hidden />}
          title="还没有数据"
          description="终端联网上报后这里会有数字：使用次数、讲解、导航与热门点位都会按天汇总到这里。"
          action={
            <Link
              to="/devices"
              search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
              className={buttonClass('secondary', 'sm')}
            >
              查看设备
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          <dl className="grid grid-cols-2 overflow-hidden rounded-control border border-line-hairline tablet:grid-cols-4">
            <Kpi label="使用次数" value={o?.sessions} note="终端被唤醒或开始使用的次数" accent />
            <Kpi
              label="平均停留"
              text={o ? formatDuration(o.avgSessionMs) : undefined}
              note="只统计已结束的会话，单次最长按 2 小时计"
            />
            <Kpi
              label="讲解听完率"
              text={o ? formatRate(o.completionRate) : undefined}
              note={o ? `播放 ${o.narrationPlays} 次，听完 ${o.narrationCompleted} 次` : ''}
            />
            <Kpi label="导航次数" value={o?.routes} note="生成到某个点位的路线次数" accent />
          </dl>

          <section className="flex flex-col gap-3">
            <h2 className="text-body font-medium text-text-primary">使用趋势</h2>
            {trendDay.data ? (
              <TrendChart buckets={trendDay.data.buckets} />
            ) : (
              <p className="text-small text-text-muted">加载中…</p>
            )}
          </section>

          <div className="grid grid-cols-1 gap-8 tablet:grid-cols-2">
            <section className="flex flex-col gap-3">
              <h2 className="text-body font-medium text-text-primary">热门点位</h2>
              {topPois.data && topPois.data.items.length > 0 ? (
                <ol className="flex flex-col gap-2">
                  {topPois.data.items.map((item, i) => (
                    <li key={item.poiId} className="flex items-center gap-3">
                      <span className="w-4 shrink-0 text-right font-mono text-small text-text-muted tabular-nums">
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-body text-text-primary">
                        {item.name}
                      </span>
                      <span className="hidden h-2 w-24 shrink-0 overflow-hidden rounded-full bg-surface-raised phone:block">
                        <span
                          className="block h-full bg-dataviz-1"
                          style={{
                            width: `${Math.round(barRatio(item.opens, topPois.data.items[0]?.opens ?? 0) * 100)}%`,
                          }}
                        />
                      </span>
                      <span className="shrink-0 font-mono text-small text-text-secondary tabular-nums">
                        {item.opens} 次打开 · 讲解 {item.narrationPlays}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-small text-text-muted">这段时间还没有点位打开记录。</p>
              )}
            </section>

            <section className="flex flex-col gap-3">
              <h2 className="text-body font-medium text-text-primary">语言占比</h2>
              {slotId ? (
                <p className="text-small text-text-muted">
                  按单个设备位筛选时不统计语言占比，切回「全部设备位」可看。
                </p>
              ) : o && o.languages.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {o.languages.map((l) => (
                    <li key={l.lang} className="flex items-center gap-3">
                      <span className="w-16 shrink-0 text-body text-text-primary">{l.lang}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-raised">
                        <span
                          className="block h-full bg-dataviz-1"
                          style={{
                            width: `${Math.round(
                              barRatio(
                                l.sessions,
                                o.languages.reduce((s, x) => s + x.sessions, 0),
                              ) * 100,
                            )}%`,
                          }}
                        />
                      </span>
                      <span className="shrink-0 font-mono text-small text-text-secondary tabular-nums">
                        {l.sessions} 次
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-small text-text-muted">这段时间还没有语言记录。</p>
              )}
            </section>
          </div>

          <section className="flex flex-col gap-3">
            <h2 className="text-body font-medium text-text-primary">各时段分布</h2>
            <p className="text-small text-text-muted">按全项目统计（不分设备位），项目时区。</p>
            {trendHour.data ? (
              <HourChart buckets={trendHour.data.buckets} />
            ) : (
              <p className="text-small text-text-muted">加载中…</p>
            )}
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="text-body font-medium text-text-primary">设备位对比</h2>
            {slotsCompare.data && slotsCompare.data.items.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-left text-body">
                  <thead>
                    <tr className="border-b border-line-hairline text-small text-text-secondary">
                      <th className="py-2 pr-3 font-medium">设备位</th>
                      <th className="py-2 pr-3 font-medium">使用次数</th>
                      <th className="py-2 pr-3 font-medium">平均停留</th>
                      <th className="py-2 pr-3 font-medium">点位打开</th>
                      <th className="py-2 pr-3 font-medium">导航</th>
                      <th className="py-2 font-medium">求助</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slotsCompare.data.items.map((s) => (
                      <tr key={s.slotId} className="border-b border-line-hairline">
                        <td className="py-2 pr-3 text-text-primary">{s.label}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{s.sessions}</td>
                        <td className="py-2 pr-3">{formatDuration(s.avgSessionMs)}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{s.poiOpens}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{s.routes}</td>
                        <td className="py-2 font-mono tabular-nums">{s.assistRequests}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-small text-text-muted">这段时间各设备位都还没有数据。</p>
            )}
          </section>

          {o && (
            <p className="text-small text-text-muted">
              {`其他计数：点位打开 ${o.poiOpens} 次 · 扫码带走 ${o.qrHandoffs} 次 · 公告点开 ${o.noticeOpens} 次 · 求助 ${o.assistRequests} 次。`}
              数据来自终端匿名上报，不含任何个人信息。
            </p>
          )}
        </div>
      )}
    </Page>
  )
}

function Kpi({
  label,
  value,
  text,
  note,
  accent = false,
}: {
  label: string
  value?: number | undefined
  text?: string | undefined
  note: string
  accent?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-4 tablet:px-6">
      <dt className="text-small text-text-secondary">{label}</dt>
      <dd
        className={cx(
          'font-mono text-headline tabular-nums',
          accent ? 'text-accent-primary' : 'text-text-primary',
        )}
      >
        {text ?? (value === undefined ? '—' : value.toLocaleString('zh-CN'))}
      </dd>
      <dd className="text-caption text-pretty text-text-muted">{note}</dd>
    </div>
  )
}

/** 按天趋势：石青折线 + 面积（纯色低透明，不用渐变）。点太多时只画线。 */
function TrendChart({ buckets }: { buckets: { bucket: string; sessions: number }[] }) {
  const w = 720
  const h = 160
  const pad = 8
  const max = Math.max(1, ...buckets.map((b) => b.sessions))
  const stepX = buckets.length > 1 ? (w - pad * 2) / (buckets.length - 1) : 0
  const x = (i: number) => pad + i * stepX
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2)
  const points = buckets.map((b, i) => `${x(i)},${y(b.sessions)}`).join(' ')
  const area = `${pad},${h - pad} ${points} ${x(Math.max(0, buckets.length - 1))},${h - pad}`
  const labelIdx = [...new Set([0, Math.floor((buckets.length - 1) / 2), buckets.length - 1])]
  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="按天使用次数趋势">
        <polygon points={area} className="fill-dataviz-1" opacity={0.12} />
        <polyline
          points={points}
          fill="none"
          strokeWidth={2}
          className="stroke-dataviz-1"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {buckets.length <= 31 &&
          buckets.map((b, i) => (
            <circle
              key={b.bucket}
              cx={x(i)}
              cy={y(b.sessions)}
              r={2.5}
              className="fill-dataviz-1"
            />
          ))}
      </svg>
      {/* 坐标文字放在 SVG 外：跟随页面字号，手机上不会被缩得看不清 */}
      <div className="flex justify-between font-mono text-caption text-text-muted tabular-nums">
        {labelIdx.map((i) => {
          const b = buckets[i]
          return b ? <span key={b.bucket}>{b.bucket.slice(5)}</span> : null
        })}
      </div>
      <figcaption className="text-caption text-text-muted">
        最高一天 {max} 次使用。每个点是一天的使用次数。
      </figcaption>
    </figure>
  )
}

/** 24 小时分布：柱状，峰值柱用朱砂，其余用次级文字色（bucket 为 00–23）。 */
function HourChart({ buckets }: { buckets: { bucket: string; sessions: number }[] }) {
  const w = 720
  const h = 140
  const max = Math.max(1, ...buckets.map((b) => b.sessions))
  const bw = w / 24
  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="各时段使用分布">
        {buckets.map((b) => {
          const hour = Number(b.bucket)
          const bh = barRatio(b.sessions, max) * (h - 8)
          const isPeak = b.sessions === max && max > 1
          return (
            <rect
              key={b.bucket}
              x={hour * bw + 2}
              y={h - bh}
              width={Math.max(1, bw - 4)}
              height={bh}
              className={isPeak ? 'fill-accent-fill' : 'fill-text-secondary'}
              opacity={isPeak ? 1 : 0.55}
            />
          )
        })}
      </svg>
      <div className="flex justify-between text-caption text-text-muted">
        {['0 时', '6 时', '12 时', '18 时', '23 时'].map((t) => (
          <span key={t}>{t}</span>
        ))}
      </div>
      <figcaption className="text-caption text-text-muted">
        柱子越高，那个时段使用越频繁；最高峰单独标色。
      </figcaption>
    </figure>
  )
}
