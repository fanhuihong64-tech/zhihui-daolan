import { Avatar, Button, cx, focusRing, icon } from '@zhijing/ui'
import {
  ArrowRight,
  CircleCheck,
  CircleDashed,
  FileCheck,
  HardDrive,
  KeyRound,
  LoaderCircle,
  RotateCcw,
  WifiOff,
} from 'lucide-react'
import { ToggleGroup } from 'radix-ui'
import { type ReactNode, useState } from 'react'
import { VisitsChart } from './chart.tsx'
import { fleet, type Release, releases, type Todo, todos, visits, visitsPrevWeek } from './data.ts'
import { PreviewShell } from './shell.tsx'

const fmt = new Intl.NumberFormat('zh-CN')
const pct = (n: number) => `${n >= 0 ? '+' : ''}${(n * 100).toFixed(1)}%`

const weekTotal = visits.reduce((s, v) => s + v.value, 0)
const today = visits[visits.length - 1]?.value ?? 0
const yesterday = visits[visits.length - 2]?.value ?? 0
const onlineRate = ((fleet.online / fleet.total) * 100).toFixed(1)

const RANGES = [
  ['today', '今日'],
  ['7d', '近 7 天'],
  ['30d', '近 30 天'],
] as const

function RangeSwitch() {
  const [value, setValue] = useState('7d')
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(v) => v && setValue(v)}
      aria-label="时间范围"
      className="inline-flex h-(--zj-control-sm) shrink-0 items-center gap-1 self-start rounded-control tablet:self-auto border border-line-hairline bg-surface-raised p-1"
    >
      {RANGES.map(([v, label]) => (
        <ToggleGroup.Item
          key={v}
          value={v}
          className={cx(
            focusRing,
            'inline-flex h-full items-center rounded-tag px-2 text-small whitespace-nowrap transition-colors',
            v === value
              ? 'border border-line-hairline bg-surface-card text-text-primary shadow-sm'
              : 'text-text-secondary hover:text-text-primary',
          )}
        >
          {label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  )
}

function Stat({
  label,
  value,
  unit,
  note,
}: {
  label: string
  value: ReactNode
  unit?: ReactNode
  note: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 p-4 tablet:p-6">
      <p className="text-small text-text-secondary">{label}</p>
      <p className="flex items-baseline gap-1 font-sans tabular-nums">
        <span className="text-headline text-text-primary tablet:text-display">{value}</span>
        {unit && <span className="text-body text-text-muted tablet:text-title">{unit}</span>}
      </p>
      <p className="truncate text-small text-text-muted">{note}</p>
    </div>
  )
}

function Card({
  title,
  meta,
  action,
  children,
  className,
}: {
  title: string
  meta?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label={title}
      className={cx(
        'flex min-w-0 flex-col rounded-card border border-line-hairline bg-surface-card',
        className,
      )}
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 px-4 pt-1 tablet:px-6">
        <h2 className="flex min-w-0 items-baseline gap-2 text-body-large font-medium text-text-primary">
          {title}
          {meta && <span className="text-small font-regular text-text-muted">{meta}</span>}
        </h2>
        {action}
      </header>
      {children}
    </section>
  )
}

const todoIcon: Record<Todo['kind'], { node: ReactNode; tone: string }> = {
  offline: { node: <WifiOff {...icon} aria-hidden />, tone: 'text-status-danger' },
  review: { node: <FileCheck {...icon} aria-hidden />, tone: 'text-text-secondary' },
  license: { node: <KeyRound {...icon} aria-hidden />, tone: 'text-status-warning' },
  storage: { node: <HardDrive {...icon} aria-hidden />, tone: 'text-status-warning' },
  activate: { node: <CircleDashed {...icon} aria-hidden />, tone: 'text-text-secondary' },
}

function TodoList() {
  return (
    <ul className="flex flex-col px-2 pb-2">
      {todos.map((t) => (
        <li
          key={t.id}
          className="flex items-center gap-3 rounded-control px-2 py-3 tablet:px-4 [&+&]:border-t [&+&]:border-line-hairline"
        >
          <span className={cx('flex size-4 shrink-0 self-start pt-1', todoIcon[t.kind].tone)}>
            {todoIcon[t.kind].node}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="truncate text-body text-text-primary">{t.title}</p>
            <p className="truncate text-small text-text-muted">{t.meta}</p>
          </div>
          <Button size="sm" variant="secondary">
            {t.action}
          </Button>
        </li>
      ))}
    </ul>
  )
}

function ReleaseState({ r }: { r: Release }) {
  if (r.state === 'running') {
    return (
      <span className="inline-flex items-center gap-1 text-small whitespace-nowrap text-text-primary">
        <LoaderCircle {...icon} aria-hidden className="text-text-secondary" />
        下发中 <span className="tabular-nums">{r.progress}</span>
      </span>
    )
  }
  if (r.state === 'rolledBack') {
    return (
      <span className="inline-flex items-center gap-1 text-small whitespace-nowrap text-text-muted">
        <RotateCcw {...icon} aria-hidden />
        已回滚
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-small whitespace-nowrap text-status-success">
      <CircleCheck {...icon} aria-hidden />
      已完成
    </span>
  )
}

function ReleaseList() {
  return (
    <ul className="flex flex-col px-2 pb-2">
      {releases.map((r) => (
        <li
          key={r.id}
          className="grid grid-cols-1 gap-2 rounded-control px-2 py-3 tablet:grid-cols-12 tablet:items-center tablet:gap-4 tablet:px-4 [&+&]:border-t [&+&]:border-line-hairline"
        >
          <div className="flex min-w-0 items-center gap-3 tablet:col-span-6">
            <span className="w-8 shrink-0 font-mono text-small text-text-secondary">
              {r.version}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="truncate text-body text-text-primary">{r.summary}</p>
              <p className="truncate text-small text-text-muted">
                {r.project} · {r.scope}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 pl-12 text-small text-text-secondary tablet:col-span-2 tablet:pl-0">
            <Avatar name={r.by} size="sm" />
            <span className="truncate">{r.by}</span>
          </div>
          <span className="hidden text-small text-text-muted tablet:col-span-2 tablet:block">
            {r.at}
          </span>
          <div className="pl-12 tablet:col-span-2 tablet:flex tablet:justify-end tablet:pl-0">
            <ReleaseState r={r} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function PreviewDashboard() {
  return (
    <PreviewShell current="home">
      <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
        <div className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between tablet:gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-headline text-text-primary">工作台</h1>
            <p className="truncate text-small text-text-muted">
              全部项目 · 11 月 7 日 周六 · 20:30 更新
            </p>
          </div>
          <RangeSwitch />
        </div>

        <section
          aria-label="关键指标"
          className="grid grid-cols-2 rounded-card border border-line-hairline bg-surface-card desktop:grid-cols-4 [&>*+*]:border-line-hairline max-desktop:[&>*:nth-child(n+3)]:border-t max-desktop:[&>*:nth-child(even)]:border-l desktop:[&>*+*]:border-l"
        >
          <Stat
            label="在线设备"
            value={fleet.online}
            unit={`/ ${fleet.total}`}
            note={
              <>
                在线率 <span className="tabular-nums text-accent-primary">{onlineRate}%</span>
              </>
            }
          />
          <Stat
            label="今日导览次数"
            value={fmt.format(today)}
            note={
              <>
                比昨日{' '}
                <span className="tabular-nums text-status-success">
                  {pct(today / yesterday - 1)}
                </span>
              </>
            }
          />
          <Stat label="待发布内容" value="3" unit="项" note="涉及 2 个项目" />
          <Stat label="告警" value="6" unit="条" note="离线 4 · 存储不足 2" />
        </section>

        <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-5">
          <Card
            title="导览次数"
            meta="近 7 天"
            className="order-2 h-(--zj-layout-sheet) desktop:order-1 desktop:col-span-3 desktop:h-auto"
            action={
              <p className="flex items-baseline gap-2 whitespace-nowrap">
                <span className="text-body-large tabular-nums text-text-primary">
                  {fmt.format(weekTotal)}
                </span>
                <span className="text-small text-text-muted">
                  比上周{' '}
                  <span className="tabular-nums text-status-success">
                    {pct(weekTotal / visitsPrevWeek - 1)}
                  </span>
                </span>
              </p>
            }
          >
            <div className="flex min-h-0 flex-1 flex-col px-4 pt-4 pb-4 tablet:px-6 tablet:pb-6">
              <VisitsChart />
            </div>
          </Card>
          <Card
            title="需要处理"
            meta={todos.length}
            className="order-1 desktop:order-2 desktop:col-span-2"
          >
            <TodoList />
          </Card>
        </div>

        <Card
          title="最近发布"
          action={
            <a
              href="#releases"
              className={cx(
                focusRing,
                'inline-flex items-center gap-1 rounded-tag text-small text-text-secondary transition-colors hover:text-text-primary',
              )}
            >
              全部记录
              <ArrowRight {...icon} aria-hidden />
            </a>
          }
        >
          <ReleaseList />
        </Card>
      </main>
    </PreviewShell>
  )
}
