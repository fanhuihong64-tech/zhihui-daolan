import { visits } from './data.ts'

const W = 600
const H = 200
const MAX = 5000
const TICKS = [5000, 4000, 3000, 2000, 1000, 0]

const fmt = new Intl.NumberFormat('zh-CN')

/** 平滑折线：相邻两点间用水平切线的三次贝塞尔，不会越过数据点上下 */
function smoothPath(points: readonly [number, number][]): string {
  const [first, ...rest] = points
  if (!first) return ''
  let d = `M ${first[0]} ${first[1]}`
  let prev = first
  for (const p of rest) {
    const mx = (prev[0] + p[0]) / 2
    d += ` C ${mx} ${prev[1]}, ${mx} ${p[1]}, ${p[0]} ${p[1]}`
    prev = p
  }
  return d
}

/**
 * 近 7 天导览次数：单色墨线 + 柔和网格，今日一点用朱砂。
 * SVG 横向拉伸填满容器，线宽用 non-scaling-stroke 保持 1.5px；圆点与文字放在 HTML 层避免被拉伸。
 */
export function VisitsChart() {
  const pts = visits.map(
    (v, i) => [(i / (visits.length - 1)) * W, H - (v.value / MAX) * H] as const,
  )
  const path = smoothPath(pts.map(([x, y]) => [x, y]))
  const last = visits[visits.length - 1]
  const lastPt = pts[pts.length - 1]

  return (
    <figure className="flex min-h-0 flex-1 flex-col gap-2" aria-label="近 7 天导览次数折线图">
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex w-8 shrink-0 flex-col justify-between py-0 text-right text-caption tabular-nums text-text-muted">
          {TICKS.map((t) => (
            <span key={t} className="-my-2 flex h-4 items-center justify-end">
              {t === 0 ? '0' : `${t / 1000}k`}
            </span>
          ))}
        </div>
        <div className="relative min-h-0 flex-1">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
            aria-hidden
          >
            {TICKS.map((t) => (
              <line
                key={t}
                x1={0}
                x2={W}
                y1={H - (t / MAX) * H}
                y2={H - (t / MAX) * H}
                className="stroke-line-hairline"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path
              d={path}
              fill="none"
              className="stroke-text-primary"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {pts.slice(0, -1).map(([x, y], i) => (
            <span
              key={visits[i]?.day}
              aria-hidden
              className="absolute size-2 -translate-1/2 rounded-round border border-text-primary bg-surface-card"
              style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }}
            />
          ))}
          {lastPt && last && (
            <>
              <span
                aria-hidden
                className="absolute size-3 -translate-1/2 rounded-round border-2 border-surface-card bg-accent-primary"
                style={{ left: '100%', top: `${(lastPt[1] / H) * 100}%` }}
              />
              <span
                className="absolute -translate-x-full -translate-y-full pr-2 pb-3 text-small whitespace-nowrap text-text-secondary"
                style={{ left: '100%', top: `${(lastPt[1] / H) * 100}%` }}
              >
                今日{' '}
                <span className="tabular-nums text-text-primary">{fmt.format(last.value)}</span>
              </span>
            </>
          )}
        </div>
      </div>
      <div className="flex gap-3">
        <span className="w-8 shrink-0" />
        <div className="relative h-4 flex-1 text-caption tabular-nums text-text-muted">
          {visits.map((v, i) => (
            <span
              key={v.day}
              className={
                i === 0
                  ? 'absolute left-0'
                  : i === visits.length - 1
                    ? 'absolute right-0'
                    : 'absolute -translate-x-1/2'
              }
              style={
                i === 0 || i === visits.length - 1
                  ? undefined
                  : { left: `${(i / (visits.length - 1)) * 100}%` }
              }
            >
              {v.day}
            </span>
          ))}
        </div>
      </div>
      <figcaption className="sr-only">
        {visits.map((v) => `${v.day} ${v.value} 次`).join('，')}
      </figcaption>
    </figure>
  )
}
