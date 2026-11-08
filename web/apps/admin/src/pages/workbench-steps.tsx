import { Link } from '@tanstack/react-router'
import type { ProjectProgress } from '@zhijing/contract'
import { buttonClass, cx, focusRing, icon } from '@zhijing/ui'
import { ArrowRight, Check } from 'lucide-react'
import { formatMoment } from './format.ts'

/** 站内链接保留当前项目 ?p= */
const keepP = (extra: Record<string, string> = {}) =>
  ((prev: Record<string, unknown>) => ({ p: prev.p, ...extra })) as never

type StepTo = '/space' | '/content' | '/devices' | '/release'

export interface Step {
  key: string
  title: string
  /** 按真实状态写的一句话（完成了什么 / 还差什么） */
  detail: string
  done: boolean
  action: string
  to: StepTo
  search?: Record<string, string>
}

/**
 * 「下一步该做什么」：按做事顺序，从真实状态推出每一步完成没有。
 * 没底图→传底图；没点位→落点；没介绍→导入；没音频→生成；没设备位→建设备位；未发布或发布后又改过→发布。
 */
export function deriveSteps(p: ProjectProgress): Step[] {
  const changedSinceRelease =
    p.lastReleaseAt !== null &&
    p.contentChangedAt !== null &&
    new Date(p.contentChangedAt) > new Date(p.lastReleaseAt)
  const missingIntro = Math.max(0, p.pois - p.poisWithIntro)
  const missingAudio = Math.max(0, p.poisWithIntro - p.poisWithAudio)
  return [
    {
      key: 'basemap',
      title: '传底图',
      detail: p.basemaps
        ? `${p.basemaps} 个空间已有底图`
        : '先上传园区或楼层的底图，点位和设备都落在底图上',
      done: p.basemaps > 0,
      action: '去传底图',
      to: '/space',
    },
    {
      key: 'poi',
      title: '落点位',
      detail: p.pois ? `已落 ${p.pois} 个点位` : '在底图上点出入口、展厅、卫生间等位置',
      done: p.pois > 0,
      action: '去落点',
      to: '/space',
    },
    {
      key: 'intro',
      title: '写介绍',
      detail:
        p.pois === 0
          ? '落好点位后，用介绍表一次导入'
          : missingIntro
            ? `还有 ${missingIntro} 个点位没有介绍`
            : `${p.pois} 个点位都有介绍`,
      done: p.pois > 0 && missingIntro === 0,
      action: '导入介绍',
      to: '/content',
      search: { tab: 'import' },
    },
    {
      key: 'audio',
      title: '生成讲解',
      detail:
        p.poisWithIntro === 0
          ? '有了介绍就能一键生成讲解音频'
          : missingAudio
            ? `还有 ${missingAudio} 个点位没有讲解音频`
            : `${p.poisWithAudio} 个点位都有讲解音频`,
      done: p.poisWithIntro > 0 && missingAudio === 0,
      action: '生成音频',
      to: '/content',
      search: { tab: 'voice' },
    },
    {
      key: 'slots',
      title: '建设备位',
      detail: p.slots
        ? `${p.slots} 个设备位，已激活 ${p.devices} 台`
        : '按安装位置建设备位，拿激活码给现场装机',
      done: p.slots > 0,
      action: '建设备位',
      to: '/devices',
      search: { create: '1' },
    },
    {
      key: 'release',
      title: '发布',
      detail:
        p.lastReleaseAt === null
          ? '还没发布过，终端上还看不到这些内容'
          : changedSinceRelease
            ? `第 ${p.lastReleaseSeq} 版之后内容又改过，需要重新发布`
            : `第 ${p.lastReleaseSeq} 版 · ${formatMoment(p.lastReleaseAt)}`,
      done: p.lastReleaseAt !== null && !changedSinceRelease,
      action: '去发布',
      to: '/release',
    },
  ]
}

/** 工作台主卡：一列步骤，第一个没做完的是「当前」（朱砂标记），其余做完的打勾 */
export function NextSteps({ progress }: { progress: ProjectProgress }) {
  const steps = deriveSteps(progress)
  const current = steps.findIndex((s) => !s.done)
  const doneCount = steps.filter((s) => s.done).length
  return (
    <section
      aria-label="下一步"
      className="flex min-w-0 flex-col rounded-card border border-line-hairline bg-surface-card"
    >
      <header className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-2 tablet:px-6">
        <h2 className="text-body-large font-medium text-text-primary">
          {current < 0 ? '都准备好了' : `下一步：${steps[current]?.title}`}
        </h2>
        <p className="text-small text-text-muted">
          <span className="font-mono tabular-nums">{doneCount}</span> / {steps.length} 步
        </p>
      </header>
      <ol className="flex flex-col pb-2">
        {steps.map((s, i) => {
          const isCurrent = i === current
          return (
            <li
              key={s.key}
              data-step={s.key}
              data-state={s.done ? 'done' : isCurrent ? 'current' : 'todo'}
              aria-current={isCurrent ? 'step' : undefined}
              className={cx(
                'relative flex items-center gap-3 px-4 py-3 tablet:gap-4 tablet:px-6',
                isCurrent && 'bg-surface-hover',
              )}
            >
              {isCurrent && (
                <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 bg-accent-primary" />
              )}
              <span
                aria-hidden
                className={cx(
                  'flex size-6 shrink-0 items-center justify-center rounded-round border font-mono text-caption tabular-nums',
                  s.done
                    ? 'border-line-strong bg-surface-raised text-text-secondary'
                    : isCurrent
                      ? 'border-accent-primary text-accent-primary'
                      : 'border-line-hairline text-text-muted',
                )}
              >
                {s.done ? <Check className="size-3.5" strokeWidth={2} /> : i + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p
                  className={cx(
                    'text-body',
                    s.done ? 'text-text-secondary' : 'font-medium text-text-primary',
                  )}
                >
                  {s.title}
                  {s.done && <span className="sr-only">（已完成）</span>}
                </p>
                <p className="text-small text-text-muted tablet:truncate">{s.detail}</p>
              </div>
              {isCurrent ? (
                <Link
                  to={s.to}
                  search={keepP(s.search)}
                  className={cx(buttonClass('primary', 'sm'), 'shrink-0')}
                >
                  {s.action}
                  <ArrowRight {...icon} aria-hidden />
                </Link>
              ) : (
                <Link
                  to={s.to}
                  search={keepP(s.search)}
                  aria-label={`${s.title}：${s.action}`}
                  className={cx(
                    focusRing,
                    'shrink-0 rounded-control px-2 py-1 text-small text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary',
                  )}
                >
                  {s.done ? '查看' : s.action}
                </Link>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
